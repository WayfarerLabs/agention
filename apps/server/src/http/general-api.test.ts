import {
  type ApiKeyList,
  type ErrorBody,
  formatTimestamp,
  generalApi,
  generalApiAddedIn,
  generalApiHeader,
  maxActionThreads,
  type Scope,
  scopes,
  threadsQuery,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authenticateApiKey, createApiKey } from "../auth/api-keys.ts";
import { decideCall } from "../policy.ts";
import { createStore, listThreads } from "../store/index.ts";
import { asOf } from "../store/thread-lists.ts";
import { hour, testOrigin } from "../store/test-fixture.ts";
import { generalOperations, grantable } from "./general-operations.ts";
import { uploaded } from "./file-test-support.ts";
import { defaultRates } from "./rates.ts";
import {
  type AgentKey,
  codeOf,
  generalHeaders,
  Harness,
  newAgentKey,
  newThread,
  origin,
  sessionCookie,
} from "./test-harness.ts";

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
  await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-1"));
  await harness.web("POST", "/s/builder/main/tags", { tags: ["infra"] });
});

afterEach(() => {
  harness.close();
});

// A request to every operation of the general API, with valid input and any
// headers it needs, keyed by the operation's name. Decisions on registrations
// use a pending one of their own, submitted first. The agent's thread 2
// starts with a file, which a file read reads, and the operator holds a
// pending upload, which removing one removes.
type Call = [string, string, unknown, Record<string, string>?];

async function requests(): Promise<Record<string, Call>> {
  const pending = async (session: string) => {
    const key = newAgentKey();
    await harness.register(key, "builder", session);
    return harness.registrationId(key);
  };
  const approving = await pending("approved");
  const rejecting = await pending("rejected");
  const attached = await uploaded(harness, "session", agent, Buffer.from("notes"));
  await harness.signed(
    agent,
    "POST",
    "/s/builder/main/threads",
    newThread("r-f", { text: "The notes.", attachments: [{ upload: attached.upload }] }),
  );
  const staged = await uploaded(harness, "web", agent, Buffer.from("draft"));
  return {
    uploadFile: [
      "POST",
      "/s/builder/main/uploads?name=notes.txt",
      Buffer.from("notes"),
      { "content-type": "text/plain", "content-length": "5" },
    ],
    removeUpload: ["POST", `/s/builder/main/uploads/${staged.upload}/remove`, undefined],
    listThreadFiles: ["GET", `/t/${harness.threadId("builder", "main", 2)}/files`, undefined],
    readFile: [
      "GET",
      `/t/${harness.threadId("builder", "main", 2)}/messages/1/files/notes.txt`,
      undefined,
    ],
    updateSession: ["POST", "/s/builder/main/status", { state: "working" }],
    scheduleTest: ["POST", "/s/builder/main/tests", { delay_seconds: 60 }],
    listSessionThreads: ["GET", "/s/builder/main/threads", undefined],
    waitForSessionThreads: ["GET", "/s/builder/main/wait?wait=0", undefined],
    listThreads: ["GET", "/threads", undefined],
    countAttention: ["GET", "/attention", undefined],
    countThreads: ["GET", "/threads/counts", undefined],
    findThreadNeighbors: [
      "GET",
      `/t/${harness.threadId("builder", "main", 1)}/neighbors`,
      undefined,
    ],
    // An API key's from before deliveries, which refuse it to a key.
    waitForThreads: [
      "GET",
      "/wait",
      undefined,
      { [generalApiHeader]: String(generalApiAddedIn.acknowledgments - 1) },
    ],
    deliver: ["GET", "/deliveries", undefined],
    getThread: ["GET", `/t/${harness.threadId("builder", "main", 1)}`, undefined],
    sendMessage: [
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/messages`,
      { request_id: "o-1", seen_through: 1, text: "m" },
    ],
    markRead: ["POST", `/t/${harness.threadId("builder", "main", 1)}/read`, { through: 1 }],
    markUnread: ["POST", `/t/${harness.threadId("builder", "main", 1)}/unread`, { from: 1 }],
    archiveThread: ["POST", `/t/${harness.threadId("builder", "main", 1)}/archive`, { through: 1 }],
    snoozeThread: [
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/snooze`,
      {
        seen_through: 1,
        until: new Date(harness.fixture.now + 60 * 60 * 1000).toISOString(),
      },
    ],
    unsnoozeThread: ["POST", `/t/${harness.threadId("builder", "main", 1)}/unsnooze`, undefined],
    startThread: ["POST", "/s/builder/main/threads", { request_id: "o-2", title: "t", text: "x" }],
    acknowledge: [
      "POST",
      "/acks",
      { threads: [{ thread_id: harness.threadId("builder", "main", 1), through: 1 }] },
    ],
    bulkRead: [
      "POST",
      "/reads",
      { threads: [{ thread_id: harness.threadId("builder", "main", 1), through: 1 }] },
    ],
    bulkArchive: [
      "POST",
      "/archives",
      { threads: [{ thread_id: harness.threadId("builder", "main", 1), through: 1 }] },
    ],
    actOnThreads: [
      "POST",
      "/threads/actions",
      {
        action: "read",
        threads: [{ thread_id: harness.threadId("builder", "main", 1), through: 1 }],
      },
    ],
    actOnMatchingThreads: [
      "POST",
      "/threads/actions/matching",
      // A search nothing matches, so the other calls' threads leave the set as
      // expected.
      {
        action: "read",
        filters: { search: "unmatched" },
        as_of: asOf(harness.fixture.db),
        expected: 0,
      },
    ],
    listSessions: ["GET", "/sessions", undefined],
    findSessionNames: ["GET", "/sessions/names?search=builder/m", undefined],
    getSession: ["GET", "/s/builder/main", undefined],
    readSessionLog: ["GET", "/s/builder/main/updates", undefined],
    markSessionLogRead: ["POST", "/s/builder/main/updates/read", { through: 0 }],
    listGroupsAndTags: ["GET", "/groups-and-tags", undefined],
    createGroup: ["POST", "/groups", { name: "Work" }],
    orderGroups: ["POST", "/groups/order", { groups: [1] }],
    renameGroup: ["POST", "/groups/1/name", { name: "Play" }],
    recolorGroup: ["POST", "/groups/1/color", { color: "teal" }],
    removeGroup: ["POST", "/groups/1/remove", undefined],
    createTag: ["POST", "/tags", { name: "billing", color: "orange" }],
    renameTag: ["POST", "/tags/infra/name", { name: "ops" }],
    recolorTag: ["POST", "/tags/ops/color", { color: "blue" }],
    removeTag: ["POST", "/tags/ops/remove", undefined],
    setSessionGroup: ["POST", "/s/builder/main/group", { group: null }],
    setSessionTags: ["POST", "/s/builder/main/tags", { tags: ["infra"] }],
    setAgentTags: ["POST", "/agents/builder/tags", { tags: [] }],
    // The view saved first, which the others then change and remove.
    listSavedViews: ["GET", "/saved-views", undefined],
    createSavedView: [
      "POST",
      "/saved-views",
      { name: "Blocking me", view: { impact: "blocking" } },
    ],
    renameSavedView: ["POST", "/saved-views/1/name", { name: "Blocked" }],
    replaceSavedView: ["POST", "/saved-views/1/view", { view: { unread: true } }],
    removeSavedView: ["POST", "/saved-views/1/remove", undefined],
    listRegistrations: ["GET", "/registrations", undefined],
    approveRegistration: [
      "POST",
      `/registrations/${approving}/approve`,
      {
        agent: { name: "builder", existing: true },
        session: { name: "approved", existing: false },
      },
    ],
    rejectRegistration: ["POST", `/registrations/${rejecting}/reject`, undefined],
    revokeRegistration: [
      "POST",
      `/registrations/${harness.registrationId(agent)}/revoke`,
      undefined,
    ],
    listApiKeys: ["GET", "/keys", undefined],
    createApiKey: [
      "POST",
      "/keys",
      { name: "ci", scopes: ["threads:read"], expiry: { kind: "none" } },
    ],
    revokeApiKey: ["POST", "/keys/1/revoke", undefined],
    listPasskeys: ["GET", "/passkeys", undefined],
    renamePasskey: ["POST", "/passkeys/1/name", { name: "Laptop" }],
    removePasskey: ["POST", "/passkeys/1/remove", undefined],
    readSettings: ["GET", "/settings", undefined],
    saveVoiceSettings: [
      "POST",
      "/settings/voice",
      { base_url: "http://127.0.0.1:8000/v1", model: "whisper" },
    ],
    clearVoiceSettings: ["POST", "/settings/voice/clear", undefined],
    transcribe: ["POST", "/transcriptions", Buffer.alloc(1024), { "content-type": "audio/webm" }],
    readNotifications: ["GET", "/notifications", undefined],
    removeDevice: ["POST", "/notifications/devices/1/remove", undefined],
    notifyView: ["POST", "/notifications/views", { view: 1 }],
    stopNotifying: ["POST", "/notifications/views/1/remove", undefined],
    listDrafts: ["GET", "/drafts", undefined],
    readThreadDraft: ["GET", `/t/${harness.threadId("builder", "main", 1)}/draft`, undefined],
    saveThreadDraft: [
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/draft`,
      {
        revision: 0,
        draft: { text: "d", detail: "", details_open: false, settles: false, basis: 1, files: [] },
      },
    ],
    discardThreadDraft: [
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/draft/discard`,
      { revision: 0 },
    ],
    readNewThreadDraft: ["GET", "/s/builder/main/draft", undefined],
    saveNewThreadDraft: [
      "POST",
      "/s/builder/main/draft",
      { revision: 0, draft: { title: "d", text: "", detail: "", files: [] } },
    ],
    discardNewThreadDraft: ["POST", "/s/builder/main/draft/discard", { revision: 0 }],
    listAuditEvents: ["GET", "/audit/events", undefined],
    listAuditSinks: ["GET", "/audit/sinks", undefined],
    readAuditSettings: ["GET", "/audit/settings", undefined],
    saveAuditSettings: ["POST", "/audit/settings", { retention_days: 400 }],
  };
}

// The scopes that grant each scope, itself included.
const granting: Record<Scope, Scope[]> = {
  "threads:read": ["threads:read", "threads:write"],
  "threads:write": ["threads:write"],
  "sessions:read": ["sessions:read", "sessions:write", "sessions:approve"],
  "sessions:write": ["sessions:write"],
  "sessions:approve": ["sessions:approve"],
  "saved-views:read": ["saved-views:read", "saved-views:write"],
  "saved-views:write": ["saved-views:write"],
  "keys:read": ["keys:read", "keys:write"],
  "keys:write": ["keys:write"],
  "passkeys:read": ["passkeys:read", "passkeys:write"],
  "passkeys:write": ["passkeys:write"],
  "settings:read": ["settings:read", "settings:write"],
  "settings:write": ["settings:write"],
  "transcriptions:create": ["transcriptions:create"],
  "notifications:read": ["notifications:read", "notifications:write"],
  "notifications:write": ["notifications:write"],
  "drafts:read": ["drafts:read", "drafts:write"],
  "drafts:write": ["drafts:write"],
  "snoozes:write": ["snoozes:write"],
  "audit:read": ["audit:read"],
};

// paced moves the clock on by the time a key's budget, or a session key's
// budget for its signed requests, takes to regain a request, so a test calling
// every operation with one key spends none of it.
const paced = () =>
  harness.fixture.advance(Math.max(defaultRates.apiKey.interval, defaultRates.key.interval));

// Whether the policy lets the operator's key, or a session's signed request,
// call an operation.
const keyMay = (name: string) =>
  decideCall({ actorType: "person", method: "api_key" }, { group: "general", name }, 0) ===
  "allowed";
const sessionMay = (name: string) =>
  decideCall({ actorType: "session", method: "signed_request" }, { group: "general", name }, 0) ===
  "allowed";

describe("the general API", () => {
  it("serves every operation the policy lets a key call, each to a key holding its scope", async () => {
    const all = await requests();
    expect(Object.keys(all).sort()).toEqual(generalOperations.map((each) => each.name).sort());
    const { secret } = await harness.createKey([...grantable]);
    for (const each of generalOperations) {
      paced();
      const [method, path, body, headers] = all[each.name] ?? ["GET", "/", undefined];
      const response = await harness.operator(secret, method, path, body, headers);
      const expected = keyMay(each.name) ? "ok" : "insufficient_scope";
      expect([each.name, codeOf(response)]).toEqual([each.name, expected]);
    }
  });

  it.each(grantable)(
    "refuses every operation %s does not grant as insufficient_scope",
    async (held) => {
      const all = await requests();
      const { secret } = await harness.createKey([held]);
      for (const each of generalOperations) {
        paced();
        const [method, path, body, headers] = all[each.name] ?? ["GET", "/", undefined];
        const response = await harness.operator(secret, method, path, body, headers);
        const expected =
          keyMay(each.name) && granting[each.scope].includes(held) ? "ok" : "insufficient_scope";
        expect([each.name, codeOf(response)]).toEqual([each.name, expected]);
      }
    },
  );

  it("serves a session's signed requests what the policy lets a session call, and refuses the rest as insufficient_scope", async () => {
    const all = await requests();
    // The session removes an upload of its own.
    const own = await uploaded(harness, "session", agent, Buffer.from("draft"));
    all.removeUpload = ["POST", `/s/builder/main/uploads/${own.upload}/remove`, undefined];
    for (const each of generalOperations) {
      paced();
      const [method, path, body, headers] = all[each.name] ?? ["GET", "/", undefined];
      const response = await harness.signed(agent, method, path, body, {
        ...(headers === undefined ? {} : { headers }),
      });
      const expected = sessionMay(each.name) ? "ok" : "insufficient_scope";
      expect([each.name, codeOf(response)]).toEqual([each.name, expected]);
    }
  });

  it("starts a session's thread as createThread does, and a person's as startThread does", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const started = await harness.operator(secret, "POST", "/s/builder/main/threads", {
      request_id: "o-1",
      title: "From the operator",
      text: "Look at this.",
      references: [{ label: "Spec", url: "https://example.com/r" }],
    });
    expect(codeOf(started)).toBe("ok");
    const created = await harness.signed(agent, "POST", "/s/builder/main/threads", {
      request_id: "s-1",
      title: "From the session",
      topic: "infra",
    });
    expect(codeOf(created)).toBe("ok");
    const roles = async (number: number) => {
      const read = await harness.operator(
        secret,
        "GET",
        `/t/${harness.threadId("builder", "main", number)}`,
      );
      const { participants } = read.body as {
        participants: { actor: unknown; role: string }[];
      };
      return participants.map(({ actor, role }) => [role, actor]);
    };
    const session = { kind: "session", agent: "builder", session: "main" };
    const person = { kind: "person", name: "operator" };
    for (const number of [2, 3]) {
      expect(await roles(number)).toEqual([
        ["requester", session],
        ["audience", person],
      ]);
    }
  });

  it.each([
    ["asks", { asks: [{ question: "May I?" }] }, "not_allowed"],
    ["topic", { topic: "infra" }, "not_allowed"],
    ["state", { state: "working" }, "not_allowed"],
    ["no part", { text: undefined }, "invalid_input"],
  ])("refuses a person's start carrying %s, starting nothing", async (_, extra, code) => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const before = (await harness.web("GET", "/threads")).body;
    const response = await harness.operator(secret, "POST", "/s/builder/main/threads", {
      request_id: "o-1",
      title: "t",
      text: "x",
      ...extra,
    });
    expect(codeOf(response)).toBe(code);
    expect((await harness.web("GET", "/threads")).body).toEqual(before);
  });

  it("answers each message's method and authority, and no method for one written before it was recorded", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const id = harness.threadId("builder", "main", 1);
    await harness.operator(secret, "POST", `/t/${id}/messages`, {
      request_id: "o-1",
      seen_through: 1,
      text: "By key",
    });
    await harness.web("POST", `/t/${id}/messages`, {
      request_id: "o-2",
      seen_through: 2,
      text: "By passkey",
    });
    await harness.signed(agent, "POST", `/t/${id}/messages`, {
      request_id: "s-1",
      seen_through: 3,
      text: "By signed request",
    });
    // A message written before methods were recorded, which only a migration
    // could leave, so the log's guard is lifted to make one.
    const { db } = harness.fixture;
    db.prepare("DROP TRIGGER messages_no_update").run();
    db.prepare("UPDATE messages SET method = NULL WHERE thread_id = ? AND seq = 1").run(id);
    const read = await harness.operator(secret, "GET", `/t/${id}`);
    const { messages } = read.body as {
      messages: { author: unknown; authority: unknown; method?: string }[];
    };
    expect(messages.map((each) => each.method)).toEqual([
      undefined,
      "api_key",
      "passkey",
      "signed_request",
    ]);
    for (const each of messages) {
      expect(each.authority).toEqual(each.author);
    }
    expect(messages[0]).not.toHaveProperty("method");
  });

  it("keeps what only a passkey's sign-in may call from a key holding every scope", async () => {
    // A key this server would not create, made through a store that lets a
    // key hold every scope, so the policy alone keeps it out.
    const everyScope = createStore(harness.fixture.db, {
      clock: () => harness.fixture.now,
      grantableScopes: scopes,
    });
    const { secret } = createApiKey(everyScope, harness.fixture.operator, {
      name: "everything",
      scopes: [...scopes],
      expiry: { kind: "none" },
    });
    const all = await requests();
    const kept = generalOperations.filter((each) => !keyMay(each.name));
    expect(kept.map((each) => each.scope).sort()).toEqual(
      expect.arrayContaining(scopes.filter((each) => !grantable.includes(each))),
    );
    for (const each of kept) {
      const [method, path, body, headers] = all[each.name] ?? ["GET", "/", undefined];
      const response = await harness.operator(secret, method, path, body, headers);
      expect([each.name, codeOf(response)]).toEqual([each.name, "insufficient_scope"]);
    }
  });

  it("creates a key holding only scopes some operation a key may call requires", async () => {
    expect(grantable).toEqual([
      "threads:read",
      "threads:write",
      "sessions:read",
      "sessions:write",
      "sessions:approve",
      "saved-views:read",
      "saved-views:write",
      "audit:read",
    ]);
    const listed = (await harness.web("GET", "/keys")).body as ApiKeyList;
    expect(listed.grantable_scopes).toEqual(grantable);
    const refused = await harness.web("POST", "/keys", {
      name: "too much",
      scopes: ["threads:read", "keys:write"],
      expiry: { kind: "none" },
    });
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "scopes",
    ]);
    expect(((await harness.web("GET", "/keys")).body as ApiKeyList).keys).toEqual([]);
  });

  it("counts what waits on the operator for a key, the registrations only with sessions:read", async () => {
    const pending = newAgentKey();
    await harness.register(pending, "builder", "pending");
    const reader = await harness.createKey(["threads:read"]);
    const both = await harness.createKey(["threads:read", "sessions:read"]);
    const counted = await harness.operator(reader.secret, "GET", "/attention");
    expect(counted.body).toEqual({ unread_threads: 1 });
    expect((await harness.operator(both.secret, "GET", "/attention")).body).toEqual({
      unread_threads: 1,
      pending_registrations: 1,
      refused_bridges: 0,
      failing_sessions: 0,
    });
    expect((await harness.web("GET", "/attention")).body).toEqual({
      unread_threads: 1,
      pending_registrations: 1,
      refused_bridges: 0,
      failing_sessions: 0,
    });
    const sessionsOnly = await harness.createKey(["sessions:read"]);
    expect(codeOf(await harness.operator(sessionsOnly.secret, "GET", "/attention"))).toBe(
      "insufficient_scope",
    );
  });

  it("states its version on every answer, a refusal and a not_found included", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    for (const [path, code] of [
      ["/threads", "ok"],
      ["/t/999999", "not_found"],
      ["/registrations", "insufficient_scope"],
      ["/nowhere", "not_found"],
    ] as const) {
      const response = await harness.operator(secret, "GET", path);
      expect([path, codeOf(response), response.headers.get(generalApiHeader)]).toEqual([
        path,
        code,
        String(generalApi.version),
      ]);
    }
  });

  it.each([
    ["no version", undefined, "unsupported_version"],
    ["a malformed version", "v10", "invalid_input"],
    ["a version below those served", String(generalApi.oldest - 1), "unsupported_version"],
    ["a version above those served", String(generalApi.version + 1), "unsupported_version"],
  ])("refuses a request stating %s before reading it", async (_, stated, code) => {
    const { key, secret } = await harness.createKey(["threads:write"]);
    const id = harness.threadId("builder", "main", 1);
    const before = (await harness.web("GET", `/t/${id}`)).body;
    const response = await harness.request("POST", `/api/t/${id}/messages`, {
      body: { request_id: "o-1", seen_through: 1, text: "m" },
      headers: {
        authorization: `Bearer ${secret}`,
        ...(stated === undefined ? {} : { [generalApiHeader]: stated }),
      },
    });
    expect(codeOf(response)).toBe(code);
    expect(response.headers.get(generalApiHeader)).toBe(String(generalApi.version));
    expect((await harness.web("GET", `/t/${id}`)).body).toEqual(before);
    const { keys } = (await harness.web("GET", "/keys")).body as ApiKeyList;
    expect(keys.find((each) => each.id === key.id)?.last_used_at).toBeUndefined();
  });

  it("leaves the web mount without its version", async () => {
    const web = await harness.web("GET", "/threads");
    expect(codeOf(web)).toBe("ok");
    expect(web.headers.get(generalApiHeader)).toBeNull();
  });

  it("takes a session's token only for the request it signed, and registers a key with one", async () => {
    const path = "/s/builder/main/threads";
    expect(codeOf(await harness.signed(agent, "GET", path))).toBe("ok");
    // A token for the server's origin, as the agent API took, and one for the
    // general API that names no request.
    for (const claims of [{ aud: origin }, {}]) {
      const token = await harness.token(agent, { claims });
      const response = await harness.request("GET", `/api${path}`, {
        headers: { authorization: `Bearer ${token}`, ...generalHeaders },
      });
      expect(codeOf(response)).toBe("unauthenticated");
    }
    // Another method or path than the one it was made for.
    for (const claims of [{ htm: "POST" }, { htu: `${origin}/api/threads` }]) {
      expect(codeOf(await harness.signed(agent, "GET", path, undefined, { claims }))).toBe(
        "unauthenticated",
      );
    }
    const fresh = newAgentKey();
    const registered = await harness.signed(fresh, "POST", "/registrations", {
      agent: "builder",
      session: "other",
    });
    expect(registered.body).toMatchObject({ status: "pending" });
  });

  it("takes a token made for the method sent, a HEAD as HEAD, and for the path as sent, encoded", async () => {
    const id = harness.threadId("builder", "main", 1);
    const path = `/t/${id}`;
    expect((await harness.signed(agent, "HEAD", path)).status).toBe(200);
    const asGet = await harness.signed(agent, "HEAD", path, undefined, { claims: { htm: "GET" } });
    expect(asGet.status).toBe(401);
    // The thread's number with its first digit percent-encoded, which the
    // server routes as the number itself.
    const encoded = `/t/%${String(id).charCodeAt(0).toString(16)}${String(id).slice(1)}`;
    expect(codeOf(await harness.signed(agent, "GET", encoded))).toBe("ok");
    const decoded = await harness.signed(agent, "GET", encoded, undefined, {
      claims: { htu: `${origin}/api${path}` },
    });
    expect(codeOf(decoded)).toBe("unauthenticated");
  });

  it("refuses the operator API's address, telling its client where to go", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    for (const path of ["/api/operator", "/api/operator/v2/threads", "/api/operator/v1/sessions"]) {
      const response = await harness.request("GET", path, {
        headers: { authorization: `Bearer ${secret}`, ...generalHeaders },
      });
      expect([path, codeOf(response)]).toEqual([path, "unsupported_version"]);
    }
    expect(codeOf(await harness.operator(secret, "GET", "/operators"))).toBe("not_found");
  });

  it("refuses a missing scope before reading the input", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const response = await harness.operator(secret, "POST", "/t/BAD!/read", "{");
    expect(codeOf(response)).toBe("insufficient_scope");
  });

  it("leaves a read key's targets as they were", async () => {
    const { secret } = await harness.createKey(["threads:read", "sessions:read"]);
    const before = (await harness.web("GET", "/threads")).body;
    for (const path of ["/threads", `/t/${harness.threadId("builder", "main", 1)}`, "/sessions"]) {
      expect(codeOf(await harness.operator(secret, "GET", path))).toBe("ok");
    }
    expect((await harness.web("GET", "/threads")).body).toEqual(before);
  });

  it("answers what the web mount answers", async () => {
    const { secret } = await harness.createKey(["threads:read", "sessions:read"]);
    for (const path of [
      "/threads",
      `/t/${harness.threadId("builder", "main", 1)}`,
      "/sessions",
      "/registrations",
    ]) {
      expect((await harness.operator(secret, "GET", path)).body).toEqual(
        (await harness.web("GET", path)).body,
      );
    }
  });

  it("acts as the operator", async () => {
    const { secret } = await harness.createKey(["threads:write"]);
    const sent = await harness.operator(
      secret,
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/messages`,
      {
        request_id: "o-1",
        seen_through: 1,
        text: "From a client",
      },
    );
    expect(codeOf(sent)).toBe("ok");
    const thread = (await harness.web("GET", `/t/${harness.threadId("builder", "main", 1)}`))
      .body as {
      messages: { author: unknown }[];
    };
    expect(thread.messages.at(-1)?.author).toEqual({ kind: "person", name: "operator" });
  });

  it("writes and reads a message's branches", async () => {
    const { secret } = await harness.createKey(["threads:write"]);
    const branch = { repo: "acme/agention", branch: "fix/links", url: "https://example.com/b" };
    const sent = await harness.operator(
      secret,
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/messages`,
      {
        request_id: "o-1",
        seen_through: 1,
        branches: [branch],
      },
    );
    expect(codeOf(sent)).toBe("ok");
    const read = await harness.operator(
      secret,
      "GET",
      `/t/${harness.threadId("builder", "main", 1)}`,
    );
    expect(read.body).toMatchObject({
      messages: [{ seq: 1 }, { seq: 2, branches: [branch] }],
      branches: { links: [branch], truncated: false },
    });
  });

  it("starts a thread whose first message names only a pull request, and none naming nothing", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const pull = {
      repo: "acme/agention",
      number: 135,
      url: "https://github.com/acme/agention/pull/135",
    };
    const start = { request_id: "o-1", title: "Review this" };
    const refused = await harness.operator(secret, "POST", "/s/builder/main/threads", start);
    expect(codeOf(refused)).toBe("invalid_input");
    const started = await harness.operator(secret, "POST", "/s/builder/main/threads", {
      ...start,
      pull_requests: [pull],
    });
    expect(codeOf(started)).toBe("ok");
    const { thread_id: id } = started.body as { thread_id: number };
    const read = await harness.operator(secret, "GET", `/t/${id}`);
    expect(read.body).toMatchObject({
      messages: [{ seq: 1, pull_requests: [pull] }],
      pull_requests: { links: [pull], truncated: false },
    });
    expect((read.body as { messages: object[] }).messages[0]).not.toHaveProperty("text");
  });

  it("settles a thread, and lists and counts the threads by it, as the web mount does", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const sent = await harness.operator(
      secret,
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/messages`,
      {
        request_id: "o-1",
        seen_through: 1,
        text: "Merged, so done.",
        settles: true,
      },
    );
    expect(codeOf(sent)).toBe("ok");
    await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
    const only = await harness.operator(secret, "GET", "/threads?settled=only");
    expect(only.body).toMatchObject({
      threads: [
        {
          id: harness.threadId("builder", "main", 1),
          settled_by: { kind: "person", name: "operator" },
        },
      ],
      total: 1,
    });
    const hidden = await harness.operator(secret, "GET", "/threads?settled=hide");
    expect(hidden.body).toMatchObject({
      threads: [{ id: harness.threadId("builder", "main", 2) }],
      total: 1,
    });
    expect((hidden.body as { threads: object[] }).threads[0]).not.toHaveProperty("settled_by");
    const counts = await harness.operator(secret, "GET", "/threads/counts");
    expect(counts.body).toMatchObject({ settled: { any: 2, only: 1, hide: 1 } });
    for (const path of ["/threads?settled=only", "/threads/counts?settled=hide"]) {
      expect((await harness.operator(secret, "GET", path)).body).toEqual(
        (await harness.web("GET", path)).body,
      );
    }
    const refused = await harness.operator(secret, "GET", "/threads?settled=yes");
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "settled",
    ]);
  });

  it("lists and counts the threads by pull request and branch, as the web mount does", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const pull = { repo: "acme/agention", number: 135 };
    const sent = await harness.operator(
      secret,
      "POST",
      `/t/${harness.threadId("builder", "main", 1)}/messages`,
      {
        request_id: "o-1",
        seen_through: 1,
        pull_requests: [pull],
      },
    );
    expect(codeOf(sent)).toBe("ok");
    const narrowed = `pull_request=${encodeURIComponent("Acme/Agention#135")}`;
    const listed = await harness.operator(secret, "GET", `/threads?${narrowed}`);
    expect(listed.body).toMatchObject({
      threads: [
        {
          id: harness.threadId("builder", "main", 1),
          links: { pull_requests: 1, branches: 0, pull_request: pull },
        },
      ],
      total: 1,
    });
    const none = await harness.operator(secret, "GET", "/threads?branch=acme/agention:main");
    expect(none.body).toMatchObject({ threads: [], total: 0 });
    const counts = await harness.operator(secret, "GET", `/threads/counts?${narrowed}`);
    expect(counts.body).toMatchObject({
      pull_request: { pull_requests: [{ ...pull, total: 1 }], truncated: false },
      branch: { branches: [], truncated: false },
    });
    for (const path of [`/threads?${narrowed}`, `/threads/counts?${narrowed}`]) {
      expect((await harness.operator(secret, "GET", path)).body).toEqual(
        (await harness.web("GET", path)).body,
      );
    }
  });
});

describe("searching by a thread's number", () => {
  it("finds the thread beside those that mention it, alone or with other words, as the web mount does", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const first = harness.threadId("builder", "main", 1);
    await harness.signed(
      agent,
      "POST",
      "/s/builder/main/threads",
      newThread("r-2", { title: "Release checklist", text: `Follows #${first}.` }),
    );
    await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-3"));
    const mentioning = harness.threadId("builder", "main", 2);
    const ids = async (search: string) => {
      const path = `/threads?search=${encodeURIComponent(search)}`;
      const listed = await harness.operator(secret, "GET", path);
      expect(listed.body).toEqual((await harness.web("GET", path)).body);
      return (listed.body as { threads: { id: number }[] }).threads.map(({ id }) => id).sort();
    };
    expect(await ids(`#${first}`)).toEqual([first, mentioning].sort());
    expect(await ids(`#${first}.1`)).toContain(first);
    // With other words, the thread stays only while they match it too.
    expect(await ids(`#${first} follows`)).toEqual([mentioning]);
    expect(await ids(`#${first} question`)).toEqual([first]);
    const counts = await harness.operator(
      secret,
      "GET",
      `/threads/counts?search=${encodeURIComponent(`#${first}`)}`,
    );
    expect(counts.body).toMatchObject({ unread: { any: 2 } });
  });
});

describe("acting on every thread that matches but those excepted", () => {
  it("leaves the excepted out, and refuses except in a request stating a version from before it", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
    const [first, second] = [1, 2].map((number) => harness.threadId("builder", "main", number));
    const unread = async () =>
      (
        (await harness.operator(secret, "GET", "/threads?unread=true")).body as {
          threads: { id: number }[];
        }
      ).threads.map(({ id }) => id);
    const body = {
      action: "read",
      filters: {},
      as_of: asOf(harness.fixture.db),
      expected: 2,
      except: [{ thread_id: second }],
    };
    const before = generalApiAddedIn.matchingExcept - 1;
    expect(before).toBeGreaterThanOrEqual(generalApi.oldest);
    const refused = await harness.operator(secret, "POST", "/threads/actions/matching", body, {
      [generalApiHeader]: String(before),
    });
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "except",
    ]);
    expect((await unread()).sort()).toEqual([first, second].sort());
    // Excepting a thread the filters do not keep is refused, naming it.
    const unmatched = await harness.operator(secret, "POST", "/threads/actions/matching", {
      ...body,
      except: [{ thread_id: second }, { thread_id: 999_999 }],
    });
    expect((unmatched.body as ErrorBody).error).toMatchObject({
      code: "stale",
      field: "except",
      unmatched: [999_999],
    });
    const acted = await harness.operator(secret, "POST", "/threads/actions/matching", body);
    expect(acted.body).toEqual({ acted: [{ thread_id: first }], declined: [], kept: [] });
    expect(await unread()).toEqual([second]);
  });
});

describe("the thread list read with started_since", () => {
  it("marks the threads started since at version 12 and refuses started_since stated as version 11", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const pinned = ((await harness.operator(secret, "GET", "/threads")).body as { as_of: string })
      .as_of;
    await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
    const path = `/threads?started_since=${encodeURIComponent(pinned)}`;
    const current = await harness.operator(secret, "GET", path);
    expect(
      (current.body as { threads: { id: number; started_since?: true }[] }).threads.map(
        (thread) => [thread.id, thread.started_since ?? false],
      ),
    ).toEqual([
      [harness.threadId("builder", "main", 2), true],
      [harness.threadId("builder", "main", 1), false],
    ]);
    const older = await harness.operator(secret, "GET", path, undefined, {
      [generalApiHeader]: String(generalApiAddedIn.startedSince - 1),
    });
    expect([codeOf(older), (older.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "started_since",
    ]);
  });
});

describe("a message read only as far as its writer read", () => {
  it("raises the writer's mark to read_through, at most seen_through, and refuses it stated as a version from before it", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const id = harness.threadId("builder", "main", 1);
    for (const [seq, text] of [
      [1, "Second"],
      [2, "Third"],
    ] as const) {
      await harness.signed(agent, "POST", `/t/${id}/messages`, {
        request_id: `s-${seq}`,
        seen_through: seq,
        text,
      });
    }
    const send = (body: Record<string, unknown>, headers?: Record<string, string>) =>
      harness.operator(
        secret,
        "POST",
        `/t/${id}/messages`,
        { request_id: "o-1", seen_through: 3, text: "On the first.", ...body },
        headers,
      );
    const refusals = [
      await send({ read_through: 4 }),
      await send(
        { read_through: 1 },
        { [generalApiHeader]: String(generalApiAddedIn.readThrough - 1) },
      ),
    ];
    expect(generalApiAddedIn.readThrough - 1).toBeGreaterThanOrEqual(generalApi.oldest);
    expect(refusals.map((each) => [codeOf(each), (each.body as ErrorBody).error.field])).toEqual([
      ["invalid_input", "read_through"],
      ["invalid_input", "read_through"],
    ]);
    expect((await send({ read_through: 1 })).body).toEqual({ thread_id: id, seq: 4 });
    const read = await harness.operator(secret, "GET", `/t/${id}`);
    expect(read.body).toMatchObject({
      thread: { last_seq: 4, unread: 2 },
      marks: { read_through: 1 },
    });
  });
});

describe("the threads above and below one, as the operator saw them", () => {
  it("skips folded groups and places a kept thread's groups with it at version 12, and refuses folds stated as version 11", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const side = await harness.approvedAgent("builder", "side");
    await harness.signed(side, "POST", "/s/builder/side/threads", newThread("r-s1"));
    await harness.signed(agent, "POST", "/s/builder/main/threads", newThread("r-2"));
    // By creation, newest first, grouped by session: main's 2 and 1, then
    // side's 1.
    const main1 = harness.threadId("builder", "main", 1);
    const main2 = harness.threadId("builder", "main", 2);
    const side1 = harness.threadId("builder", "side", 1);
    const around = async (id: number, query: string, version?: number) => {
      const found = await harness.operator(
        secret,
        "GET",
        `/t/${id}/neighbors?group=session&sort=created${query}`,
        undefined,
        version === undefined ? {} : { [generalApiHeader]: String(version) },
      );
      const body = found.body as { above?: { id: number }; below?: { id: number } };
      return [found.status, body.above?.id, body.below?.id];
    };
    expect(await around(main1, "")).toEqual([200, main2, side1]);
    expect(await around(main1, "&folds_except=session:builder/side")).toEqual([
      200,
      main2,
      undefined,
    ]);
    expect(
      await around(main1, "&folds_except=agent:nobody&folds_except=session:builder/side"),
    ).toEqual([200, main2, undefined]);
    const before = generalApiAddedIn.neighborsAsSeen - 1;
    expect(before).toBeGreaterThanOrEqual(generalApi.oldest);
    const refused = await harness.operator(
      secret,
      "GET",
      `/t/${main1}/neighbors?group=session&folds_except=session:builder/side`,
      undefined,
      { [generalApiHeader]: String(before) },
    );
    expect([codeOf(refused), (refused.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "folds_except",
    ]);
    // Archived from the top row, main's 2 keeps its group at the top at
    // version 12; version 11 places main's group by its 1, below side's.
    await harness.operator(secret, "POST", `/t/${main2}/archive`, { through: 1 });
    expect(await around(main2, "", generalApiAddedIn.neighborsAsSeen)).toEqual([
      200,
      undefined,
      main1,
    ]);
    expect(await around(main2, "", before)).toEqual([200, side1, main1]);
  });
});

describe("except on acting on every thread that matches", () => {
  it("refuses a thread named twice, and more threads than one action takes, before acting", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const first = harness.threadId("builder", "main", 1);
    const body = (except: { thread_id: number }[]) => ({
      action: "read",
      filters: {},
      as_of: asOf(harness.fixture.db),
      expected: 1,
      except,
    });
    const twice = await harness.operator(
      secret,
      "POST",
      "/threads/actions/matching",
      body([{ thread_id: first }, { thread_id: first }]),
    );
    expect([codeOf(twice), (twice.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "except",
    ]);
    const many = Array.from({ length: maxActionThreads + 1 }, (_, index) => ({
      thread_id: index + 1,
    }));
    const tooMany = await harness.operator(secret, "POST", "/threads/actions/matching", body(many));
    expect([codeOf(tooMany), (tooMany.body as ErrorBody).error.field]).toEqual([
      "invalid_input",
      "except",
    ]);
    const unread = await harness.operator(secret, "GET", "/threads?unread=true");
    expect((unread.body as { threads: { id: number }[] }).threads.map(({ id }) => id)).toContain(
      first,
    );
  });
});

describe("a key's credential", () => {
  // The refusal every bad key gets, whatever is wrong with it.
  async function refusalOf(authorization?: string): Promise<ErrorBody> {
    const response = await harness.request("GET", "/api/threads", {
      headers: authorization === undefined ? generalHeaders : { authorization, ...generalHeaders },
    });
    expect(response.status).toBe(401);
    return response.body as ErrorBody;
  }

  it("is refused alike whether unknown, revoked or expired", async () => {
    const revoked = await harness.createKey(["threads:read"]);
    await harness.web("POST", `/keys/${revoked.key.id}/revoke`);
    const expiring = await harness.createKey(["threads:read"], { kind: "days", days: 7 });
    harness.fixture.advance(7 * 24 * hour);
    const unknown = `agention_${"A".repeat(43)}`;
    const refusals = [
      await refusalOf(`Bearer ${unknown}`),
      await refusalOf(`Bearer ${revoked.secret}`),
      await refusalOf(`Bearer ${expiring.secret}`),
    ];
    expect(new Set(refusals.map((each) => JSON.stringify(each))).size).toBe(1);
    expect(refusals[0]?.error.code).toBe("unauthenticated");
  });

  it("is refused when missing, or neither a key nor a signed token", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    for (const authorization of [undefined, "Bearer", "Bearer not-a-key", `Basic ${secret}`]) {
      expect((await refusalOf(authorization)).error.code).toBe("unauthenticated");
    }
  });

  it("stops working at once when revoked", async () => {
    const { key, secret } = await harness.createKey(["threads:read"]);
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("ok");
    await harness.web("POST", `/keys/${key.id}/revoke`);
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("unauthenticated");
  });

  it("is refused by an operation that runs after a revocation it authenticated before", async () => {
    const { key, secret } = await harness.createKey(["threads:read"]);
    const { store } = harness.fixture;
    const { identity } = authenticateApiKey(store, `Bearer ${secret}`, testOrigin);
    await harness.web("POST", `/keys/${key.id}/revoke`);
    expect(() => listThreads(store, identity, threadsQuery.parse({}))).toThrow(
      expect.objectContaining({ code: "unauthenticated" }),
    );
  });

  it("stops working at once when it expires", async () => {
    const { secret } = await harness.createKey(["threads:read"], { kind: "days", days: 7 });
    harness.fixture.advance(7 * 24 * hour - 1);
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("ok");
    harness.fixture.advance(1);
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("unauthenticated");
  });

  it("refuses a request carrying a cookie, even with a valid key", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const response = await harness.operator(secret, "GET", "/threads", undefined, {
      cookie: `${sessionCookie}=${harness.cookie}`,
    });
    expect(codeOf(response)).toBe("unauthenticated");
    const cookieAlone = await harness.request("GET", "/api/threads", {
      headers: { cookie: `${sessionCookie}=${harness.cookie}`, ...generalHeaders },
    });
    expect(codeOf(cookieAlone)).toBe("unauthenticated");
  });

  it("is refused by the web mount", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    const response = await harness.web("GET", "/threads", undefined, {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(codeOf(response)).toBe("unauthenticated");
  });

  it("records its use at most hourly", async () => {
    const { key, secret } = await harness.createKey(["threads:read"]);
    const lastUsed = async () => {
      const { keys } = (await harness.web("GET", "/keys")).body as ApiKeyList;
      return keys.find((each) => each.id === key.id)?.last_used_at;
    };
    expect(await lastUsed()).toBeUndefined();
    const first = harness.fixture.now;
    await harness.operator(secret, "GET", "/threads");
    expect(await lastUsed()).toBe(formatTimestamp(first));
    harness.fixture.advance(hour - 1);
    await harness.operator(secret, "GET", "/threads");
    expect(await lastUsed()).toBe(formatTimestamp(first));
    harness.fixture.advance(1);
    await harness.operator(secret, "GET", "/threads");
    expect(await lastUsed()).toBe(formatTimestamp(first + hour));
  });
});

// The drains below run on a frozen clock, so a drained budget stays drained.
describe("rate budgets", () => {
  it("give each key its own", async () => {
    const one = await harness.createKey(["threads:read"]);
    const two = await harness.createKey(["threads:read"]);
    for (let i = 0; i < defaultRates.apiKey.burst; i++) {
      expect(codeOf(await harness.operator(one.secret, "GET", "/threads"))).toBe("ok");
    }
    expect(codeOf(await harness.operator(one.secret, "GET", "/threads"))).toBe("rate_limited");
    expect(codeOf(await harness.operator(two.secret, "GET", "/threads"))).toBe("ok");
  });

  it("spend the shared failed-key budget only on failure, never refusing a live key", async () => {
    const { secret } = await harness.createKey(["threads:read"]);
    let refused;
    for (let i = 0; i <= defaultRates.failedKeyAuth.burst && refused === undefined; i++) {
      const response = await harness.operator("agention_wrong", "GET", "/threads");
      if (codeOf(response) !== "unauthenticated") {
        refused = response;
      }
    }
    expect(refused === undefined ? "never" : codeOf(refused)).toBe("rate_limited");
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("ok");
    expect(codeOf(await harness.signed(agent, "GET", "/s/builder/main/threads"))).toBe("ok");
  });
});

describe("unknown query parameters and request body fields", () => {
  const fieldOf = (response: { body: unknown }) => (response.body as ErrorBody).error.field;
  const oldestHeaders = { [generalApiHeader]: String(generalApi.oldest) };

  it("refuses unknown query parameters in every served version, including on operations taking none", async () => {
    const { secret } = await harness.createKey(["threads:read", "threads:write"]);
    const id = harness.threadId("builder", "main", 1);

    const cases: [string, string, string, unknown, Record<string, string> | undefined][] = [
      ["query schema", "GET", "/threads?q=deploy", undefined, undefined],
      [
        "query schema with known param",
        "GET",
        "/threads?status=open&q=deploy",
        undefined,
        undefined,
      ],
      ["query schema on single thread", "GET", `/t/${id}?extra=1`, undefined, undefined],
      ["operation without query schema", "GET", "/attention?foo=1", undefined, undefined],
      ["POST without query schema", "POST", `/t/${id}/read?foo=1`, { through: 1 }, undefined],
      [
        "upload with unknown query param",
        "POST",
        "/s/builder/main/uploads?name=notes.txt&extra=1",
        Buffer.from("notes"),
        { "content-type": "text/plain", "content-length": "5" },
      ],
    ];
    for (const [label, method, path, body, headers] of cases) {
      const expectedField = path.includes("q=") ? "q" : path.includes("foo=") ? "foo" : "extra";
      for (const [versionLabel, extra] of [
        ["current", {}],
        ["oldest", oldestHeaders],
      ] as const) {
        const refused = await harness.operator(secret, method, path, body, {
          ...headers,
          ...extra,
        });
        expect([label, versionLabel, refused.status, codeOf(refused), fieldOf(refused)]).toEqual([
          label,
          versionLabel,
          400,
          "invalid_input",
          expectedField,
        ]);
      }
    }

    // Unnamed query parameters (?=1) are refused on routes with or without a query schema.
    for (const path of ["/attention?=1", "/threads?status=open&=1"]) {
      const unnamed = await harness.operator(secret, "GET", path);
      expect([path, unnamed.status, codeOf(unnamed), fieldOf(unnamed)]).toEqual([
        path,
        400,
        "invalid_input",
        undefined,
      ]);
    }

    // Prototype-named query parameters are refused as unknown fields too.
    for (const key of ["toString", "constructor", "__proto__"]) {
      const refused = await harness.operator(secret, "GET", `/threads?${key}=1`);
      expect([key, refused.status, codeOf(refused), fieldOf(refused)]).toEqual([
        key,
        400,
        "invalid_input",
        key,
      ]);
    }
  });

  it("refuses unknown JSON body fields at any depth and bodies on operations taking none in every served version", async () => {
    const { secret } = await harness.createKey([
      "threads:read",
      "threads:write",
      "saved-views:write",
    ]);
    const id = harness.threadId("builder", "main", 1);
    const list = (await harness.operator(secret, "GET", "/threads")).body as {
      as_of: string;
      total: number;
    };

    // Top-level unknown field in current and oldest served versions.
    for (const extra of [{}, oldestHeaders]) {
      const top = await harness.operator(
        secret,
        "POST",
        `/t/${id}/read`,
        { through: 1, extra: true },
        extra,
      );
      expect([top.status, codeOf(top), fieldOf(top)]).toEqual([400, "invalid_input", "extra"]);
    }

    // Nested filter typo on bulk action refuses without mutating any thread.
    const nested = await harness.operator(secret, "POST", "/threads/actions/matching", {
      action: "read_and_archive",
      filters: { q: "deploy" },
      as_of: list.as_of,
      expected: list.total,
    });
    expect([nested.status, codeOf(nested), fieldOf(nested)]).toEqual([
      400,
      "invalid_input",
      "filters.q",
    ]);
    expect(
      ((await harness.operator(secret, "GET", "/threads")).body as { total: number }).total,
    ).toBe(list.total);

    // A POST operation taking no body refuses a non-empty body in every served version.
    const pendingKey = newAgentKey();
    await harness.register(pendingKey, "builder", "reject-me");
    const pendingId = harness.registrationId(pendingKey);
    const { secret: approveSecret } = await harness.createKey(["sessions:approve"]);
    for (const extra of [{}, oldestHeaders]) {
      const noBody = await harness.operator(
        approveSecret,
        "POST",
        `/registrations/${pendingId}/reject`,
        { reason: "wrong key" },
        extra,
      );
      expect([noBody.status, codeOf(noBody), fieldOf(noBody)]).toEqual([
        400,
        "invalid_input",
        undefined,
      ]);
    }
    const validReject = await harness.operator(
      approveSecret,
      "POST",
      `/registrations/${pendingId}/reject`,
    );
    expect(codeOf(validReject)).toBe("ok");

    // Nested field inside a saved view.
    const viewRefused = await harness.operator(secret, "POST", "/saved-views", {
      name: "Deploy",
      view: { q: "deploy" },
    });
    expect([viewRefused.status, codeOf(viewRefused), fieldOf(viewRefused)]).toEqual([
      400,
      "invalid_input",
      "view.q",
    ]);

    // Nested field inside an array element on a signed session write.
    const arrayRefused = await harness.signed(agent, "POST", `/t/${id}/messages`, {
      request_id: "r-extra",
      seen_through: 1,
      text: "Hello",
      asks: [{ question: "Q?", typo: 1 }],
    });
    expect([arrayRefused.status, codeOf(arrayRefused), fieldOf(arrayRefused)]).toEqual([
      400,
      "invalid_input",
      "asks.0.typo",
    ]);

    // Prototype-named body fields are refused.
    const protoRefused = await harness.operator(
      secret,
      "POST",
      `/t/${id}/read`,
      '{"through":1,"__proto__":{}}',
    );
    expect([protoRefused.status, codeOf(protoRefused), fieldOf(protoRefused)]).toEqual([
      400,
      "invalid_input",
      "__proto__",
    ]);
  });

  it("refuses unknown query parameters and body fields on POST /api/registrations in every served version", async () => {
    const fresh = newAgentKey();
    const call = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
      harness.request("POST", `/api${path}`, {
        headers: {
          ...(await harness.signedHeaders(fresh, "POST", `/api${path}`)),
          ...headers,
        },
        body,
      });

    for (const extra of [{}, oldestHeaders]) {
      const queryRefused = await call("/registrations?foo=1", { agent: "a", session: "b" }, extra);
      expect([queryRefused.status, codeOf(queryRefused), fieldOf(queryRefused)]).toEqual([
        400,
        "invalid_input",
        "foo",
      ]);

      const bodyRefused = await call(
        "/registrations",
        { agent: "a", session: "b", extra: 1 },
        extra,
      );
      expect([bodyRefused.status, codeOf(bodyRefused), fieldOf(bodyRefused)]).toEqual([
        400,
        "invalid_input",
        "extra",
      ]);
    }
  });

  it("checks discriminated union branches on web operations and keeps scope checks before input checks", async () => {
    const wrongBranchField = await harness.web("POST", "/keys", {
      name: "ci",
      scopes: ["threads:read"],
      expiry: { kind: "none", days: 7 },
    });
    expect([wrongBranchField.status, codeOf(wrongBranchField), fieldOf(wrongBranchField)]).toEqual([
      400,
      "invalid_input",
      "expiry.days",
    ]);

    const extraBranchField = await harness.web("POST", "/keys", {
      name: "ci",
      scopes: ["threads:read"],
      expiry: { kind: "days", days: 7, extra: 1 },
    });
    expect([extraBranchField.status, codeOf(extraBranchField), fieldOf(extraBranchField)]).toEqual([
      400,
      "invalid_input",
      "expiry.extra",
    ]);

    const bogusDiscriminant = await harness.web("POST", "/keys", {
      name: "ci",
      scopes: ["threads:read"],
      expiry: { kind: "bogus", extra: 1 },
    });
    expect([
      bogusDiscriminant.status,
      codeOf(bogusDiscriminant),
      fieldOf(bogusDiscriminant),
    ]).toEqual([400, "invalid_input", "expiry.kind"]);

    // Scope refusal still precedes unknown-query refusal.
    const { secret } = await harness.createKey(["sessions:read"]);
    const scopeFirst = await harness.operator(secret, "GET", "/attention?foo=1");
    expect([scopeFirst.status, codeOf(scopeFirst)]).toEqual([403, "insufficient_scope"]);
  });
});
