import { readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  generalApiAddedIn,
  maxLinks,
  maxUrlLength,
  type SessionsPage,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { maxResultBytes } from "./fit.ts";
import { agent, BridgeHarness, session, type TestBridge } from "./test-harness.ts";

// The agent compatibility suite, which CONTRIBUTING.md "The agent API"
// describes: each released bridge that scripts/check-agent-compatibility.sh
// installs, under its version in AGENTION_RELEASED_BRIDGES, against the
// server at HEAD, decided by where its first request goes. A release calling
// the agent API, which the server no longer serves, is refused with the
// answer to update the plugin, recording nothing while its key is unknown
// and only its version once its key is approved; a release calling the
// general API works through every tool. The server starts with another
// session's threads, so a thread's number differs from its number within the
// session.

// The header in which a release calling the agent API states its version.
const agentApiHeader = "Agention-Agent-API";

// isAgentApiPath says whether a path is the agent API's.
const isAgentApiPath = (pathname: string) => /^\/api\/agent(?:\/|$)/.test(pathname);

const releases = process.env.AGENTION_RELEASED_BRIDGES;
if (releases === undefined || releases === "") {
  throw new Error(
    "AGENTION_RELEASED_BRIDGES must name the directory of installed bridge releases; " +
      "scripts/check-agent-compatibility.sh sets it",
  );
}
const versions = readdirSync(releases).sort((a, b) =>
  a.localeCompare(b, undefined, { numeric: true }),
);
if (versions.length === 0) {
  throw new Error(`${releases} holds no installed bridge release`);
}

// A time to answer by, well ahead, so no ask is overdue as the suite runs.
const answerBy = "2099-01-01T00:00:00Z";

const ask = {
  question: "Ship the release today?",
  suggestions: [
    { label: "Ship it", description: "Tag and publish now." },
    { label: "Wait", description: "Hold for the docs." },
  ],
  multiple: true,
  impact: "blocking",
  priority: "high",
  effort: "quick",
  answer_by: answerBy,
  fallback: "Ship tomorrow morning.",
};

describe.each(versions)("the bridge released as %s", (version) => {
  let harness: BridgeHarness;
  let bridge: TestBridge;

  beforeEach(async () => {
    harness = await new BridgeHarness().start();
    const entry = realpathSync(
      path.join(releases, version, "node_modules", ".bin", "agention-mcp"),
    );
    ({ bridge } = await harness.process({ entry }));
  });

  afterEach(async () => {
    await harness.close();
  });

  it(
    "works through every tool against this server, or is refused calling the agent API",
    { timeout: 60_000 },
    async () => {
      expect(bridge.client.getServerVersion()?.version).toBe(version);

      // Where the release sends its first request, which decides what the
      // server lets it do.
      const paths: string[] = [];
      harness.beforeRequest = (request) => {
        paths.push(new URL(request.url).pathname);
      };
      const before = recorded(harness);
      const registered = await bridge.call("register");
      expect(paths.length).toBeGreaterThan(0);
      if (isAgentApiPath(paths[0] ?? "")) {
        const listed = await bridge.call("thread_list");
        // A release relays the refusal as the server's only when the version
        // the server states is not below its own; otherwise it answers in
        // its own words, with no code.
        for (const refused of [registered, listed]) {
          expect(refused.isError).toBe(true);
          expect((refused.json as { error?: { code: string } }).error?.code).toBe(
            "unsupported_version",
          );
        }
        expect(paths.every(isAgentApiPath)).toBe(true);
        expect([recorded(harness), stated(harness)]).toEqual([before, undefined]);
        await recordsItsVersion(harness, bridge);
        return;
      }
      harness.beforeRequest = undefined;
      await driveEveryTool(harness, bridge, registered.json);
    },
  );
});

// recorded reads what a call could record but a version: its registrations,
// its audit events, failures included, and its sessions seen.
function recorded(harness: BridgeHarness): unknown {
  const { db } = harness.server.fixture;
  return {
    registrations: db.prepare("SELECT * FROM registrations").all(),
    audit: db.prepare("SELECT count(*) AS n FROM audit_events").get(),
    seen: db.prepare("SELECT last_seen_at FROM sessions").all(),
  };
}

// stated reads the API version the release's session's bridge last stated,
// undefined while the session does not exist.
function stated(harness: BridgeHarness): number | null | undefined {
  const row = harness.server.fixture.db
    .prepare(
      `SELECT s.api_version FROM sessions s JOIN agents a ON a.id = s.agent_id
       WHERE a.name = ? AND s.name = ?`,
    )
    .get(agent, session) as { api_version: number | null } | undefined;
  return row?.api_version;
}

// recordsItsVersion approves the key a release calling the agent API made, as
// the operator would once a current bridge registered it, and checks that the
// release's next call, refused as before, records on its session the agent
// API version it states, none reading as 1, and nothing else, so the sessions
// view marks its bridge too old.
async function recordsItsVersion(harness: BridgeHarness, bridge: TestBridge): Promise<void> {
  const { api, credential } = harness.asAgent();
  await api.request(credential, {
    method: "POST",
    path: "/registrations",
    body: { agent, session },
  });
  await harness.approve(harness.keyOnDisk());
  const approved = recorded(harness);
  const sent: string[] = [];
  harness.beforeRequest = (request) => {
    sent.push(request.headers.get(agentApiHeader) ?? "1");
  };
  const refused = await bridge.call("thread_list");
  harness.beforeRequest = undefined;
  expect(refused.isError).toBe(true);
  expect(new Set(sent).size).toBe(1);
  expect(recorded(harness)).toEqual(approved);
  expect(stated(harness)).toBe(Number(sent[0]));
  const page = (await harness.server.web("GET", "/sessions")).body as SessionsPage;
  const shown = page.agents
    .find((each) => each.agent === agent)
    ?.sessions.find((each) => each.session === session);
  expect(shown?.bridge_version).toBe("too_old");
}

// driveEveryTool works a release that the server serves through every tool
// it has, with the fields it sends.
async function driveEveryTool(
  harness: BridgeHarness,
  bridge: TestBridge,
  registered: unknown,
): Promise<void> {
  const { tools } = await bridge.client.listTools();
  const called = new Set<string>(["register"]);
  // call calls a tool that must succeed.
  const call = (tool: string, args: Record<string, unknown> = {}) => {
    called.add(tool);
    return bridge.ok(tool, args);
  };
  // numbers reads the session's threads a list holds by their numbers within
  // the session.
  const numbers = async (args: Record<string, unknown>) =>
    ((await call("thread_list", args)).threads as { id: number }[])
      .map((thread) => harness.server.fixture.numberOf(thread.id))
      .sort((a, b) => a - b);
  // The session's thread, by its number within the session, as its id.
  const id = (number: number) => harness.threadId(agent, session, number);
  // The session's status, as the operator's sessions view shows it.
  const status = async () =>
    (
      (await harness.server.web("GET", "/sessions")).body as {
        agents: { agent: string; sessions: { status: unknown }[] }[];
      }
    ).agents.find((each) => each.agent === agent)?.sessions[0]?.status;

  // Registration, before and after the operator approves.
  expect(registered).toMatchObject({ status: "pending" });
  await harness.approve(harness.keyOnDisk());
  expect(await call("register")).toMatchObject({ status: "approved", agent, session });
  expect(
    await call("session_update", { state: "working", title: "The release", goal: "Ship" }),
  ).toEqual({ state: "working", title: "The release", goal: "Ship" });

  // A thread whose first message carries every part, and the operator's
  // answer, which a wait reports and the thread reads back.
  const created = await call("thread_create", {
    request_id: "compat-1",
    title: "Release notes",
    topic: "release",
    text: "The release is ready.",
    detail: "## Changes\n\n- Session status.",
    references: [{ label: "Pull request", url: "https://example.com/pull/1" }],
    asks: [ask, { question: "Update the docs first?", suggestions: [] }],
  });
  expect(created).toEqual({ thread_id: id(1), seq: 1 });
  expect(id(1)).not.toBe(1);
  await harness.operatorWrites(1, {
    text: "Go ahead.",
    answers: [{ ask: 1, picks: [0], text: "Before noon." }],
  });
  const woken = await call("message_wait", { wait_seconds: 5 });
  expect(woken.threads).toMatchObject([{ id: id(1), unread: 1 }]);
  const read = await call("thread_get", { thread_id: id(1), after: 0, limit: 10 });
  expect(read).toMatchObject({
    thread: { id: id(1), topic: "release", open_asks: { asks: [{ number: 2, seq: 1 }] } },
    messages: [
      {
        seq: 1,
        asks: [
          { number: 1, open: false },
          { number: 2, open: true },
        ],
      },
      {
        seq: 2,
        author: { kind: "person" },
        answers: [{ ask: 1, picks: [0], labels: ["Ship it"], text: "Before noon." }],
      },
    ],
  });
  expect(await call("thread_read", { thread_id: id(1), through: 2 })).toMatchObject({
    participants: [
      { role: "requester", read_through: 2 },
      { role: "audience", read_through: 2 },
    ],
  });

  // A withdrawal, a replacement that withdraws again, and a stale write,
  // which lists what its writer missed.
  const withdrawal = { ask: 2, reason: "The docs can follow." };
  expect(
    await call("message_send", {
      thread_id: id(1),
      request_id: "compat-2",
      seen_through: 2,
      text: "Shipping now.",
      withdrawals: [withdrawal],
    }),
  ).toEqual({ thread_id: id(1), seq: 3 });
  expect(
    await call("message_send", {
      thread_id: id(1),
      request_id: "compat-3",
      seen_through: 3,
      text: "Shipping before noon.",
      withdrawals: [withdrawal],
      replaces: 3,
    }),
  ).toEqual({ thread_id: id(1), seq: 4 });
  expect(
    await bridge.error("message_send", {
      thread_id: id(1),
      request_id: "compat-4",
      seen_through: 2,
      text: "Late.",
    }),
  ).toMatchObject({ code: "stale", missed: [{ seq: 3 }, { seq: 4 }] });

  // A later message carrying the other parts: a new ask, a new topic, its
  // detail and references, which the thread reads back.
  const later = {
    text: "One more before the tag.",
    detail: "## Left\n\n- The announcement.",
    references: [{ label: "Announcement draft", identifier: "DOC-7" }],
  };
  expect(
    await call("message_send", {
      thread_id: id(1),
      request_id: "compat-5",
      seen_through: 4,
      ...later,
      topic: "shipping",
      asks: [{ question: "Announce it today?", suggestions: [{ label: "Yes" }, { label: "No" }] }],
    }),
  ).toEqual({ thread_id: id(1), seq: 5 });
  // Before version 14 of the general API, each message a release sends reads
  // the thread through itself. From then on one reads only the asks it
  // answers, so the mark stays where thread_read left it.
  const readThrough = (stated(harness) ?? 0) < 14 ? 5 : 2;
  expect(await call("thread_get", { thread_id: id(1), after: 4 })).toMatchObject({
    thread: { topic: "shipping", open_asks: { asks: [{ number: 3, seq: 5 }] } },
    messages: [{ seq: 5, ...later, topic: "shipping", asks: [{ number: 3, open: true }] }],
    participants: [
      { role: "requester", read_through: readThrough },
      { role: "audience", read_through: 2 },
    ],
  });

  // A second thread, referencing the first, and the list's filters.
  const docs = await call("thread_create", {
    request_id: "compat-6",
    title: "Docs to write",
    topic: "docs",
    references: [{ label: "Release notes", thread_id: id(1) }],
  });
  expect(docs).toEqual({ thread_id: id(2), seq: 1 });
  expect(await call("thread_get", { thread_id: id(2) })).toMatchObject({
    messages: [{ seq: 1, references: [{ label: "Release notes", thread_id: id(1) }] }],
  });
  await harness.operatorWrites(2, { text: "Noted." });
  expect(await numbers({})).toEqual([1, 2]);
  expect(await numbers({ status: "open" })).toEqual([1]);
  expect(await numbers({ status: "none" })).toEqual([2]);
  expect(await numbers({ search: "docs" })).toEqual([2]);
  expect(await numbers({ topic: "shipping" })).toEqual([1]);
  expect(await numbers({ unread: true })).toEqual([2]);
  const page = await call("thread_list", { limit: 1 });
  expect(page.threads).toHaveLength(1);
  expect(await numbers({ cursor: page.next, limit: 1 })).toHaveLength(1);

  // Archiving, and a wait for nothing newer than the last one saw.
  expect(await call("thread_archive", { thread_id: id(1), through: 5 })).toEqual({
    marks: { read_through: readThrough, archived_through: 5 },
  });
  expect(await numbers({})).toEqual([2]);
  expect(await numbers({ include_archived: true })).toEqual([1, 2]);
  await call("thread_read", { thread_id: id(2), through: 2 });
  const caughtUp = await call("message_wait", { wait_seconds: 0 });
  expect(await call("message_wait", { since: caughtUp.since, wait_seconds: 1 })).toMatchObject({
    threads: [],
  });

  // Files. The operator's message carrying one wakes a wait, with its
  // attachments and the thread's file totals, and file_get fetches it.
  expect(
    await call("thread_create", {
      request_id: "compat-7",
      title: "Screenshots",
      text: "Send me the screenshot.",
    }),
  ).toEqual({ thread_id: id(3), seq: 1 });
  const screenshot = Buffer.from("not really a PNG");
  const shot = await harness.operatorUploads(screenshot, {
    name: "screen.png",
    type: "image/png",
  });
  await harness.operatorWrites(3, {
    text: "Here it is.",
    attachments: [{ upload: shot.upload }],
  });
  expect(
    (await call("message_wait", { since: caughtUp.since, wait_seconds: 5 })).threads,
  ).toMatchObject([{ id: id(3), unread: 1 }]);
  const carried = { name: "screen.png", file: shot.upload, size: screenshot.length };
  expect(await call("thread_get", { thread_id: id(3), after: 1 })).toMatchObject({
    files: { count: 1, bytes: screenshot.length },
    messages: [{ seq: 2, attachments: [{ ...carried, type: "image/png" }] }],
  });
  expect(await call("file_get", { thread_id: id(3), seq: 2, name: "screen.png" })).toMatchObject({
    name: carried.name,
    size: carried.size,
  });

  // A message of the agent's own carrying a file, uploaded through the bridge,
  // which the bridge then replaces without keeping it: the file stays with
  // the message it replaced, and leaves the thread's totals, which count
  // the files of live messages only.
  const report = path.join(harness.home, "report.txt");
  writeFileSync(report, "The report.\n");
  const { upload } = (await call("file_upload", { path: report })) as { upload: string };
  expect(
    await call("message_send", {
      thread_id: id(3),
      request_id: "compat-8",
      seen_through: 2,
      text: "The report.",
      attachments: [{ upload }],
    }),
  ).toEqual({ thread_id: id(3), seq: 3 });
  expect(
    await call("message_send", {
      thread_id: id(3),
      request_id: "compat-9",
      seen_through: 3,
      text: "The report, revised.",
      replaces: 3,
    }),
  ).toEqual({ thread_id: id(3), seq: 4 });
  const replaced = await call("thread_get", { thread_id: id(3), after: 2 });
  expect(replaced).toMatchObject({
    files: { count: 1, bytes: screenshot.length },
    messages: [
      { seq: 3, live: false, replaced_by: 4, attachments: [{ name: "report.txt", file: upload }] },
      { seq: 4, live: true },
    ],
  });
  expect((replaced.messages as object[])[1]).not.toHaveProperty("attachments");

  // A status reported beside a write.
  expect(
    await call("thread_create", {
      request_id: "compat-11",
      title: "Waiting",
      text: "Over to you.",
      state: "idle",
      note: "Asked.",
    }),
  ).toEqual({ thread_id: id(4), seq: 1 });
  expect(await status()).toMatchObject({ state: "idle", note: "Asked." });
  expect(
    await call("message_send", {
      thread_id: id(4),
      request_id: "compat-12",
      seen_through: 1,
      text: "Back on it.",
      state: "working",
      note: "Resumed.",
    }),
  ).toEqual({ thread_id: id(4), seq: 2 });
  expect(await status()).toMatchObject({ state: "working", note: "Resumed." });

  // The operator's message naming as many pull requests and branches as it
  // may, each with the longest URL, more than the answer cap on its own,
  // which the release reads within the cap.
  const url = (path: string) => `https://example.com/${path}/`.padEnd(maxUrlLength, "x");
  const named = await harness.operatorWrites(2, {
    text: "These.",
    pull_requests: Array.from({ length: maxLinks }, (_, i) => ({
      repo: "acme/website",
      number: i + 1,
      url: url(`pull/${i + 1}`),
    })),
    branches: Array.from({ length: maxLinks }, (_, i) => ({
      repo: "acme/website",
      branch: `fix/${i + 1}`,
      url: url(`tree/fix/${i + 1}`),
    })),
  });
  const linked = await bridge.call("thread_get", { thread_id: id(2), after: named - 1 });
  expect(linked.isError).toBe(false);
  expect(Buffer.byteLength(linked.text)).toBeLessThanOrEqual(maxResultBytes);
  expect(linked.json).toMatchObject({ messages: [{ seq: named }] });

  // Pull requests and branches: a replacement naming another drops the first
  // from the thread's roll-up, and the list finds the thread only by what its
  // roll-up names.
  const first = { repo: "acme/agention", number: 135, url: "https://example.com/pull/135" };
  const second = { repo: "acme/agention", number: 136 };
  const branch = { repo: "acme/agention", branch: "feat/links" };
  const links = await call("thread_create", {
    request_id: "compat-13",
    title: "Links",
    pull_requests: [first],
  });
  expect(links).toEqual({ thread_id: id(5), seq: 1 });
  expect(
    await call("message_send", {
      thread_id: id(5),
      request_id: "compat-14",
      seen_through: 1,
      pull_requests: [second],
      branches: [branch],
      replaces: 1,
    }),
  ).toEqual({ thread_id: id(5), seq: 2 });
  expect(await call("thread_get", { thread_id: id(5) })).toMatchObject({
    messages: [
      { seq: 1, live: false, pull_requests: [first] },
      { seq: 2, pull_requests: [second], branches: [branch] },
    ],
    pull_requests: { links: [second], truncated: false },
    branches: { links: [branch], truncated: false },
  });
  expect(await numbers({ pull_request: "Acme/Agention#136" })).toEqual([5]);
  expect(await numbers({ pull_request: "acme/agention#135" })).toEqual([]);
  expect(await numbers({ branch: "acme/agention:feat/links" })).toEqual([5]);

  // A thread's summary, which counts the pull requests and branches its
  // live messages name and gives the one while there is only one, and names
  // who settled the thread while it is Settled, as a thread read, a list,
  // and a wait carry it, with the settling message.
  const before = await call("message_wait", { wait_seconds: 0 });
  const only = { repo: "acme/website", number: 7, url: url("pull/7") };
  const seq = await harness.operatorWrites(3, {
    text: "This one, and that is all.",
    pull_requests: [only],
    settles: true,
  });
  const ofThree = (threads: unknown) =>
    (threads as Record<string, unknown>[]).filter((thread) => thread.id === id(3));
  const settling = await call("thread_get", { thread_id: id(3), after: seq - 1 });
  const summaries = [
    settling.thread as Record<string, unknown>,
    ...ofThree((await call("thread_list", {})).threads),
    ...ofThree((await call("message_wait", { since: before.since, wait_seconds: 5 })).threads),
  ];
  expect(summaries).toHaveLength(3);
  for (const summary of summaries) {
    expect(summary).toMatchObject({
      id: id(3),
      links: { pull_requests: 1, branches: 0, pull_request: only },
      settled_by: { kind: "person", name: "operator" },
    });
  }
  expect((settling.messages as Record<string, unknown>[])[0]).toMatchObject({
    seq,
    text: "This one, and that is all.",
    settles: true,
  });

  // Settling: the agent settles a thread of its own once it holds no open
  // ask, and the operator's next message ends Settled.
  const latest = (await call("thread_get", { thread_id: id(2) })).thread as { last_seq: number };
  expect(
    await call("message_send", {
      thread_id: id(2),
      request_id: "compat-15",
      seen_through: latest.last_seq,
      text: "The docs are written.",
      settles: true,
    }),
  ).toEqual({ thread_id: id(2), seq: latest.last_seq + 1 });
  expect((await call("thread_get", { thread_id: id(2) })).thread).toMatchObject({
    settled_by: { kind: "session", agent, session },
  });
  await harness.operatorWrites(2, { text: "Thanks." });
  expect((await call("thread_get", { thread_id: id(2) })).thread).not.toHaveProperty("settled_by");

  await askTypes(harness, bridge, call);

  await testMessages(
    harness,
    bridge,
    call,
    tools.some((tool) => tool.name === "message_test"),
  );

  expect(
    await call("session_update", { state: "stopped", outcome: "completed", note: "Shipped." }),
  ).toMatchObject({ state: "stopped", outcome: "completed" });
  expect([...called].sort()).toEqual(tools.map((tool) => tool.name).sort());
}

// askTypes checks ask types, which version 15 of the general API added. A
// release stating it, or a later version, states one, which reads back. One
// stating an earlier version asks for a decision, and is answered with no type:
// on a message's asks, on the ask a thread leads with, or in the messages a
// stale write missed.
async function askTypes(
  harness: BridgeHarness,
  bridge: TestBridge,
  call: (tool: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<void> {
  const typed = (stated(harness) ?? 0) >= generalApiAddedIn.askTypes;
  const created = await call("thread_create", {
    request_id: "compat-16",
    title: "To merge",
    asks: [{ question: "Merge it?", suggestions: [], ...(typed ? { type: "merge" } : {}) }],
  });
  const id = created.thread_id as number;
  await call("message_send", {
    thread_id: id,
    request_id: "compat-17",
    seen_through: 1,
    text: "Its checks passed.",
  });
  const read = (await call("thread_get", { thread_id: id })) as unknown as Asking;
  const listed = (await call("thread_list", { limit: 100 })) as unknown as {
    threads: (Asking["thread"] & { id: number })[];
  };
  const stale = (await bridge.error("message_send", {
    thread_id: id,
    request_id: "compat-18",
    seen_through: 0,
    text: "Late.",
  })) as { code: string; missed: Asking["messages"] };
  expect(stale.code).toBe("stale");
  const answered = [
    read.messages[0]?.asks?.[0],
    read.thread.open_asks.lead,
    listed.threads.find((thread) => thread.id === id)?.open_asks.lead,
    stale.missed[0]?.asks?.[0],
  ];
  for (const ask of answered) {
    expect(ask).toMatchObject({ number: 1, question: "Merge it?" });
    if (typed) {
      expect(ask).toHaveProperty("type", "merge");
    } else {
      expect(ask).not.toHaveProperty("type");
    }
  }
  const shown = (await harness.server.web("GET", `/t/${id}`)).body as Asking;
  expect(shown.messages[0]?.asks?.[0]?.type).toBe(typed ? "merge" : "decision");
}

// What askTypes reads of an answer carrying asks.
interface Asking {
  thread: { open_asks: { lead?: { type?: string } } };
  messages: { asks?: { type?: string }[] }[];
}

// testMessages checks test messages, which version 11 of the general API
// added. A release with message_test schedules one, which reaches it through
// its wait marked as a test. A release from before them, whose session's
// newer bridge schedules one through the API, never sees the test thread:
// not in its wait, its list, or a read of the thread.
async function testMessages(
  harness: BridgeHarness,
  bridge: TestBridge,
  call: (tool: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>,
  hasTool: boolean,
): Promise<void> {
  const caughtUp = await call("message_wait", { wait_seconds: 0 });
  let thread: number;
  if (hasTool) {
    const scheduled = await call("message_test", { delay_seconds: 0, text: "Testing." });
    expect(scheduled).toMatchObject({ thread_id: expect.any(Number) });
    thread = scheduled.thread_id as number;
  } else {
    const { api, credential } = harness.asAgent();
    const scheduled = (await api.request(credential, {
      method: "POST",
      path: `/s/${agent}/${session}/tests`,
      body: { delay_seconds: 0, text: "Testing." },
    })) as { thread_id: number };
    thread = scheduled.thread_id;
  }
  expect(harness.deliverTests()).toBe(1);
  const waited = await call("message_wait", { since: caughtUp.since, wait_seconds: 1 });
  const listed = await call("thread_list", { include_archived: true, limit: 100 });
  const ids = (threads: unknown) => (threads as { id: number }[]).map((each) => each.id);
  if (hasTool) {
    expect(waited.threads).toMatchObject([{ id: thread, test: true, unread: 1 }]);
    expect(ids(listed.threads)).toContain(thread);
    expect(await call("thread_get", { thread_id: thread })).toMatchObject({
      messages: [
        { seq: 1, author: { kind: "test" } },
        { seq: 2, author: { kind: "test" }, text: "Testing." },
      ],
    });
  } else {
    expect(waited.threads).toEqual([]);
    expect(ids(listed.threads)).not.toContain(thread);
    expect(await bridge.error("thread_get", { thread_id: thread })).toMatchObject({
      code: "not_found",
    });
  }
}
