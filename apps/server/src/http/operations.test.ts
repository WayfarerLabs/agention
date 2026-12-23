import {
  holdsScope,
  minRecordingBytes,
  type Scope,
  scopes,
  threadsQuery,
  threadsView,
} from "@wayfarerlabs/agention-api";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { createApiKey } from "../auth/api-keys.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../errors.ts";
import { type Identity, identityForApiKey } from "../identity.ts";
import {
  acknowledge,
  beginUpload,
  completeUpload,
  createGroup,
  createSavedView,
  findOperator,
  saveVoiceSettings,
  setSessionTags,
  submitRegistration,
  writeChunk,
} from "../store/index.ts";
import { turnOnDevice } from "../store/notifications.ts";
import {
  type Agent,
  Fixture,
  insertTestPasskey,
  newPublicKey,
  testOrigin,
} from "../store/test-fixture.ts";
import { asOf, listThreads } from "../store/thread-lists.ts";
import { parse } from "./input.ts";
import { isBytes, type Operation } from "./operations.ts";
import { generalOperations, registration, sessionOperations } from "./general-operations.ts";
import { testServices } from "./test-harness.ts";

// Its subject is every registration and its id, so it starts with no other session's threads
// (otherThreads).

let fixture: Fixture;
let agent: Agent;
// Each identity's pending upload in builder/main, by its actor.
let pendingUploads: Map<number, string>;

// pendingUpload uploads a small file to builder/main as identity, answering
// its reference.
function pendingUpload(identity: Identity): string {
  const bytes = Buffer.from("notes");
  const started = beginUpload(fixture.store, identity, agent.target, {
    name: "notes.txt",
    type: "text/plain",
    size: bytes.length,
  });
  writeChunk(fixture.store, started, 0, bytes);
  const sha256 = createHash("sha256").update(bytes).digest();
  return completeUpload(fixture.store, started, bytes.length, sha256).upload;
}

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
  agent = fixture.registerAgent("builder", "main");
  fixture.createThread(agent);
  // Thread 2 starts with a file, which a file read reads.
  fixture.createThread(agent, {
    text: "The notes.",
    attachments: [{ upload: pendingUpload(agent.identity) }],
  });
  pendingUploads = new Map(
    [fixture.operator, agent.identity].map((each) => [each.actor, pendingUpload(each)]),
  );
});

afterEach(() => {
  fixture.close();
});

// The rows written on the database's connection so far.
const changes = () =>
  (fixture.db.prepare("SELECT total_changes() AS changes").get() as { changes: number }).changes;

// A value for each path parameter the operations take, naming what the
// fixture holds.
const pathValues: Record<string, string> = {
  agent: "builder",
  session: "main",
  id: "1",
  tag: "infra",
  upload: "A".repeat(22),
  seq: "1",
  name: "notes.txt",
};

// The path values an operation takes in place of those above, read as it
// runs: an operation on a thread names the agent's thread 1, and a file read
// thread 2, whose first message carries a file.
const threadOperationNames = new Set(
  generalOperations.filter((each) => each.path.startsWith("/t/")).map((each) => each.name),
);
function pathOf(name: string): Record<string, string> {
  const thread = (number: number) => ({ id: String(fixture.threadTarget(agent, number).id) });
  if (name === "readFile") {
    return { ...pathValues, ...thread(2) };
  }
  return threadOperationNames.has(name) ? { ...pathValues, ...thread(1) } : pathValues;
}

// requestFor is the request itself, which only an operation whose body or
// answer is bytes reads: an upload's body is a small file, and a
// transcription's a recording just long enough.
const requestFor = (operation: Operation): Request =>
  operation.name === "transcribe"
    ? new Request("https://agention.test/", {
        method: "POST",
        headers: { "content-type": "audio/webm" },
        body: new Uint8Array(minRecordingBytes),
      })
    : operation.body !== undefined && isBytes(operation.body)
      ? new Request("https://agention.test/", {
          method: "POST",
          headers: { "content-type": "text/plain", "content-length": "5" },
          body: "notes",
        })
      : new Request("https://agention.test/", { method: operation.method });

const log = () => undefined;

// Acknowledging is the one operation a read scope grants that writes, and it
// writes nothing but the key's own acknowledgments, which its test below holds.
const reads = generalOperations.filter(
  (each) => each.scope.endsWith(":read") && each.name !== "acknowledge",
);

// Whether an operation is one of deliveries', which a key or a session calls
// and never the browser.
const takesDeliveries = ({ name }: Operation) => name === "deliver" || name === "acknowledge";

// keyIdentity creates an API key and answers the identity it acts with.
function keyIdentity(): Identity {
  const { key } = createApiKey(fixture.store, fixture.operator, {
    name: "watcher",
    scopes: ["threads:read"],
    expiry: { kind: "none" },
  });
  return identityForApiKey({
    id: key.id,
    actor: fixture.operator.actor,
    scopes: ["threads:read"],
    origin: testOrigin,
  });
}

describe("an operation a read scope grants", () => {
  it.each(reads.map((each) => [each.name, each] as const))(
    "%s is a GET whose store work writes nothing",
    async (_, operation) => {
      expect(operation.method).toBe("GET");
      expect(operation.body).toBeUndefined();
      const identity = takesDeliveries(operation) ? keyIdentity() : fixture.operator;
      const before = changes();
      const path = pathOf(operation.name);
      await operation.handler({
        store: fixture.store,
        services: testServices,
        identity,
        params: operation.params === undefined ? undefined : parse(operation.params, path),
        query: operation.query === undefined ? undefined : parse(operation.query, {}),
        body: undefined,
        signal: new AbortController().signal,
        request: requestFor(operation),
        log,
        dropConnection: undefined,
        refused: () => undefined,
      });
      expect(changes()).toBe(before);
    },
  );
});

describe("acknowledging, under a read scope", () => {
  it("writes only the key's own acknowledgment", () => {
    const watcher = keyIdentity();
    const { id } = fixture.threadTarget(agent, 1);
    const before = changes();
    acknowledge(fixture.store, watcher, { threads: [{ thread_id: id, through: 1 }] });
    expect(changes()).toBe(before + 1);
    expect(fixture.db.all("SELECT * FROM api_key_acks")).toEqual([
      {
        key_id: watcher.credential.kind === "api_key" && watcher.credential.id,
        thread_id: id,
        seq: 1,
      },
    ]);
  });
});

describe("the declarations", () => {
  it("name each operation once, and each method and path once", () => {
    const list = [registration, ...generalOperations];
    const names = list.map((each) => each.name);
    const routes = list.map((each) => `${each.method} ${each.path}`);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it("declare each path parameter in the path's schema", () => {
    for (const each of generalOperations) {
      const inPath = [...each.path.matchAll(/:([a-z]+)/g)].map((match) => match[1]);
      const declared =
        each.params === undefined ? [] : Object.keys(parse(each.params, pathValues) as object);
      expect([each.name, declared.sort()]).toEqual([each.name, inPath.sort()]);
    }
  });
});

// A valid body for each operation taking one, against what the fixture holds.
const bodies: Record<string, unknown> = {
  updateSession: { state: "working" },
  scheduleTest: { delay_seconds: 0 },
  createThread: { request_id: "a-1", title: "t" },
  startThread: { request_id: "o-1", title: "t", text: "m" },
  sendMessage: { request_id: "m-1", seen_through: 1, text: "m" },
  markRead: { through: 1 },
  markUnread: { from: 1 },
  archiveThread: { through: 1 },
  // A wake time an hour after the fixture's clock.
  get snoozeThread() {
    return { seen_through: 1, until: new Date(fixture.now + 60 * 60 * 1000).toISOString() };
  },
  // The thread targets name the agent's thread 1, read as the operation runs.
  get acknowledge() {
    return { threads: [{ thread_id: fixture.threadTarget(agent, 1).id, through: 1 }] };
  },
  get bulkRead() {
    return { threads: [{ thread_id: fixture.threadTarget(agent, 1).id, through: 1 }] };
  },
  get bulkArchive() {
    return { threads: [{ thread_id: fixture.threadTarget(agent, 1).id, through: 1 }] };
  },
  get actOnThreads() {
    return {
      action: "read",
      threads: [{ thread_id: fixture.threadTarget(agent, 1).id, through: 1 }],
    };
  },
  // A list read now, when the operation runs.
  get actOnMatchingThreads() {
    return {
      action: "read",
      filters: {},
      as_of: asOf(fixture.db),
      expected: listThreads(fixture.store, fixture.operator, threadsQuery.parse({})).total,
    };
  },
  markSessionLogRead: { through: 0 },
  createGroup: { name: "Home" },
  orderGroups: { groups: [1] },
  renameGroup: { name: "Play" },
  recolorGroup: { color: "teal" },
  createTag: { name: "billing" },
  renameTag: { name: "ops" },
  recolorTag: { color: "blue" },
  setSessionGroup: { group: 1 },
  setSessionTags: { tags: [] },
  setAgentTags: { tags: [] },
  createSavedView: { name: "Overdue", view: { overdue: true } },
  renameSavedView: { name: "Blocked" },
  replaceSavedView: { view: { unread: true } },
  createApiKey: { name: "ci", scopes: ["threads:read"], expiry: { kind: "none" } },
  renamePasskey: { name: "Laptop" },
  saveVoiceSettings: { base_url: "http://127.0.0.1:8000/v1", model: "whisper" },
  saveAuditSettings: { retention_days: 400 },
  notifyView: { view: 1 },
  saveThreadDraft: {
    revision: 0,
    draft: { text: "d", detail: "", details_open: false, settles: false, basis: 1, files: [] },
  },
  discardThreadDraft: { revision: 0 },
  saveNewThreadDraft: { revision: 0, draft: { title: "d", text: "", detail: "", files: [] } },
  discardNewThreadDraft: { revision: 0 },
  approveRegistration: {
    agent: { name: "builder", existing: true },
    session: { name: "second", existing: false },
  },
};

// A valid query for each operation that requires one.
const queries: Record<string, unknown> = {
  uploadFile: { name: "notes.txt" },
};

// The fixture's pending registration, which approving and rejecting decide.
const pendingRegistration: Record<string, string> = {
  approveRegistration: "2",
  rejectRegistration: "2",
};

// run calls the operation's handler, and so its store work, as identity.
async function run(operation: Operation, identity: Identity): Promise<string> {
  const named = pathOf(operation.name);
  const path = {
    ...named,
    id: pendingRegistration[operation.name] ?? named.id,
    upload: pendingUploads.get(identity.actor) ?? pathValues.upload,
  };
  try {
    await operation.handler({
      store: fixture.store,
      services: testServices,
      identity,
      params: operation.params === undefined ? undefined : parse(operation.params, path),
      query:
        operation.query === undefined
          ? undefined
          : parse(operation.query, queries[operation.name] ?? {}),
      body:
        operation.body === undefined || isBytes(operation.body)
          ? undefined
          : parse(operation.body, bodies[operation.name]),
      signal: new AbortController().signal,
      request: requestFor(operation),
      log,
      dropConnection: undefined,
      refused: () => undefined,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return error.code;
    }
    throw error;
  }
  return "ok";
}

// holding gives identity exactly the scopes chosen, over what it reaches.
const holding = (identity: Identity, chosen: readonly Scope[]): Identity => ({
  ...identity,
  grants: { ...identity.grants, scopes: chosen },
});

// The store, not only the mount, refuses an identity without an operation's
// scope, so every adapter over the store is held to it. Each operation runs
// first with every scope but those granting its own, which is refused and
// writes nothing, then with its scope alone, which succeeds, so the refusal
// is the scope's and not the input's.
describe("the store work of an operation", () => {
  beforeEach(() => {
    createGroup(fixture.store, fixture.operator, { name: "Work" });
    createSavedView(fixture.store, fixture.operator, {
      name: "Blocking me",
      view: threadsView.parse({ impact: "blocking" }),
    });
    setSessionTags(fixture.store, fixture.operator, agent.target, { tags: ["infra"] });
    submitRegistration(
      fixture.store,
      newPublicKey(),
      { agent: "builder", session: "second" },
      testOrigin,
    );
    // Key 1 to revoke, a second passkey, so the first is the operator's to
    // remove, voice on, to transcribe with, and device 1 to remove.
    createApiKey(fixture.store, fixture.operator, {
      name: "script",
      scopes: ["threads:read"],
      expiry: { kind: "none" },
    });
    insertTestPasskey(fixture.db, findOperator(fixture.db)?.personId ?? 0, fixture.now);
    saveVoiceSettings(
      fixture.store,
      fixture.operator,
      {},
      { base_url: "http://127.0.0.1:8000/v1", model: "whisper" },
    );
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    turnOnDevice(fixture.store, fixture.operator, {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
      keys: {
        p256dh: ecdh.getPublicKey().toString("base64url"),
        auth: randomBytes(16).toString("base64url"),
      },
      label: "Chrome on Android",
      can_close: false,
    });
  });

  it.each(generalOperations.map((each) => [each.name, each] as const))(
    "%s refuses an identity without its scope",
    async (_, operation) => {
      const { scope } = operation;
      // The session's own operations are the session's to call, and
      // deliveries and acknowledging a key's; the rest, the operator's.
      const identity = sessionOperations.some((each) => each.name === operation.name)
        ? agent.identity
        : takesDeliveries(operation)
          ? keyIdentity()
          : fixture.operator;
      const before = changes();
      const lacking = scopes.filter((each) => !holdsScope([each], scope));
      expect(await run(operation, holding(identity, lacking))).toBe("insufficient_scope");
      expect(changes()).toBe(before);
      expect(await run(operation, holding(identity, [scope]))).toBe("ok");
    },
  );
});
