import {
  type Ask,
  askType,
  generalApiAddedIn,
  savedViewCreateInput,
  threadFilters,
  threadSort,
  threadsQuery,
  threadsView,
} from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors.ts";
import type { Identity } from "../identity.ts";
import { writeDigest } from "./digest.ts";
import { checkNotification, notifyView, stopNotifying, turnOnDevice } from "./notifications.ts";
import { createSavedView, listSavedViews, replaceSavedView } from "./saved-views.ts";
import type { AgentMessage } from "./store.ts";
import { type Agent, Fixture, hour } from "./test-fixture.ts";
import { actOnMatchingThreads } from "./thread-actions.ts";
import { countThreads } from "./thread-counts.ts";
import { asOf, findThreadNeighbors, listThreads } from "./thread-lists.ts";

// What an ask wants of the operator: its type as written, read, and left
// unstated; what it leaves alone; the list's filter on it and the filter's
// counts; a saved view of one type that notifies; and what a request stating a
// version of the general API from before types meets.

let fixture: Fixture;
let builder: Agent;
// The agents' messages the store handed its hook, as agention serve's
// notification check hears them.
let heard: AgentMessage[];

beforeEach(() => {
  heard = [];
  fixture = new Fixture({ afterAgentMessage: (message) => heard.push(message) });
  builder = fixture.registerAgent("builder", "main");
  heard.splice(0);
});

afterEach(() => {
  fixture.close();
});

const store = () => fixture.store;
const operator = () => fixture.operator;
const types = askType.options;

// asking starts a thread of the agent's holding the asks given, and answers
// its number within the session.
const asking = (asks: Record<string, unknown>[], agent = builder) =>
  fixture.numberOf(
    fixture.createThread(agent, { asks: asks.map((ask) => ({ question: "Well?", ...ask })) })
      .thread_id,
  );

const target = (number: number, agent = builder) => fixture.threadTarget(agent, number);
const read = (number: number, as = operator()) => fixture.thread(as, target(number));

// listed answers the agent's threads the operator's list holds, by their
// numbers within the session, in its order.
const listed = (query: Record<string, unknown> = {}, as = operator(), agent = builder) =>
  fixture.numbersIn(agent, listThreads(store(), as, threadsQuery.parse(query)).threads);

function failure(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the operation to fail");
}

describe("an ask's type", () => {
  it("reads back as stated, and as a decision when unstated, on the message and the thread's lead", () => {
    for (const type of [...types, undefined]) {
      const number = asking([type === undefined ? {} : { type }]);
      const expected = type ?? "decision";
      for (const as of [operator(), builder.identity]) {
        const { thread, messages } = read(number, as);
        expect([thread.open_asks.lead?.type, messages[0]?.asks?.[0]?.type]).toEqual([
          expected,
          expected,
        ]);
      }
    }
  });

  it("belongs to each ask of a message, and to the one the thread leads with", () => {
    const number = asking([{ type: "review", priority: "low" }, { type: "merge" }]);
    const { thread, messages } = read(number);
    expect(messages[0]?.asks?.map((ask) => ask.type)).toEqual(["review", "merge"]);
    expect(thread.open_asks.lead).toMatchObject({ number: 2, type: "merge" });
  });

  it("leaves a write stating none hashed as before types, so a retry across the upgrade matches it", () => {
    const written = fixture.createThread(builder, {
      title: "Ship",
      asks: [{ question: "Ship it?" }],
    });
    const ask = {
      question: "Ship it?",
      suggestions: [],
      multiple: false,
      impact: "none",
      priority: "normal",
    } satisfies Ask;
    const { digest } = fixture.db
      .prepare("SELECT digest FROM messages WHERE thread_id = ? AND seq = 1")
      .get(written.thread_id) as { digest: Uint8Array };
    expect(
      Buffer.from(digest).equals(
        writeDigest(
          "thread_create",
          { session: builder.sessionId },
          { title: "Ship", asks: [ask] },
        ),
      ),
    ).toBe(true);
  });

  it("changes no other property, nor the answers the ask suggests and takes", () => {
    const suggestions = [
      { label: "Yes", description: "Go on." },
      { label: "No", description: "" },
    ];
    const answers = [
      { picks: [0] },
      { picks: [0, 1], text: "Both, in turn." },
      { text: "Neither." },
      { declined: true },
    ];
    const asked = { question: "Well?", suggestions, multiple: true };
    // How the thread's asks read, less their type.
    const bare = (number: number) =>
      read(number).messages[0]?.asks?.map(({ type: _, ...ask }) => ask);
    const plain = asking(answers.map(() => asked));
    const unanswered = bare(plain);
    const reply = { answers: answers.map((answer, index) => ({ ask: index + 1, ...answer })) };
    fixture.write(operator(), target(plain), reply);
    const answered = bare(plain);
    for (const type of types) {
      const number = asking(answers.map(() => ({ ...asked, type })));
      expect([type, bare(number)]).toEqual([type, unanswered]);
      fixture.write(operator(), target(number), reply);
      expect([type, bare(number)]).toEqual([type, answered]);
    }
  });

  it("orders nothing, in any of the list's orders", () => {
    const twin = fixture.registerAgent("twin", "main");
    const at = (hours: number) => new Date(fixture.now + hours * hour).toISOString();
    const asks = [
      { type: "action" },
      { type: "merge", priority: "low" },
      { type: "review", effort: "longer" },
      { type: "decision", answer_by: at(2) },
      { type: "merge", impact: "blocking" },
      { type: "action", answer_by: at(1), effort: "quick" },
      { type: "review", priority: "urgent" },
    ];
    for (const ask of asks) {
      const { type: _, ...untyped } = ask;
      asking([ask]);
      asking([untyped], twin);
      fixture.advance(1);
    }
    for (const sort of threadSort.options) {
      const typed = listed({ sort });
      expect(typed).toHaveLength(asks.length);
      expect([sort, typed]).toEqual([sort, listed({ sort }, operator(), twin)]);
    }
  });
});

describe("the filter on types", () => {
  // 1 blocks on a merge; 2 holds a merge and a decision that blocks; 3 a
  // review; 4 a decision, stating no type; and 5 no ask.
  beforeEach(() => {
    asking([{ type: "merge", impact: "blocking" }]);
    asking([{ type: "merge" }, { impact: "blocking" }]);
    asking([{ type: "review" }]);
    asking([{}]);
    fixture.createThread(builder);
  });

  it("keeps the threads holding an open ask of any of the types given, and no thread without one", () => {
    expect(listed({ ask_type: "merge" }).toSorted()).toEqual([1, 2]);
    expect(listed({ ask_type: "decision" }).toSorted()).toEqual([2, 4]);
    expect(listed({ ask_type: ["review", "merge"] }).toSorted()).toEqual([1, 2, 3]);
    expect(listed({ ask_type: "action" })).toEqual([]);
    expect(listed({ ask_type: [...types] }).toSorted()).toEqual([1, 2, 3, 4]);
    // An ask no longer open keeps no thread.
    fixture.write(operator(), target(1), { answers: [{ ask: 1, text: "Merged" }] });
    expect(listed({ ask_type: "merge" })).toEqual([2]);
  });

  it("keeps a thread only when one ask meets it and the other filters on asks, and leads with that ask", () => {
    expect(listed({ ask_type: "merge", impact: "blocking" })).toEqual([1]);
    expect(listed({ ask_type: "decision", impact: "blocking" })).toEqual([2]);
    const [, second] = listThreads(
      store(),
      operator(),
      threadsQuery.parse({ ask_type: "merge" }),
    ).threads;
    expect(second?.open_asks.lead).toMatchObject({ number: 1, type: "merge" });
  });

  it("counts each type chosen alone, with every other filter as it is", () => {
    const counts = (query: Record<string, unknown>) =>
      countThreads(store(), operator(), threadFilters.parse(query)).ask_type;
    const every = { any: 5, decision: 2, review: 1, merge: 2, action: 0 };
    expect(counts({})).toEqual(every);
    expect(counts({ ask_type: "merge" })).toEqual(every);
    expect(counts({ impact: "blocking" })).toEqual({
      any: 2,
      decision: 1,
      review: 0,
      merge: 1,
      action: 0,
    });
  });
});

describe("a saved view of merges", () => {
  it("notifies of a merge ask, and not of any other", () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    turnOnDevice(store(), operator(), {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
      keys: {
        p256dh: ecdh.getPublicKey().toString("base64url"),
        auth: randomBytes(16).toString("base64url"),
      },
      label: "Chrome on Android",
      can_close: false,
    });
    for (const { id } of listSavedViews(store(), operator()).views) {
      stopNotifying(store(), operator(), id);
    }
    const { id } = createSavedView(
      store(),
      operator(),
      savedViewCreateInput.parse({ name: "Merges", view: { ask_type: ["merge"] } }),
    );
    notifyView(store(), operator(), id);
    const notified = (asks: Record<string, unknown>[]) => {
      asking(asks);
      const [message] = heard.splice(0);
      return checkNotification(store(), (message as AgentMessage).threadId) !== undefined;
    };
    expect(notified([{ impact: "blocking" }])).toBe(false);
    expect(notified([{ type: "review" }])).toBe(false);
    expect(notified([{ type: "merge" }])).toBe(true);
  });
});

describe("a request stating a version from before types", () => {
  const older = (identity: Identity): Identity => ({
    ...identity,
    origin: {
      ...identity.origin,
      service: "api",
      generalApiVersion: generalApiAddedIn.askTypes - 1,
    },
  });

  it("refuses the filter on every read and write taking the list's filters", () => {
    const number = asking([{ type: "merge" }]);
    const as = older(operator());
    const query = { ask_type: ["merge"] };
    const view = savedViewCreateInput.parse({ name: "Merges", view: query });
    const { id } = createSavedView(
      store(),
      operator(),
      savedViewCreateInput.parse({ name: "All", view: {} }),
    );
    const refusals = [
      () => listThreads(store(), as, threadsQuery.parse(query)),
      () => countThreads(store(), as, threadFilters.parse(query)),
      () => findThreadNeighbors(store(), as, target(number), threadsView.parse(query)),
      () =>
        actOnMatchingThreads(store(), as, {
          action: "read",
          filters: threadFilters.parse(query),
          as_of: asOf(fixture.db),
          expected: 1,
        }),
      () => createSavedView(store(), as, view),
      () => replaceSavedView(store(), as, id, { view: view.view }),
    ];
    expect(refusals.map((refused) => [failure(refused).code, failure(refused).field])).toEqual([
      ["invalid_input", "ask_type"],
      ["invalid_input", "ask_type"],
      ["invalid_input", "ask_type"],
      ["invalid_input", "filters.ask_type"],
      ["invalid_input", "view.ask_type"],
      ["invalid_input", "view.ask_type"],
    ]);
  });
});
