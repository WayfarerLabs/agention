import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statusReminderAfter } from "./status-reminder.ts";
import { type Answer, BridgeHarness, type TestBridge } from "./test-harness.ts";
import { maxWaitReminderBytes } from "./wait-reminder.ts";

// The reminder that an agent needs a wait running, at the moments it is
// likeliest to end its turn without one.

// The longest names, so the reminder is at its longest.
const names = { agent: "a".repeat(63), session: "s".repeat(63) };

let harness: BridgeHarness;
let bridge: TestBridge;
let command: string;

beforeEach(async () => {
  harness = await new BridgeHarness().start();
  bridge = await harness.bridge({ AGENTION_AGENT: names.agent, AGENTION_SESSION: names.session });
  await bridge.ok("register");
  await harness.approve(harness.keyOnDisk(names), names);
  command = String((await bridge.ok("register")).wait_command);
});

afterEach(async () => {
  await harness.close();
});

// reminders gives the texts after an answer that hold the wait command.
const reminders = ({ content }: Answer) =>
  content
    .slice(1)
    .map(({ text }) => String(text))
    .filter((text) => text.includes(command));

let requests = 0;
const create = (fields = {}) =>
  bridge.call("thread_create", { request_id: `r${++requests}`, title: "Go?", ...fields });
const send = async (fields = {}) => {
  const { thread_id: id, seq } = (await create()).json as { thread_id: number; seq: number };
  const written = { thread_id: id, seen_through: seq, request_id: `r${++requests}` };
  return bridge.call("message_send", { ...written, text: "More.", ...fields });
};
const asks = [{ question: "Go?" }];

describe("the wait reminder", () => {
  it.each<[string, () => Promise<Answer>]>([
    ["a thread that asks", () => create({ asks })],
    ["a message that asks, once though it reports idle too", () => send({ asks, state: "idle" })],
    ["a message that reports idle", () => send({ state: "idle" })],
    ["a status of idle", () => bridge.call("session_update", { state: "idle" })],
    ["a wait that ends with nothing", () => bridge.call("message_wait")],
  ])("comes once after %s, within its size", async (_, call) => {
    const answer = await call();
    expect(answer.isError).toBe(false);
    const [reminder = "", ...more] = reminders(answer);
    expect(more).toEqual([]);
    // The command ends it, so it copies whole.
    expect(reminder.endsWith(command)).toBe(true);
    expect(Buffer.byteLength(reminder)).toBeLessThanOrEqual(maxWaitReminderBytes);
  });

  it("comes after no other answer", async () => {
    const thread = (await create()).json as { thread_id: number };
    const own = { thread_id: thread.thread_id, through: 1 };
    const others = [
      await create(),
      await send(),
      await bridge.call("session_update", { state: "working" }),
      await bridge.call("thread_list"),
      await bridge.call("thread_read", own),
      await bridge.call("thread_archive", own),
      await bridge.call("register"),
      await send({ asks, seen_through: 99 }),
    ];
    expect(others.flatMap(reminders)).toEqual([]);
    await harness.operatorWrites(1, { text: "Yes." }, names);
    expect(reminders(await bridge.call("message_wait"))).toEqual([]);
  });

  it("stops once the session reports that it stopped", async () => {
    const stopped = { state: "stopped", outcome: "completed" };
    expect(reminders(await send({ asks, ...stopped }))).toEqual([]);
    expect(reminders(await bridge.call("message_wait"))).toEqual([]);
    // An ask made since, by a session that has not said it started again, is
    // still something to wait for.
    expect(reminders(await create({ asks }))).toHaveLength(1);
    await bridge.call("session_update", { state: "working" });
    expect(reminders(await bridge.call("message_wait"))).toHaveLength(1);
  });

  it("comes on the first of a row of empty waits, and again once something else happened", async () => {
    const waits = async () => [
      reminders(await bridge.call("message_wait")).length,
      reminders(await bridge.call("message_wait")).length,
      reminders(await bridge.call("message_wait")).length,
    ];
    expect(await waits()).toEqual([1, 0, 0]);
    const { thread_id: id } = (await create()).json as { thread_id: number };
    expect(await waits()).toEqual([1, 0, 0]);
    // A wait that brings a message ends the row too.
    const seq = await harness.operatorWrites(1, { text: "Yes." }, names);
    const { since } = (await bridge.call("message_wait")).json as { since: string };
    expect(reminders(await bridge.call("message_wait", { since }))).toHaveLength(1);
    await bridge.ok("thread_read", { thread_id: id, through: seq });
    expect(await waits()).toEqual([1, 0, 0]);
  });

  it("leaves room for the status reminder after it", async () => {
    await bridge.call("thread_list");
    harness.server.fixture.advance(statusReminderAfter + 1);
    const answer = await bridge.call("message_wait");
    expect(answer.content).toHaveLength(3);
    expect(reminders(answer)).toHaveLength(1);
  });
});
