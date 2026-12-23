import { minRecordingBytes } from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { issuePasskeyLink } from "../auth/passkey-links.ts";
import { generalOperations, grantable } from "../http/general-operations.ts";
import { TestAuthenticator, TestBrowser } from "../http/test-browser.ts";
import { webOperations } from "../http/web-operations.ts";
import {
  type AgentKey,
  codeOf,
  Harness,
  newAgentKey,
  newThread,
  origin,
  type Response,
  testServices,
} from "../http/test-harness.ts";
import { type Caller as PolicyCaller, decideCall } from "../policy.ts";
import { findOperator } from "../store/index.ts";
import { insertTestPasskey } from "../store/test-fixture.ts";
import { asOf } from "../store/thread-lists.ts";
import { isAuditAction } from "./actions.ts";
import { eventsAfter, lastSeq, parsed, problemsOf, type StoredEvent } from "./test-events.ts";

// Every write records its event: each POST declaration on the web mount and
// the general API, and each POST route of the web mount's own, is driven
// here, and must record exactly the events listed, each an action of
// the audit log, with the credential that made it, or none, as for the read
// marks, transcribing, and the drafts. A declaration or route without a driver
// fails, so a new write cannot go unrecorded unnoticed. Every event recorded
// validates against the pinned OCSF class schemas.

type CredentialKind = "browser_session" | "api_key" | "registration";

// Who calls: the operator's browser and API key, and a session's signed
// requests, whose credential is its registration.
type CallerKind = "browser_session" | "api_key" | "signed_request";

// A call as a mount takes it: method, path within the mount, body, headers.
type Call = [string, string, unknown?, Record<string, string>?];

// Who drives a declaration: the operator's browser on the web mount, or on
// the general API an API key holding every scope a key may hold or the
// agent's registration, through signed requests.
interface Caller {
  credential: CredentialKind;
  call(...call: Call): Promise<Response>;
}

// What a driver does: its call, made once its setup is done, and the events
// it records, by action, each by the caller's credential.
interface Driven {
  call: Call;
  events: string[];
}

interface Context {
  harness: Harness;
  agent: AgentKey;
  caller: Caller;
}

type Driver = (context: Context) => Promise<Driven>;

const allHarnesses: Harness[] = [];

afterEach(() => {
  for (const harness of allHarnesses.splice(0)) {
    harness.close();
  }
});

let requestCounter = 0;
const requestId = () => `audit-${(requestCounter += 1)}`;

// builder/main's thread, by its number within the session, as its id.
const threadId = (harness: Harness, number: number) =>
  harness.fixture.threadTarget({ target: { agent: "builder", session: "main" } }, number).id;

const thread2 = (harness: Harness) => harness.fixture.lastSeq({ id: threadId(harness, 2) });

// A server with an approved agent, builder/main, whose thread 1 asks the
// operator a question and whose thread 2, "Plain", asks nothing, and a tag.
// Its transcription provider is the tests' own, which needs no network.
async function setUp(): Promise<{ harness: Harness; agent: AgentKey }> {
  const harness = new Harness({ transcription: testServices.transcription });
  allHarnesses.push(harness);
  const agent = await harness.approvedAgent("builder", "main");
  await harness.signed(
    agent,
    "POST",
    "/s/builder/main/threads",
    newThread(requestId(), { asks: [{ question: "Ship it?" }] }),
  );
  await harness.signed(
    agent,
    "POST",
    "/s/builder/main/threads",
    newThread(requestId(), { title: "Plain" }),
  );
  await harness.web("POST", "/s/builder/main/tags", { tags: ["infra"] });
  return { harness, agent };
}

// The callers of each mount. An API key's first use records its activation,
// so the key is used once first.
const callers: Record<CallerKind, (harness: Harness, agent: AgentKey) => Promise<Caller>> = {
  browser_session: async (harness) => ({
    credential: "browser_session",
    call: (method, path, body, headers) =>
      harness.web(method, path, body, { headers: headers ?? {} }),
  }),
  api_key: async (harness) => {
    const { secret } = await harness.createKey([...grantable]);
    expect(codeOf(await harness.operator(secret, "GET", "/threads"))).toBe("ok");
    return {
      credential: "api_key",
      call: (method, path, body, headers) => harness.operator(secret, method, path, body, headers),
    };
  },
  signed_request: async (harness, agent) => ({
    credential: "registration",
    call: (method, path, body, headers) =>
      harness.signed(agent, method, path, body, headers === undefined ? {} : { headers }),
  }),
};

const uploadCall = (): Call => [
  "POST",
  "/s/builder/main/uploads?name=notes.txt",
  Buffer.from("notes"),
  { "content-type": "text/plain", "content-length": "5" },
];

async function pending(harness: Harness, session: string): Promise<number> {
  const key = newAgentKey();
  await harness.register(key, "builder", session);
  return harness.registrationId(key);
}

async function group(context: Context, name = "Work"): Promise<number> {
  const created = await context.harness.web("POST", "/groups", { name });
  return (created.body as { id: number }).id;
}

async function savedView(context: Context): Promise<number> {
  const created = await context.harness.web("POST", "/saved-views", { name: "Overdue", view: {} });
  return (created.body as { id: number }).id;
}

// A reply's draft, and a new thread's, holding text.
const replyDraft = (text: string) => ({
  text,
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
});
const newThreadDraft = (title: string) => ({ title, text: "", detail: "", files: [] });

const target = (harness: Harness, thread: number, through: number) => ({
  thread_id: threadId(harness, thread),
  through,
});

// The drivers of the declarations, by name, each one or more inputs that
// record differently.
const declarations: Record<string, Driver[]> = {
  sendMessage: [
    async ({ harness }) => ({
      call: [
        "POST",
        `/t/${threadId(harness, 2)}/messages`,
        { request_id: requestId(), seen_through: thread2(harness), text: "m" },
      ],
      events: ["sendMessage"],
    }),
    // From the operator's draft, which only the web mount takes and ends with
    // the message, recording nothing more.
    async ({ harness, caller }) => {
      const id = threadId(harness, 2);
      await harness.web("POST", `/t/${id}/draft`, { revision: 0, draft: replyDraft("m") });
      return {
        call: [
          "POST",
          `/t/${id}/messages`,
          {
            request_id: requestId(),
            seen_through: thread2(harness),
            text: "m",
            ...(caller.credential === "browser_session" ? { draft_revision: 1 } : {}),
          },
        ],
        events: ["sendMessage"],
      };
    },
  ],
  markRead: [
    async ({ harness }) => ({
      call: ["POST", `/t/${threadId(harness, 2)}/read`, { through: 1 }],
      events: [],
    }),
  ],
  markUnread: [
    async ({ harness }) => ({
      call: ["POST", `/t/${threadId(harness, 2)}/unread`, { from: 1 }],
      events: [],
    }),
  ],
  archiveThread: [
    async ({ harness }) => ({
      call: ["POST", `/t/${threadId(harness, 2)}/archive`, { through: thread2(harness) }],
      events: ["archiveThread"],
    }),
  ],
  snoozeThread: [
    async ({ harness }) => ({
      call: [
        "POST",
        `/t/${threadId(harness, 2)}/snooze`,
        {
          seen_through: thread2(harness),
          until: new Date(harness.fixture.now + 60 * 60 * 1000).toISOString(),
        },
      ],
      events: ["snoozeThread"],
    }),
  ],
  unsnoozeThread: [
    async ({ harness }) => {
      await harness.web("POST", `/t/${threadId(harness, 2)}/snooze`, {
        seen_through: thread2(harness),
        until: new Date(harness.fixture.now + 60 * 60 * 1000).toISOString(),
      });
      return { call: ["POST", `/t/${threadId(harness, 2)}/unsnooze`], events: ["unsnoozeThread"] };
    },
  ],
  uploadFile: [async () => ({ call: uploadCall(), events: ["uploadFile"] })],
  removeUpload: [
    async ({ caller }) => {
      const uploaded = await caller.call(...uploadCall());
      const { upload } = uploaded.body as { upload: string };
      return {
        call: ["POST", `/s/builder/main/uploads/${upload}/remove`],
        events: ["removeUpload"],
      };
    },
  ],
  startThread: [
    async () => ({
      call: ["POST", "/s/builder/main/threads", { request_id: requestId(), title: "t", text: "x" }],
      events: ["startThread"],
    }),
    async ({ harness, caller }) => {
      await harness.web("POST", "/s/builder/main/draft", {
        revision: 0,
        draft: newThreadDraft("t"),
      });
      return {
        call: [
          "POST",
          "/s/builder/main/threads",
          {
            request_id: requestId(),
            title: "t",
            text: "x",
            ...(caller.credential === "browser_session" ? { draft_revision: 1 } : {}),
          },
        ],
        events: ["startThread"],
      };
    },
  ],
  createThread: [
    async () => ({
      call: ["POST", "/s/builder/main/threads", newThread(requestId())],
      events: ["createThread"],
    }),
  ],
  // Deliberately recorded nowhere: a test message carries no one's authority,
  // reaches only the session that scheduled it and is hidden from the
  // operator, so the audit log would gain only noise. Neither does its
  // delivery, nor a session archiving its test thread (test-messages.ts).
  scheduleTest: [
    async () => ({
      call: ["POST", "/s/builder/main/tests", { delay_seconds: 0 }],
      events: [],
    }),
    async ({ caller }) => {
      const first = await caller.call("POST", "/s/builder/main/tests", { delay_seconds: 60 });
      const { thread_id } = first.body as { thread_id: number };
      return {
        call: ["POST", "/s/builder/main/tests", { delay_seconds: 0, thread_id, text: "Ping." }],
        events: [],
      };
    },
  ],
  updateSession: [
    async () => ({
      call: ["POST", "/s/builder/main/status", { state: "working", note: "On it." }],
      events: ["updateSession"],
    }),
    // An update that changes nothing logs nothing, and records nothing.
    async ({ caller }) => {
      await caller.call("POST", "/s/builder/main/status", { state: "idle" });
      return { call: ["POST", "/s/builder/main/status", { state: "idle" }], events: [] };
    },
  ],
  acknowledge: [
    async ({ harness }) => ({
      call: ["POST", "/acks", { threads: [target(harness, 2, 1)] }],
      events: [],
    }),
  ],
  bulkRead: [
    async ({ harness }) => ({
      call: ["POST", "/reads", { threads: [target(harness, 2, 1)] }],
      events: [],
    }),
  ],
  bulkArchive: [
    async ({ harness }) => ({
      call: ["POST", "/archives", { threads: [target(harness, 2, thread2(harness))] }],
      events: ["bulkArchive"],
    }),
    // A bulk archive that archives no thread records nothing.
    async ({ harness }) => ({
      call: ["POST", "/archives", { threads: [target(harness, 1, 1)] }],
      events: [],
    }),
  ],
  actOnThreads: [
    async ({ harness }) => ({
      call: ["POST", "/threads/actions", { action: "read", threads: [target(harness, 2, 1)] }],
      events: [],
    }),
    async ({ harness }) => ({
      call: ["POST", "/threads/actions", { action: "unread", threads: [target(harness, 2, 1)] }],
      events: [],
    }),
    async ({ harness }) => ({
      call: [
        "POST",
        "/threads/actions",
        { action: "read_and_archive", threads: [target(harness, 2, thread2(harness))] },
      ],
      events: ["actOnThreads"],
    }),
    async ({ harness }) => ({
      call: [
        "POST",
        "/threads/actions",
        { action: "decline_read_and_archive", threads: [target(harness, 1, 1)] },
      ],
      events: ["actOnThreads"],
    }),
  ],
  actOnMatchingThreads: [
    async ({ harness }) => ({
      call: [
        "POST",
        "/threads/actions/matching",
        { action: "read", filters: {}, as_of: asOf(harness.fixture.db), expected: 2 },
      ],
      events: [],
    }),
    async ({ harness }) => ({
      call: [
        "POST",
        "/threads/actions/matching",
        {
          action: "read_and_archive",
          filters: { search: "Plain" },
          as_of: asOf(harness.fixture.db),
          expected: 1,
        },
      ],
      events: ["actOnMatchingThreads"],
    }),
  ],
  markSessionLogRead: [
    async () => ({ call: ["POST", "/s/builder/main/updates/read", { through: 0 }], events: [] }),
  ],
  createGroup: [
    async () => ({ call: ["POST", "/groups", { name: "Work" }], events: ["createGroup"] }),
  ],
  orderGroups: [
    async (context) => ({
      call: ["POST", "/groups/order", { groups: [await group(context)] }],
      events: ["orderGroups"],
    }),
  ],
  renameGroup: [
    async (context) => ({
      call: ["POST", `/groups/${await group(context)}/name`, { name: "Play" }],
      events: ["renameGroup"],
    }),
  ],
  recolorGroup: [
    async (context) => ({
      call: ["POST", `/groups/${await group(context)}/color`, { color: "teal" }],
      events: ["recolorGroup"],
    }),
  ],
  removeGroup: [
    async (context) => ({
      call: ["POST", `/groups/${await group(context)}/remove`],
      events: ["removeGroup"],
    }),
  ],
  createTag: [
    async () => ({ call: ["POST", "/tags", { name: "billing" }], events: ["createTag"] }),
  ],
  renameTag: [
    async () => ({ call: ["POST", "/tags/infra/name", { name: "ops" }], events: ["renameTag"] }),
    // A tag renamed to its own name changes nothing, and records nothing.
    async () => ({ call: ["POST", "/tags/infra/name", { name: "infra" }], events: [] }),
  ],
  recolorTag: [
    async () => ({
      call: ["POST", "/tags/infra/color", { color: "blue" }],
      events: ["recolorTag"],
    }),
  ],
  removeTag: [async () => ({ call: ["POST", "/tags/infra/remove"], events: ["removeTag"] })],
  createSavedView: [
    async () => ({
      call: ["POST", "/saved-views", { name: "Overdue", view: { overdue: true } }],
      events: ["createSavedView"],
    }),
  ],
  renameSavedView: [
    async (context) => ({
      call: ["POST", `/saved-views/${await savedView(context)}/name`, { name: "Blocked" }],
      events: ["renameSavedView"],
    }),
  ],
  replaceSavedView: [
    async (context) => ({
      call: ["POST", `/saved-views/${await savedView(context)}/view`, { view: { unread: true } }],
      events: ["replaceSavedView"],
    }),
  ],
  removeSavedView: [
    async (context) => ({
      call: ["POST", `/saved-views/${await savedView(context)}/remove`],
      events: ["removeSavedView"],
    }),
  ],
  setSessionGroup: [
    async (context) => ({
      call: ["POST", "/s/builder/main/group", { group: await group(context) }],
      events: ["setSessionGroup"],
    }),
  ],
  setSessionTags: [
    async () => ({
      call: ["POST", "/s/builder/main/tags", { tags: ["infra", "release"] }],
      events: ["setSessionTags"],
    }),
  ],
  setAgentTags: [
    async () => ({
      call: ["POST", "/agents/builder/tags", { tags: ["ops"] }],
      events: ["setAgentTags"],
    }),
  ],
  approveRegistration: [
    async ({ harness }) => ({
      call: [
        "POST",
        `/registrations/${await pending(harness, "approved")}/approve`,
        {
          agent: { name: "builder", existing: true },
          session: { name: "approved", existing: false, tags: ["infra"] },
        },
      ],
      events: ["approveRegistration"],
    }),
  ],
  rejectRegistration: [
    async ({ harness }) => ({
      call: ["POST", `/registrations/${await pending(harness, "rejected")}/reject`],
      events: ["rejectRegistration"],
    }),
  ],
  revokeRegistration: [
    async ({ harness }) => {
      const other = await harness.approvedAgent("builder", "other");
      return {
        call: ["POST", `/registrations/${harness.registrationId(other)}/revoke`],
        events: ["revokeRegistration"],
      };
    },
  ],
  createApiKey: [
    async () => ({
      call: ["POST", "/keys", { name: "ci", scopes: ["threads:read"], expiry: { kind: "none" } }],
      events: ["createApiKey"],
    }),
  ],
  revokeApiKey: [
    async ({ harness }) => {
      const { key } = await harness.createKey(["threads:read"]);
      return { call: ["POST", `/keys/${key.id}/revoke`], events: ["revokeApiKey"] };
    },
  ],
  renamePasskey: [
    async ({ harness }) => ({
      call: ["POST", `/passkeys/${passkeyIds(harness)[0]}/name`, { name: "Laptop 2" }],
      events: ["renamePasskey"],
    }),
  ],
  // A second passkey, which the browser did not sign in with.
  removePasskey: [
    async ({ harness }) => {
      const operator = findOperator(harness.fixture.db);
      const second = insertTestPasskey(
        harness.fixture.db,
        operator?.personId ?? 0,
        harness.fixture.now,
      );
      return { call: ["POST", `/passkeys/${second}/remove`], events: ["removePasskey"] };
    },
  ],
  saveVoiceSettings: [
    async () => ({
      call: [
        "POST",
        "/settings/voice",
        { base_url: "https://stt.test/v1", model: "m", api_key: "sk-test-key-1234" },
      ],
      events: ["setVoiceSettings"],
    }),
  ],
  clearVoiceSettings: [
    async () => ({ call: ["POST", "/settings/voice/clear"], events: ["clearVoiceSettings"] }),
  ],
  // Lengthening the database's window, which needs no sink.
  saveAuditSettings: [
    async () => ({
      call: ["POST", "/audit/settings", { retention_days: 400 }],
      events: ["setAuditSettings"],
    }),
  ],
  // Transcribing keeps nothing and records nothing.
  transcribe: [
    async ({ harness }) => {
      const saved = await harness.web("POST", "/settings/voice", {
        base_url: "https://stt.test/v1",
        model: "m",
        api_key: "sk-test-key-1234",
      });
      expect(codeOf(saved)).toBe("ok");
      return {
        call: [
          "POST",
          "/transcriptions",
          Buffer.alloc(minRecordingBytes),
          { "content-type": "audio/webm" },
        ],
        events: [],
      };
    },
  ],
  // The operator's drafts record nothing, a decision rather than because they
  // change nothing: a draft changes nothing anyone else sees (ADR 0014). Each
  // is driven saving, saving empty, which ends the draft, and discarding; the
  // writes that send a draft record their events as ever.
  saveThreadDraft: [
    async ({ harness }) => ({
      call: ["POST", `/t/${threadId(harness, 2)}/draft`, { revision: 0, draft: replyDraft("d") }],
      events: [],
    }),
    async ({ harness }) => {
      const id = threadId(harness, 2);
      await harness.web("POST", `/t/${id}/draft`, { revision: 0, draft: replyDraft("d") });
      return {
        call: ["POST", `/t/${id}/draft`, { revision: 1, draft: replyDraft("") }],
        events: [],
      };
    },
  ],
  discardThreadDraft: [
    async ({ harness }) => {
      const id = threadId(harness, 2);
      await harness.web("POST", `/t/${id}/draft`, { revision: 0, draft: replyDraft("d") });
      return { call: ["POST", `/t/${id}/draft/discard`, { revision: 1 }], events: [] };
    },
  ],
  saveNewThreadDraft: [
    async () => ({
      call: ["POST", "/s/builder/main/draft", { revision: 0, draft: newThreadDraft("d") }],
      events: [],
    }),
    async ({ harness }) => {
      await harness.web("POST", "/s/builder/main/draft", {
        revision: 0,
        draft: newThreadDraft("d"),
      });
      return {
        call: ["POST", "/s/builder/main/draft", { revision: 1, draft: newThreadDraft("") }],
        events: [],
      };
    },
  ],
  discardNewThreadDraft: [
    async ({ harness }) => {
      await harness.web("POST", "/s/builder/main/draft", {
        revision: 0,
        draft: newThreadDraft("d"),
      });
      return { call: ["POST", "/s/builder/main/draft/discard", { revision: 1 }], events: [] };
    },
  ],
  removeDevice: [
    async ({ harness }) => {
      const added = await harness.web("POST", "/notifications/devices", subscription());
      const { device } = added.body as { device: { id: number } };
      return {
        call: ["POST", `/notifications/devices/${device.id}/remove`],
        events: ["removePushDevice"],
      };
    },
  ],
  notifyView: [
    async (context) => ({
      call: ["POST", "/notifications/views", { view: await savedView(context) }],
      events: ["notifyView"],
    }),
  ],
  stopNotifying: [
    async (context) => {
      const view = await savedView(context);
      expect(codeOf(await context.harness.web("POST", "/notifications/views", { view }))).toBe(
        "ok",
      );
      return { call: ["POST", `/notifications/views/${view}/remove`], events: ["stopNotifying"] };
    },
  ],
};

// drive runs a driver against a new server and answers the events its call
// recorded and those it lists, having checked the call succeeded.
async function drive(
  kind: CallerKind,
  driver: Driver,
): Promise<{ recorded: StoredEvent[]; listed: string[]; credential: CredentialKind }> {
  const { harness, agent } = await setUp();
  const caller = await callers[kind](harness, agent);
  const { call, events } = await driver({ harness, agent, caller });
  const before = lastSeq(harness.fixture.db);
  const response = await caller.call(...call);
  expect([call[1], codeOf(response)]).toEqual([call[1], "ok"]);
  return {
    recorded: eventsAfter(harness.fixture.db, before),
    listed: events,
    credential: caller.credential,
  };
}

// expectRecorded checks the events a call recorded: those listed, in order,
// each a success by the credential, valid against its class's schema, and
// naming its action as its event code and, for API Activity, its operation.
function expectRecorded(events: StoredEvent[], actions: string[], credential: string): void {
  expect(events.map((event) => [event.action, event.credential_kind])).toEqual(
    actions.map((action) => [action, credential]),
  );
  for (const event of events) {
    expect([event.action, problemsOf(event.event)]).toEqual([event.action, []]);
    const ocsf = parsed(event);
    expect(event.outcome).toBe("success");
    expect(ocsf.metadata.event_code).toBe(event.action);
    if (event.class_uid === 6003) {
      expect((ocsf.api as { operation: string }).operation).toBe(event.action);
    }
  }
}

describe("every write", () => {
  it("is a declaration with a driver", () => {
    const posts = generalOperations.filter((each) => each.method === "POST");
    for (const name of new Set(posts.map((each) => each.name))) {
      expect([name, declarations[name] !== undefined]).toEqual([name, true]);
    }
    expect(posts.length).toBeGreaterThan(0);
  });

  // The general operations the policy lets each kind of caller call: the
  // operator, by a passkey just signed in with on the web mount, whose sends
  // and starts end their draft, or a key, and a session, by its signed
  // requests. A session's startThread starts a thread as createThread does,
  // so it is driven as createThread is.
  const allowed = (operations: readonly { name: string; method: string }[], caller: PolicyCaller) =>
    operations.filter(
      ({ name }) => decideCall(caller, { group: "general", name }, 0) === "allowed",
    );
  const mounts: [CallerKind, readonly { name: string; method: string }[]][] = [
    [
      "browser_session",
      allowed(webOperations, { actorType: "person", method: "passkey", signedInAt: 0 }),
    ],
    ["api_key", allowed(generalOperations, { actorType: "person", method: "api_key" })],
    [
      "signed_request",
      allowed(generalOperations, { actorType: "session", method: "signed_request" }),
    ],
  ];
  const cases = mounts.flatMap(([kind, operations]) =>
    operations
      .filter((each) => each.method === "POST")
      .flatMap((each) => {
        const driven =
          kind === "signed_request" && each.name === "startThread" ? "createThread" : each.name;
        return (declarations[driven] ?? []).map((driver, index) => ({
          label: `${each.name} ${index + 1}, by ${kind}`,
          kind,
          driver,
        }));
      }),
  );

  it("drives writes for every kind of caller, a session's signed requests included", () => {
    for (const [kind] of mounts) {
      expect([kind, cases.some((each) => each.kind === kind)]).toEqual([kind, true]);
    }
  });

  it.each(cases)("records exactly its events: $label", async ({ kind, driver }) => {
    const { recorded, listed, credential } = await drive(kind, driver);
    expect(listed.filter((action) => !isAuditAction(action))).toEqual([]);
    expectRecorded(recorded, listed, credential);
  });

  it("records a new registration as its key's, and a known key's call as nothing", async () => {
    const { harness } = await setUp();
    const key = newAgentKey();
    const submit = () =>
      harness.signed(key, "POST", "/registrations", { agent: "builder", session: "new" });
    const before = lastSeq(harness.fixture.db);
    expect(codeOf(await submit())).toBe("ok");
    const events = eventsAfter(harness.fixture.db, before);
    expectRecorded(events, ["register"], "registration");
    expect(parsed(events[0] as StoredEvent).actor).toEqual({
      session: { credential_uid: `registration:${harness.registrationId(key)}` },
    });
    const after = lastSeq(harness.fixture.db);
    expect(codeOf(await submit())).toBe("ok");
    expect(eventsAfter(harness.fixture.db, after)).toEqual([]);
  });

  it("records whether each message settles its thread", async () => {
    // The data of the message event a message to thread 2, which asks
    // nothing, records.
    const messageData = async (settles: true | undefined) => {
      const {
        recorded: [event],
      } = await drive("api_key", async ({ harness }) => ({
        call: [
          "POST",
          `/t/${threadId(harness, 2)}/messages`,
          { request_id: requestId(), seen_through: thread2(harness), text: "Done.", settles },
        ],
        events: ["sendMessage"],
      }));
      const resources = parsed(event as StoredEvent).resources as { type: string; data: object }[];
      return resources.find((each) => each.type === "message")?.data;
    };
    expect(await messageData(undefined)).toMatchObject({ settles: false });
    expect(await messageData(true)).toMatchObject({ settles: true });
  });

  it("names the message of declines among what an archiving action wrote", async () => {
    let id = 0;
    const {
      recorded: [event],
    } = await drive("api_key", async ({ harness }) => {
      id = threadId(harness, 1);
      return {
        call: [
          "POST",
          "/threads/actions",
          { action: "decline_read_and_archive", threads: [target(harness, 1, 1)] },
        ],
        events: [],
      };
    });
    // Each names its thread by its number, and the message by its own after it.
    expect((parsed(event as StoredEvent).resources as unknown[]).map((each) => each)).toEqual([
      expect.objectContaining({ type: "thread", name: `#${id}`, data: { through: 2 } }),
      expect.objectContaining({
        type: "message",
        name: `#${id}.2`,
        data: expect.objectContaining({ declined: [1], answers: [] }),
      }),
    ]);
  });
});

// The web mount's own routes, by path, each driven by a browser signed in
// with a passkey through a link, holding a passkey an authenticator answers
// for.
interface Browsing {
  harness: Harness;
  browser: TestBrowser;
  authenticator: TestAuthenticator;
}

interface WebDriven {
  // The call, made once the setup is done.
  call: () => Promise<{ status: number }>;
  events: string[];
}

type WebDriver = (browsing: Browsing) => Promise<WebDriven>;

async function signedInBrowser(harness: Harness): Promise<Browsing> {
  const browser = new TestBrowser(harness);
  const authenticator = new TestAuthenticator();
  const linked = await browser.link(
    issuePasskeyLink(harness.fixture.store, "operator"),
    authenticator,
  );
  expect(linked.status).toBe(200);
  return { harness, browser, authenticator };
}

const passkeyIds = (harness: Harness) =>
  (harness.fixture.db.prepare("SELECT id FROM passkeys ORDER BY id").all() as { id: number }[]).map(
    (row) => row.id,
  );

const webRoutes: Record<string, WebDriver> = {
  "/api/web/auth/signin/begin": async ({ browser }) => ({
    call: () => browser.post("/auth/signin/begin"),
    events: [],
  }),
  "/api/web/auth/signin/finish": async ({ browser, authenticator }) => ({
    call: () => browser.signIn(authenticator),
    events: ["signIn"],
  }),
  "/api/web/auth/link/begin": async ({ harness }) => {
    const token = issuePasskeyLink(harness.fixture.store, "operator");
    return {
      call: () => new TestBrowser(harness).post("/auth/link/begin", { token, name: "Phone" }),
      events: [],
    };
  },
  "/api/web/auth/link/finish": async ({ harness, browser }) => {
    expect(
      (
        await browser.post("/keys", {
          name: "ci",
          scopes: ["threads:read"],
          expiry: { kind: "none" },
        })
      ).status,
    ).toBe(200);
    const phone = new TestBrowser(harness);
    const authenticator = new TestAuthenticator();
    const options = await phone.begin("/auth/link/begin", {
      token: issuePasskeyLink(harness.fixture.store, "operator"),
      name: "Phone",
    });
    return {
      call: () =>
        phone.post("/auth/link/finish", {
          credential: authenticator.create(options, origin),
        }),
      events: ["usePasskeyLink", "replacePasskey", "revokeApiKey", "addPasskey"],
    };
  },
  "/api/web/auth/signout": async ({ browser }) => ({
    call: () => browser.post("/auth/signout"),
    events: ["signOut"],
  }),
  "/api/web/passkeys/register/begin": async ({ browser }) => ({
    call: () => browser.post("/passkeys/register/begin", { name: "Phone" }),
    events: [],
  }),
  "/api/web/passkeys/register/finish": async ({ browser }) => {
    const options = await browser.begin("/passkeys/register/begin", { name: "Phone" });
    return {
      call: () =>
        browser.post("/passkeys/register/finish", {
          credential: new TestAuthenticator().create(options, origin),
        }),
      events: ["addPasskey"],
    };
  },
  "/api/web/notifications/devices": async ({ browser }) => ({
    call: () => browser.post("/notifications/devices", subscription()),
    events: ["addPushDevice"],
  }),
  // A refresh under new keys changes the row; one that changes nothing
  // records nothing.
  "/api/web/notifications/devices/refresh": async ({ browser }) => {
    await deviceOn(browser);
    return {
      call: () => browser.post("/notifications/devices/refresh", subscription()),
      events: ["refreshPushDevice"],
    };
  },
  "/api/web/notifications/devices/off": async ({ browser }) => {
    await deviceOn(browser);
    return {
      call: () => browser.post("/notifications/devices/off"),
      events: ["removePushDevice"],
    };
  },
};

// A push subscription as a browser gives it, to a known push service, under
// new keys each time.
function subscription(endpoint = "https://fcm.googleapis.com/fcm/send/device-1") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
    label: "Chrome on Android",
  };
}

async function deviceOn(browser: TestBrowser): Promise<number> {
  const added = await browser.post("/notifications/devices", subscription());
  expect(added.status).toBe(200);
  return (added.body as { device: { id: number } }).device.id;
}

describe("every web-only write", () => {
  const harness = new Harness();
  const operatorPaths = new Set(
    generalOperations.map((each) => `${each.method} /api/web${each.path}`),
  );
  const routes = [
    ...new Set(
      harness.app.routes
        .filter((route) => route.method === "POST" && route.path.startsWith("/api/web/"))
        .map((route) => route.path)
        .filter((path) => !operatorPaths.has(`POST ${path}`)),
    ),
  ];
  harness.close();

  it("has a driver", () => {
    expect(routes.sort()).toEqual(Object.keys(webRoutes).sort());
  });

  it.each(routes)("records exactly its events: %s", async (route) => {
    const fresh = new Harness();
    allHarnesses.push(fresh);
    const browsing = await signedInBrowser(fresh);
    const driver = webRoutes[route];
    if (driver === undefined) {
      throw new Error(`no driver for ${route}`);
    }
    const driven = await driver(browsing);
    const before = lastSeq(fresh.fixture.db);
    expect([route, (await driven.call()).status]).toEqual([route, 200]);
    expectRecorded(eventsAfter(fresh.fixture.db, before), driven.events, "browser_session");
  });
});
