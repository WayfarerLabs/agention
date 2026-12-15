import { chmodSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, it } from "vitest";
import { testDirectory } from "../test-directory.ts";
import { Database } from "./database.ts";
import { applicationId, migrations } from "./migrations.ts";

// The snooze migration over a database the release before it wrote: every
// mark kept, with no snooze and no wake; and a snooze's message and wake
// time held together, as its wake count is held from 0.

// How many migrations ran before the snooze's: the audit log's retention
// settings were the 23rd.
const before = 23;

let file: string;

beforeEach(() => {
  file = path.join(testDirectory("snooze-schema"), "agention.db");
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
      INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1);
      INSERT INTO actors (person_id) VALUES (1);
      INSERT INTO actors (session_id) VALUES (1);
      INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
          created_at, last_seq)
        VALUES (1, 1, 2, 1, 'Logs', 1, 1);
      INSERT INTO thread_marks (actor_id, thread_id, read_seq, archived_seq, notified_seq)
        VALUES (1, 1, 1, 0, 1);
    `);
  } finally {
    connection.close();
  }
  chmodSync(file, 0o600);
});

function opened<T>(use: (database: Database) => T): T {
  const database = Database.open(file, { log: () => {} });
  try {
    return use(database);
  } finally {
    database.close();
  }
}

it("keeps every mark, with no snooze and no wake", () => {
  expect(opened((database) => database.prepare("SELECT * FROM thread_marks").all())).toEqual([
    {
      actor_id: 1,
      thread_id: 1,
      read_seq: 1,
      archived_seq: 0,
      notified_seq: 1,
      snooze_seq: null,
      snooze_until: null,
      wakes: 0,
    },
  ]);
});

it("holds a snooze's message and wake time together, and its wake count from 0", () => {
  opened((database) => {
    const update = (set: string) => () =>
      database.prepare(`UPDATE thread_marks SET ${set} WHERE actor_id = 1`).run();
    for (const refused of [
      "snooze_seq = 1",
      "snooze_until = 2",
      "snooze_seq = 0, snooze_until = 2",
      "wakes = -1",
    ]) {
      expect(update(refused), refused).toThrow(/CHECK constraint failed/);
    }
    update("snooze_seq = 1, snooze_until = 2, wakes = 1")();
    update("snooze_seq = NULL, snooze_until = NULL")();
  });
});
