import { chmodSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, it } from "vitest";
import { testDirectory } from "../test-directory.ts";
import { Database } from "./database.ts";
import { applicationId, migrations } from "./migrations.ts";

// The migration giving API keys their own acknowledgments, over a database
// the release before it wrote: every key it held starts at the latest message
// then, so none is handed the history, and what a key acknowledged goes with
// the key's row.

// How many migrations ran before it: the operator's snooze was the 24th.
const before = 24;

let file: string;

beforeEach(() => {
  file = path.join(testDirectory("api-key-acks-schema"), "agention.db");
  const connection = new DatabaseSync(file);
  try {
    connection.exec(`PRAGMA application_id = ${applicationId}`);
    for (const migration of migrations.slice(0, before)) {
      connection.exec(migration);
    }
    connection.exec(`PRAGMA user_version = ${before}`);
    connection.exec(`
      INSERT INTO people (name, created_at) VALUES ('operator', 1);
      INSERT INTO api_keys (person_id, name, scopes, hash, created_at)
        VALUES (1, 'board', '["threads:read"]', x'01', 1), (1, 'bot', '["threads:write"]', x'02', 1);
      INSERT INTO agents (name, created_at) VALUES ('builder', 1);
      INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1);
      INSERT INTO actors (person_id) VALUES (1);
      INSERT INTO actors (session_id) VALUES (1);
      INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
          created_at, last_seq)
        VALUES (1, 1, 2, 1, 'Logs', 1, 3);
      INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, created_at,
          request_id, digest, text, method)
        VALUES (1, 1, 1, 1, 1, 1, 'o-1', zeroblob(32), 'One.', 'passkey'),
          (1, 2, 1, 2, 1, 1, 'o-2', zeroblob(32), 'Two.', 'passkey'),
          (1, 3, 1, 3, 1, 1, 'o-3', zeroblob(32), 'Three.', 'passkey');
    `);
  } finally {
    connection.close();
  }
  chmodSync(file, 0o600);
});

it("starts every key at the latest message, and drops a key's acknowledgments with it", () => {
  const database = Database.open(file, { log: () => {} });
  try {
    expect(database.all("SELECT id, start_pos FROM api_keys")).toEqual([
      { id: 1, start_pos: 3 },
      { id: 2, start_pos: 3 },
    ]);
    const acks = () => database.all("SELECT key_id, thread_id, seq FROM api_key_acks");
    expect(acks()).toEqual([]);
    database.prepare("INSERT INTO api_key_acks VALUES (1, 1, 3), (2, 1, 4)").run();
    database.prepare("DELETE FROM api_keys WHERE id = 1").run();
    expect(acks()).toEqual([{ key_id: 2, thread_id: 1, seq: 4 }]);
  } finally {
    database.close();
  }
});
