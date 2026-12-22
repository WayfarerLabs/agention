import type { DeliveriesResult } from "@wayfarerlabs/agention-api";
import { serverJson } from "@wayfarerlabs/agention-client/test-server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CliHarness, until } from "./test-harness.ts";

let harness: CliHarness;

beforeEach(async () => {
  harness = await new CliHarness().begin();
});

afterEach(async () => {
  await harness.close();
});

// What a wait delivered: each thread's number, messages, and ack.
const delivered = ({ threads }: DeliveriesResult) =>
  threads.map(({ id, messages, ack }) => [id, messages.map(({ seq }) => seq), ack]);
const waited = async (...args: string[]) =>
  delivered(await harness.ok<DeliveriesResult>(["wait", ...args]));

const isWait = (request: Request) => new URL(request.url).pathname === "/api/deliveries";
const badGateway = () => new Response("Bad gateway", { status: 502 });

// polls counts the waits that reach the server, handing each to answer, which
// may answer in the server's place.
function polls(
  answer: (count: number) => Response | Promise<undefined> | undefined = () => undefined,
) {
  let count = 0;
  harness.beforeRequest = (request) => (isWait(request) ? answer(++count) : undefined);
  return () => count;
}

describe("wait", () => {
  it("prints what is waiting at once, again until it is acknowledged", async () => {
    const thread = await harness.agentStarts({ text: "Pick one." });
    await harness.agentSends(thread, { text: "Soon." });
    expect(await waited()).toEqual([[thread, [1, 2], 2]]);
    expect(await waited()).toEqual([[thread, [1, 2], 2]]);
    const { stdout } = await harness.cli(["wait"]);
    expect(stdout).toContain("Pick one.");
    expect(stdout).toContain(`${thread}:2`);
    expect(await waited("--ack", `${thread}:1`)).toEqual([[thread, [2], 2]]);
    expect(await waited("--ack", `${thread}:2`, "--timeout", "0")).toEqual([]);
  });

  it("blocks until a message arrives", async () => {
    const count = polls();
    const waiting = harness.running(["wait", "--json"]);
    await until(() => count() === 2);
    const thread = await harness.agentStarts({ text: "Now." });
    const { code, stdout } = await waiting.ended;
    expect(code).toBe(0);
    expect(delivered(JSON.parse(stdout) as DeliveriesResult)).toEqual([[thread, [1], 1]]);
  });

  it("asks again when a poll ends with nothing", async () => {
    const count = polls((n) => (n < 4 ? serverJson({ threads: [], more: false }) : undefined));
    await harness.agentStarts({ text: "At last." });
    expect(await waited()).toHaveLength(1);
    expect(count()).toBe(4);
  });

  it("ends a timeout with nothing as a success", async () => {
    expect(await harness.ok(["wait", "--timeout", "0"])).toEqual({ threads: [], more: false });
    const text = await harness.cli(["wait", "--timeout", "1"]);
    expect(text).toMatchObject({ code: 0, stderr: "" });
    expect(text.stdout).not.toBe("");
  });

  it("delivers what the operator has read, and acknowledges nothing by a write", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    await harness.ok(["read", String(thread), "--through", "1"]);
    await harness.ok(["send", String(thread), "--text", "Mine.", "--seen-through", "1"]);
    expect(await waited()).toEqual([[thread, [1], 1]]);
  });

  it("is not taken as read by the operator, nor is a thread a program writes in", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    await waited("--ack", `${thread}:1`, "--timeout", "0");
    await harness.ok(["send", String(thread), "--text", "Mine.", "--seen-through", "1"]);
    expect((await harness.asOperator(thread)).thread).toMatchObject({ read_through: 0, unread: 1 });
  });

  it("works through a backlog larger than one answer, oldest first", async () => {
    const thread = await harness.agentStarts({ text: "First." });
    for (let i = 0; i < 54; i++) {
      await harness.agentSends(thread, { text: "More." });
    }
    const first = await harness.ok<DeliveriesResult>(["wait"]);
    expect(first).toMatchObject({ more: true, threads: [{ ack: 50 }] });
    const rest = await harness.ok<DeliveriesResult>(["wait", "--ack", `${thread}:50`]);
    expect(rest).toMatchObject({ more: false, threads: [{ ack: 55 }] });
  });

  it("narrowed to a thread, passes over the others", async () => {
    await harness.agentStarts({ text: "Another matter." });
    const thread = await harness.agentStarts({ text: "This one." });
    expect(await waited("--thread", String(thread))).toEqual([[thread, [1], 1]]);
    const none = await harness.cli(["wait", "--thread", "999"]);
    expect(none).toMatchObject({ code: 1, stdout: "" });
  });

  it("does not wait when an acknowledgment is refused, recording none", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    const count = polls();
    const refused = await harness.cli(["wait", "--ack", `${thread}:1,999:1`]);
    expect(refused).toMatchObject({ code: 1, stdout: "" });
    expect(refused.stderr).toContain("999:1");
    expect(refused.stderr).not.toContain(`${thread}:1`);
    expect(count()).toBe(0);
    expect(await waited()).toEqual([[thread, [1], 1]]);
  });

  it("leaves what it could not print to be delivered again", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    const full = await harness.cli(["wait"], { unwritable: "ENOSPC" });
    expect(full.code).toBe(1);
    expect(full.stderr).toContain("ENOSPC");
    expect(await harness.cli(["wait"], { unwritable: "EPIPE" })).toMatchObject({
      code: 1,
      stderr: "",
    });
    expect(await waited()).toEqual([[thread, [1], 1]]);
  });
});

describe("ack", () => {
  it("takes the one argument a wait ends with, for all it printed", async () => {
    const first = await harness.agentStarts({ text: "One." });
    const second = await harness.agentStarts({ text: "Two." });
    const { stdout } = await harness.cli(["wait"]);
    const next = stdout.trimEnd().split("\n").at(-1)?.trim().split(" ") as string[];
    expect(next).toEqual(["agention-cli", "wait", "--ack", `${first}:1,${second}:1`]);
    const waitAgain = [...next.slice(1), "--timeout", "0"];
    expect(await harness.ok(waitAgain)).toEqual({ threads: [], more: false });
  });

  it("names the one the server refuses, and records none", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    const refused = await harness.cli(["ack", `${thread}:1`, `${thread}:9`]);
    expect(refused).toMatchObject({ code: 1, stdout: "" });
    expect(refused.stderr).toContain(`${thread}:9`);
    expect(await waited()).toEqual([[thread, [1], 1]]);
  });

  it("records several threads at once, safely again", async () => {
    const first = await harness.agentStarts({ text: "One." });
    const second = await harness.agentStarts({ text: "Two." });
    const args = ["ack", `${first}:1`, `${second}:1`];
    expect(await harness.ok(args)).toEqual({});
    expect(await harness.ok(args)).toEqual({});
    expect(await waited("--timeout", "0")).toEqual([]);
    // The operator still has them to read.
    expect((await harness.asOperator(first)).thread.unread).toBe(1);
  });

  it.each([["12"], ["12:"], ["12:1,"], ["12:1,b"], ["a:1"], ["0:1"], ["12:0"], ["12:1:2"]])(
    "refuses %s as a usage error",
    async (given) => {
      expect(await harness.cli(["ack", given])).toMatchObject({ code: 2, stdout: "" });
      expect(await harness.cli(["wait", "--ack", given])).toMatchObject({ code: 2, stdout: "" });
    },
  );
});

describe("a wait whose server fails", () => {
  const nothing = () => serverJson({ threads: [], more: false });

  it("ends at once when the server was never reached", async () => {
    const count = polls(badGateway);
    expect(await harness.cli(["wait"])).toMatchObject({ code: 1, stdout: "" });
    expect(count()).toBe(1);
  });

  it.each([
    ["a proxy's 502", badGateway],
    [
      "the server's own failure",
      () => serverJson({ error: { code: "internal", message: "failed" } }, 500),
    ],
    [
      "a refusal for now",
      () => serverJson({ error: { code: "rate_limited", message: "too many" } }, 429),
    ],
  ])("goes on through %s, saying so once", async (_, failure) => {
    const count = polls((n) => (n === 1 ? nothing() : n < 4 ? failure() : undefined));
    const thread = await harness.agentStarts({ text: "One." });
    const ran = await harness.cli(["wait", "--json"]);
    expect(count()).toBe(4);
    expect(delivered(JSON.parse(ran.stdout) as DeliveriesResult)).toEqual([[thread, [1], 1]]);
    expect(ran.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  it("goes on when it starts with its rate budget spent", async () => {
    const count = polls((n) =>
      n === 1
        ? serverJson({ error: { code: "rate_limited", message: "too many" } }, 429)
        : undefined,
    );
    await harness.agentStarts({ text: "One." });
    expect(await waited()).toHaveLength(1);
    expect(count()).toBe(2);
  });

  it("goes on when it acknowledges to a server that is away between two waits", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    let acks = 0;
    harness.beforeRequest = (request) =>
      new URL(request.url).pathname === "/api/acks" && ++acks < 3 ? badGateway() : undefined;
    expect(await waited("--ack", `${thread}:1`, "--timeout", "5")).toEqual([]);
    expect(acks).toBe(3);
  });

  it("goes on once a server that stopped is back at its address", async () => {
    let release = () => {};
    const held = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
    const count = polls((n) => (n === 1 ? undefined : held));
    const waiting = harness.running(["wait", "--json"]);
    await until(() => count() === 2);
    await harness.stop();
    release();
    await until(() => waiting.stderr !== "");
    await harness.resume();
    const thread = await harness.agentStarts({ text: "Back." });
    const ran = await waiting.ended;
    expect(ran.code).toBe(0);
    expect(delivered(JSON.parse(ran.stdout) as DeliveriesResult)).toEqual([[thread, [1], 1]]);
  });

  it("tries once more as its time runs out, and fails if the server is away", async () => {
    const back = polls((n) => (n === 2 ? badGateway() : nothing()));
    expect(await harness.cli(["wait", "--timeout", "1"])).toMatchObject({ code: 0 });
    expect(back()).toBeGreaterThan(2);
    polls((n) => (n === 1 ? nothing() : badGateway()));
    const ran = await harness.cli(["wait", "--timeout", "1"]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("502");
  });

  it("is not held by a server that never answers its first request", async () => {
    let release = () => {};
    const held = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
    polls(() => held);
    try {
      const ran = await harness.cli(["wait", "--timeout", "0"]);
      expect(ran).toMatchObject({ code: 1, stdout: "" });
    } finally {
      release();
    }
  });

  it("gives a server that hangs after answering once no more than one grace", async () => {
    let release = () => {};
    const held = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
    const count = polls((n) => (n === 1 ? nothing() : held));
    try {
      const began = performance.now();
      const ran = await harness.cli(["wait", "--timeout", "1"]);
      expect(ran).toMatchObject({ code: 1, stdout: "" });
      expect(performance.now() - began).toBeLessThan(9_000);
      expect(count()).toBe(2);
    } finally {
      release();
    }
  });

  it("takes a timeout longer than a timer can hold", async () => {
    await harness.agentStarts({ text: "One." });
    expect(await waited("--timeout", "9999999")).toHaveLength(1);
  });

  it("ends when its key is revoked", async () => {
    const count = polls();
    const waiting = harness.running(["wait"]);
    await until(() => count() === 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await harness.revokeKey();
    const ran = await waiting.ended;
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("unauthenticated");
    expect(count()).toBe(2);
  });

  it("ends when it is interrupted, waiting or between tries", async () => {
    const count = polls();
    const waiting = harness.running(["wait"]);
    await until(() => count() === 2);
    waiting.interrupt();
    expect(await waiting.ended).toEqual({ code: 1, stdout: "", stderr: "" });
    polls((n) => (n === 1 ? nothing() : badGateway()));
    const retrying = harness.running(["wait"]);
    await until(() => retrying.stderr !== "");
    retrying.interrupt();
    expect((await retrying.ended).code).toBe(1);
  });
});
