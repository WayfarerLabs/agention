// A store over a fresh database, with an operator and helpers to register
// agents and write to threads, for the store's tests.
import {
  type AgentMessageSendInput,
  agentMessageSendInput,
  generalApi,
  type PublicKey,
  publicKey,
  type SessionUpdateInput,
  sessionUpdateInput,
  type ThreadCreateInput,
  threadCreateInput,
  threadGetQuery,
  type Participants,
} from "@wayfarerlabs/agention-api";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Database } from "../database/database.ts";
import { openTestDatabase } from "../database/test-database.ts";
import { grantable } from "../http/general-operations.ts";
import {
  type Identity,
  identityForBrowserSession,
  identityForRegistration,
  type RequestOrigin,
} from "../identity.ts";
import { insertOperator } from "./directory.ts";
import { storeName } from "./server-name.ts";
import { archiveThread, markRead } from "./marks.ts";
import { markSeen } from "./presence.ts";
import { approveRegistration, submitRegistration } from "./registrations.ts";
import { updateSession } from "./sessions.ts";
import { type AgentMessage, type ClearedNotified, createStore, type Store } from "./store.ts";
import {
  createThread,
  getThread,
  sendMessage,
  type SessionTarget,
  startThread,
  type ThreadTarget,
} from "./threads.ts";

export const start = Date.UTC(2026, 9, 27, 12);

// The origin of a store test's calls, which arrive from no request: an
// in-process call to a route of the web mount.
export const testOrigin: RequestOrigin = {
  ip: undefined,
  userAgent: undefined,
  method: "POST",
  path: "/api/web/test",
  route: "/api/web/test",
  service: "web",
  serverOrigin: "https://agention.test",
};
export const hour = 60 * 60 * 1000;

export interface Agent {
  identity: Identity;
  registrationId: number;
  publicKey: PublicKey;
  target: SessionTarget;
  sessionId: number;
}

export function newPublicKey(): PublicKey {
  return publicKey.parse(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x);
}

// insertTestPasskey stores a passkey of the person's that no authenticator
// holds, for the browser sessions tests open directly, and returns its id.
export function insertTestPasskey(db: Database, personId: number, now: number): number {
  const data = {
    public_key: "",
    counter: 0,
    transports: [],
    user_handle: randomBytes(32).toString("base64url"),
    device_type: "singleDevice",
    backed_up: false,
  };
  const { id } = db
    .prepare(
      `INSERT INTO passkeys (person_id, credential_id, name, data, created_at)
       VALUES (?, ?, 'Test passkey', ?, ?) RETURNING id`,
    )
    .get(personId, randomBytes(16).toString("base64url"), JSON.stringify(data), now) as {
    id: number;
  };
  return id;
}

let requestCounter = 0;

export function requestId(): string {
  requestCounter += 1;
  return `req-${requestCounter}`;
}

// Every fixture starts with another session's threads, so the threads a test
// creates have ids other than their numbers within their sessions, and code
// that reads one for the other fails. The operator has read and archived
// them, so they stay out of the operator's list, its unread counts and its
// waits. A test whose subject counts every session, thread, or audit event of
// the server takes none (otherThreads: 0).
export const otherSession = { agent: "bystander", session: "elsewhere" } as const;
export const defaultOtherThreads = 2;

export class Fixture {
  readonly root: string;
  readonly db: Database;
  readonly store: Store;
  readonly operator: Identity;
  readonly browserSession: Uint8Array;
  // The passkey the operator's browser session was signed in with.
  readonly passkeyId: number;
  now = start;

  // options.quietAfter is how long a session goes unseen before it is quiet,
  // by default the server's own. The server's name is stored, as the first
  // start to serve stores it, Agention unless options.name gives another.
  // options.afterAgentMessage hears each agent's message once it commits, as
  // agention serve's notification check does, and options.afterNotifiedCleared
  // each notified mark a committed write cleared, as its sender does.
  // options.otherThreads is how
  // many threads another session holds before the test's own (otherThreads).
  constructor(
    options: {
      quietAfter?: number;
      name?: string;
      afterAgentMessage?: (message: AgentMessage) => void;
      afterNotifiedCleared?: (cleared: ClearedNotified) => void;
      otherThreads?: number;
    } = {},
  ) {
    this.root = realpathSync(mkdtempSync(path.join(tmpdir(), "agention-store-")));
    this.db = openTestDatabase(path.join(this.root, "agention.db"));
    storeName(this.db, options.name ?? "Agention");
    this.store = createStore(this.db, {
      clock: () => this.now,
      grantableScopes: grantable,
      ...(options.quietAfter === undefined ? {} : { quietAfter: options.quietAfter }),
      ...(options.afterAgentMessage === undefined
        ? {}
        : { afterAgentMessage: options.afterAgentMessage }),
      ...(options.afterNotifiedCleared === undefined
        ? {}
        : { afterNotifiedCleared: options.afterNotifiedCleared }),
    });
    this.browserSession = randomBytes(32);
    this.passkeyId = this.db.transaction(() => {
      const operator = insertOperator(this.db, "operator", this.now);
      const passkeyId = insertTestPasskey(this.db, operator.personId, this.now);
      this.db
        .prepare(
          `INSERT INTO browser_sessions (hash, id, person_id, passkey_id, csrf_token, created_at,
             idle_expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, 'csrf', ?, ?, ?)`,
        )
        .run(
          this.browserSession,
          randomBytes(16).toString("hex"),
          operator.personId,
          passkeyId,
          this.now,
          this.now + 7 * 24 * hour,
          this.now + 30 * 24 * hour,
        );
      return passkeyId;
    });
    const operator = identityForBrowserSession(this.db, this.browserSession, testOrigin);
    if (operator === undefined) {
      throw new Error("no operator identity");
    }
    this.operator = operator;
    const others = options.otherThreads ?? defaultOtherThreads;
    if (others > 0) {
      const other = this.registerAgent(otherSession.agent, otherSession.session);
      for (let made = 0; made < others; made += 1) {
        const id = this.createThread(other, { title: `Elsewhere ${made + 1}` }).thread_id;
        markRead(this.store, this.operator, { id }, { through: 1 });
        archiveThread(this.store, this.operator, { id }, { through: 1 });
      }
    }
  }

  close(): void {
    this.db.close();
    rmSync(this.root, { recursive: true, force: true });
  }

  advance(milliseconds: number): void {
    this.now += milliseconds;
  }

  // registerAgent submits a new key and approves it for agent/session, creating
  // either when it does not exist yet.
  registerAgent(agent: string, session: string): Agent {
    const key = newPublicKey();
    submitRegistration(this.store, key, { agent, session }, testOrigin);
    const { id } = this.db
      .prepare("SELECT id FROM registrations WHERE public_key = ?")
      .get(key) as {
      id: number;
    };
    const agentExists =
      this.db.prepare("SELECT 1 FROM agents WHERE name = ?").get(agent) !== undefined;
    const sessionExists =
      this.db
        .prepare(
          "SELECT 1 FROM sessions s JOIN agents a ON a.id = s.agent_id WHERE a.name = ? AND s.name = ?",
        )
        .get(agent, session) !== undefined;
    approveRegistration(this.store, this.operator, id, {
      agent: { name: agent, existing: agentExists },
      session: { name: session, existing: sessionExists },
    });
    const identity = identityForRegistration(this.db, id, testOrigin);
    if (identity === undefined) {
      throw new Error("no agent identity");
    }
    const { sessions } = identity.grants;
    return {
      identity,
      registrationId: id,
      publicKey: key,
      target: { agent, session },
      sessionId: sessions === "all" ? 0 : (sessions[0] ?? 0),
    };
  }

  // seen marks the agent's session seen now, as each of its calls does,
  // speaking the API version given, this release's by default.
  seen(agent: Agent, apiVersion: number = generalApi.version): void {
    markSeen(this.store, agent.registrationId, apiVersion);
  }

  // createThread creates a thread from fields the schema parses, by default
  // with a title alone.
  createThread(agent: Agent, fields: Partial<Record<keyof ThreadCreateInput, unknown>> = {}) {
    const input = threadCreateInput.parse({
      request_id: requestId(),
      title: "A question",
      ...fields,
    });
    return createThread(this.store, agent.identity, agent.target, input);
  }

  // startThread starts a thread on the agent's session as the operator, from
  // fields the schema parses, by default with a title and text alone.
  startThread(agent: Agent, fields: Partial<Record<keyof ThreadCreateInput, unknown>> = {}) {
    const input = threadCreateInput.parse({
      request_id: requestId(),
      title: "Over to you",
      text: "Please look.",
      ...fields,
    });
    return startThread(this.store, this.operator, agent.target, input);
  }

  // report updates the agent's session status from fields the schema parses.
  report(agent: Agent, fields: Partial<Record<keyof SessionUpdateInput, unknown>>) {
    return updateSession(
      this.store,
      agent.identity,
      agent.target,
      sessionUpdateInput.parse(fields),
    );
  }

  // thread reads a thread, with up to 100 messages, as the identity sees it.
  thread(identity: Identity, target: ThreadTarget) {
    return getThread(this.store, identity, target, threadGetQuery.parse({ limit: "100" }));
  }

  // lastSeq reads a thread's latest message sequence.
  lastSeq(target: ThreadTarget): number {
    const row = this.db.prepare("SELECT last_seq FROM threads WHERE id = ?").get(target.id) as
      { last_seq: number } | undefined;
    return row?.last_seq ?? 0;
  }

  // threadTarget names the agent's session's thread by its id, found by its
  // number within the session, the nth thread the session holds. It throws
  // when the session, or its nth thread, does not exist: a test meaning no
  // such thread names unusedThreadId.
  threadTarget(agent: Pick<Agent, "target">, number: number): ThreadTarget {
    const row = this.db
      .prepare(
        `SELECT t.id FROM threads t JOIN sessions s ON s.id = t.session_id
         JOIN agents a ON a.id = s.agent_id
         WHERE a.name = ? AND s.name = ? AND t.number = ?`,
      )
      .get(agent.target.agent, agent.target.session, number) as { id: number } | undefined;
    if (row === undefined) {
      throw new Error(
        `${agent.target.agent}/${agent.target.session} holds no thread ${number} (threadTarget)`,
      );
    }
    return { id: row.id };
  }

  // numberOf reads a thread's number within its session, by which a test
  // names a session's threads.
  numberOf(id: number): number {
    const row = this.db.prepare("SELECT number FROM threads WHERE id = ?").get(id) as {
      number: number;
    };
    return row.number;
  }

  // numbersIn reads which of the agent's session's threads a list holds, in
  // its order, by their numbers within the session, leaving out the threads
  // of other sessions, the other threads every fixture starts with included.
  numbersIn(agent: Agent, threads: readonly { id: number }[]): number[] {
    const find = this.db.prepare("SELECT number FROM threads WHERE id = ? AND session_id = ?");
    return threads.flatMap(({ id }) => {
      const row = find.get(id, agent.sessionId) as { number: number } | undefined;
      return row === undefined ? [] : [row.number];
    });
  }

  // write sends a message, by default having seen the thread's latest message,
  // with a session's schema, which also takes a report of the status.
  write(
    identity: Identity,
    target: ThreadTarget,
    fields: Partial<Record<keyof AgentMessageSendInput, unknown>>,
  ) {
    const input = agentMessageSendInput.parse({
      request_id: requestId(),
      ...fields,
      seen_through: fields.seen_through ?? this.lastSeq(target),
    });
    return sendMessage(this.store, identity, target, input);
  }
}

// A thread id no fixture's thread has.
export const unusedThreadId = 999_999;

// readMarksByRole reads how far each party has read a thread, by its role, from
// the thread's participants.
export function readMarksByRole(participants: Participants): {
  requester: number;
  audience: number;
} {
  const of = (role: "requester" | "audience") =>
    participants.find((each) => each.role === role)?.read_through;
  return { requester: of("requester") ?? -1, audience: of("audience") ?? -1 };
}
