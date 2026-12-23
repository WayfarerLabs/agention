import type { DeliveriesResult } from "@wayfarerlabs/agention-api";
import { type AgentKey, newAgentKey } from "@wayfarerlabs/agention/src/http/test-harness.ts";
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
// Which request the server fails, counting from 1, if any.
let failing: number | undefined;

beforeEach(async () => {
  harness = await new CliHarness().begin();
  keyFile = harness.keepKey();
  bearers = [];
  failing = undefined;
  harness.beforeRequest = (request) => {
    bearers.push(request.headers.get("authorization") ?? "");
    return bearers.length === failing ? new Response("", { status: 503 }) : undefined;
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

describe("wait --as --approval", () => {
  const forApproval = [...as, "--approval"];
  let key: AgentKey;

  beforeEach(async () => {
    key = newAgentKey();
    harness.keepKey(key);
    await harness.server.register(key, "builder", "main");
  });

  const approve = (session = "main") =>
    harness.server.approveKey(key.publicKey, { agent: "builder", session });

  // refusedOnce starts a wait, which the server has refused once.
  async function refusedOnce(...args: string[]) {
    const waiting = harness.running([...forApproval, ...args], { environment: noApiKey });
    await until(() => waiting.stderr !== "");
    expect(bearers).toHaveLength(1);
    return waiting;
  }

  it("ends once the operator approves the session, under whatever name", async () => {
    const waiting = await refusedOnce();
    await approve("fresh");
    const ran = await waiting.ended;
    expect(ran.code).toBe(0);
    expect(bearers).toHaveLength(2);
  }, 15_000);

  it("goes on when the server fails a request in between", async () => {
    failing = 2;
    const waiting = await refusedOnce();
    await approve();
    expect((await waiting.ended).code).toBe(0);
    expect(bearers).toHaveLength(3);
  }, 15_000);

  it("ends at once for a session approved before it began, though nothing waits", async () => {
    await approve();
    const ran = await harness.cli(forApproval, { environment: noApiKey });
    expect(ran).toMatchObject({ code: 0, stderr: "" });
    expect(bearers).toHaveLength(1);
  });

  it("fails once the operator rejects the session", async () => {
    const waiting = await refusedOnce();
    await harness.decide("reject", key);
    expect(await waiting.ended).toMatchObject({ code: 1, stdout: "" });
    expect(bearers).toHaveLength(2);
  }, 15_000);

  it("fails once the registration expires", async () => {
    const waiting = await refusedOnce();
    // The client signs with the real clock, so the expiry moves instead.
    harness.server.fixture.db
      .prepare("UPDATE registrations SET expires_at = 1 WHERE status = 'pending'")
      .run();
    const ran = await waiting.ended;
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("unauthenticated");
  }, 15_000);

  it("succeeds when its time runs out before the operator decides, without an approval", async () => {
    const ran = await (await refusedOnce("--timeout", "1")).ended;
    expect(ran.code).toBe(0);
    expect(bearers).toHaveLength(2);
  });

  it("takes only --as and --timeout beside it", async () => {
    for (const args of [
      ["wait", "--approval"],
      [...forApproval, "--ack", "1:1"],
      [...forApproval, "--thread", "1"],
      [...forApproval, "--json"],
    ]) {
      expect(await harness.cli(args)).toMatchObject({ code: 2 });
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
