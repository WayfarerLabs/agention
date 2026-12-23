import {
  generalApi,
  name,
  type PublicKey,
  quoted,
  type RegistrationState,
  registrationState,
  type RegistrationStatus,
} from "@wayfarerlabs/agention-api";
import {
  ApiFailure,
  type Credential,
  type GeneralApi,
  KeyFile,
  npxCommand,
  sessionCredential,
  type SessionKey,
  type SessionNames,
} from "@wayfarerlabs/agention-client";
import packageJson from "../package.json" with { type: "json" };
import { BridgeError, settingProblem } from "./errors.ts";
import { withKeyFile } from "./key-problems.ts";

// Names a register call gives, either of which may be left out.
export interface GivenNames {
  agent?: string | undefined;
  session?: string | undefined;
}

// What a register call gives: names, and whether the operator told the agent
// to ask again after they rejected or revoked its key.
export interface RegisterInput extends GivenNames {
  ask_again?: boolean | undefined;
}

// The variables an agent host may set to name the session it runs, for each
// name in the order the bridge reads them: the AGENTION_ variable, then the
// AGENTWORKS_ one, still read for hosts that set it. An empty variable counts
// as unset.
export const sessionVariables = {
  agent: ["AGENTION_AGENT", "AGENTWORKS_AGENT"],
  session: ["AGENTION_SESSION", "AGENTWORKS_SESSION"],
} as const satisfies Record<keyof SessionNames, readonly string[]>;

type SessionVariable = (typeof sessionVariables)[keyof SessionNames][number];

export type SessionEnvironment = { [variable in SessionVariable]?: string | undefined };

export interface SessionOptions {
  api: GeneralApi;
  home: string;
  environment: SessionEnvironment;
  // The clock tokens are minted by, in Unix milliseconds.
  clock: () => number;
}

// How long wait_command waits, in seconds. Each of its requests marks the
// session seen, so without an end one left behind by a host that crashed
// would keep a dead session looking alive for good.
const waitCommandTimeout = 4 * 60 * 60;

// The statuses of a registration that can never be approved, after which
// only a new key can be. register replaces an expired one's by itself, since
// the operator may have missed the request. One the operator refused it
// replaces only when told to ask again, since that sends them a request they
// have already decided. A server deletes a pending registration that
// expired once another registration or a decision writes its table, after
// which the same key registers afresh instead.
type RefusedStatus = Exclude<RegistrationStatus, "pending" | "approved">;

const refusals: Record<RefusedStatus, string> = {
  rejected: "The operator rejected this session's key",
  expired: "This session's registration expired before the operator approved it",
  revoked: "The operator revoked this session's key",
};

function isRefused(status: RegistrationStatus): status is RefusedStatus {
  return status in refusals;
}

// What register adds to its message when the server states a newer general
// API version than the bridge's: the server offers what this bridge cannot
// use, which only the operator can change.
const bridgeBehind =
  "The Agention server serves a newer version of its API than this session's bridge, so tell " +
  "the operator to update the Agention plugin on this host (or agention-mcp, where it runs on " +
  "its own) to its newest release and restart this session, resuming it to keep this " +
  "conversation; carry on meanwhile.";

// A registration's state as the server answered it, with the general API
// version the server stated.
interface Submitted {
  state: RegistrationState;
  serverVersion: bigint;
}

// Session is the one agent session a bridge serves. Its names come from the
// first register call that names them, else from the environment, and
// whichever the bridge uses first fixes them for the life of the process.
// Those are the names the session proposes when it registers, which also
// select its key file; the operator may grant others, which the thread routes
// take.
export class Session {
  readonly #api: GeneralApi;
  readonly #home: string;
  readonly #environment: SessionEnvironment;
  readonly #clock: () => number;
  #proposed: { names: SessionNames; keyFile: KeyFile } | undefined;
  // The names the operator granted, and the key they were granted to. Another
  // bridge sharing the session may replace the key, so names learned for one
  // key are never used with another.
  #granted: { key: PublicKey; names: SessionNames } | undefined;

  constructor(options: SessionOptions) {
    this.#api = options.api;
    this.#home = options.home;
    this.#environment = options.environment;
    this.#clock = options.clock;
  }

  // register submits the session's key, or reports the state of its
  // registration if the server knows the key already, and answers with that
  // state and what the agent should do next. It creates the key if there is
  // none, and replaces it once the server says its registration expired, or,
  // given ask_again, that the operator rejected or revoked it. It is the only
  // call that creates or replaces a key. When the answer it reports states a
  // newer general API version than the bridge's, the message also asks the
  // agent to have the operator update the bridge, whatever the registration's
  // state. wait_command is the shell command that waits for the session's
  // messages, or, while the registration is pending, for the operator to
  // approve it.
  async register(given: RegisterInput, signal?: AbortSignal): Promise<object> {
    const { names, keyFile } = this.#fix(given);
    let key = withKeyFile(() => keyFile.read() ?? keyFile.create());
    let submitted = await this.#submit(key, names, signal);
    let replaced: RefusedStatus | undefined;
    if (
      submitted.state.status === "expired" ||
      (isRefused(submitted.state.status) && given.ask_again === true)
    ) {
      replaced = submitted.state.status;
      const refused = key.publicKey;
      key = withKeyFile(() => keyFile.replace(refused));
      submitted = await this.#submit(key, names, signal);
      // Another bridge sharing the session may have replaced the key since,
      // in which case its key is the one bridges now sign with, and the code
      // to relay is that key's.
      const onDisk = withKeyFile(() => keyFile.read());
      if (onDisk !== undefined && onDisk.publicKey !== key.publicKey) {
        key = onDisk;
        submitted = await this.#submit(key, names, signal);
      }
    }
    const { state, serverVersion } = submitted;
    this.#learn(key, state);
    // The expiry is the pending registration's. Passed on once the
    // registration is decided, it could be read as the credential's. A
    // refused key's code can never be approved, so there is none to relay.
    const answer: Partial<RegistrationState> = { ...state };
    if (state.status !== "pending") {
      delete answer.expires_at;
    }
    if (isRefused(state.status)) {
      delete answer.code;
    }
    return {
      ...answer,
      ...(replaced === undefined ? {} : { replaced }),
      ...(isRefused(state.status)
        ? {}
        : { wait_command: this.waitCommand(state.status === "pending") }),
      message:
        this.#nextStep(names, state, replaced) +
        (serverVersion > generalApi.version ? ` ${bridgeBehind}` : ""),
    };
  }

  // credential returns what authorizes a thread request and the names of
  // the session the request acts in, as the operator granted them. When the
  // bridge does not know the names granted to the key on disk, it asks with
  // the request register makes, which for a key the server knows creates
  // nothing. It never creates or replaces a key.
  async credential(
    signal?: AbortSignal,
  ): Promise<{ credential: Credential; granted: SessionNames }> {
    const { names, keyFile } = this.#fix({});
    const key = withKeyFile(() => keyFile.read());
    if (key === undefined) {
      throw ApiFailure.of("unauthenticated", "This session has no key yet; call register.");
    }
    if (this.#granted?.key === key.publicKey) {
      return { credential: this.#credentialOf(key), granted: this.#granted.names };
    }
    const { state } = await this.#submit(key, names, signal);
    const granted = this.#learn(key, state);
    if (granted === undefined) {
      throw ApiFailure.of("unauthenticated", this.#notApproved(names, state));
    }
    return { credential: this.#credentialOf(key), granted };
  }

  #credentialOf(key: SessionKey): Credential {
    return sessionCredential(key, this.#clock);
  }

  // fix returns the session's names, fixing them on first use from the names
  // given, else the environment's. Once fixed, naming another session is an
  // error: one bridge process serves one session.
  #fix(given: GivenNames): { names: SessionNames; keyFile: KeyFile } {
    if (this.#proposed !== undefined) {
      const { names } = this.#proposed;
      for (const field of ["agent", "session"] as const) {
        const value = given[field];
        if (value !== undefined && value !== names[field]) {
          throw ApiFailure.of(
            "invalid_input",
            `This bridge serves ${names.agent}/${names.session}, and one bridge serves one ` +
              "session; start another bridge for another session.",
            field,
          );
        }
      }
      return this.#proposed;
    }
    const agent = given.agent ?? this.#fromEnvironment("agent");
    const session = given.session ?? this.#fromEnvironment("session");
    if (agent === undefined || session === undefined) {
      const unset = [
        ...(agent === undefined ? [sessionVariables.agent[0]] : []),
        ...(session === undefined ? [sessionVariables.session[0]] : []),
      ];
      throw new BridgeError(
        `Call register with agent and session names, since ${unset.join(" and ")} ` +
          `${unset.length === 1 ? "is" : "are"} not set.`,
      );
    }
    const names = { agent, session };
    const keyFile = withKeyFile(() => new KeyFile(this.#home, this.#api.origin, names));
    this.#proposed = { names, keyFile };
    return this.#proposed;
  }

  // fromEnvironment reads a name from the first of its variables that is set.
  // A set variable whose value is not a name is an error rather than a reason
  // to read the next, so the variable the operator meant is the one corrected.
  #fromEnvironment(field: keyof SessionNames): string | undefined {
    for (const variable of sessionVariables[field]) {
      const value = this.#environment[variable];
      if (value === undefined || value === "") {
        continue;
      }
      const parsed = name.safeParse(value);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "is not a name";
        throw new BridgeError(
          `Call register with agent and session names, or correct ${variable}, whose value ` +
            `${quoted(value)} ${message}.`,
        );
      }
      return parsed.data;
    }
    return undefined;
  }

  async #submit(key: SessionKey, names: SessionNames, signal?: AbortSignal): Promise<Submitted> {
    const { body, serverVersion } = await this.#api.answered(this.#credentialOf(key), {
      method: "POST",
      path: "/registrations",
      body: names,
      ...(signal === undefined ? {} : { signal }),
    });
    const parsed = registrationState.safeParse(body);
    if (!parsed.success) {
      throw settingProblem(
        `The server at ${this.#api.origin} answered the registration with something other ` +
          "than Agention's JSON",
        "set AGENTION_URL to the Agention server's origin",
      );
    }
    return { state: parsed.data, serverVersion };
  }

  // learn records the names granted to a key once its registration is
  // approved, and forgets earlier ones otherwise.
  #learn(key: SessionKey, state: RegistrationState): SessionNames | undefined {
    const { agent, session } = state;
    this.#granted =
      state.status === "approved" && agent !== undefined && session !== undefined
        ? { key: key.publicKey, names: { agent, session } }
        : undefined;
    return this.#granted?.names;
  }

  // waitCommand is the shell command that waits for the session's messages. It
  // runs the command line client released with this bridge, so the two always
  // agree, by the names that select the session's key: those it proposed,
  // whatever the operator granted. For approval, it waits for that instead.
  waitCommand(forApproval = false): string {
    const { agent, session } = this.#fix({}).names;
    return (
      `${npxCommand(packageJson.version)} wait --as ${agent}/${session} ` +
      `${forApproval ? "--approval " : ""}--timeout ${waitCommandTimeout}`
    );
  }

  // What the operator approves: the code, the proposed names and where.
  #approval(names: SessionNames, state: RegistrationState): string {
    return (
      `code ${state.code} for ${names.agent}/${names.session} at ` +
      `${this.#api.origin}/registrations`
    );
  }

  // nextStep tells the agent what to do next, including the names that select
  // this session's key when it calls register again, which are the proposed
  // ones even when the operator granted others.
  #nextStep(names: SessionNames, state: RegistrationState, replaced?: RefusedStatus): string {
    const again = `call register with agent "${names.agent}" and session "${names.session}"`;
    const why =
      replaced === undefined
        ? ""
        : `${refusals[replaced]}, so the bridge made a new key and registered it. `;
    if (state.status === "approved") {
      return (
        `${why}Registered as ${state.agent}/${state.session}, where every Agention tool now ` +
        `acts; to come back to this session later, ${again}. Answers reach you only while ` +
        "you wait for them. If you can run a shell command in the background and your host wakes " +
        "you when it ends, prefer wait_command: run it now, and have it running whenever you " +
        "end your turn. It ends when messages arrive and prints them with the command to run " +
        "once you have handled them. If you cannot, or it fails, call message_wait instead, " +
        "again and again, for as long as you have open asks or the operator may write, and " +
        "tell the operator that you do and why."
      );
    }
    if (state.status === "pending") {
      return (
        `${why}Tell the operator to approve ${this.#approval(names, state)}, and carry on with ` +
        "work that does not need Agention. If you can run a shell command in the background and " +
        "your host wakes you when it ends, run wait_command now: it ends once the operator " +
        "decides, and says what to do then. If you cannot run it, or it fails for another " +
        `reason, do not run it again: tell the operator why, and later ${again}.`
      );
    }
    return (
      `${refusals[state.status]}, so this session is not registered. Tell the operator so at your ` +
      "terminal, and that you can ask again if they tell you to; carry on with work that does " +
      `not need Agention. Only once they tell you, ${again}, and ask_again true, which sends ` +
      "them a new request with a new code."
    );
  }

  #notApproved(names: SessionNames, state: RegistrationState): string {
    if (state.status === "pending") {
      return (
        "This session is not approved yet: tell the operator to approve " +
        `${this.#approval(names, state)}, carry on with work that does not need Agention, ` +
        "and call register again later."
      );
    }
    if (isRefused(state.status)) {
      return `${refusals[state.status]}; call register, which says what to do next.`;
    }
    return "This session's registration is not approved; call register.";
  }
}
