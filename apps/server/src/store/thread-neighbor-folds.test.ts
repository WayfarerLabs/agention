import {
  agentHeader,
  generalApiAddedIn,
  groupHeader,
  noGroup,
  sessionHeader,
  topicHeader,
  type ThreadNeighborsQuery,
  threadNeighborsQuery,
  threadsQuery,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGroup, setSessionGroup } from "./groups-and-tags.ts";
import { markRead } from "./marks.ts";
import { type Agent, Fixture } from "./test-fixture.ts";
import { findThreadNeighbors, listThreads } from "./thread-lists.ts";

// The threads above and below one in a grouped list, as a device showing some
// of its groups folded draws it: the nearest rows that list shows, those
// under a folded header skipped.

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture();
});

afterEach(() => {
  fixture.close();
});

type Query = Record<string, string | string[]>;

// Every thread started, by its title.
const ids = new Map<string, number>();

// start begins a thread titled title in a session, a millisecond after the
// last, so the created order is the order of starting reversed.
function start(title: string, from: Agent, fields: Record<string, unknown> = {}): void {
  fixture.advance(1);
  ids.set(title, fixture.createThread(from, { title, ...fields }).thread_id);
}

const idOf = (title: string) => {
  const id = ids.get(title);
  if (id === undefined) {
    throw new Error(`no thread ${title}`);
  }
  return id;
};

// drawn lists the titles of the list as the server orders it, every group
// unfolded.
const drawn = (query: Query) =>
  listThreads(
    fixture.store,
    fixture.operator,
    threadsQuery.parse({ ...query, limit: "100" }),
  ).threads.map((thread) => thread.title);

// read has the operator read a thread through its first message.
const read = (title: string) =>
  markRead(fixture.store, fixture.operator, { id: idOf(title) }, { through: 1 });

// around names the threads above and below one, by their titles.
function around(title: string, query: Query): [string | undefined, string | undefined] {
  const view: ThreadNeighborsQuery = threadNeighborsQuery.parse(query);
  const found = findThreadNeighbors(fixture.store, fixture.operator, { id: idOf(title) }, view);
  return [found.above?.title, found.below?.title];
}

describe("the threads above and below, skipping folded groups", () => {
  // alpha/one holds a1 and a2, alpha/two holds b1, and beta/one holds c1;
  // alpha/one is in the group g1, the others in none.
  let g1: number;
  beforeEach(() => {
    const one = fixture.registerAgent("alpha", "one");
    const two = fixture.registerAgent("alpha", "two");
    const beta = fixture.registerAgent("beta", "one");
    g1 = createGroup(fixture.store, fixture.operator, { name: "g1" }).id;
    setSessionGroup(fixture.store, fixture.operator, one.target, { group: g1 });
    start("a1", one);
    start("b1", two);
    start("c1", beta);
    start("a2", one);
  });

  describe("by session", () => {
    const view = { sort: "created", group: "session" };

    it("skip a folded session, and stand a thread folded away among the rows around it", () => {
      expect(drawn(view)).toEqual(["a2", "a1", "c1", "b1"]);
      const folded = { ...view, folds_except: sessionHeader("beta/one") };
      expect(around("a1", folded)).toEqual(["a2", "b1"]);
      expect(around("b1", folded)).toEqual(["a1", undefined]);
      expect(around("c1", folded)).toEqual(["a1", "b1"]);
    });

    it("skip every session once all are folded, but those unfolded", () => {
      const folded = { ...view, folds: "folded", folds_except: sessionHeader("alpha/two") };
      expect(around("b1", folded)).toEqual([undefined, undefined]);
      expect(around("a1", folded)).toEqual([undefined, "b1"]);
    });

    it("match nothing by a name no header has", () => {
      const named = { ...view, folds_except: ["group:1e3", "session:alpha/one/x", "bogus"] };
      expect(around("a1", named)).toEqual(["a2", "c1"]);
    });

    it("change nothing without a grouping", () => {
      const flat = { sort: "created", folds: "folded" };
      expect(drawn(flat)).toEqual(["a2", "c1", "b1", "a1"]);
      expect(around("c1", flat)).toEqual(["a2", "b1"]);
    });
  });

  describe("by session group", () => {
    const view = { sort: "created", group: "session_group" };

    it("skip a folded group, No group among them", () => {
      expect(drawn(view)).toEqual(["a2", "a1", "c1", "b1"]);
      expect(around("a1", { ...view, folds_except: groupHeader(noGroup) })).toEqual([
        "a2",
        undefined,
      ]);
      expect(around("c1", { ...view, folds_except: groupHeader(g1) })).toEqual([undefined, "b1"]);
    });

    it("skip a folded session within an unfolded group", () => {
      expect(around("c1", { ...view, folds_except: sessionHeader("alpha/two") })).toEqual([
        "a1",
        undefined,
      ]);
    });

    it("skip what a group holds once its sessions are folded, though it is unfolded", () => {
      const folded = { ...view, folds: "folded", folds_except: groupHeader(noGroup) };
      expect(around("c1", folded)).toEqual([undefined, undefined]);
      const open = { ...folded, folds_except: [groupHeader(noGroup), sessionHeader("beta/one")] };
      expect(around("c1", open)).toEqual([undefined, undefined]);
      expect(around("a2", open)).toEqual([undefined, "c1"]);
    });

    it("leave a group's fold aside while the list holds only that group, as it draws no header", () => {
      const sole = { ...view, session: ["beta/one", "alpha/two"] };
      expect(drawn(sole)).toEqual(["c1", "b1"]);
      expect(around("c1", { ...sole, folds_except: groupHeader(noGroup) })).toEqual([
        undefined,
        "b1",
      ]);
    });

    it("leave a group's fold aside while the list holds only that group, though the thread read out of it held another", () => {
      // Read out of a list kept to the unread, No group's threads leave g1
      // the only group the list holds, drawn with no header.
      read("c1");
      read("b1");
      const unread = { ...view, unread: "true" };
      expect(drawn(unread)).toEqual(["a2", "a1"]);
      expect(around("b1", { ...unread, folds_except: groupHeader(g1) })).toEqual(["a1", undefined]);
    });
  });

  describe("by agent", () => {
    const view = { sort: "created", group: "agent" };

    it("skip a folded agent, and a folded session of an agent with two or more", () => {
      expect(drawn(view)).toEqual(["a2", "a1", "b1", "c1"]);
      expect(around("c1", { ...view, folds_except: agentHeader("alpha") })).toEqual([
        undefined,
        undefined,
      ]);
      expect(around("a1", { ...view, folds_except: agentHeader("alpha") })).toEqual([
        undefined,
        "c1",
      ]);
      expect(around("b1", { ...view, folds_except: sessionHeader("alpha/one") })).toEqual([
        undefined,
        "c1",
      ]);
    });

    it("leave the fold of an agent's only session aside, as it draws no header", () => {
      expect(around("b1", { ...view, folds_except: sessionHeader("beta/one") })).toEqual([
        "a1",
        "c1",
      ]);
    });

    it("leave the fold of an agent's only session aside, though the thread read out of the list held another", () => {
      read("b1");
      const unread = { ...view, unread: "true" };
      expect(drawn(unread)).toEqual(["a2", "a1", "c1"]);
      expect(around("b1", { ...unread, folds_except: sessionHeader("alpha/one") })).toEqual([
        "a1",
        "c1",
      ]);
    });
  });
});

describe("the threads above and below by topic, skipping folded topics", () => {
  // alpha/one holds t1 on x, t2 on y and t3 on none; beta/one holds u1 on x.
  beforeEach(() => {
    const one = fixture.registerAgent("alpha", "one");
    const beta = fixture.registerAgent("beta", "one");
    start("t1", one, { topic: "x" });
    start("u1", beta, { topic: "x" });
    start("t2", one, { topic: "y" });
    start("t3", one);
  });
  const view = { sort: "created", group: "topic" };

  it("skip a folded topic, no topic among them, within a session holding two or more", () => {
    expect(drawn(view)).toEqual(["t3", "t2", "t1", "u1"]);
    expect(around("t3", { ...view, folds_except: topicHeader("alpha/one", "y") })).toEqual([
      undefined,
      "t1",
    ]);
    const noTopic = { ...view, folds_except: topicHeader("alpha/one", undefined) };
    expect(around("t2", noTopic)).toEqual([undefined, "t1"]);
    expect(around("t3", noTopic)).toEqual([undefined, "t2"]);
  });

  it("leave the fold of a session's only topic aside, as it draws no header", () => {
    expect(around("t1", { ...view, folds_except: topicHeader("beta/one", "x") })).toEqual([
      "t2",
      "u1",
    ]);
  });

  it("leave the fold of a session's only topic aside, though the thread read out of the list held another", () => {
    read("t2");
    read("t3");
    const unread = { ...view, unread: "true" };
    expect(drawn(unread)).toEqual(["u1", "t1"]);
    expect(around("t3", { ...unread, folds_except: topicHeader("alpha/one", "x") })).toEqual([
      undefined,
      "t1",
    ]);
  });

  it("skip a folded session's topics", () => {
    expect(around("u1", { ...view, folds_except: sessionHeader("alpha/one") })).toEqual([
      undefined,
      undefined,
    ]);
  });
});

it("refuses folds from a request stating a version from before them", () => {
  const agent = fixture.registerAgent("alpha", "one");
  start("a1", agent);
  const older = {
    ...fixture.operator,
    origin: {
      ...fixture.operator.origin,
      generalApiVersion: generalApiAddedIn.neighborsAsSeen - 1,
    },
  };
  const ask = (query: Query) => () =>
    findThreadNeighbors(
      fixture.store,
      older,
      { id: idOf("a1") },
      threadNeighborsQuery.parse({ group: "session", ...query }),
    );
  expect(ask({})).not.toThrow();
  expect(ask({ folds_except: sessionHeader("alpha/one") })).toThrow(
    expect.objectContaining({ code: "invalid_input", field: "folds_except" }),
  );
  for (const folds of ["folded", "unfolded"]) {
    expect(ask({ folds })).toThrow(
      expect.objectContaining({ code: "invalid_input", field: "folds" }),
    );
  }
});
