import {
  type DraftKeys,
  type DraftStanding,
  draftBytes,
  type ErrorBody,
  maxDraftBytes,
  maxDraftLookup,
  maxLinks,
  maxListed,
  type NewThreadDraft,
  type NewThreadDraftRead,
  pendingLifetime,
  type ThreadCounts,
  type ThreadDraft,
  type ThreadDraftRead,
  type ThreadGetResult,
  type ThreadList,
  threadFilters,
  type WebWriteResult,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findOperator, sweepFiles } from "../store/index.ts";
import { threadKept } from "../store/thread-filters.ts";
import { draftOperations } from "./draft-operations.ts";
import { uploaded } from "./file-test-support.ts";
import { grantable } from "./general-operations.ts";
import { defaultRates } from "./rates.ts";
import { type AgentKey, codeOf, Harness, newThread } from "./test-harness.ts";

// The operator's drafts, which only a passkey's sign-in reaches: saved whole
// at revisions that never repeat, ended by sending, found by the list's
// filter, and never shown to an agent or a program.

let harness: Harness;
let agent: AgentKey;
let thread: number;
let other: number;

beforeEach(async () => {
  harness = new Harness({ otherThreads: 0 });
  agent = await harness.approvedAgent("builder", "main");
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-1"));
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
  thread = harness.threadId("builder", "main", 1);
  other = harness.threadId("builder", "main", 2);
});

afterEach(() => {
  harness.close();
});

const draftOf = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
  ...fields,
});

const newThreadOf = (fields: Partial<NewThreadDraft> = {}): NewThreadDraft => ({
  title: "",
  text: "",
  detail: "",
  files: [],
  pull_requests: [],
  branches: [],
  ...fields,
});

const save = async (id: number, revision: number, draft: ThreadDraft) =>
  harness.web("POST", `/t/${id}/draft`, { revision, draft });
const saved = async (id: number, revision: number, draft: ThreadDraft) =>
  (await save(id, revision, draft)).body as DraftStanding;
const read = async (id: number, query = "") =>
  (await harness.web("GET", `/t/${id}/draft${query}`)).body as ThreadDraftRead;
const fieldOf = (response: { body: unknown }) => (response.body as ErrorBody).error.field;
const lastSeq = async (id: number) =>
  ((await harness.web("GET", `/t/${id}`)).body as ThreadGetResult).thread.last_seq;

describe("a thread's draft", () => {
  it("round-trips every part", async () => {
    const upload = await uploaded(harness, "web", agent, Buffer.from("notes"));
    const draft = draftOf({
      text: "On it.",
      detail: "Longer **notes**.",
      details_open: true,
      settles: true,
      basis: 1,
      basis_as_of: 4,
      staged: {
        kind: "answers",
        answers: [
          {
            ask: 2,
            seq: 1,
            labels: ["Yes", "No"],
            answer: { picks: [0], other: false, words: "with notes", declined: false },
          },
        ],
        replaces: 1,
        kept: {
          references: [{ label: "CI", url: "https://ci.example/run/1" }],
        },
        loaded: {
          pull_requests: [{ repo: "acme/app", number: 8 }],
          branches: [{ repo: "acme/app", branch: "fix/x" }],
        },
        dropped: [1],
      },
      files: [
        {
          kind: "uploaded",
          upload: upload.upload,
          name: upload.name,
          size: upload.size,
          type: upload.type,
          expires_at: upload.expires_at,
        },
        { kind: "kept", name: "old.txt", size: 3 },
      ],
      pull_requests: [{ repo: "acme/app", number: 8, url: "https://github.com/acme/app/pull/8" }],
      branches: [{ repo: "acme/app", branch: "fix/x" }],
      waiting: [
        { seq: 1, ask: 3, words: "notes for a revised ask" },
        { seq: 1, words: "an edit's text", detail: "and its detail" },
      ],
    });
    expect(await saved(thread, 0, draft)).toEqual({ revision: 1, live: true });
    expect(await read(thread)).toEqual({ revision: 1, live: true, draft });

    const edit = draftOf({ text: "Fixed.", staged: { kind: "edit", replaces: 1, kept: {} } });
    expect(await saved(thread, 1, edit)).toEqual({ revision: 2, live: true });
    expect((await read(thread)).draft).toEqual(edit);
  });

  it("reads a draft saved before pull requests and branches joined drafts, an edit's into its lists", async () => {
    expect((await saved(thread, 0, draftOf({ text: "x" }))).revision).toBe(1);
    // As stored by the drafts' first part released alone, which kept an
    // edit's pull requests and branches whole with its references.
    const store = (content: unknown) =>
      harness.fixture.db
        .prepare("UPDATE drafts SET content = ?, revision = revision + 1 WHERE thread_id = ?")
        .run(JSON.stringify(content), thread);
    const { pull_requests: _, branches: __, ...before } = draftOf({ text: "Kept before links." });
    store(before);
    expect((await read(thread)).draft).toEqual({ ...before, pull_requests: [], branches: [] });
    const pull = { repo: "acme/app", number: 7, url: "https://github.com/acme/app/pull/7" };
    const branch = { repo: "acme/app", branch: "main" };
    const references = [{ label: "CI", url: "https://ci.example/run/1" }];
    const edit = { kind: "edit", replaces: 1 } as const;
    store({
      ...before,
      staged: { ...edit, kept: { references, pull_requests: [pull], branches: [branch] } },
    });
    expect((await read(thread)).draft).toEqual({
      ...before,
      staged: {
        ...edit,
        kept: { references },
        loaded: { pull_requests: [{ repo: "acme/app", number: 7 }], branches: [branch] },
      },
      pull_requests: [pull],
      branches: [branch],
    });
    // Saving such a legacy draft over HTTP migrates it cleanly under strict checking too.
    const savedLegacy = await harness.web("POST", `/t/${thread}/draft`, {
      revision: 3,
      draft: {
        ...before,
        staged: { ...edit, kept: { references, pull_requests: [pull], branches: [branch] } },
      },
    });
    expect(codeOf(savedLegacy)).toBe("ok");
  });

  it("reads a draft saved without waiting words as holding none", async () => {
    const { waiting: _, ...before } = draftOf({ text: "Kept before words could wait." });
    expect((await save(thread, 0, before as ThreadDraft)).status).toBe(200);
    expect((await read(thread)).draft).toEqual({ ...before, waiting: [] });
    // As stored by the release before them.
    harness.fixture.db
      .prepare("UPDATE drafts SET content = ?, revision = revision + 1 WHERE thread_id = ?")
      .run(JSON.stringify(before), thread);
    expect((await read(thread)).draft).toEqual({ ...before, waiting: [] });
  });

  it("stands at revision 0 until written, and leaves out a draft the reader knows", async () => {
    expect(await read(thread)).toEqual({ revision: 0, live: false });
    await saved(thread, 0, draftOf({ text: "x" }));
    expect(await read(thread, "?known=1")).toEqual({ revision: 1, live: true });
    expect((await read(thread, "?known=0")).draft).toEqual(draftOf({ text: "x" }));
  });

  it("refuses a draft over the bound and takes one at it", async () => {
    const empty = draftBytes(draftOf({ text: "" }));
    const at = draftOf({ text: "a".repeat(maxDraftBytes - empty) });
    expect(draftBytes(at)).toBe(maxDraftBytes);
    const over = draftOf({ text: `${at.text}a` });
    const refused = await save(thread, 0, over);
    expect([codeOf(refused), fieldOf(refused)]).toEqual(["invalid_input", "draft"]);
    expect(await read(thread)).toEqual({ revision: 0, live: false });
    expect(await saved(thread, 0, at)).toEqual({ revision: 1, live: true });
  });

  it("refuses a replacement that loaded more pull requests than a message names", async () => {
    const loading = (count: number) =>
      draftOf({
        staged: {
          kind: "edit",
          replaces: 1,
          kept: {},
          loaded: {
            pull_requests: Array.from({ length: count }, (_, index) => ({
              repo: "acme/app",
              number: index + 1,
            })),
            branches: [],
          },
        },
      });
    const refused = await save(thread, 0, loading(maxLinks + 1));
    expect([codeOf(refused), fieldOf(refused)]).toEqual([
      "invalid_input",
      "draft.staged.loaded.pull_requests",
    ]);
    expect(await saved(thread, 0, loading(maxLinks))).toEqual({ revision: 1, live: true });
  });

  it("refuses a draft written as of a message no later than its basis", async () => {
    for (const asOf of [1, 2]) {
      const refused = await save(thread, 0, draftOf({ text: "x", basis: 2, basis_as_of: asOf }));
      expect([codeOf(refused), fieldOf(refused)]).toEqual(["invalid_input", "draft.basis_as_of"]);
    }
  });

  it("refuses a save or a discard at a revision that is not current, changing nothing", async () => {
    await saved(thread, 0, draftOf({ text: "first" }));
    await saved(thread, 1, draftOf({ text: "second" }));
    const refused = await save(thread, 1, draftOf({ text: "stale" }));
    expect([refused.status, codeOf(refused), fieldOf(refused)]).toEqual([
      409,
      "conflict",
      "revision",
    ]);
    const discard = await harness.web("POST", `/t/${thread}/draft/discard`, { revision: 1 });
    expect(codeOf(discard)).toBe("conflict");
    expect(await read(thread)).toEqual({
      revision: 2,
      live: true,
      draft: draftOf({ text: "second" }),
    });
  });

  it("never matches a revision from before a discard and a new draft", async () => {
    await saved(thread, 0, draftOf({ text: "A" }));
    expect((await harness.web("POST", `/t/${thread}/draft/discard`, { revision: 1 })).body).toEqual(
      { revision: 2, live: false },
    );
    expect(await read(thread)).toEqual({ revision: 2, live: false });
    expect(await saved(thread, 2, draftOf({ text: "B" }))).toEqual({ revision: 3, live: true });
    expect(codeOf(await save(thread, 1, draftOf({ text: "old page" })))).toBe("conflict");
    expect((await read(thread)).draft?.text).toBe("B");
  });

  it("ends when saved empty, moving the key on even with no draft live", async () => {
    expect(await saved(thread, 0, draftOf({ text: "  ", details_open: true }))).toEqual({
      revision: 1,
      live: false,
    });
    // A save from before it, at revision 0, is refused.
    expect(fieldOf(await save(thread, 0, draftOf({ text: "Late" })))).toBe("revision");
    expect(await saved(thread, 1, draftOf({ text: "x" }))).toEqual({ revision: 2, live: true });
    expect(await saved(thread, 2, draftOf({ text: "" }))).toEqual({ revision: 3, live: false });
    expect(await read(thread)).toEqual({ revision: 3, live: false });
    expect((await harness.web("GET", "/drafts")).body).toMatchObject({ threads: [] });
  });

  it("moves the key on with every discard, even of a draft never written or already ended", async () => {
    const discard = async (revision: number) =>
      (await harness.web("POST", `/t/${thread}/draft/discard`, { revision })).body;
    expect(await discard(0)).toEqual({ revision: 1, live: false });
    expect(await discard(1)).toEqual({ revision: 2, live: false });
    // A save sent before either discard, at revision 0 or 1, lands after them and is refused.
    expect(fieldOf(await save(thread, 0, draftOf({ text: "Late" })))).toBe("revision");
    expect(fieldOf(await save(thread, 1, draftOf({ text: "Late" })))).toBe("revision");
    expect(await read(thread)).toEqual({ revision: 2, live: false });
  });

  it("is not_found for a thread that does not exist", async () => {
    expect(codeOf(await harness.web("GET", "/t/999/draft"))).toBe("not_found");
    expect(codeOf(await save(999, 0, draftOf({ text: "x" })))).toBe("not_found");
  });

  it("stays when the thread is archived, and lasts past every upload's lifetime", async () => {
    await saved(thread, 0, draftOf({ text: "kept" }));
    await harness.web("POST", `/t/${thread}/archive`, { through: 1 });
    harness.fixture.advance(pendingLifetime * 3);
    await sweepFiles(harness.fixture.store);
    expect((await read(thread)).draft?.text).toBe("kept");
  });
});

describe("a new thread's draft", () => {
  const path = "/s/builder/main/draft";

  it("is one per session, round-trips, and ends when the thread starts from it", async () => {
    const draft = newThreadOf({ title: "Plan", text: "Let's plan.", detail: "More." });
    expect((await harness.web("POST", path, { revision: 0, draft })).body).toEqual({
      revision: 1,
      live: true,
    });
    expect((await harness.web("GET", path)).body).toEqual({ revision: 1, live: true, draft });
    expect(codeOf(await harness.web("GET", "/s/builder/other/draft"))).toBe("not_found");

    const started = await harness.web("POST", "/s/builder/main/threads", {
      request_id: "start-1",
      title: "Plan",
      text: "Let's plan.",
      draft_revision: 1,
    });
    expect((started.body as WebWriteResult).draft).toEqual({ revision: 2, live: false });
    expect((await harness.web("GET", path)).body as NewThreadDraftRead).toEqual({
      revision: 2,
      live: false,
      ended_by: "start-1",
    });
  });

  it("moves on to an ended revision when the thread starts before the first save", async () => {
    const started = await harness.web("POST", "/s/builder/main/threads", {
      request_id: "start-unsaved",
      title: "Plan",
      text: "Let's plan.",
      draft_revision: 0,
    });
    expect((started.body as WebWriteResult).draft).toEqual({ revision: 1, live: false });
    expect((await harness.web("GET", path)).body).toEqual({
      revision: 1,
      live: false,
      ended_by: "start-unsaved",
    });
  });

  it("keeps the start's request id on the draft it ends", async () => {
    await harness.web("POST", "/s/builder/main/threads", {
      request_id: "start-marked",
      title: "Plan",
      text: "Let's plan.",
      draft_revision: 0,
    });
    expect((await harness.web("GET", path)).body).toEqual({
      revision: 1,
      live: false,
      ended_by: "start-marked",
    });
  });

  it("refuses a start whose words a save kept in its place, stating an older revision", async () => {
    await harness.web("POST", path, {
      revision: 0,
      draft: newThreadOf({ title: "Plan" }),
      pending_sends: ["start-late"],
    });
    const late = await harness.web("POST", "/s/builder/main/threads", {
      request_id: "start-late",
      title: "Plan",
      text: "Let's plan.",
      draft_revision: 0,
    });
    expect([codeOf(late), fieldOf(late)]).toEqual(["conflict", "draft_revision"]);
    expect((await harness.web("GET", path)).body).toMatchObject({ revision: 1, live: true });
  });

  it("discards at its revision", async () => {
    await harness.web("POST", path, { revision: 0, draft: newThreadOf({ title: "T" }) });
    expect((await harness.web("POST", `${path}/discard`, { revision: 1 })).body).toEqual({
      revision: 2,
      live: false,
    });
  });
});

describe("sending", () => {
  const send = async (fields: Record<string, unknown>) =>
    harness.web("POST", `/t/${thread}/messages`, {
      request_id: "send-1",
      seen_through: await lastSeq(thread),
      text: "Done.",
      ...fields,
    });

  it("ends the draft at the revision it states, answering where it stands", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    const sent = await send({ draft_revision: 1 });
    expect(sent.body).toMatchObject({ draft: { revision: 2, live: false } });
    expect(await read(thread)).toEqual({ revision: 2, live: false, ended_by: "send-1" });
  });

  it("moves a key with no draft yet on to an ended revision, as a send before the first save does", async () => {
    const sent = await send({ draft_revision: 0 });
    expect((sent.body as WebWriteResult).draft).toEqual({ revision: 1, live: false });
    expect(await read(thread)).toEqual({ revision: 1, live: false, ended_by: "send-1" });
    // A save from before the send, at revision 0, is refused.
    expect(fieldOf(await save(thread, 0, draftOf({ text: "Done." })))).toBe("revision");
  });

  it("keeps the write's request id on the draft it ends, until the draft is written again", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    await send({ draft_revision: 1 });
    expect(await read(thread)).toEqual({ revision: 2, live: false, ended_by: "send-1" });
    expect(await read(thread, "?known=2")).toEqual({
      revision: 2,
      live: false,
      ended_by: "send-1",
    });
    await saved(thread, 2, draftOf({ text: "Next." }));
    expect(await read(thread)).toMatchObject({ revision: 3, live: true });
    expect(await read(thread)).not.toHaveProperty("ended_by");
    await harness.web("POST", `/t/${thread}/draft/discard`, { revision: 3 });
    expect(await read(thread)).toEqual({ revision: 4, live: false });
  });

  it("keeps the write that ended a draft through an end that moves it on", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    await send({ draft_revision: 1 });
    await harness.web("POST", `/t/${thread}/draft/discard`, { revision: 2 });
    expect(await saved(thread, 3, draftOf({ text: "" }))).toEqual({ revision: 4, live: false });
    expect(await read(thread)).toEqual({ revision: 4, live: false, ended_by: "send-1" });
  });

  it("gives a send that ended no draft no say in it", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    await saved(thread, 1, draftOf({ text: "Newer, from the phone." }));
    const before = await lastSeq(thread);
    const sent = await send({ draft_revision: 1 });
    expect((sent.body as WebWriteResult).seq).toBe(before + 1);
    expect(await read(thread)).not.toHaveProperty("ended_by");
  });

  it("refuses a send whose words a save kept in its place, stating an older revision", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    const kept = await harness.web("POST", `/t/${thread}/draft`, {
      revision: 1,
      draft: draftOf({ text: "Done." }),
      pending_sends: ["send-1"],
    });
    expect(kept.body).toEqual({ revision: 2, live: true });
    const before = await lastSeq(thread);
    const late = await send({ draft_revision: 1 });
    expect([codeOf(late), fieldOf(late)]).toEqual(["conflict", "draft_revision"]);
    expect(await lastSeq(thread)).toBe(before);
    expect(await read(thread)).toMatchObject({ revision: 2, live: true });
    // Sent again from the draft it is now, the same write lands and ends it.
    const again = await send({ draft_revision: 2 });
    expect((again.body as WebWriteResult).draft).toEqual({ revision: 3, live: false });
    expect(await read(thread)).toEqual({ revision: 3, live: false, ended_by: "send-1" });
  });

  it("spends every send a save names", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    await harness.web("POST", `/t/${thread}/draft`, {
      revision: 1,
      draft: draftOf({ text: "Done." }),
      pending_sends: ["send-a", "send-b"],
    });
    const before = await lastSeq(thread);
    for (const requestId of ["send-a", "send-b"]) {
      const late = await send({ request_id: requestId, draft_revision: 1 });
      expect([codeOf(late), fieldOf(late)]).toEqual(["conflict", "draft_revision"]);
    }
    expect(await lastSeq(thread)).toBe(before);
  });

  it("answers a send that landed before a save spent it as a replay, not a refusal", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    const sent = await send({ draft_revision: 1 });
    await saved(thread, 2, draftOf({ text: "Next." }));
    await harness.web("POST", `/t/${thread}/draft`, {
      revision: 3,
      draft: draftOf({ text: "Next." }),
      pending_sends: ["send-1"],
    });
    const again = await send({ draft_revision: 1 });
    expect((again.body as WebWriteResult).seq).toBe((sent.body as WebWriteResult).seq);
  });

  it("leaves a send unspent by a save refused as stale, and replays one that landed", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    const sent = await send({ draft_revision: 1 });
    const stale = await harness.web("POST", `/t/${thread}/draft`, {
      revision: 1,
      draft: draftOf({ text: "Done." }),
      pending_sends: ["send-1"],
    });
    expect(fieldOf(stale)).toBe("revision");
    const again = await send({ draft_revision: 1 });
    expect((again.body as WebWriteResult).seq).toBe((sent.body as WebWriteResult).seq);
  });

  it("moves an ended draft on by one, as a send after a discard does", async () => {
    await saved(thread, 0, draftOf({ text: "Gone." }));
    await harness.web("POST", `/t/${thread}/draft/discard`, { revision: 1 });
    const sent = await send({ draft_revision: 2 });
    expect((sent.body as WebWriteResult).draft).toEqual({ revision: 3, live: false });
    expect(await read(thread)).toEqual({ revision: 3, live: false, ended_by: "send-1" });
  });

  it("leaves a newer draft written elsewhere, and a replay ends nothing", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    await saved(thread, 1, draftOf({ text: "Newer, from the phone." }));
    const sent = await send({ draft_revision: 1 });
    expect((sent.body as WebWriteResult).draft).toEqual({ revision: 2, live: true });
    const again = await send({ draft_revision: 2 });
    expect((again.body as WebWriteResult).seq).toBe((sent.body as WebWriteResult).seq);
    expect((again.body as WebWriteResult).draft).toEqual({ revision: 2, live: true });
    expect((await read(thread)).draft?.text).toBe("Newer, from the phone.");
  });

  it("leaves the draft when the send is refused", async () => {
    await saved(thread, 0, draftOf({ text: "Done." }));
    const stale = await harness.web("POST", `/t/${thread}/messages`, {
      request_id: "send-2",
      seen_through: 0,
      text: "Done.",
      draft_revision: 1,
    });
    expect(codeOf(stale)).toBe("stale");
    expect(await read(thread)).toMatchObject({ revision: 1, live: true });
  });

  it("answers where the draft stands with none stated", async () => {
    const sent = await send({});
    expect((sent.body as WebWriteResult).draft).toEqual({ revision: 0, live: false });
  });
});

describe("privacy", () => {
  // Every draft operation, called with a valid input by a key holding every
  // scope a key may hold and by an agent's signed request, answers as one
  // that does not exist, whatever the policy's table says of it.
  it("offers no draft operation to an agent or an API key", async () => {
    await saved(thread, 0, draftOf({ text: "private" }));
    const { secret } = await harness.createKey([...grantable]);
    const bodies: Record<string, unknown> = {
      saveThreadDraft: { revision: 1, draft: draftOf({ text: "theirs" }) },
      discardThreadDraft: { revision: 1 },
      saveNewThreadDraft: { revision: 0, draft: newThreadOf({ title: "theirs" }) },
      discardNewThreadDraft: { revision: 0 },
    };
    const calls = draftOperations.map(({ name, method, path }) => ({
      name,
      method,
      path: path
        .replace(":id", String(thread))
        .replace(":agent", "builder")
        .replace(":session", "main"),
      body: bodies[name],
    }));
    expect(calls.length).toBeGreaterThan(0);
    for (const { name, method, path, body } of calls) {
      harness.fixture.advance(Math.max(defaultRates.apiKey.interval, defaultRates.key.interval));
      const byKey = await harness.operator(secret, method, path, body);
      const byAgent = await harness.signed(agent, method, path, body);
      expect([name, codeOf(byKey), codeOf(byAgent)]).toEqual([
        name,
        "insufficient_scope",
        "insufficient_scope",
      ]);
    }
    expect((await read(thread)).draft).toEqual(draftOf({ text: "private" }));
  });

  it("leaves an agent's reads as they were without a draft", async () => {
    const reads = async () => [
      (await harness.signed(agent, "GET", `/t/${thread}`)).body,
      (await harness.signed(agent, "GET", "/s/builder/main/threads")).body,
      (await harness.signed(agent, "GET", "/s/builder/main/wait")).body,
    ];
    const before = await reads();
    await saved(thread, 0, draftOf({ text: "private" }));
    expect(await reads()).toEqual(before);
    const draftQuery = await harness.signed(agent, "GET", "/s/builder/main/threads?draft=only");
    expect([draftQuery.status, codeOf(draftQuery), fieldOf(draftQuery)]).toEqual([
      400,
      "invalid_input",
      "draft",
    ]);
  });

  it("leaves the draft when an API key sends, whatever it states", async () => {
    await saved(thread, 0, draftOf({ text: "mine" }));
    const { secret } = await harness.createKey(["threads:write"]);
    const seenThrough = await lastSeq(thread);
    const refused = await harness.operator(secret, "POST", `/t/${thread}/messages`, {
      request_id: "key-1",
      seen_through: seenThrough,
      text: "From a program.",
      draft_revision: 1,
    });
    expect([refused.status, codeOf(refused), fieldOf(refused)]).toEqual([
      400,
      "invalid_input",
      "draft_revision",
    ]);
    expect(await read(thread)).toMatchObject({ revision: 1, live: true });

    const sent = await harness.operator(secret, "POST", `/t/${thread}/messages`, {
      request_id: "key-1",
      seen_through: seenThrough,
      text: "From a program.",
    });
    expect(sent.body).toEqual({ thread_id: thread, seq: 2 });
    expect(await read(thread)).toMatchObject({ revision: 1, live: true });
  });
});

describe("finding drafts", () => {
  const list = async (query: string) =>
    ((await harness.web("GET", `/threads${query}`)).body as ThreadList).threads.map(
      (each) => each.id,
    );

  it("lists live drafts' keys, latest first", async () => {
    await saved(thread, 0, draftOf({ text: "a" }));
    harness.fixture.advance(1000);
    await saved(other, 0, draftOf({ text: "b" }));
    harness.fixture.advance(1000);
    await harness.web("POST", "/s/builder/main/draft", {
      revision: 0,
      draft: newThreadOf({ title: "t" }),
    });
    expect((await harness.web("GET", "/drafts")).body).toEqual({
      threads: [other, thread],
      sessions: [{ agent: "builder", session: "main" }],
      truncated: false,
    } satisfies DraftKeys);
    await harness.web("POST", `/t/${other}/draft/discard`, { revision: 1 });
    expect(((await harness.web("GET", "/drafts")).body as DraftKeys).threads).toEqual([thread]);
  });

  it("lists at most the bound of each kind, saying it left some out", async () => {
    const { db } = harness.fixture;
    const actor = findOperator(db)?.actorId ?? 0;
    for (let number = 3; number <= maxListed + 1; number++) {
      db.prepare(
        `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
           created_at, last_seq)
         SELECT session_id, ?, requester_actor_id, audience_actor_id, 't', 1, 1
         FROM threads WHERE id = ?`,
      ).run(number, thread);
    }
    db.prepare(
      `INSERT INTO drafts (actor_id, thread_id, content, revision, updated_at)
       SELECT ?, id, '{}', 1, id FROM threads`,
    ).run(actor);
    const keys = (await harness.web("GET", "/drafts")).body as DraftKeys;
    expect([keys.threads.length, keys.truncated]).toEqual([maxListed, true]);
  });

  it("looks up which threads and sessions named have a live draft, past the bound too", async () => {
    const { db } = harness.fixture;
    const actor = findOperator(db)?.actorId ?? 0;
    for (let number = 3; number <= maxListed + 2; number++) {
      db.prepare(
        `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
           created_at, last_seq)
         SELECT session_id, ?, requester_actor_id, audience_actor_id, 't', 1, 1
         FROM threads WHERE id = ?`,
      ).run(number, thread);
    }
    // The oldest draft, on the thread that has one, is past the bound.
    db.prepare(
      `INSERT INTO drafts (actor_id, thread_id, content, revision, updated_at)
       SELECT ?, id, '{}', 1, id FROM threads WHERE id <> ?`,
    ).run(actor, other);
    await harness.web("POST", "/s/builder/main/draft", {
      revision: 0,
      draft: newThreadOf({ title: "t" }),
    });
    const keys = (await harness.web("GET", "/drafts")).body as DraftKeys;
    expect([keys.threads.includes(thread), keys.truncated]).toEqual([false, true]);
    const looked = await harness.web(
      "GET",
      `/drafts?thread=${thread}&thread=${other}&session=builder/main&session=builder/other`,
    );
    expect(looked.body).toEqual({
      threads: [thread],
      sessions: [{ agent: "builder", session: "main" }],
      truncated: false,
    } satisfies DraftKeys);
  });

  it("refuses a lookup naming a thread or a session twice", async () => {
    for (const [query, field] of [
      [`thread=${thread}&thread=${thread}`, "thread"],
      ["session=builder/main&session=builder/main", "session"],
    ]) {
      const refused = await harness.web("GET", `/drafts?${query}`);
      expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
        "invalid_input",
        field,
      ]);
    }
  });

  it("refuses a lookup naming more than a page of either", async () => {
    const ids = Array.from({ length: maxDraftLookup + 1 }, (_, index) => `thread=${index + 1}`);
    const refused = await harness.web("GET", `/drafts?${ids.join("&")}`);
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "thread",
    ]);
  });

  it("filters the list by draft, only finding archived threads too", async () => {
    await saved(thread, 0, draftOf({ text: "a" }));
    expect(await list("?draft=only")).toEqual([thread]);
    expect(await list("?draft=hide")).toEqual([other]);
    await harness.web("POST", `/t/${thread}/archive`, { through: 1 });
    expect(await list("?draft=only")).toEqual([thread]);
    expect(await list("?draft=hide")).toEqual([other]);
    expect(await list("?draft=hide&include_archived=true")).toEqual([other]);
    const counts = (await harness.web("GET", "/threads/counts")).body as ThreadCounts;
    expect(counts.draft).toEqual({ any: 1, only: 1, hide: 1 });
  });

  it("finds drafts through an API key, without what they hold", async () => {
    await saved(thread, 0, draftOf({ text: "a" }));
    const { secret } = await harness.createKey(["threads:read"]);
    const listed = (await harness.operator(secret, "GET", "/threads?draft=only"))
      .body as ThreadList;
    expect(listed.threads.map((each) => each.id)).toEqual([thread]);
    expect(JSON.stringify(listed)).not.toContain('"a"');
  });

  it("keeps the filter in a saved view, and a notifying view matches a drafted thread", async () => {
    const created = await harness.web("POST", "/saved-views", {
      name: "Drafting",
      view: { draft: "only" },
    });
    expect(created.body).toMatchObject({ view: { draft: "only" } });
    await saved(thread, 0, draftOf({ text: "a" }));
    const { store, db } = harness.fixture;
    const operator = findOperator(db)?.actorId ?? 0;
    const filters = threadFilters.parse({ draft: "only" });
    expect(threadKept(store, thread, operator, filters, store.clock())).toBe(true);
    expect(threadKept(store, other, operator, filters, store.clock())).toBe(false);
  });
});
