import type { DeliveriesResult } from "@wayfarerlabs/agention-api";
import { newAgentKey } from "@wayfarerlabs/agention/src/http/test-harness.ts";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { CliHarness, until } from "./test-harness.ts";

// A session's wait, with the key the bridge keeps for it.

let harness: CliHarness;
let keyFile: string;
let bearers: string[];

beforeEach(async () => {
  harness = await new CliHarness().begin();
  keyFile = harness.keepKey();
  bearers = [];
  harness.beforeRequest = (request) => {
    bearers.push(request.headers.get("authorization") ?? "");
  };
});

afterEach(async () => {
  await harness.close();
});

const as = ["wait", "--as", "builder/main"];
const noApiKey = { AGENTION_API_KEY: undefined };

const waited = async (...args: string[]) =>
  (await harness.ok<DeliveriesResult>([...as, ...args], { environment: noApiKey })).threads.map(
    ({ id, messages, ack }) => [id, messages.map(({ seq }) => seq), ack],
  );

// asked has the agent start a thread, which the operator then writes in.
async function asked(): Promise<number> {
  const thread = await harness.agentStarts({ text: "Which one?" });
  await harness.operatorSends(thread, "The second.");
  return thread;
}

describe("wait --as", () => {
  it("prints the operator's messages until they are acknowledged, which the operator sees", async () => {
    const thread = await asked();
    expect(await waited()).toEqual([[thread, [2], 2]]);
    expect(await waited()).toEqual([[thread, [2], 2]]);
    const read = async () =>
      (await harness.server.web("GET", `/t/${thread}`)).body as {
        participants: { role: string; read_through: number }[];
      };
    const requesterAt = (seq: number) =>
      expect.objectContaining({ role: "requester", read_through: seq }) as unknown;
    expect((await read()).participants).toContainEqual(requesterAt(1));
    expect(await waited("--ack", `${thread}:2`, "--timeout", "0")).toEqual([]);
    expect((await read()).participants).toContainEqual(requesterAt(2));
  });

  it("loops by the command it ends with, waking when the operator writes", async () => {
    const thread = await asked();
    const { stdout } = await harness.cli([...as, "--timeout", "600"], { environment: noApiKey });
    expect(stdout).toContain("The second.");
    const next = stdout.trimEnd().split("\n").at(-1)?.trim().split(" ") as string[];
    expect(next).toEqual([
      ...["agention-cli", "wait", "--as", "builder/main", "--timeout", "600"],
      ...["--ack", `${thread}:2`],
    ]);
    bearers = [];
    const waiting = harness.running(next.slice(1), { environment: noApiKey });
    // The acknowledgment, the poll that answers at once, and the long one.
    await until(() => bearers.length === 3);
    await harness.operatorSends(thread, "And the third.");
    const ran = await waiting.ended;
    expect(ran).toMatchObject({ code: 0, stderr: "" });
    expect(ran.stdout).toContain("And the third.");
    expect(ran.stdout).not.toContain("The second.");
  });

  it("wakes with a test message the agent scheduled, and acknowledges it", async () => {
    const waiting = harness.running([...as, "--json"], { environment: noApiKey });
    await until(() => bearers.length === 2);
    const thread = await harness.testArrives("Ping.");
    const { threads } = JSON.parse((await waiting.ended).stdout) as DeliveriesResult;
    expect(threads).toMatchObject([
      { id: thread, messages: [{ author: { kind: "test" }, text: "Ping." }] },
    ]);
    const ack = `${thread}:${threads[0]?.ack}`;
    expect(await waited("--ack", ack, "--timeout", "0")).toEqual([]);
  });

  it("ends when its key is revoked", async () => {
    const waiting = harness.running(as, { environment: noApiKey });
    await until(() => bearers.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await harness.decide("revoke");
    const ran = await waiting.ended;
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("unauthenticated");
    expect(ran.stderr).toContain("register");
    expect(bearers).toHaveLength(2);
  });

  it.each(["pending", "rejected", "unknown"])(
    "refuses a key that is %s, changing nothing",
    async (standing) => {
      const key = newAgentKey();
      const file = harness.keepKey(key);
      if (standing !== "unknown") {
        await harness.server.register(key, "builder", "main");
      }
      if (standing === "rejected") {
        await harness.decide("reject", key);
      }
      const registrations = () =>
        harness.server.fixture.db.prepare("SELECT * FROM registrations").all();
      const before = [registrations(), readFileSync(file, "utf8")];
      const ran = await harness.cli(as);
      expect(ran).toMatchObject({ code: 1, stdout: "" });
      expect(ran.stderr).toContain("register");
      expect(ran.stderr).toContain("builder/main");
      expect([registrations(), readFileSync(file, "utf8")]).toEqual(before);
    },
  );

  it.each<[string, () => void]>([
    ["that others can read", () => chmodSync(keyFile, 0o640)],
    ["that holds no key", () => writeFileSync(keyFile, "not a key\n")],
    ["too large for a key", () => appendFileSync(keyFile, "\n".repeat(4096))],
  ])("refuses a key file %s, naming it, and sends nothing", async (_, spoil) => {
    spoil();
    const ran = await harness.cli(as);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain(keyFile);
    expect(bearers).toEqual([]);
  });

  it("refuses a home that is not an absolute path, as the bridge does", async () => {
    for (const HOME of ["", "."]) {
      const ran = await harness.cli(as, { environment: { HOME } });
      expect(ran).toMatchObject({ code: 1, stdout: "" });
      expect(ran.stderr).toContain("HOME");
    }
    expect(bearers).toEqual([]);
  });

  it.each(["builder", "builder/", "builder/main/x", "../main", "Builder/main", ""])(
    "refuses the names %j as a usage error",
    async (names) => {
      const environment = { AGENTION_URL: undefined };
      const ran = await harness.cli(["wait", "--as", names], { environment });
      expect(ran).toMatchObject({ code: 2, stdout: "" });
      expect(bearers).toEqual([]);
    },
  );

  it("is wait's alone", async () => {
    for (const args of [["threads"], ["ack", "1:1"], ["api", "GET", "/threads"]]) {
      expect(await harness.cli([...args, "--as", "builder/main"])).toMatchObject({ code: 2 });
    }
    expect(bearers).toEqual([]);
  });
});

describe("the two kinds of credential", () => {
  const isApiKey = (bearer: string) => bearer === `Bearer ${harness.secret}`;

  it("never fall back from a session to an API key, whatever its variables hold", async () => {
    await harness.ok([...as, "--timeout", "0"]);
    expect(bearers.map(isApiKey)).toEqual([false]);
    // Variables that would each fail a run with an API key.
    const spoiled = { AGENTION_API_KEY: "not a key", AGENTION_API_KEY_FILE: "/nowhere" };
    await harness.ok([...as, "--timeout", "0"], { environment: spoiled });
    bearers = [];
    rmSync(keyFile);
    const ran = await harness.cli(as);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain(keyFile);
    expect(ran.stderr).toContain("register");
    expect(bearers).toEqual([]);
    expect(existsSync(keyFile)).toBe(false);
  });

  it("never fall back from an API key to a session", async () => {
    const session = { AGENTION_AGENT: "builder", AGENTION_SESSION: "main" };
    const without = await harness.cli(["wait"], { environment: { ...noApiKey, ...session } });
    expect(without).toMatchObject({ code: 1, stdout: "" });
    expect(bearers).toEqual([]);
    await harness.ok(["wait", "--timeout", "0"], { environment: session });
    await harness.revokeKey();
    expect(await harness.cli(["wait"], { environment: session })).toMatchObject({ code: 1 });
    expect(bearers.map(isApiKey)).toEqual([true, true]);
  });
});

describe("the command a wait ends with", () => {
  const npx = { npm_lifecycle_event: "npx", npm_lifecycle_script: "'agention-cli'" };
  const pinned = `npx -y @wayfarerlabs/agention-cli@${packageJson.version}`;

  it.each<[string, NodeJS.ProcessEnv, string]>([
    ["npx", npx, pinned],
    [
      "its own name, below another program npx runs",
      { ...npx, npm_lifecycle_script: "'claude'" },
      "agention-cli",
    ],
  ])("starts the client as %s started it", async (_, environment, start) => {
    const thread = await asked();
    const { stdout } = await harness.cli(as, { environment });
    expect(stdout.trimEnd().split("\n").at(-1)?.trim()).toBe(
      `${start} wait --as builder/main --ack ${thread}:2`,
    );
  });
});
