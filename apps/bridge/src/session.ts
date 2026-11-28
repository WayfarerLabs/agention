import {
  name,
  type PublicKey,
  quoted,
  type RegistrationState,
  registrationState,
  type RegistrationStatus,
} from "@wayfarerlabs/agention-api";
import type { AgentApi } from "./agent-api.ts";
import { ApiFailure, BridgeError, settingProblem } from "./errors.ts";
import { KeyFile, type SessionKey } from "./key-file.ts";

// An agent and session by name.
export interface SessionNames {
  agent: string;
  session: string;
}

// Names a register call gives, either of which may be left out.
export interface GivenNames {
  agent?: string | undefined;
  session?: string | undefined;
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
  api: AgentApi;
  home: string;
  environment: SessionEnvironment;
}

// The statuses of a registration that can never be approved, after which
// register replaces the key. A server deletes a pending registration that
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

// Session is the one agent session a bridge serves. Its names come from the
// first register call that names them, else from the environment, and
// whichever the bridge uses first fixes them for the life of the process.
// Those are the names the session proposes when it registers, which also
// select its key file; the operator may grant others, which the thread routes
// take.
export class Session {
  readonly #api: AgentApi;
  readonly #home: string;
  readonly #environment: SessionEnvironment;
  #proposed: { names: SessionNames; keyFile: KeyFile } | undefined;
  // The names the operator granted, and the key they were granted to. Another
  // bridge sharing the session may replace the key, so names learned for one
  // key are never used with another.
  #granted: { key: PublicKey; names: SessionNames } | undefined;

  constructor(options: SessionOptions) {
    this.#api = options.api;
    this.#home = options.home;
    this.#environment = options.environment;
  }

  // register submits the session's key, or reports the state of its
  // registration if the server knows the key already, and answers with that
  // state and what the agent should do next. Once approved, the answer also
  // says how answers reach the agent, as canNudge finds: by a nudge when the
  // session can be nudged, and otherwise when it checks. It creates the key
  // if there is none, and replaces it once the server says its registration
  // can never be approved. It is the only call that creates or replaces a
  // key.
  async register(
    given: GivenNames,
    signal: AbortSignal | undefined,
    canNudge: () => Promise<boolean>,
  ): Promise<object> {
    const { names, keyFile } = this.#fix(given);
    let key = keyFile.read() ?? keyFile.create();
    let state = await this.#submit(key, names, signal);
    let replaced: RefusedStatus | undefined;
    if (isRefused(state.status)) {
      replaced = state.status;
      key = keyFile.replace(key.publicKey);
      state = await this.#submit(key, names, signal);
      // Another bridge sharing the session may have replaced the key since,
      // in which case its key is the one bridges now sign with, and the code
      // to relay is that key's.
      const onDisk = keyFile.read();
      if (onDisk !== undefined && onDisk.publicKey !== key.publicKey) {
        key = onDisk;
        state = await this.#submit(key, names, signal);
      }
    }
    this.#learn(key, state);
    // The expiry is the pending registration's. Passed on once the
    // registration is decided, it could be read as the credential's.
    const answer: Partial<RegistrationState> = { ...state };
    if (state.status !== "pending") {
      delete answer.expires_at;
    }
    const answers =
      state.status === "approved" ? ((await canNudge()) ? "nudge" : "check") : undefined;
    return {
      ...answer,
      ...(replaced === undefined ? {} : { replaced }),
      ...(answers === undefined ? {} : { answers }),
      message: this.#nextStep(names, state, replaced, answers),
    };
  }

  // fixStoredDefault fixes the session's names to the default session's, the
  // one the environment names, when its key is on disk, and says whether it
  // did, so a bridge started again for that session can report before any
  // tool call. It makes no request and never creates a key. Otherwise it
  // leaves the names unfixed, for register to give: when the names are fixed
  // already, the variables name no session, there is no key, or the key file
  // cannot be read, which the next tool call reports to the agent.
  fixStoredDefault(): boolean {
    if (this.#proposed !== undefined) {
      return false;
    }
    try {
      const agent = this.#fromEnvironment("agent");
      const session = this.#fromEnvironment("session");
      if (agent === undefined || session === undefined) {
        return false;
      }
      const names = { agent, session };
      const keyFile = new KeyFile(this.#home, this.#api.origin, names);
      if (keyFile.read() === undefined) {
        return false;
      }
      this.#proposed = { names, keyFile };
      return true;
    } catch (error) {
      if (error instanceof BridgeError) {
        return false;
      }
      throw error;
    }
  }

  // storedKey returns the key on disk once the session's names are fixed, or
  // undefined before then or while there is none. It never creates one.
  storedKey(): SessionKey | undefined {
    return this.#proposed?.keyFile.read();
  }

  // stateOf reads the state of a key's registration with the request register
  // makes, marked as the bridge's background request, and learns the names
  // granted to it. It creates nothing: for a key no registration has, the
  // server answers not_found. Only a key on disk, from storedKey, is given,
  // once the names are fixed.
  async stateOf(key: SessionKey, signal?: AbortSignal): Promise<RegistrationState> {
    if (this.#proposed === undefined) {
      throw new Error("the session's names are not fixed");
    }
    const state = await this.#submit(key, this.#proposed.names, signal, true);
    this.#learn(key, state);
    return state;
  }

  // credential returns the key to sign a thread request with and the names of
  // the session the request acts in, as the operator granted them. When the
  // bridge does not know the names granted to the key on disk, it asks with
  // the request register makes, which for a key the server knows creates
  // nothing, marked as the bridge's background request when it is made for
  // one, which creates nothing for any key. It never creates or replaces a
  // key.
  async credential(
    signal?: AbortSignal,
    background = false,
  ): Promise<{ key: SessionKey; granted: SessionNames }> {
    const { names, keyFile } = this.#fix({});
    const key = keyFile.read();
    if (key === undefined) {
      throw ApiFailure.of("unauthenticated", "This session has no key yet; call register.");
    }
    if (this.#granted?.key === key.publicKey) {
      return { key, granted: this.#granted.names };
    }
    const state = await this.#submit(key, names, signal, background);
    const granted = this.#learn(key, state);
    if (granted === undefined) {
      throw ApiFailure.of("unauthenticated", this.#notApproved(names, state));
    }
    return { key, granted };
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
    this.#proposed = { names, keyFile: new KeyFile(this.#home, this.#api.origin, names) };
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

  // submit makes the request register makes. A background one, the bridge's
  // own rather than the agent's, marks the session connected and never its
  // agent checked in, and registers no key the server does not know.
  async #submit(
    key: SessionKey,
    names: SessionNames,
    signal?: AbortSignal,
    background = false,
  ): Promise<RegistrationState> {
    const answer = await this.#api.request(key, {
      method: "POST",
      path: "/registrations",
      body: background ? { ...names, background } : names,
      ...(signal === undefined ? {} : { signal }),
    });
    const parsed = registrationState.safeParse(answer);
    if (!parsed.success) {
      throw settingProblem(
        `The server at ${this.#api.origin} answered the registration with something other ` +
          "than Agention's JSON",
        "set AGENTION_URL to the Agention server's origin",
      );
    }
    return parsed.data;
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

  // What the operator approves: the code, the proposed names and where.
  #approval(names: SessionNames, state: RegistrationState): string {
    return (
      `code ${state.code} for ${names.agent}/${names.session} at ` +
      `${this.#api.origin}/registrations`
    );
  }

  // nextStep tells the agent what to do next, including the names that select
  // this session's key when it calls register again, which are the proposed
  // ones even when the operator granted others, and once approved, how
  // answers reach it.
  #nextStep(
    names: SessionNames,
    state: RegistrationState,
    replaced: RefusedStatus | undefined,
    answers: "nudge" | "check" | undefined,
  ): string {
    const again = `call register with agent "${names.agent}" and session "${names.session}"`;
    const why =
      replaced === undefined
        ? ""
        : `${refusals[replaced]}, so the bridge made a new key and registered it. `;
    if (state.status === "approved") {
      const registered =
        `${why}Registered as ${state.agent}/${state.session}, where every Agention tool now ` +
        `acts; to come back to this session later, ${again}. `;
      return answers === "nudge"
        ? `${registered}Answers reach you by a nudge: when the operator writes and you have ` +
            "not checked in since, the bridge submits a short message at your prompt telling " +
            "you to check in. Check with message_wait as you work; once your other work is " +
            "done, report idle and end your turn, with no waiter of your own. When a nudge " +
            "comes, check in: read your unread threads and update your status."
        : `${registered}Answers reach you only when you check: check with message_wait as you ` +
            "work, and once your other work is done, keep checking while you have open asks " +
            "or unread messages.";
    }
    if (state.status === "pending") {
      return (
        `${why}Tell the operator to approve ${this.#approval(names, state)}, carry on with ` +
        `work that does not need Agention, and ${again} later.`
      );
    }
    return `${why}${refusals[state.status]}; ${again} to make a new key.`;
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
      return `${refusals[state.status]}; call register to make a new key and register it.`;
    }
    return "This session's registration is not approved; call register.";
  }
}
