import path from "node:path";
import { draftBytes, maxDraftBytes } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDirectory } from "../test-directory.ts";
import { Database } from "./database.ts";

// The drafts table holds its own rules: one key, a thread or a session, a
// JSON object within the bound, the send that ended it only once ended, and a
// revision that only rises on a row that stays.

let database: Database;

const run = (sql: string, ...params: (string | number | null)[]) =>
  database.prepare(sql).run(...params);

beforeEach(() => {
  database = Database.open(path.join(testDirectory("drafts-schema"), "agention.db"), {
    log: () => undefined,
  });
  run("INSERT INTO people (name, created_at) VALUES ('operator', 1)");
  run("INSERT INTO agents (name, created_at) VALUES ('agent', 1)");
  run("INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 's', 1)");
  run("INSERT INTO actors (person_id) VALUES (1)");
  run("INSERT INTO actors (session_id) VALUES (1)");
  run(
    `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
       created_at, last_seq)
     VALUES (1, 1, 2, 1, 't', 1, 1)`,
  );
});

afterEach(() => {
  database.close();
});

const insert = (key: { thread?: number; session?: number }, content: string | null, revision = 1) =>
  run(
    `INSERT INTO drafts (actor_id, thread_id, session_id, content, revision, updated_at)
     VALUES (1, ?, ?, ?, ?, 1)`,
    key.thread ?? null,
    key.session ?? null,
    content,
    revision,
  );

describe("drafts", () => {
  it("names exactly one key, a thread or a session", () => {
    expect(() => insert({}, "{}")).toThrow(/CHECK/);
    expect(() => insert({ thread: 1, session: 1 }, "{}")).toThrow(/CHECK/);
    insert({ thread: 1 }, "{}");
    insert({ session: 1 }, "{}");
  });

  it("holds one draft per key and actor", () => {
    insert({ thread: 1 }, "{}");
    expect(() => insert({ thread: 1 }, "{}")).toThrow(/UNIQUE/);
    insert({ session: 1 }, null);
    expect(() => insert({ session: 1 }, "{}")).toThrow(/UNIQUE/);
  });

  it("holds a JSON object within the bound, or nothing", () => {
    expect(() => insert({ thread: 1 }, "[]")).toThrow(/CHECK/);
    expect(() => insert({ thread: 1 }, "not json")).toThrow(/CHECK/);
    // The database holds the API's bound, counting bytes as the store does.
    const empty = JSON.stringify({ text: "" }).length;
    const text = `a${"é".repeat((maxDraftBytes - empty - 1) / 2)}`;
    const at = JSON.stringify({ text });
    expect(draftBytes({ text })).toBe(maxDraftBytes);
    expect(() => insert({ thread: 1 }, JSON.stringify({ text: `a${text}` }))).toThrow(/CHECK/);
    insert({ thread: 1 }, at);
    insert({ session: 1 }, null);
  });

  it("names the send that ended a draft only while it is ended", () => {
    insert({ thread: 1 }, "{}");
    expect(() => run("UPDATE drafts SET revision = 2, ended_by = 'send-a'")).toThrow(/CHECK/);
    expect(() =>
      run("UPDATE drafts SET revision = 2, content = NULL, ended_by = ?", "x".repeat(65)),
    ).toThrow(/CHECK/);
    run("UPDATE drafts SET revision = 2, content = NULL, ended_by = 'send-a'");
  });

  it("only raises a revision, keeps its key, and keeps its row", () => {
    insert({ thread: 1 }, "{}", 3);
    expect(() => run("UPDATE drafts SET revision = 3")).toThrow(/only rises/);
    expect(() => run("UPDATE drafts SET revision = 2")).toThrow(/only rises/);
    expect(() => run("UPDATE drafts SET revision = 4, thread_id = NULL, session_id = 1")).toThrow(
      /only rises/,
    );
    expect(() => run("DELETE FROM drafts")).toThrow(/stays/);
    run("UPDATE drafts SET revision = 4, content = NULL");
    expect(database.prepare("SELECT revision, content FROM drafts").get()).toEqual({
      revision: 4,
      content: null,
    });
  });
});

describe("draft_spent_sends", () => {
  it("holds each actor's request id once, within the bound", () => {
    const spend = (requestId: string) =>
      run("INSERT INTO draft_spent_sends (actor_id, request_id) VALUES (1, ?)", requestId);
    spend("web-1");
    expect(() => spend("web-1")).toThrow(/UNIQUE|PRIMARY/);
    expect(() => spend("x".repeat(65))).toThrow(/CHECK/);
  });
});
