import { chmodSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDirectory } from "../test-directory.ts";
import { Database } from "./database.ts";
import { applicationId, migrations } from "./migrations.ts";

// The test messages migration: actors rebuilt with a session's test actor as
// a third kind, every actor keeping its id and every row naming one intact;
// and the rules the schema holds of test threads, test messages and the
// scheduled ones.

// How many migrations ran before test messages': the drafts' was the 17th.
const before = 17;

let file: string;

beforeEach(() => {
  file = path.join(testDirectory("test-messages-schema"), "agention.db");
});

// The rows of each table that names an actor, and of actors, in a stable
// order.
const actorTables = [
  "actors",
  "threads",
  "messages",
  "thread_marks",
  "session_marks",
  "files",
  "drafts",
  "draft_spent_sends",
];

function rowsOf(connection: { prepare: DatabaseSync["prepare"] }): Record<string, unknown[]> {
  return Object.fromEntries(
    actorTables.map((table) => [
      table,
      connection
        .prepare(`SELECT * FROM ${table} ORDER BY 1, 2`)
        .all()
        .map((row) => ({ ...row })),
    ]),
  );
}

// earlier writes a database as the release before wrote it, with a row in
// every table that names an actor, the actors' ids out of the order of their
// kinds, and answers its rows.
function earlier(): Record<string, unknown[]> {
  const connection = new DatabaseSync(file);
  try {
    connection.exec(`PRAGMA application_id = ${applicationId}`);
    for (const migration of migrations.slice(0, before)) {
      connection.exec(migration);
    }
    connection.exec(`PRAGMA user_version = ${before}`);
    connection.exec(`
      INSERT INTO people (name, created_at) VALUES ('operator', 1);
      INSERT INTO agents (name, created_at) VALUES ('builder', 1);
      INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1), (1, 'side', 1);
      INSERT INTO actors (id, session_id) VALUES (4, 1);
      INSERT INTO actors (id, person_id) VALUES (7, 1);
      INSERT INTO actors (id, session_id) VALUES (9, 2);
      INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
          session_id, created_at, expires_at, decided_at)
        VALUES ('key', 'builder', 'main', 'approved', 1, 1, 2, 1);
      INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
          created_at, last_seq)
        VALUES (1, 1, 4, 7, 'Logs', 1, 2);
      INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, registration_id,
          method, created_at, request_id, digest, text)
        VALUES (1, 1, 1, 1, 4, 1, 'signed_request', 1, 'r-1', zeroblob(32), 'See the log.'),
          (1, 2, 1, 2, 7, NULL, 'passkey', 2, 'o-1', zeroblob(32), 'Seen.');
      INSERT INTO thread_marks (actor_id, thread_id, read_seq) VALUES (4, 1, 2), (7, 1, 2);
      INSERT INTO session_marks (actor_id, session_id, read_seq) VALUES (7, 1, 0);
      INSERT INTO files (ref, name, type, size, actor_id, session_id, created_at)
        VALUES ('aaaaaaaaaaaaaaaaaaaaaa', 'log.txt', 'text/plain', 0, 9, 2, 1);
      INSERT INTO drafts (actor_id, thread_id, content, revision, updated_at)
        VALUES (7, 1, '{}', 1, 1);
      INSERT INTO draft_spent_sends (actor_id, request_id) VALUES (7, 'o-2');
    `);
    return rowsOf(connection);
  } finally {
    connection.close();
    chmodSync(file, 0o600);
  }
}

describe("the test messages migration", () => {
  it("rebuilds actors keeping every id, and every row naming an actor", () => {
    const rows = earlier();
    const database = Database.open(file, { log: () => {} });
    try {
      expect(database.prepare("PRAGMA user_version").get()).toEqual({
        user_version: migrations.length,
      });
      const after = rowsOf(database);
      expect({
        ...after,
        actors: after.actors?.map((actor) => {
          const { test_session_id: test, ...rest } = actor as { test_session_id: unknown };
          expect(test).toBeNull();
          return rest;
        }),
        // The snooze migration's columns, empty (snooze-schema.test.ts).
        thread_marks: after.thread_marks?.map((mark) => {
          const {
            snooze_seq: _,
            snooze_until: __,
            wakes: ___,
            ...rest
          } = mark as object & {
            snooze_seq: unknown;
            snooze_until: unknown;
            wakes: unknown;
          };
          return rest;
        }),
      }).toEqual(rows);
      expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(database.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(database.prepare("PRAGMA defer_foreign_keys").get()).toEqual({
        defer_foreign_keys: 0,
      });
      // The actors' foreign keys hold as before.
      expect(() =>
        database.prepare("INSERT INTO thread_marks (actor_id, thread_id) VALUES (99, 1)").run(),
      ).toThrow(/FOREIGN KEY/);
    } finally {
      database.close();
    }
  });
});

describe("test threads and messages", () => {
  let database: Database;
  const run = (sql: string, ...params: (string | number | null)[]) =>
    database.prepare(sql).run(...params);

  // A database with the operator (actor 1), sessions 1 and 2 (actors 2 and
  // 3), each session's test actor (actors 4 and 5), and session 1's ordinary
  // thread (1) and test thread (2), each with its first message.
  beforeEach(() => {
    database = Database.open(file, { log: () => {} });
    run("INSERT INTO people (name, created_at) VALUES ('operator', 1)");
    run("INSERT INTO agents (name, created_at) VALUES ('builder', 1)");
    run("INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1), (1, 'side', 1)");
    run("INSERT INTO actors (person_id) VALUES (1)");
    run("INSERT INTO actors (session_id) VALUES (1), (2)");
    run("INSERT INTO actors (test_session_id) VALUES (1), (2)");
    run(
      `INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
         session_id, created_at, expires_at, decided_at)
       VALUES ('key', 'builder', 'main', 'approved', 1, 1, 2, 1)`,
    );
    thread(1, 1, 2, 1);
    message(1, 1, 2);
    thread(1, 2, 2, 4);
    message(2, 1, 4);
  });

  afterEach(() => {
    database.close();
  });

  const thread = (session: number, number: number, requester: number, audience: number) =>
    run(
      `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
         created_at, last_seq)
       VALUES (?, ?, ?, ?, 't', 1, 1)`,
      session,
      number,
      requester,
      audience,
    );

  let position = 0;
  const message = (
    threadId: number,
    seq: number,
    actor: number,
    parts: { text?: string | null; topic?: string; detail?: string } = {},
  ) => {
    position += 1;
    run(
      `INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, method, created_at,
         request_id, digest, text, detail, topic)
       VALUES (?, ?, 1, ?, ?, 'signed_request', 1, ?, zeroblob(32), ?, ?, ?)`,
      threadId,
      seq,
      position,
      actor,
      `r-${position}`,
      parts.text === undefined ? "Hello." : parts.text,
      parts.detail ?? null,
      parts.topic ?? null,
    );
  };

  it("makes every actor exactly one kind", () => {
    expect(() => run("INSERT INTO actors (session_id, test_session_id) VALUES (1, 2)")).toThrow(
      /CHECK/,
    );
    expect(() => run("INSERT INTO actors DEFAULT VALUES")).toThrow(/CHECK/);
    expect(() => run("INSERT INTO actors (test_session_id) VALUES (1)")).toThrow(/UNIQUE/);
  });

  it("keeps a test thread its own session's, with its test actor the audience", () => {
    // Another session's test actor, a test actor as requester, and a session
    // other than the thread's as requester.
    expect(() => thread(1, 3, 2, 5)).toThrow(/test thread/);
    expect(() => thread(1, 3, 4, 1)).toThrow(/test thread/);
    expect(() => thread(1, 3, 3, 4)).toThrow(/test thread/);
    thread(1, 3, 2, 4);
  });

  it("lets only the test actor write into a test thread, text alone, and nowhere else", () => {
    expect(() => message(2, 2, 2)).toThrow(/test thread/);
    expect(() => message(2, 2, 1)).toThrow(/test thread/);
    expect(() => message(2, 2, 5)).toThrow(/test thread/);
    expect(() => message(1, 2, 4)).toThrow(/test thread/);
    expect(() => message(2, 2, 4, { text: null })).toThrow(/test thread/);
    expect(() => message(2, 2, 4, { topic: "release" })).toThrow(/test thread/);
    expect(() => message(2, 2, 4, { detail: "More." })).toThrow(/test thread/);
    message(2, 2, 4);
    message(1, 2, 1);
  });

  it("schedules test messages into test threads only, and never changes one", () => {
    const schedule = (threadId: number) =>
      run(
        `INSERT INTO test_messages (thread_id, registration_id, text, created_at, due_at)
         VALUES (?, 1, 'Test.', 1, 2)`,
        threadId,
      );
    expect(() => schedule(1)).toThrow(/test thread/);
    schedule(2);
    expect(() => run("UPDATE test_messages SET due_at = 3")).toThrow(/never changes/);
    run("DELETE FROM test_messages");
    expect(database.prepare("SELECT count(*) AS n FROM test_messages").get()).toEqual({ n: 0 });
  });
});
