import { type AckInput, ackInput, type DeliveriesResult } from "@wayfarerlabs/agention-api";
import {
  answerTimeout,
  ApiFailure,
  type ApiRequest,
  isTransient,
} from "@wayfarerlabs/agention-client";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import {
  call,
  type Command,
  type Context,
  emit,
  jsonHelp,
  jsonOption,
  print,
  tell,
} from "./command.ts";
import { worded } from "./failure.ts";
import { threadNumber, UsageError } from "./flags.ts";
import { invocation } from "./invocation.ts";
import { renderThread } from "./render.ts";

// The longest the server lets one request wait, in seconds.
const longestWait = 25;

// How long a request may take beyond the time left before --timeout, in
// milliseconds, so a server that hangs cannot hold the command long. With more
// time left it has as long to answer as the client gives any request, whose own
// limit then ends it first.
const grace = 5_000;

// The delays between tries while the server is away, in milliseconds.
const firstDelay = 1_000;
const longestDelay = 30_000;

// How often a wait asks whether the operator has approved its session, in
// milliseconds. Every refusal spends the server's budget for failed agent
// requests, which all agents share.
const approvalDelay = 5_000;

export const wait: Command = {
  synopsis: "[options]",
  summary: "Wait for messages, and print them",
  help: `Prints the messages waiting for you, at once when there are any, else when one
arrives, however long that takes: with an API key, those from agents, and with
--as, those to the session. Seeing a message does not count as handling it: it
comes again on every wait until you acknowledge it. So loop:

  agention-cli wait
  (handle what it printed)
  agention-cli wait --ack 432:7,455:3

A wait ends by printing that last command, with the options it was given, for
all it printed. Each thread's heading has its own THREAD:SEQ, to acknowledge
some of them. A message you do not acknowledge comes back at once, so to put one
off, record it yourself and then acknowledge it.

Options:
  --as AGENT/SESSION  Wait as an agent's session, by the names it registered
                      with, using the key Agention's bridge keeps for it on this
                      machine and no API key. What it acknowledges, the operator
                      sees as read
  --approval          With --as, wait for the operator to approve the session
                      instead of for messages. Fails if they reject it, or the
                      registration expires
  --ack THREAD:SEQ    First acknowledge a thread through a message, or several,
                      joined by commas; may repeat. If that is refused, the
                      command ends without waiting
  --thread ID         Only this thread's messages
  --timeout SECONDS   Stop waiting after this long, which is a success
${jsonHelp}`,
  options: {
    as: { type: "string" },
    approval: { type: "boolean" },
    ack: { type: "string", multiple: true },
    thread: { type: "string" },
    timeout: { type: "string" },
    ...jsonOption,
  },
  takes: 0,
  names: (_args, flags) => {
    const thread = flags.text("thread");
    return thread === undefined ? undefined : `thread ${thread}`;
  },
  async run(context, _args, flags) {
    const given = flags.all("ack");
    const acks = given.length === 0 ? undefined : acksOf(given);
    const thread = flags.text("thread");
    const only = thread === undefined ? undefined : threadNumber(thread);
    const timeout = flags.number("timeout");
    // Which credential the run acts with is settled before this (cli.ts).
    const as = flags.text("as");
    if (flags.on("approval")) {
      if (as === undefined || acks !== undefined || only !== undefined || flags.on("json")) {
        throw new UsageError("--approval goes with --as, and takes only --timeout beside it");
      }
      const approved = await untilApproved(context, new PatientServer(context, timeout, false));
      await emit(
        context.io,
        approved
          ? "The operator approved this session. Call Agention's register tool again now, which " +
              "says under which names, and what to do next.\n"
          : "The operator has not decided on this session yet. To go on waiting, run this again.\n",
      );
      return;
    }
    // The server handed out what is acknowledged, so it has been reached, and
    // a loop goes on when it is away between one wait and the next.
    const server = new PatientServer(context, timeout, acks !== undefined);
    if (acks !== undefined) {
      // Repeating an acknowledgment is safe, so it is tried as a wait is.
      await acknowledge(acks, (request) => server.ask(() => request));
    }
    // The first request answers at once, so one that breaks after it is a
    // server lost, however early, rather than one never reached.
    let longest = 0;
    for (;;) {
      const delivery = await server.ask<DeliveriesResult>((left) =>
        deliveryRequest(Math.min(longest, Math.ceil(left / 1000)), only),
      );
      if (delivery.threads.length > 0 || server.left() === 0) {
        await print(context, flags, delivery, () =>
          renderDelivery(delivery, as !== undefined, [
            `${invocation(context.io.environment)} wait`,
            ...(as === undefined ? [] : [`--as ${as}`]),
            ...(only === undefined ? [] : [`--thread ${only}`]),
            ...(timeout === undefined ? [] : [`--timeout ${timeout}`]),
          ]),
        );
        return;
      }
      longest = longestWait;
    }
  },
};

export const ack: Command = {
  synopsis: "<thread>:<seq>[,<thread>:<seq>]... [options]",
  summary: "Acknowledge messages a wait printed",
  help: `Says that you have handled each thread's messages through the one given, so no
wait of this API key prints them again. It changes nothing else: you and every
other key still have them to read. All are recorded, or none. Repeating it is
safe.

Options:
${jsonHelp}`,
  options: jsonOption,
  takes: "any",
  async run(context, args, flags) {
    const acks = acksOf(args);
    const answer = await acknowledge(acks, (request) => call(context, request));
    await print(context, flags, answer, () => renderAcks(acks));
  },
};

// untilApproved returns true once the server takes a request of the session's,
// so an approval that came before the first one counts, and false when the time
// runs out before the operator decides. It throws any other refusal, and says
// of a rejection to leave it there: registering again asks the operator again.
async function untilApproved(context: Context, server: PatientServer): Promise<boolean> {
  const { io } = context;
  for (let told = false; ; told = true) {
    try {
      await server.ask(() => deliveryRequest(0, undefined));
      return true;
    } catch (error) {
      if (error instanceof ApiFailure && error.body.error.registration === "rejected") {
        throw new Error(
          "the operator rejected this session. Tell them that you are not registered, and call " +
            "Agention's register tool again only if they ask you to, since that asks them again",
        );
      }
      if (!isPending(error)) {
        throw error;
      }
    }
    if (server.left() === 0) {
      return false;
    }
    if (!told) {
      tell(io, "The operator has not approved this session yet. Waiting until they do.");
    }
    await delay(Math.min(approvalDelay, server.left()), undefined, { signal: io.interrupted });
  }
}

// isPending says whether a request was refused only because the operator has
// not decided on the session's registration yet.
function isPending(error: unknown): boolean {
  return error instanceof ApiFailure && error.body.error.registration === "pending";
}

// deliveryRequest asks for the waiting messages, waiting up to some seconds
// for one, on one thread when it is named.
function deliveryRequest(seconds: number, thread: number | undefined): ApiRequest {
  return {
    method: "GET",
    path: "/deliveries",
    query: { wait: seconds, thread_id: thread },
    wait: seconds * 1000,
  };
}

const ackArgument = (thread: { id: number; ack: number }) => `${thread.id}:${thread.ack}`;

// acksOf reads acknowledgments from the command line, each argument one or
// several joined by commas.
function acksOf(given: readonly string[]): AckInput {
  const pairs = given.flatMap((each) => each.split(","));
  const threads = pairs.map((pair) => {
    const match = /^#?(\d+):(\d+)$/.exec(pair);
    if (match === null) {
      throw new UsageError("an acknowledgment is a thread and a message, such as 432:7");
    }
    return { thread_id: Number(match[1]), through: Number(match[2]) };
  });
  const parsed = ackInput.safeParse({ threads });
  if (!parsed.success) {
    // The issue's path names the pair at fault, or the list when it is long.
    const issue = parsed.error.issues[0];
    throw new UsageError(
      `${pairs[Number(issue?.path[1])] ?? `${pairs.length} acknowledgments`}: ${issue?.message}`,
    );
  }
  return parsed.data;
}

// acknowledge records acknowledgments by a request it hands to ask. The
// server records all or none, and names the one it refuses by its place.
async function acknowledge(
  acks: AckInput,
  ask: (request: ApiRequest) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await ask({ method: "POST", path: "/acks", body: acks });
  } catch (error) {
    if (!(error instanceof ApiFailure)) {
      throw error;
    }
    const { code, message, field } = error.body.error;
    const refused = acks.threads[Number(/^threads\.(\d+)/.exec(field ?? "")?.[1])];
    if (refused === undefined) {
      throw error;
    }
    const why = code === "not_found" ? "is not found, or out of this key's reach" : message;
    throw new Error(
      `${refused.thread_id}:${refused.through} ${why}, so nothing was acknowledged (${code})`,
    );
  }
}

function renderAcks({ threads }: AckInput): string {
  return threads.map(({ thread_id: id, through }) => `Acknowledged ${id}:${through}.\n`).join("");
}

// PatientServer makes a wait's requests within its time. Once the server has
// been reached, it repeats a request that failed only for now until one is
// answered, or until the time runs out. A pause that uses up the time is
// followed by one more try, and a request that does is not.
class PatientServer {
  readonly #context: Context;
  readonly #deadline: number;
  #reached: boolean;

  constructor(context: Context, timeout: number | undefined, reached: boolean) {
    this.#context = context;
    this.#reached = reached;
    this.#deadline = timeout === undefined ? Infinity : performance.now() + timeout * 1000;
  }

  // left is the time left, in milliseconds.
  left(): number {
    return Math.max(0, this.#deadline - performance.now());
  }

  // ask makes the request given for the time left at each try.
  async ask<T>(request: (left: number) => ApiRequest): Promise<T> {
    const { io } = this.#context;
    for (let tries = 0; ; tries++) {
      const left = this.left();
      const made = request(left);
      const limit = Math.ceil(Math.min(left, answerTimeout + (made.wait ?? 0))) + grace;
      try {
        const answer = await call<T>(this.#context, {
          ...made,
          signal: AbortSignal.timeout(limit),
        });
        this.#reached = true;
        return answer;
      } catch (error) {
        // A server that asks for fewer requests, or for the operator's decision,
        // has been reached.
        this.#reached ||=
          isPending(error) ||
          (error instanceof ApiFailure && error.body.error.code === "rate_limited");
        if (!this.#reached || !isTransient(error) || this.left() === 0) {
          throw error;
        }
        if (tries === 0) {
          tell(io, `${worded(error)} Still waiting, and trying again.`);
        }
        const pause = Math.min(longestDelay, firstDelay * 2 ** tries, this.left());
        await delay(pause, undefined, { signal: io.interrupted });
      }
    }
  }
}

// renderDelivery ends with the command that acknowledges all it shows and
// waits again as this one did, by the command given, which a session runs in the
// background to be woken when it ends.
function renderDelivery(
  { threads, more }: DeliveriesResult,
  session: boolean,
  again: string[],
): string {
  const how = session ? " in the background" : "";
  if (threads.length === 0) {
    return `Nothing arrived. To go on waiting, run this again${how}:\n  ${again.join(" ")}\n`;
  }
  const next = [...again, `--ack ${threads.map(ackArgument).join(",")}`].join(" ");
  return [
    ...threads.map((thread) =>
      renderThread(thread, thread.messages, `--ack ${ackArgument(thread)}`),
    ),
    `Run this${how} once all these messages ask is done, or written down where a restart would not ` +
      `lose it. Until then they come back on every wait${more ? ", before the rest that is waiting" : ""}:\n  ${next}\n`,
  ].join("\n");
}
