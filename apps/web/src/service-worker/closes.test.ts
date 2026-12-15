import { pushLifetime } from "@wayfarerlabs/agention-api/push-lifetime";
import { beforeEach, describe, expect, it } from "vitest";
import {
  inOrder,
  type Kept,
  onClose,
  onNotification,
  type PushRecord,
  type WorkerParts,
} from "./closes.ts";
import { atOrBefore, type Notified, type Pair, threadOf } from "./push-data.ts";

// The worker's steps on a close and a notification, against a record held in
// memory, as IndexedDB holds it across worker instances, and a registration
// whose notifications are listed by tag and replaced by tag, as a browser's
// are.

// A record in memory, which every worker instance of a test shares.
class MemoryRecord implements PushRecord {
  readonly kept: Record<Kept, Map<number, { pair: Pair; at: number }>> = {
    closed: new Map(),
    shown: new Map(),
  };

  keep(kind: Kept, threadId: number, pair: Pair, at: number): Promise<void> {
    const kept = this.kept[kind].get(threadId);
    if (kept === undefined || atOrBefore(kept.pair, pair)) {
      this.kept[kind].set(threadId, { pair, at });
    }
    return Promise.resolve();
  }

  highest(kind: Kept, threadId: number): Promise<Pair | undefined> {
    return Promise.resolve(this.kept[kind].get(threadId)?.pair);
  }

  forget(before: number): Promise<void> {
    for (const kept of Object.values(this.kept)) {
      for (const [threadId, { at }] of kept) {
        if (at < before) {
          kept.delete(threadId);
        }
      }
    }
    return Promise.resolve();
  }
}

// A notification the stubbed registration shows.
interface Showing {
  title: string;
  tag: string;
  data: unknown;
}

let record: MemoryRecord;
let showing: Showing[];
let shown: string[];
let now: number;

beforeEach(() => {
  record = new MemoryRecord();
  showing = [];
  shown = [];
  now = 1_764_000_000_000;
});

// worker is one instance of the worker: its own parts over the shared record
// and registration, with hooks that run before a show lands, before a close
// is kept, and after it is, for the tests of pushes handled at once.
function worker(
  hooks: {
    beforeShown?: () => Promise<void>;
    beforeKept?: () => Promise<void>;
    afterKept?: () => Promise<void>;
  } = {},
): WorkerParts {
  return {
    record: {
      keep: async (kind, ...args) => {
        if (kind === "closed") {
          await hooks.beforeKept?.();
        }
        await record.keep(kind, ...args);
        if (kind === "closed") {
          await hooks.afterKept?.();
        }
      },
      highest: (kind, threadId) => record.highest(kind, threadId),
      forget: (before) => record.forget(before),
    },
    showing: (tag) =>
      Promise.resolve(
        showing
          .filter((each) => each.tag === tag)
          .map((each) => ({
            data: each.data,
            close: () => {
              showing = showing.filter((other) => other !== each);
            },
          })),
      ),
    show: async (title, options) => {
      await hooks.beforeShown?.();
      shown.push(title);
      showing = [
        ...showing.filter((each) => each.tag !== options.tag),
        { title, tag: options.tag ?? "", data: options.data },
      ];
    },
    now: () => now,
  };
}

// notify has a worker show a notification of a thread at a message, and at
// a wake count, 0 unless given, as the worker's push handler builds it.
async function notify(parts: WorkerParts, threadId: number, seq?: number, wake = 0): Promise<void> {
  const thread = threadOf({ thread_id: threadId });
  if (thread === undefined) {
    throw new Error("no thread");
  }
  const pair = seq === undefined ? undefined : { wake, seq };
  const notified: Notified = {
    thread,
    ...(pair === undefined ? {} : { pair }),
    title: "Ship it?",
    why: "blocking",
  };
  await onNotification(parts, notified, `#${threadId} Ship it?`, {
    tag: thread.tag,
    data: { ...thread.data, ...pair, shown_at: now },
  });
}

const close = (parts: WorkerParts, threadId: number, seq: number, wake = 0) =>
  onClose(parts, { threadId, pair: { wake, seq } });

const tags = () => showing.map((each) => each.tag);

describe("a close", () => {
  it("closes the thread's notification of its message or older, and nothing else", async () => {
    const parts = worker();
    await notify(parts, 41, 5);
    await notify(parts, 42, 3);
    await close(parts, 41, 5);
    expect(tags()).toEqual(["#42"]);
  });

  it("leaves a newer notification of the thread", async () => {
    const parts = worker();
    await notify(parts, 41, 9);
    await close(parts, 41, 5);
    expect(tags()).toEqual(["#41"]);
  });

  it("closes a notification that names no message, which a worker before closing showed", async () => {
    showing = [{ title: "#41 Ship it?", tag: "#41", data: { thread_id: 41, shown_at: now } }];
    await close(worker(), 41, 1);
    expect(tags()).toEqual([]);
  });

  it("shows nothing, even where no notification remains", async () => {
    await close(worker(), 41, 5);
    expect([shown, showing]).toEqual([[], []]);
  });

  it("keeps the thread's notification it arrives before from showing, and not a newer one", async () => {
    const parts = worker();
    await close(parts, 41, 5);
    await notify(parts, 41, 5);
    await notify(parts, 41, 4);
    expect(shown).toEqual([]);
    await notify(parts, 41, 6);
    expect(tags()).toEqual(["#41"]);
  });

  it("leaves a newer notification that an older one and its close arrive after", async () => {
    const parts = worker();
    await notify(parts, 41, 6);
    await notify(parts, 41, 5);
    await close(parts, 41, 5);
    expect(showing.map((each) => [each.tag, (each.data as { seq: number }).seq])).toEqual([
      ["#41", 6],
    ]);
  });

  it("is forgotten a lifetime after its highest message arrived, a lower close renewing nothing", async () => {
    const parts = worker();
    await close(parts, 41, 100);
    now += pushLifetime * 1000 - 1;
    await close(parts, 41, 81);
    now += 2;
    await notify(parts, 41, 90);
    expect(tags()).toEqual(["#41"]);
  });

  it("is kept across a new worker instance", async () => {
    await close(worker(), 41, 5);
    await notify(worker(), 41, 5);
    expect(shown).toEqual([]);
  });

  it("is kept at the highest message any close of the thread named", async () => {
    const parts = worker();
    await close(parts, 41, 7);
    await close(parts, 41, 5);
    await notify(parts, 41, 6);
    expect(shown).toEqual([]);
  });

  it("is forgotten once the push lifetime has passed, as any push is handled", async () => {
    const parts = worker();
    await close(parts, 41, 5);
    now += pushLifetime * 1000 - 1;
    await notify(parts, 42, 1);
    expect([...record.kept.closed.keys()]).toEqual([41]);
    now += 2;
    await notify(parts, 41, 5);
    expect([...record.kept.closed.keys()]).toEqual([]);
    expect([...record.kept.shown.keys()]).toEqual([42, 41]);
    expect(tags()).toEqual(["#42", "#41"]);
  });
});

describe("a notification", () => {
  it("shows nothing when one as new or newer of its thread showed before it", async () => {
    const parts = worker();
    await notify(parts, 41, 6);
    await notify(parts, 41, 5);
    await notify(parts, 41, 6);
    expect(shown).toEqual(["#41 Ship it?"]);
    await notify(parts, 41, 7);
    expect(shown).toHaveLength(2);
  });

  it("shows when it names no message and nothing of its thread is kept", async () => {
    const parts = worker();
    await notify(parts, 41);
    await notify(parts, 41);
    expect(shown).toHaveLength(2);
  });

  it("shows nothing when it names no message and one of its thread showed or closed", async () => {
    const parts = worker();
    await notify(parts, 41, 6);
    await notify(parts, 41);
    await close(parts, 42, 1);
    await notify(parts, 42);
    expect(shown).toEqual(["#41 Ship it?"]);
  });

  it("leaves the newer one showing when one naming no message and an older close arrive after it", async () => {
    // Across an upgrade: a notification from the server before closing is
    // still queued when the newer one, and then the older one's close, arrive.
    const parts = worker();
    await notify(parts, 41, 2);
    await notify(parts, 41);
    await close(parts, 41, 1);
    expect(tags()).toEqual(["#41"]);
    expect(showing[0]?.data).toMatchObject({ seq: 2 });
  });

  it("forgets what it showed once the push lifetime has passed", async () => {
    const parts = worker();
    await notify(parts, 41, 6);
    now += pushLifetime * 1000 + 1;
    await notify(parts, 41, 5);
    expect(shown).toHaveLength(2);
  });
});

describe("a snooze's end", () => {
  // Snoozing closes the thread's notification at its message N, (0, N); the
  // wake's notification of the same message comes at (1, N).
  it("shows past the snooze's close of the same message, and its own close closes it", async () => {
    const parts = worker();
    await notify(parts, 41, 5);
    await close(parts, 41, 5);
    await notify(parts, 41, 5, 1);
    expect(shown).toHaveLength(2);
    expect(tags()).toEqual(["#41"]);
    await close(parts, 41, 5, 1);
    expect(tags()).toEqual([]);
    await notify(parts, 41, 9, 1);
    expect(tags()).toEqual(["#41"]);
  });

  it("stays shown when the snooze's delayed close arrives after it, the kept pairs not lowered", async () => {
    const parts = worker();
    await notify(parts, 41, 5, 1);
    await close(parts, 41, 5);
    await notify(parts, 41, 5);
    expect(tags()).toEqual(["#41"]);
    expect(shown).toHaveLength(1);
    expect(record.kept.shown.get(41)?.pair).toEqual({ wake: 1, seq: 5 });
    await close(parts, 41, 4, 1);
    await close(parts, 41, 9);
    expect(record.kept.closed.get(41)?.pair).toEqual({ wake: 1, seq: 4 });
    expect(tags()).toEqual(["#41"]);
  });

  it("is closed by a close of a later message at its wake count, and of none before it", async () => {
    const parts = worker();
    await notify(parts, 41, 5, 1);
    await close(parts, 41, 50);
    expect(tags()).toEqual(["#41"]);
    await close(parts, 41, 6, 1);
    expect(tags()).toEqual([]);
  });
});

describe("a notification and its close handled at once", () => {
  it("closes the notification when the close looked before it showed", async () => {
    // The notification found no close, then the close is kept and looks
    // before the notification lands.
    const closing = worker();
    const notifying = worker({ beforeShown: () => close(closing, 41, 5) });
    await notify(notifying, 41, 5);
    expect(shown).toEqual(["#41 Ship it?"]);
    expect(tags()).toEqual([]);
  });

  it("closes the notification when it showed while the close waited to be kept", async () => {
    // The close's write is held until the notification has run whole: the
    // close must still look, after writing, and find it.
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const closing = close(worker({ beforeKept: () => held }), 41, 5);
    await notify(worker(), 41, 5);
    expect(tags()).toEqual(["#41"]);
    release();
    await closing;
    expect(tags()).toEqual([]);
  });

  it("shows nothing when the notification looked after the close was kept", async () => {
    // The close is kept, then the notification runs whole before the close
    // looks.
    const notifying = worker();
    const closing = worker({ afterKept: () => notify(notifying, 41, 5) });
    await close(closing, 41, 5);
    expect([shown, tags()]).toEqual([[], []]);
  });
});

describe("a failing record", () => {
  const failing: PushRecord = {
    keep: () => Promise.reject(new Error("quota")),
    highest: () => Promise.reject(new Error("quota")),
    forget: () => Promise.reject(new Error("quota")),
  };

  it("still closes what shows, and shows a notification as without the record", async () => {
    const parts = { ...worker(), record: failing };
    await notify(parts, 41, 5);
    expect(tags()).toEqual(["#41"]);
    await close(parts, 41, 5);
    expect(tags()).toEqual([]);
  });
});

// Old format (agention#218): a thread named by its session and its number within it alone.
it("shows a notification naming its thread by its session alone, which no close names", async () => {
  const thread = threadOf({ agent: "api", session: "main", thread: 1 });
  if (thread === undefined) {
    throw new Error("no thread");
  }
  await record.keep("closed", 1, { wake: 0, seq: 99 }, now);
  await onNotification(worker(), { thread, title: "Ship it?", why: "open" }, "Ship it?", {
    tag: thread.tag,
  });
  expect(shown).toEqual(["Ship it?"]);
});

describe("pushes in order", () => {
  it("starts each push's steps once those before it have finished, failed or not", async () => {
    const handled = inOrder();
    const ran: string[] = [];
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = handled(async () => {
      await held;
      ran.push("first");
      throw new Error("failed");
    });
    const second = handled(async () => {
      ran.push("second");
    });
    await Promise.resolve();
    expect(ran).toEqual([]);
    release();
    await expect(first).rejects.toThrow(Error);
    await second;
    expect(ran).toEqual(["first", "second"]);
  });
});
