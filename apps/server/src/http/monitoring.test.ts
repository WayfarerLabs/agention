import {
  type ErrorBody,
  formatTimestamp,
  type SessionsPage,
  type ThreadPage,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectedFor } from "../store/presence.ts";
import { hour } from "../store/test-fixture.ts";
import {
  type AgentKey,
  codeOf,
  Harness,
  newAgentKey,
  newThread,
  type Response,
} from "./test-harness.ts";

let harness: Harness;
let approved: AgentKey;
// The number of the latest report a test sent, which each report counts up
// from unless the test numbers it.
let sent: number;

beforeEach(async () => {
  harness = new Harness();
  approved = await harness.approvedAgent("builder", "main");
  sent = 0;
});

afterEach(() => {
  harness.close();
});

const first = "bridge-first-0000";
const second = "bridge-second-000";

const poll = (bridge: string, query = "wait=0", signal?: AbortSignal) =>
  harness.signed(
    approved,
    "GET",
    `/s/builder/main/monitor?bridge=${bridge}&${query}`,
    undefined,
    signal === undefined ? {} : { signal },
  );

const report = (bridge: string, body: unknown, seq: number | string = ++sent) =>
  harness.signed(approved, "POST", `/s/builder/main/monitor?bridge=${bridge}&seq=${seq}`, body);

const list = () => harness.signed(approved, "GET", "/s/builder/main/threads");

// What the session's row holds of its presence.
const stamps = () =>
  harness.fixture.db
    .prepare(
      `SELECT s.last_seen_at, s.background_at
       FROM sessions s JOIN agents a ON a.id = s.agent_id
       WHERE a.name = 'builder' AND s.name = 'main'`,
    )
    .get() as { last_seen_at: number | null; background_at: number | null };

// The session's presence as the operator's sessions view shows it.
async function presence() {
  const page = (await harness.web("GET", "/sessions")).body as SessionsPage;
  return page.agents[0]?.sessions[0]?.presence;
}

const since = formatTimestamp(Date.UTC(2026, 9, 27, 11, 58));
const atPrompt = {
  monitored: true,
  profile: "codex",
  condition: "at_prompt",
  since,
  stopped_by: { reason: "usage_limit", resets_at: formatTimestamp(Date.UTC(2026, 9, 27, 15)) },
};

describe("check-ins and background requests", () => {
  it("stamp the background time on every background request, and never a check-in", async () => {
    expect((await poll(first)).body).toEqual({ replaced: false });
    expect(stamps()).toEqual({ last_seen_at: null, background_at: harness.fixture.now });
    harness.fixture.advance(1_000);
    expect((await report(first, atPrompt)).body).toEqual({ replaced: false });
    expect(stamps()).toMatchObject({ last_seen_at: null, background_at: harness.fixture.now });
    harness.fixture.advance(1_000);
    expect(codeOf(await report(first, { monitored: true }))).toBe("invalid_input");
    expect(stamps()).toMatchObject({ last_seen_at: null, background_at: harness.fixture.now });
  });

  it("stamp every other call a check-in", async () => {
    await list();
    expect(stamps()).toEqual({ last_seen_at: harness.fixture.now, background_at: null });
  });

  it("stamp a registration's background read connected, and any other a check-in", async () => {
    const register = (body: object) => harness.signed(approved, "POST", "/registrations", body);
    const read = await register({ agent: "builder", session: "main", background: true });
    expect(read.body).toMatchObject({ status: "approved" });
    expect(read.body).not.toHaveProperty("connected");
    expect(stamps()).toEqual({ last_seen_at: null, background_at: harness.fixture.now });
    harness.fixture.advance(hour);
    await register({ agent: "builder", session: "main", background: false });
    expect(stamps()).toEqual({
      last_seen_at: harness.fixture.now,
      background_at: harness.fixture.now - hour,
    });
  });

  it("register nothing for a background read of a key no registration has", async () => {
    const unknown = newAgentKey();
    const names = { agent: "builder", session: "other" };
    const count = () =>
      (harness.fixture.db.prepare("SELECT count(*) AS n FROM registrations").get() as { n: number })
        .n;
    const before = count();
    const read = await harness.signed(unknown, "POST", "/registrations", {
      ...names,
      background: true,
    });
    expect(read.status).toBe(404);
    expect(codeOf(read)).toBe("not_found");
    expect(count()).toBe(before);
    // The agent's own register submits it, as ever.
    const submitted = await harness.signed(unknown, "POST", "/registrations", names);
    expect(submitted.body).toMatchObject({ status: "pending" });
    expect(count()).toBe(before + 1);
  });
});

describe("what marks no presence, or only a check-in", () => {
  // Whether any session's row holds a stamp of either kind.
  const stamped = () =>
    harness.fixture.db
      .prepare(
        "SELECT count(*) AS n FROM sessions WHERE last_seen_at IS NOT NULL OR background_at IS NOT NULL",
      )
      .get() as { n: number };
  const backgroundRead = (key: AgentKey, session = "main") =>
    harness.signed(key, "POST", "/registrations", { agent: "builder", session, background: true });

  it("is a registration's background read by a key that is pending, expired or revoked", async () => {
    const pending = newAgentKey();
    await harness.register(pending, "builder", "other");
    expect((await backgroundRead(pending, "other")).body).toMatchObject({ status: "pending" });
    harness.fixture.advance(hour + 1);
    expect((await backgroundRead(pending, "other")).body).toMatchObject({ status: "expired" });
    await harness.web("POST", `/registrations/${harness.registrationId(approved)}/revoke`);
    expect((await backgroundRead(approved)).body).toMatchObject({ status: "revoked" });
    expect(stamped().n).toBe(0);
  });

  it("is an API key's or the browser's call to the monitor, which each is refused", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const path = `/s/builder/main/monitor?bridge=${first}&seq=1`;
    const refusals = [
      await harness.operator(secret, "GET", `/s/builder/main/monitor?bridge=${first}&wait=0`),
      await harness.operator(secret, "POST", path, atPrompt),
      await harness.web("GET", `/s/builder/main/monitor?bridge=${first}&wait=0`),
      await harness.web("POST", path, atPrompt),
    ];
    expect(refusals.map((each) => each.status)).toEqual([404, 404, 404, 404]);
    expect(refusals.map(codeOf)).toEqual(["not_found", "not_found", "not_found", "not_found"]);
    expect(stamps()).toEqual({ last_seen_at: null, background_at: null });
  });

  it("is a check-in alone for a call that is not a background request, whatever it says", async () => {
    const answer = await harness.signed(
      approved,
      "POST",
      "/s/builder/main/status?background=true",
      { state: "working", background: true },
      { headers: { background: "true" } },
    );
    expect(answer.status).toBe(200);
    expect(stamps()).toEqual({ last_seen_at: harness.fixture.now, background_at: null });
  });

  it("never reaches another session's presence through its monitor's path", async () => {
    const other = await harness.approvedAgent("builder", "other");
    const refused = await harness.signed(
      other,
      "GET",
      `/s/builder/main/monitor?bridge=${first}&wait=0`,
    );
    expect(codeOf(refused)).toBe("not_found");
    expect(
      codeOf(
        await harness.signed(
          other,
          "POST",
          `/s/builder/main/monitor?bridge=${first}&seq=1`,
          atPrompt,
        ),
      ),
    ).toBe("not_found");
    expect(stamps()).toEqual({ last_seen_at: null, background_at: null });
    expect(harness.fixture.db.prepare("SELECT count(*) AS n FROM monitor_reports").get()).toEqual({
      n: 0,
    });
  });
});

describe("one bridge acting for a session", () => {
  // polling waits until the session's one poll is waiting.
  async function polling(): Promise<void> {
    const { session_id: sessionId } = harness.fixture.db
      .prepare("SELECT session_id FROM registrations WHERE public_key = ?")
      .get(approved.publicKey) as { session_id: number };
    const { notifier } = harness.fixture.store;
    for (let i = 0; i < 100 && notifier.waiting(sessionId) === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(notifier.waiting(sessionId)).toBe(1);
  }

  it("ends the open poll of the bridge another claims the session from, and refuses its reports", async () => {
    const pending = poll(first, "wait=25");
    await polling();
    const controller = new AbortController();
    const taking = poll(second, "claim=true&wait=25", controller.signal);
    expect((await pending).body).toEqual({ replaced: true });
    expect((await report(first, atPrompt)).body).toEqual({ replaced: true });
    expect((await poll(first)).body).toEqual({ replaced: true });
    expect((await report(second, atPrompt)).body).toEqual({ replaced: false });
    controller.abort();
    expect((await taking).body).toEqual({ replaced: false });
    // A replaced bridge acts again once it claims the session, which deletes
    // the report of the bridge it took the session from.
    expect((await poll(first, "claim=true&wait=0")).body).toEqual({ replaced: false });
    expect((await report(second, { monitored: false })).body).toEqual({ replaced: true });
    expect(await presence()).not.toHaveProperty("monitor");
    expect((await report(first, atPrompt)).body).toEqual({ replaced: false });
    expect((await presence())?.monitor).toEqual(atPrompt);
  });
});

describe("what the operator sees", () => {
  it("is connection, last check-in and the latest report, on the general API's session read", async () => {
    await list();
    await poll(first);
    await report(first, atPrompt);
    const { secret } = await harness.createKey(["sessions:read"]);
    const page = (await harness.operator(secret, "GET", "/sessions")).body as SessionsPage;
    expect(page.agents[0]?.sessions[0]?.presence).toEqual({
      last_seen_at: formatTimestamp(harness.fixture.now),
      quiet: false,
      connected: true,
      monitor: atPrompt,
    });
    harness.fixture.advance(connectedFor + 1);
    expect(await presence()).toEqual({
      last_seen_at: formatTimestamp(harness.fixture.now - connectedFor - 1),
      quiet: false,
      connected: false,
    });
  });

  it("never reaches the agent", async () => {
    await harness.signed(approved, "POST", "/s/builder/main/threads", newThread("r-1"));
    await poll(first);
    await report(first, atPrompt);
    const answers: Response[] = [
      await list(),
      await harness.signed(approved, "GET", `/t/${harness.threadId("builder", "main", 1)}`),
      await harness.signed(approved, "GET", "/s/builder/main/wait?wait=0"),
      await harness.signed(approved, "POST", "/registrations", {
        agent: "builder",
        session: "main",
      }),
      await poll(first),
      await report(first, atPrompt),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      const text = JSON.stringify(answer.body);
      for (const field of ["presence", "connected", "monitor", "condition", "last_seen_at"]) {
        expect(text).not.toContain(`"${field}"`);
      }
    }
  });
});

describe("stranded", () => {
  async function writtenTo(): Promise<void> {
    await harness.signed(approved, "POST", "/s/builder/main/threads", newThread("r-1"));
    await harness.web("POST", `/t/${harness.threadId("builder", "main", 1)}/messages`, {
      request_id: "o-1",
      seen_through: 1,
      text: "Over to you.",
    });
  }

  const thread = async () => ((await harness.web("GET", "/threads")).body as ThreadPage).threads[0];

  it("holds the operator's message once the session's bridge is not connected", async () => {
    await writtenTo();
    await poll(first);
    expect(await thread()).toMatchObject({ stranded: false, presence: { connected: true } });
    harness.fixture.advance(connectedFor + 1);
    expect(await thread()).toMatchObject({
      stranded: true,
      presence: { quiet: false, connected: false },
    });
  });
});

describe("the report", () => {
  it.each([
    ["free text", { monitored: true, profile: "codex", condition: "Do you trust this?", since }],
    [
      "a profile that is no name",
      { monitored: true, profile: "Do it?", condition: "waiting", since },
    ],
    [
      "a stop beside running",
      {
        monitored: true,
        profile: "codex",
        condition: "running",
        since,
        stopped_by: { reason: "error" },
      },
    ],
  ])("refuses %s, keeping the report before it", async (_, body) => {
    await poll(first);
    await report(first, atPrompt);
    const refused = await report(first, body);
    expect(codeOf(refused)).toBe("invalid_input");
    expect((refused.body as ErrorBody).error.field).toBeDefined();
    expect((await presence())?.monitor).toEqual(atPrompt);
  });

  it("refuses a bridge id it cannot read", async () => {
    expect(codeOf(await poll("short"))).toBe("invalid_input");
    expect(codeOf(await report("has spaces in it!", atPrompt))).toBe("invalid_input");
  });

  it("refuses a report without a whole number, and ignores one older than the latest", async () => {
    await poll(first);
    for (const seq of ["", "0", "1.5", "x"]) {
      expect(codeOf(await report(first, atPrompt, seq))).toBe("invalid_input");
    }
    const waiting = { monitored: true, profile: "codex", condition: "waiting", since };
    expect((await report(first, waiting, 2)).body).toEqual({ replaced: false });
    expect((await report(first, atPrompt, 1)).body).toEqual({ replaced: false });
    expect((await presence())?.monitor).toEqual(waiting);
  });
});
