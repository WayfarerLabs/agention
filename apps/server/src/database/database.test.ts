import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDirectory } from "../test-directory.ts";
import { Database, DatabaseOpenError, type DatabaseOpenReason } from "./database.ts";
import { applicationId, migrations } from "./migrations.ts";

let root: string;

beforeEach(() => {
  root = testDirectory("database");
});

function mode(target: string): number {
  return statSync(target).mode & 0o7777;
}

function reasonOf(fn: () => unknown): DatabaseOpenReason | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof DatabaseOpenError) {
      return error.reason;
    }
    throw error;
  }
  return undefined;
}

function withRaw<T>(file: string, fn: (connection: DatabaseSync) => T): T {
  const connection = new DatabaseSync(file);
  try {
    return fn(connection);
  } finally {
    connection.close();
  }
}

describe("Database.open", () => {
  it("creates a database with every migration applied and every table strict", () => {
    const file = path.join(root, "data", "agention.db");
    const database = Database.open(file);
    try {
      const pragma = (name: string) =>
        Object.values(database.prepare(`PRAGMA ${name}`).get() ?? {})[0];
      expect(pragma("user_version")).toBe(migrations.length);
      expect(pragma("application_id")).toBe(applicationId);
      expect(pragma("journal_mode")).toBe("wal");
      expect(pragma("foreign_keys")).toBe(1);
      // FULL, which SQLite reports as 2: the store's test fixture turns it
      // off, so this is what guards the server's own setting.
      expect(pragma("synchronous")).toBe(2);
      const tables = database
        .prepare(
          "SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table'",
        )
        .all()
        .filter((table) => !String(table.name).startsWith("sqlite_"));
      expect(tables.length).toBeGreaterThan(0);
      expect(tables.filter((table) => table.strict !== 1)).toEqual([]);
    } finally {
      database.close();
    }
  });

  it("reopens an existing database and keeps its data", () => {
    const file = path.join(root, "agention.db");
    const first = Database.open(file);
    first.prepare("INSERT INTO agents (name, created_at) VALUES ('kept', 1)").run();
    first.close();
    const second = Database.open(file);
    try {
      expect(second.prepare("SELECT name FROM agents").all()).toEqual([{ name: "kept" }]);
    } finally {
      second.close();
    }
  });

  it("refuses a database written by a newer release without changing it", () => {
    const file = path.join(root, "agention.db");
    Database.open(file).close();
    withRaw(file, (connection) =>
      connection.exec(`PRAGMA user_version = ${migrations.length + 1}`),
    );
    const before = readFileSync(file);
    expect(reasonOf(() => Database.open(file))).toBe("newer_schema");
    expect(readFileSync(file)).toEqual(before);
  });

  it("refuses a file that is not a SQLite database without changing it", () => {
    const file = path.join(root, "agention.db");
    writeFileSync(file, "not a database, but someone's notes", { mode: 0o600 });
    const before = readFileSync(file);
    expect(reasonOf(() => Database.open(file))).toBe("not_sqlite");
    expect(readFileSync(file)).toEqual(before);
    expect(readdirSync(root)).toEqual(["agention.db"]);
  });

  it("refuses another application's SQLite database without changing it", () => {
    const file = path.join(root, "agention.db");
    withRaw(file, (connection) => connection.exec("CREATE TABLE theirs (x)"));
    chmodSync(file, 0o600);
    const before = readFileSync(file);
    expect(reasonOf(() => Database.open(file))).toBe("not_agention");
    expect(readFileSync(file)).toEqual(before);
    expect(readdirSync(root)).toEqual(["agention.db"]);
  });

  it("refuses a SQLite database stamped with another application id", () => {
    const file = path.join(root, "agention.db");
    withRaw(file, (connection) =>
      connection.exec(`PRAGMA application_id = ${applicationId + 1}; PRAGMA user_version = 2;
        CREATE TABLE kept (x)`),
    );
    chmodSync(file, 0o600);
    const before = readFileSync(file);
    expect(reasonOf(() => Database.open(file))).toBe("not_agention");
    expect(readFileSync(file)).toEqual(before);
  });

  it.each(["000", "022", "077", "700"])("makes new files private under umask %s", (umask) => {
    const previous = process.umask(parseInt(umask, 8));
    try {
      const directory = path.join(root, "a", "b");
      const file = path.join(directory, "agention.db");
      const database = Database.open(file);
      database.prepare("INSERT INTO agents (name, created_at) VALUES ('x', 1)").run();
      try {
        expect(mode(path.join(root, "a"))).toBe(0o700);
        expect(mode(directory)).toBe(0o700);
        for (const companion of [file, `${file}-wal`, `${file}-shm`]) {
          expect(mode(companion)).toBe(0o600);
        }
      } finally {
        database.close();
      }
    } finally {
      process.umask(previous);
    }
  });

  // The private-file rule is the package's to test; here, each path the
  // database opens is refused once, as a DatabaseOpenError with the rule's
  // reason.
  describe("refuses unsafe paths without changing them", () => {
    it("a data directory others can read", () => {
      const directory = path.join(root, "shared");
      mkdirSync(directory, { mode: 0o700 });
      chmodSync(directory, 0o750);
      expect(reasonOf(() => Database.open(path.join(directory, "agention.db")))).toBe(
        "directory_not_private",
      );
      expect(mode(directory)).toBe(0o750);
      expect(readdirSync(directory)).toEqual([]);
    });

    it("a symlinked database file", () => {
      const target = path.join(root, "elsewhere.db");
      writeFileSync(target, "", { mode: 0o600 });
      symlinkSync(target, path.join(root, "agention.db"));
      expect(reasonOf(() => Database.open(path.join(root, "agention.db")))).toBe("not_a_file");
      expect(readFileSync(target, "utf8")).toBe("");
    });

    it("a symlinked companion file", () => {
      const file = path.join(root, "agention.db");
      Database.open(file).close();
      symlinkSync(path.join(root, "elsewhere"), `${file}-wal`);
      expect(reasonOf(() => Database.open(file))).toBe("not_a_file");
    });
  });
});

describe("Database.transaction", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
  });

  afterEach(() => {
    database.close();
  });

  const insert = (name: string) =>
    database.prepare("INSERT INTO agents (name, created_at) VALUES (?, 1)").run(name);
  const names = () => database.prepare("SELECT name FROM agents ORDER BY name").all();

  it("commits what the function wrote and returns its result", () => {
    expect(database.transaction(() => (insert("a"), 7))).toBe(7);
    expect(names()).toEqual([{ name: "a" }]);
  });

  it("rolls back when the function throws", () => {
    expect(() =>
      database.transaction(() => {
        insert("a");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(names()).toEqual([]);
  });

  it("rolls back and refuses a function that returns a promise", () => {
    expect(() =>
      database.transaction(() => {
        insert("a");
        return Promise.resolve();
      }),
    ).toThrow(TypeError);
    expect(names()).toEqual([]);
    expect(database.transaction(() => (insert("b"), true))).toBe(true);
  });

  it("runs the work handed on after the commit, in order, and none after a rollback", () => {
    const ran: string[] = [];
    database.transaction(() => {
      insert("a");
      database.afterCommit(() => ran.push(`first, seeing ${names().length}`));
      database.afterCommit(() => ran.push("second"));
      ran.push("inside");
    });
    expect(ran).toEqual(["inside", "first, seeing 1", "second"]);

    expect(() =>
      database.transaction(() => {
        database.afterCommit(() => ran.push("rolled back"));
        throw new Error("boom");
      }),
    ).toThrow("boom");
    database.transaction(() => insert("b"));
    expect(ran).toEqual(["inside", "first, seeing 1", "second"]);
  });

  it("runs every task handed on though one throws, logging it and keeping the commit", () => {
    const logged: string[] = [];
    database.close();
    database = Database.open(path.join(root, "agention.db"), { log: (line) => logged.push(line) });
    const ran: string[] = [];
    const result = database.transaction(() => {
      insert("a");
      database.afterCommit(() => {
        throw new Error("boom");
      });
      database.afterCommit(() => ran.push("second"));
      return 7;
    });
    expect([result, ran, names()]).toEqual([7, ["second"], [{ name: "a" }]]);
    expect(logged).toHaveLength(1);
  });

  it("lets work handed on start a transaction of its own", () => {
    database.transaction(() => {
      database.afterCommit(() => {
        database.transaction(() => insert("later"));
      });
    });
    expect(names()).toEqual([{ name: "later" }]);
  });

  it("refuses work handed on outside a transaction", () => {
    expect(() => database.afterCommit(() => undefined)).toThrow(Error);
    expect(() =>
      database.readTransaction(() => {
        database.afterCommit(() => undefined);
      }),
    ).toThrow(Error);
  });
});

describe("Database.readTransaction", () => {
  let file: string;
  let database: Database;

  beforeEach(() => {
    file = path.join(root, "agention.db");
    database = Database.open(file);
  });

  afterEach(() => {
    database.close();
  });

  it("holds a consistent snapshot without blocking a concurrent writer", () => {
    database.transaction(() => {
      database.prepare("INSERT INTO agents (name, created_at) VALUES ('first', 1)").run();
    });
    const writer = new DatabaseSync(file);
    try {
      const seen = database.readTransaction(() => {
        const before = database.all<{ name: string }>("SELECT name FROM agents ORDER BY name");
        // Another connection can acquire the write lock and commit while the
        // deferred read transaction is open, and this snapshot stays unchanged.
        writer.exec("BEGIN IMMEDIATE");
        writer.prepare("INSERT INTO agents (name, created_at) VALUES ('second', 2)").run();
        writer.exec("COMMIT");
        const after = database.all<{ name: string }>("SELECT name FROM agents ORDER BY name");
        return { before, after };
      });
      expect(seen.before).toEqual([{ name: "first" }]);
      expect(seen.after).toEqual([{ name: "first" }]);
      expect(database.all<{ name: string }>("SELECT name FROM agents ORDER BY name")).toEqual([
        { name: "first" },
        { name: "second" },
      ]);
    } finally {
      writer.close();
    }
  });

  it("rolls back when the function throws and leaves the connection usable", () => {
    expect(() =>
      database.readTransaction(() => {
        database.all<{ name: string }>("SELECT name FROM agents");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(() =>
      database.readTransaction(() => {
        throw new Error("before any query");
      }),
    ).toThrow("before any query");
    expect(database.readTransaction(() => 42)).toBe(42);
  });

  it("refuses writes and restores query_only afterwards", () => {
    expect(() =>
      database.readTransaction(() => {
        database.prepare("INSERT INTO agents (name, created_at) VALUES ('nope', 1)").run();
      }),
    ).toThrow();
    expect(database.mustOne<{ query_only: number }>("PRAGMA query_only").query_only).toBe(0);
    database.transaction(() => {
      database.prepare("INSERT INTO agents (name, created_at) VALUES ('allowed', 1)").run();
    });
    expect(database.all<{ name: string }>("SELECT name FROM agents")).toEqual([
      { name: "allowed" },
    ]);
  });

  it("rolls back and refuses a function that returns a promise", () => {
    expect(() =>
      database.readTransaction(() => {
        database.all<{ name: string }>("SELECT name FROM agents");
        return Promise.resolve();
      }),
    ).toThrow(TypeError);
    expect(database.readTransaction(() => true)).toBe(true);
  });

  it("refuses nesting without clearing the outer read-only guard", () => {
    database.readTransaction(() => {
      expect(() => database.readTransaction(() => 1)).toThrow(Error);
      expect(database.mustOne<{ query_only: number }>("PRAGMA query_only").query_only).toBe(1);
      expect(() =>
        database.prepare("INSERT INTO agents (name, created_at) VALUES ('nope', 1)").run(),
      ).toThrow();
      expect(() => database.afterCommit(() => undefined)).toThrow(Error);
    });
    expect(database.mustOne<{ query_only: number }>("PRAGMA query_only").query_only).toBe(0);
  });
});

describe("Database query helpers", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
    database.transaction(() => {
      database.prepare("INSERT INTO agents (name, created_at) VALUES ('alpha', 1)").run();
      database.prepare("INSERT INTO agents (name, created_at) VALUES ('beta', 2)").run();
    });
  });

  afterEach(() => {
    database.close();
  });

  it("reads rows with positional, named, or no parameters", () => {
    expect(database.all<{ name: string }>("SELECT name FROM agents ORDER BY name")).toEqual([
      { name: "alpha" },
      { name: "beta" },
    ]);
    expect(
      database.all<{ name: string }>("SELECT name FROM agents WHERE created_at >= ?", 2),
    ).toEqual([{ name: "beta" }]);
    expect(
      database.one<{ name: string }>("SELECT name FROM agents WHERE name = :name", {
        name: "alpha",
      }),
    ).toEqual({ name: "alpha" });
    expect(database.one<{ name: string }>("SELECT name FROM agents WHERE name = ?", "none")).toBe(
      undefined,
    );
  });

  it("returns the row or throws from mustOne", () => {
    expect(
      database.mustOne<{ name: string }>("SELECT name FROM agents WHERE name = ?", "beta"),
    ).toEqual({ name: "beta" });
    expect(() =>
      database.mustOne<{ name: string }>("SELECT name FROM agents WHERE name = ?", "none"),
    ).toThrow();
  });
});

describe("an erasing transaction", () => {
  let file: string;
  let database: Database;
  const secret = "sk-erased-4c2e8a0f6b1d9357";

  beforeEach(() => {
    file = path.join(root, "agention.db");
    database = Database.open(file);
    database.transaction(() =>
      database
        .prepare(
          "INSERT INTO voice_settings (id, base_url, model, api_key) VALUES (1, 'u', 'm', ?)",
        )
        .run(secret),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    database.close();
  });

  const onDisk = () =>
    [file, `${file}-wal`].some((each) => readFileSync(each).toString("latin1").includes(secret));
  const pragma = (name: string) => Object.values(database.prepare(`PRAGMA ${name}`).get() ?? {})[0];
  const remove = () => database.prepare("DELETE FROM voice_settings").run();

  it("erases what it deleted from the database file and its log", () => {
    expect(onDisk()).toBe(true);
    database.transaction(remove, { erase: true });
    expect(onDisk()).toBe(false);
    expect(statSync(`${file}-wal`).size).toBe(0);
  });

  it("never waits for another process's read, and a later finishErasing completes it", () => {
    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      reader.exec("BEGIN");
      reader.prepare("SELECT api_key FROM voice_settings").get();
      const started = performance.now();
      database.transaction(remove, { erase: true });
      // Far below the 5-second busy timeout the connection's other statements
      // wait for, with room for a slow machine.
      expect(performance.now() - started).toBeLessThan(1000);
      expect(onDisk()).toBe(true);
      expect(pragma("busy_timeout")).toBe(5000);
      reader.exec("COMMIT");
    } finally {
      reader.close();
    }
    database.finishErasing();
    expect(onDisk()).toBe(false);
  });

  it("commits when the checkpoint fails, keeping the busy timeout", () => {
    const prepare = database.prepare.bind(database);
    vi.spyOn(database, "prepare").mockImplementation((sql) => {
      if (sql.includes("wal_checkpoint")) {
        throw new Error("disk I/O error");
      }
      return prepare(sql);
    });
    database.transaction(remove, { erase: true });
    vi.restoreAllMocks();
    expect(database.prepare("SELECT count(*) AS n FROM voice_settings").get()).toEqual({ n: 0 });
    expect(pragma("busy_timeout")).toBe(5000);
    expect(onDisk()).toBe(true);
    database.finishErasing();
    expect(onDisk()).toBe(false);
  });

  it("zeroes freed pages only while it runs, even one that throws", () => {
    // secure_delete reads 2 for FAST and 1 for ON.
    expect(pragma("secure_delete")).toBe(2);
    let during: unknown;
    expect(() =>
      database.transaction(
        () => {
          during = pragma("secure_delete");
          throw new Error("boom");
        },
        { erase: true },
      ),
    ).toThrow("boom");
    expect([during, pragma("secure_delete")]).toEqual([1, 2]);
  });
});

describe("messages, asks, answers and withdrawals", () => {
  let database: Database;

  // insert writes a row to a table, with the given columns.
  function insert(table: string, columns: Record<string, string | number | Buffer>): void {
    const names = Object.keys(columns);
    database
      .prepare(
        `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      )
      .run(...Object.values(columns));
  }

  // insertMessage writes a message to thread 1, by the session unless the
  // columns say otherwise, with the method its writer signs in with.
  function insertMessage(seq: number, columns: Record<string, string | number> = {}): void {
    insert("messages", {
      thread_id: 1,
      seq,
      session_id: 1,
      session_pos: seq,
      actor_id: 2,
      method: columns.actor_id === 1 ? "passkey" : "signed_request",
      created_at: 1,
      request_id: `r${seq}`,
      digest: Buffer.alloc(32),
      ...columns,
    });
  }

  const asked = {
    thread_id: 1,
    seq: 1,
    question: "q",
    suggestions: '[{"label":"a","description":""}]',
    multiple: 0,
    impact: "none",
    priority: "normal",
  };

  // A session's thread whose first message says hello and asks ask 1, and the
  // operator's message 2.
  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
    database.prepare("INSERT INTO people (name, created_at) VALUES ('operator', 1)").run();
    database.prepare("INSERT INTO agents (name, created_at) VALUES ('agent', 1)").run();
    database
      .prepare("INSERT INTO sessions (agent_id, name, last_pos, created_at) VALUES (1, 's', 9, 1)")
      .run();
    database.prepare("INSERT INTO actors (person_id) VALUES (1)").run();
    database.prepare("INSERT INTO actors (session_id) VALUES (1)").run();
    database
      .prepare(
        `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
           created_at, last_seq)
         VALUES (1, 1, 2, 1, 't', 1, 1)`,
      )
      .run();
    insertMessage(1, { text: "hello" });
    insert("asks", { ...asked, number: 1 });
    insertMessage(2, { actor_id: 1 });
  });

  afterEach(() => {
    database.close();
  });

  it("are append-only", () => {
    insert("answers", { thread_id: 1, seq: 2, ask: 1, declined: 1 });
    insertMessage(3);
    insert("withdrawals", { thread_id: 1, seq: 3, ask: 1, reason: "r" });
    const message = `(thread_id, seq, session_id, session_pos, actor_id, method, created_at,
      request_id, digest, text)
      VALUES (1, 1, 1, 1, 2, 'signed_request', 1, 'r', x'${"00".repeat(32)}', 'replaced')`;
    const ask = `(thread_id, number, seq, question, suggestions, multiple, impact, priority)
      VALUES (1, 1, 1, 'replaced', '[]', 0, 'none', 'normal')`;
    const answer = "(thread_id, seq, ask, declined, text) VALUES (1, 2, 1, 0, 'replaced')";
    const withdrawal = "(thread_id, seq, ask, reason) VALUES (1, 3, 1, 'replaced')";
    for (const statement of [
      "UPDATE messages SET text = 'changed'",
      "DELETE FROM messages",
      `INSERT OR REPLACE INTO messages ${message}`,
      `REPLACE INTO messages ${message}`,
      "UPDATE asks SET question = 'changed'",
      "DELETE FROM asks",
      `INSERT OR REPLACE INTO asks ${ask}`,
      `REPLACE INTO asks ${ask}`,
      "UPDATE answers SET declined = 0, text = 'changed'",
      "DELETE FROM answers",
      `INSERT OR REPLACE INTO answers ${answer}`,
      `REPLACE INTO answers ${answer}`,
      "UPDATE withdrawals SET reason = 'changed'",
      "DELETE FROM withdrawals",
      `INSERT OR REPLACE INTO withdrawals ${withdrawal}`,
      `REPLACE INTO withdrawals ${withdrawal}`,
    ]) {
      expect(() => database.prepare(statement).run()).toThrow();
    }
    expect(database.prepare("SELECT text FROM messages WHERE seq = 1").all()).toEqual([
      { text: "hello" },
    ]);
    expect(database.prepare("SELECT question FROM asks").all()).toEqual([{ question: "q" }]);
    expect(database.prepare("SELECT declined FROM answers").all()).toEqual([{ declined: 1 }]);
    expect(database.prepare("SELECT reason FROM withdrawals").all()).toEqual([{ reason: "r" }]);
  });

  it("record the method each was written with, refusing none or an unknown one", () => {
    expect(database.prepare("SELECT method FROM messages ORDER BY seq").all()).toEqual([
      { method: "signed_request" },
      { method: "passkey" },
    ]);
    insertMessage(3, { method: "api_key" });
    expect(() => insertMessage(4, { method: "cookie" })).toThrow();
    expect(() =>
      database
        .prepare(
          `INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, created_at,
             request_id, digest) VALUES (1, 4, 1, 4, 2, 1, 'r4', zeroblob(32))`,
        )
        .run(),
    ).toThrow();
    // The same message with a method is written, so neither refusal was for anything else.
    expect(database.prepare("SELECT count(*) AS count FROM messages").get()).toEqual({ count: 3 });
    insertMessage(4, { method: "api_key" });
    expect(database.prepare("SELECT count(*) AS count FROM messages").get()).toEqual({ count: 4 });
  });

  it("hold an ask's type to the four, a decision unless given", () => {
    expect(database.prepare("SELECT type FROM asks").all()).toEqual([{ type: "decision" }]);
    expect(() => insert("asks", { ...asked, number: 2, type: "approval" })).toThrow();
    // The same ask with a type it may have is written, so the refusal was for the type.
    insert("asks", { ...asked, number: 2, type: "merge" });
  });

  it("are replaced at most once each", () => {
    insertMessage(3, { replaces_seq: 1 });
    expect(() => insertMessage(4, { replaces_seq: 1 })).toThrow();
    insertMessage(4, { replaces_seq: 3 });
  });

  it("hold a message's detail only beside its text", () => {
    insertMessage(3, { text: "Summary.", detail: "At length." });
    expect(() => insertMessage(4, { detail: "At length." })).toThrow();
  });

  it.each([
    ["a decline", { declined: 1 }],
    ["picks", { declined: 0, picks: "[0]" }],
    ["own words", { declined: 0, text: "x" }],
    ["picks and own words", { declined: 0, picks: "[0]", text: "x" }],
  ])("hold an answer of %s", (_, columns) => {
    insert("answers", { thread_id: 1, seq: 2, ask: 1, ...columns });
  });

  it.each([
    ["an empty list of references", { message_references: "[]" }],
    ["a replacement of itself", { replaces_seq: 3 }],
    ["a replacement of a message that does not exist", { replaces_seq: 0 }],
  ])("refuse a message with %s", (_, columns) => {
    expect(() => insertMessage(3, columns)).toThrow();
  });

  it.each([
    ["an ask numbered as one before it", { number: 1 }],
    ["an ask numbered 0", { number: 0 }],
    ["an ask on no message", { number: 2, seq: 9 }],
    ["an ask without a question", { number: 2, question: null as unknown as string }],
    ["an ask's effort of no known length", { number: 2, effort: "soon" }],
    ["several picks over one suggested answer", { number: 2, multiple: 1 }],
  ])("refuse %s", (_, columns) => {
    expect(() => insert("asks", { ...asked, ...columns })).toThrow();
  });

  it.each([
    ["an answer to an ask that does not exist", { ask: 2, declined: 1 }],
    ["an answer on no message", { seq: 9, declined: 1 }],
    ["an answer with neither picks nor own words", { declined: 0 }],
    ["a decline with picks", { declined: 1, picks: "[0]" }],
    ["a decline with own words", { declined: 1, text: "x" }],
  ])("refuse %s", (_, columns) => {
    expect(() => insert("answers", { thread_id: 1, seq: 2, ask: 1, ...columns })).toThrow();
  });

  it.each([
    ["a withdrawal of an ask that does not exist", { ask: 2 }],
    ["a withdrawal on no message", { seq: 9 }],
    ["a withdrawal without a reason", { reason: null as unknown as string }],
  ])("refuse %s", (_, columns) => {
    expect(() =>
      insert("withdrawals", { thread_id: 1, seq: 2, ask: 1, reason: "r", ...columns }),
    ).toThrow();
  });

  it("refuse a message withdrawing an ask twice", () => {
    insert("withdrawals", { thread_id: 1, seq: 2, ask: 1, reason: "r" });
    expect(() => insert("withdrawals", { thread_id: 1, seq: 2, ask: 1, reason: "s" })).toThrow();
  });

  it("refuse a message answering an ask twice", () => {
    insert("answers", { thread_id: 1, seq: 2, ask: 1, declined: 1 });
    expect(() =>
      insert("answers", { thread_id: 1, seq: 2, ask: 1, declined: 0, text: "x" }),
    ).toThrow();
  });
});

describe("the operator, registrations and threads", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
    database.prepare("INSERT INTO people (name, created_at) VALUES ('operator', 1)").run();
    database.prepare("INSERT INTO agents (name, created_at) VALUES ('agent', 1)").run();
    database.prepare("INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 's', 1)").run();
    database.prepare("INSERT INTO actors (person_id) VALUES (1)").run();
    database.prepare("INSERT INTO actors (session_id) VALUES (1)").run();
    database
      .prepare(
        `INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
           created_at, last_seq)
         VALUES (1, 1, 2, 1, 't', 1, 1)`,
      )
      .run();
  });

  afterEach(() => {
    database.close();
  });

  it("hold one operator, whose id is 1", () => {
    expect(() =>
      database.prepare("INSERT INTO people (name, created_at) VALUES ('second', 1)").run(),
    ).toThrow();
    expect(() => database.prepare("UPDATE people SET id = 2").run()).toThrow();
  });

  // registration writes a registration with the given status and session.
  const registration = (status: string, sessionId: number | null) =>
    database
      .prepare(
        `INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
           session_id, created_at, expires_at, decided_at, revoked_at)
         VALUES (?, 'agent', 's', ?, ?, 1, 2, ?, ?)`,
      )
      .run(
        `key-${status}-${sessionId}`,
        status,
        sessionId,
        status === "pending" ? null : 1,
        status === "revoked" ? 1 : null,
      );

  it.each([
    ["pending", null],
    ["approved", 1],
    ["rejected", null],
    ["revoked", 1],
  ])("hold a %s registration with its session set exactly when decided onto one", (status, id) => {
    registration(status, id);
  });

  it.each([
    ["pending", 1],
    ["approved", null],
    ["rejected", 1],
    ["revoked", null],
  ])("refuse a %s registration whose session says otherwise", (status, id) => {
    expect(() => registration(status, id)).toThrow();
  });

  it("let a thread change only its latest sequence", () => {
    database.prepare("UPDATE threads SET last_seq = 2").run();
    // How SQLite reports a trigger's refusal: SQLITE_CONSTRAINT_TRIGGER.
    const refusal = (statement: string) => {
      try {
        database.prepare(statement).run();
      } catch (error) {
        return (error as { errcode?: number }).errcode;
      }
      return undefined;
    };
    for (const change of [
      "id = 2",
      "session_id = 2",
      "number = 2",
      "requester_actor_id = 1",
      "audience_actor_id = 2",
      "title = 'changed'",
      "created_at = 2",
      "title = 'changed', last_seq = 3",
    ]) {
      expect([change, refusal(`UPDATE threads SET ${change}`)]).toEqual([change, 1811]);
    }
    expect(database.prepare("SELECT title, last_seq FROM threads").all()).toEqual([
      { title: "t", last_seq: 2 },
    ]);
  });
});

describe("session updates and their marks", () => {
  let database: Database;

  // A session with an approved registration, the operator and their actors.
  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
    database.prepare("INSERT INTO people (name, created_at) VALUES ('operator', 1)").run();
    database.prepare("INSERT INTO agents (name, created_at) VALUES ('agent', 1)").run();
    database.prepare("INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 's', 1)").run();
    database.prepare("INSERT INTO actors (person_id) VALUES (1)").run();
    database.prepare("INSERT INTO actors (session_id) VALUES (1)").run();
    database
      .prepare(
        `INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
           session_id, created_at, expires_at, decided_at)
         VALUES ('key', 'agent', 's', 'approved', 1, 1, 2, 1)`,
      )
      .run();
  });

  afterEach(() => {
    database.close();
  });

  // update writes the session's entry at seq with the given columns.
  function update(seq: number, columns: Record<string, string | number | null> = {}): void {
    const all = { state: "working", ...columns };
    const names = Object.keys(all);
    database
      .prepare(
        `INSERT INTO session_updates (session_id, seq, registration_id, created_at,
           ${names.join(", ")})
         VALUES (1, ?, 1, 1, ${names.map(() => "?").join(", ")})`,
      )
      .run(seq, ...Object.values(all));
  }

  it("are append-only", () => {
    update(1, { title: "t", note: "n" });
    const entry = `(session_id, seq, registration_id, state, title, created_at)
      VALUES (1, 1, 1, 'idle', 'replaced', 1)`;
    for (const statement of [
      "UPDATE session_updates SET title = 'changed'",
      "DELETE FROM session_updates",
      `INSERT OR REPLACE INTO session_updates ${entry}`,
      `REPLACE INTO session_updates ${entry}`,
    ]) {
      expect(() => database.prepare(statement).run()).toThrow();
    }
    expect(database.prepare("SELECT state, title, note FROM session_updates").all()).toEqual([
      { state: "working", title: "t", note: "n" },
    ]);
  });

  it("hold an outcome exactly while stopped", () => {
    update(1, { state: "stopped", outcome: "completed" });
    expect(() => update(2, { state: "stopped" })).toThrow();
    expect(() => update(2, { state: "working", outcome: "completed" })).toThrow();
    expect(() => update(2, { state: "idle", outcome: "stalled" })).toThrow();
  });

  it.each([
    ["a state it does not know", { state: "paused" }],
    ["an outcome it does not know", { state: "stopped", outcome: "failed" }],
    ["a percent below 0", { percent: -1 }],
    ["a percent above 100", { percent: 101 }],
    ["no state", { state: null }],
  ])("refuse %s", (_, columns) => {
    expect(() => update(1, columns)).toThrow();
  });

  it("hold an inferred entry only as working, without a note", () => {
    update(1, { state: "idle", note: "Waiting." });
    update(2, { inferred: 1 });
    expect(() => update(3, { state: "idle", inferred: 1 })).toThrow();
    expect(() => update(3, { inferred: 1, note: "n" })).toThrow();
    expect(() => update(3, { inferred: 2 })).toThrow();
    expect(database.prepare("SELECT seq, inferred FROM session_updates").all()).toEqual([
      { seq: 1, inferred: 0 },
      { seq: 2, inferred: 1 },
    ]);
  });

  it("number each session's entries from 1, once each", () => {
    expect(() => update(0)).toThrow();
    update(1);
    expect(() => update(1, { state: "idle" })).toThrow();
    update(2, { percent: 0 });
    update(3, { percent: 100 });
  });

  it("refuse an entry for a session or credential that does not exist", () => {
    expect(() =>
      database
        .prepare(
          `INSERT INTO session_updates (session_id, seq, registration_id, state, created_at)
           VALUES (2, 1, 1, 'working', 1)`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      database
        .prepare(
          `INSERT INTO session_updates (session_id, seq, registration_id, state, created_at)
           VALUES (1, 1, 2, 'working', 1)`,
        )
        .run(),
    ).toThrow();
  });

  it("keep one read mark per actor and session, never below 0", () => {
    const mark = (actor: number, readSeq: number) =>
      database
        .prepare("INSERT INTO session_marks (actor_id, session_id, read_seq) VALUES (?, 1, ?)")
        .run(actor, readSeq);
    mark(1, 0);
    expect(() => mark(1, 1)).toThrow();
    expect(() => mark(2, -1)).toThrow();
  });
});

describe("a database an earlier release wrote", () => {
  // Opening one logs its switch to incremental vacuuming, which
  // vacuum-mode.test.ts checks; these opens keep that out of the run's output.
  const quiet = { log: () => {} };

  // Every row of every table, in a stable order, by table.
  function rowsOf(connection: { prepare: DatabaseSync["prepare"] }): Record<string, string[]> {
    const tables = connection
      .prepare(
        `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         ORDER BY name`,
      )
      .all() as { name: string }[];
    return Object.fromEntries(
      tables.map(({ name }) => [
        name,
        connection
          .prepare(`SELECT * FROM "${name}"`)
          .all()
          .map((row) =>
            JSON.stringify(row, (_, value: unknown) =>
              value instanceof Uint8Array ? Buffer.from(value).toString("hex") : value,
            ),
          )
          .sort(),
      ]),
    );
  }

  // The columns a later migration adds to a table these databases already
  // hold, which a test leaves out: those it fills with random values, which a
  // test cannot know, the instance's id and each browser session's, which
  // audit-schema.test.ts checks; those notifications add empty, the push key
  // and the notified mark, which notifications-schema.test.ts checks; and
  // whether a message settles its thread, which no earlier message does, the
  // method it was written with, which no earlier message records, the API
  // version a session's bridge stated and when one was refused, which no
  // earlier session records, the session whose test actor an actor is, which
  // no earlier actor is, the operator's snooze and wake count on a thread,
  // which snooze-schema.test.ts checks, and an ask's type, a decision for
  // every earlier ask.
  const laterColumns: Readonly<Record<string, readonly string[]>> = {
    actors: ["test_session_id"],
    instance: ["uid", "vapid_private_key"],
    browser_sessions: ["id"],
    thread_marks: ["notified_seq", "snooze_seq", "snooze_until", "wakes"],
    messages: ["settles", "method"],
    asks: ["type"],
    sessions: ["api_version", "refused_at_seq"],
  };

  // earlier keeps the tables of rows that a database had before it was opened
  // at HEAD, leaving out the columns later migrations add.
  function earlier(
    rows: Record<string, string[]>,
    before: Record<string, string[]>,
  ): Record<string, string[]> {
    return Object.fromEntries(
      Object.keys(before).map((name) => {
        const later = laterColumns[name] ?? [];
        return [
          name,
          (rows[name] ?? []).map((row) =>
            later.length === 0
              ? row
              : JSON.stringify(
                  Object.fromEntries(
                    Object.entries(JSON.parse(row) as Record<string, unknown>).filter(
                      ([column]) => !later.includes(column),
                    ),
                  ),
                ),
          ),
        ];
      }),
    );
  }

  it("opens with migration 1's rows intact and the session log's tables empty", () => {
    const file = path.join(root, "agention.db");
    const before = withRaw(file, (connection) => {
      connection.exec(`PRAGMA application_id = ${applicationId}`);
      connection.exec(migrations[0] ?? "");
      connection.exec("PRAGMA user_version = 1");
      connection.exec(`
        INSERT INTO people (name, created_at) VALUES ('operator', 1);
        INSERT INTO agents (name, created_at) VALUES ('builder', 1), ('reviewer', 2);
        INSERT INTO sessions (agent_id, name, last_pos, last_seen_at, created_at)
          VALUES (1, 'main', 3, 60000, 1), (2, 'nightly', 0, NULL, 2);
        INSERT INTO actors (person_id) VALUES (1);
        INSERT INTO actors (session_id) VALUES (1), (2);
        INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
            session_id, created_at, expires_at, decided_at, revoked_at)
          VALUES ('approved-key', 'builder', 'main', 'approved', 1, 1, 2, 1, NULL),
            ('revoked-key', 'reviewer', 'nightly', 'revoked', 2, 1, 2, 1, 3),
            ('pending-key', 'builder', 'side', 'pending', NULL, 9, 99, NULL, NULL);
        INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
            created_at, last_seq)
          VALUES (1, 1, 2, 1, 'Ship the release?', 1, 3);
        INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, registration_id,
            created_at, request_id, digest, text, topic)
          VALUES (1, 1, 1, 1, 2, 1, 1, 'r-1', zeroblob(32), 'Ready to ship.', 'release'),
            (1, 2, 1, 2, 1, NULL, 2, 'o-1', zeroblob(32), NULL, NULL),
            (1, 3, 1, 3, 2, 1, 3, 'r-2', zeroblob(32), 'Shipping.', NULL);
        INSERT INTO asks (thread_id, number, seq, question, suggestions, multiple, impact,
            priority)
          VALUES (1, 1, 1, 'Ship it?', '[{"label":"Yes","description":""}]', 0, 'blocking',
            'high'), (1, 2, 1, 'And announce it?', '[]', 0, 'none', 'low');
        INSERT INTO answers (thread_id, seq, ask, declined, picks) VALUES (1, 2, 1, 0, '[0]');
        INSERT INTO thread_marks (actor_id, thread_id, read_seq, archived_seq)
          VALUES (1, 1, 2, 0), (2, 1, 3, 3);
      `);
      return rowsOf(connection);
    });
    chmodSync(file, 0o600);

    const database = Database.open(file, quiet);
    try {
      expect(database.prepare("PRAGMA user_version").get()).toEqual({
        user_version: migrations.length,
      });
      const after = rowsOf(database);
      expect(earlier(after, before)).toEqual(before);
      expect([after.session_marks, after.session_updates]).toEqual([[], []]);
      expect(database.prepare("SELECT DISTINCT settles, method FROM messages").all()).toEqual([
        { settles: 0, method: null },
      ]);
      // Ask 1 is answered, and ask 2 open.
      const types = (from: string) => database.prepare(`SELECT number, type FROM ${from}`).all();
      const [first, second] = [1, 2].map((number) => ({ number, type: "decision" }));
      expect([types("asks"), types("open_asks")]).toEqual([[first, second], [second]]);
      expect(
        database.prepare("SELECT rowid FROM thread_titles WHERE thread_titles MATCH 'ship*'").all(),
      ).toEqual([{ rowid: 1 }]);
    } finally {
      database.close();
    }
  });

  it("opens with the session log's rows intact, no groups or tags, and messages searchable", () => {
    const file = path.join(root, "agention.db");
    const before = withRaw(file, (connection) => {
      connection.exec(`PRAGMA application_id = ${applicationId}`);
      connection.exec(migrations[0] ?? "");
      connection.exec(migrations[1] ?? "");
      connection.exec("PRAGMA user_version = 2");
      connection.exec(`
        INSERT INTO people (name, created_at) VALUES ('operator', 1);
        INSERT INTO agents (name, created_at) VALUES ('builder', 1);
        INSERT INTO sessions (agent_id, name, last_pos, last_seen_at, created_at)
          VALUES (1, 'main', 3, 60000, 1);
        INSERT INTO actors (person_id) VALUES (1);
        INSERT INTO actors (session_id) VALUES (1);
        INSERT INTO registrations (public_key, proposed_agent, proposed_session, status,
            session_id, created_at, expires_at, decided_at, revoked_at)
          VALUES ('approved-key', 'builder', 'main', 'approved', 1, 1, 2, 1, NULL);
        INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
            created_at, last_seq)
          VALUES (1, 1, 2, 1, 'Release notes', 1, 3);
        INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, registration_id,
            created_at, request_id, digest, text, detail, replaces_seq)
          VALUES (1, 1, 1, 1, 2, 1, 1, 'r-1', zeroblob(32), 'Drafted the changelog.',
              'Covers the migration to Postgres.', NULL),
            (1, 2, 1, 2, 2, 1, 2, 'r-2', zeroblob(32), 'Old wording about Kubernetes.', NULL,
              NULL),
            (1, 3, 1, 3, 2, 1, 3, 'r-3', zeroblob(32), 'New wording.', NULL, 2);
        INSERT INTO session_updates (session_id, seq, registration_id, state, title, note,
            created_at)
          VALUES (1, 1, 1, 'working', 'Release', 'Started.', 1),
            (1, 2, 1, 'idle', 'Release', NULL, 2);
        INSERT INTO session_marks (actor_id, session_id, read_seq) VALUES (1, 1, 1);
        INSERT INTO thread_marks (actor_id, thread_id, read_seq, archived_seq)
          VALUES (1, 1, 3, 0);
      `);
      return rowsOf(connection);
    });
    chmodSync(file, 0o600);

    const database = Database.open(file, quiet);
    try {
      const after = rowsOf(database);
      // Every entry logged before was reported, none inferred.
      expect(earlier(after, before)).toEqual({
        ...before,
        session_updates: before.session_updates?.map((row) =>
          JSON.stringify({ ...(JSON.parse(row) as object), inferred: 0 }),
        ),
      });
      expect([
        after.session_groups,
        after.session_group_members,
        after.agent_tags,
        after.session_tags,
      ]).toEqual([[], [], [], []]);
      // What the messages said before is found as it is written, each message
      // by its thread and sequence.
      const found = (text: string) =>
        database
          .prepare("SELECT thread_id, seq FROM message_texts WHERE message_texts MATCH ?")
          .all(text);
      expect(found("postgres*")).toEqual([{ thread_id: 1, seq: 1 }]);
      expect(found("kubernetes*")).toEqual([{ thread_id: 1, seq: 2 }]);
      // Each message written before has its position, in the order written.
      expect(after.message_positions?.map((row) => JSON.parse(row) as unknown)).toEqual([
        { pos: 1, thread_id: 1, seq: 1 },
        { pos: 2, thread_id: 1, seq: 2 },
        { pos: 3, thread_id: 1, seq: 3 },
      ]);
    } finally {
      database.close();
    }
  });

  it("opens with groups and tags intact and no voice settings", () => {
    const file = path.join(root, "agention.db");
    const before = withRaw(file, (connection) => {
      connection.exec(`PRAGMA application_id = ${applicationId}`);
      connection.exec(migrations[0] ?? "");
      connection.exec(migrations[1] ?? "");
      connection.exec(migrations[2] ?? "");
      connection.exec("PRAGMA user_version = 3");
      connection.exec(`
        INSERT INTO people (name, created_at) VALUES ('operator', 1);
        INSERT INTO agents (name, created_at) VALUES ('builder', 1);
        INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1);
        INSERT INTO session_groups (name, created_at) VALUES ('Work', 1);
        INSERT INTO session_group_members (session_id, group_id) VALUES (1, 1);
        INSERT INTO agent_tags (agent_id, name) VALUES (1, 'infra');
        INSERT INTO session_tags (session_id, name) VALUES (1, 'release');
      `);
      return rowsOf(connection);
    });
    chmodSync(file, 0o600);

    const database = Database.open(file, quiet);
    try {
      const after = rowsOf(database);
      expect(Object.keys(after)).toEqual(
        expect.arrayContaining([...Object.keys(before), "voice_settings", "tags"]),
      );
      // The group gains its color and place, and the tags it carried their rows.
      expect(earlier(after, before)).toEqual({
        ...before,
        session_groups: [
          JSON.stringify({ id: 1, name: "Work", created_at: 1, color: "gray", position: 1 }),
        ],
      });
      expect(after.voice_settings).toEqual([]);
      expect(after.tags).toEqual([
        JSON.stringify({ name: "infra", color: "gray" }),
        JSON.stringify({ name: "release", color: "red" }),
      ]);
    } finally {
      database.close();
    }
  });

  it("opens with every earlier row intact, no files, API keys, message links, audit events or settings, drafts, or test messages, and the starting saved view", () => {
    const file = path.join(root, "agention.db");
    const before = withRaw(file, (connection) => {
      connection.exec(`PRAGMA application_id = ${applicationId}`);
      for (const migration of migrations.slice(0, 4)) {
        connection.exec(migration);
      }
      connection.exec("PRAGMA user_version = 4");
      connection.exec(`
        INSERT INTO people (name, created_at) VALUES ('operator', 1);
        INSERT INTO agents (name, created_at) VALUES ('builder', 1);
        INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1);
        INSERT INTO actors (person_id) VALUES (1);
        INSERT INTO actors (session_id) VALUES (1);
        INSERT INTO threads (session_id, number, requester_actor_id, audience_actor_id, title,
            created_at, last_seq)
          VALUES (1, 1, 2, 1, 'Logs', 1, 1);
        INSERT INTO messages (thread_id, seq, session_id, session_pos, actor_id, created_at,
            request_id, digest, text)
          VALUES (1, 1, 1, 1, 2, 1, 'r-1', zeroblob(32), 'See the log.');
        INSERT INTO voice_settings (id, base_url, model, prompt, api_key)
          VALUES (1, 'https://stt.test/v1', 'm', NULL, 'sk-test');
      `);
      return rowsOf(connection);
    });
    chmodSync(file, 0o600);

    const database = Database.open(file, quiet);
    try {
      const after = rowsOf(database);
      expect(Object.keys(after).sort()).toEqual(
        [
          ...Object.keys(before),
          "attachments",
          "file_chunks",
          "files",
          "api_keys",
          "api_key_acks",
          "message_positions",
          "tags",
          "message_links",
          "audit_events",
          "audit_sinks",
          "audit_settings",
          "saved_views",
          "push_subscriptions",
          "drafts",
          "draft_spent_sends",
          "test_messages",
        ].sort(),
      );
      expect(earlier(after, before)).toEqual(before);
      expect([
        after.files,
        after.file_chunks,
        after.attachments,
        after.api_keys,
        after.message_links,
        after.audit_events,
        after.audit_sinks,
        after.audit_settings,
        after.push_subscriptions,
        after.drafts,
        after.test_messages,
      ]).toEqual([[], [], [], [], [], [], [], [], [], [], []]);
      expect(after.saved_views?.map((row) => (JSON.parse(row) as { name: string }).name)).toEqual([
        "Blocking asks",
      ]);
    } finally {
      database.close();
    }
  });
});

describe("a database with groups and tags in use", () => {
  // Opening one logs its switch to incremental vacuuming; these opens keep
  // that out of the run's output.
  const quiet = { log: () => {} };

  // A database as the release before colors and tag rows wrote it, with
  // groups made out of name order and tags carried by agents and sessions.
  function earlierWithTags(file: string): void {
    withRaw(file, (connection) => {
      connection.exec(`PRAGMA application_id = ${applicationId}`);
      for (const migration of migrations.slice(0, 8)) {
        connection.exec(migration);
      }
      connection.exec("PRAGMA user_version = 8");
      connection.exec(`
        INSERT INTO people (name, created_at) VALUES ('operator', 1);
        INSERT INTO agents (name, created_at) VALUES ('builder', 1), ('reviewer', 1);
        INSERT INTO sessions (agent_id, name, created_at) VALUES (1, 'main', 1), (2, 'main', 1);
        INSERT INTO session_groups (name, created_at) VALUES ('work', 1), ('Archive', 2),
          ('Play', 3);
        INSERT INTO session_group_members (session_id, group_id) VALUES (1, 1), (2, 3);
        INSERT INTO agent_tags (agent_id, name) VALUES (1, 'ops'), (2, 'infra');
        INSERT INTO session_tags (session_id, name) VALUES (1, 'infra'), (2, 'urgent');
      `);
      return undefined;
    });
    chmodSync(file, 0o600);
  }

  it("keeps every tag carried as a row, colored in turn by name, and orders groups by name", () => {
    const file = path.join(root, "agention.db");
    earlierWithTags(file);
    const database = Database.open(file, quiet);
    try {
      expect(database.prepare("SELECT name, color FROM tags ORDER BY name").all()).toEqual([
        { name: "infra", color: "gray" },
        { name: "ops", color: "red" },
        { name: "urgent", color: "orange" },
      ]);
      // Groups keep the name order they were listed in, and take colors by id.
      expect(
        database.prepare("SELECT id, name, color FROM session_groups ORDER BY position").all(),
      ).toEqual([
        { id: 2, name: "Archive", color: "red" },
        { id: 3, name: "Play", color: "orange" },
        { id: 1, name: "work", color: "gray" },
      ]);
      expect(
        database
          .prepare(
            `SELECT 'agent' AS kind, agent_id AS id, name FROM agent_tags
             UNION ALL SELECT 'session', session_id, name FROM session_tags ORDER BY 1, 2, 3`,
          )
          .all(),
      ).toEqual([
        { kind: "agent", id: 1, name: "ops" },
        { kind: "agent", id: 2, name: "infra" },
        { kind: "session", id: 1, name: "infra" },
        { kind: "session", id: 2, name: "urgent" },
      ]);
      // A tag's rename and removal reach everything carrying it.
      database.prepare("UPDATE tags SET name = 'platform' WHERE name = 'infra'").run();
      database.prepare("DELETE FROM tags WHERE name = 'urgent'").run();
      expect(
        database
          .prepare("SELECT name FROM agent_tags UNION ALL SELECT name FROM session_tags")
          .all(),
      ).toEqual([{ name: "ops" }, { name: "platform" }, { name: "platform" }]);
    } finally {
      database.close();
    }
  });

  it("refuses a tag carried that is no row, a color off the palette and a place held twice", () => {
    const file = path.join(root, "agention.db");
    earlierWithTags(file);
    const database = Database.open(file, quiet);
    try {
      for (const statement of [
        "INSERT INTO agent_tags (agent_id, name) VALUES (1, 'nowhere')",
        "INSERT INTO session_tags (session_id, name) VALUES (1, 'nowhere')",
        "UPDATE tags SET color = 'pink'",
        "UPDATE session_groups SET color = 'pink'",
        "UPDATE session_groups SET position = 1",
      ]) {
        expect(() => database.prepare(statement).run(), statement).toThrow();
      }
    } finally {
      database.close();
    }
  });
});

describe("voice settings", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
  });

  afterEach(() => {
    database.close();
  });

  it("hold at most one row, with a base URL and a model", () => {
    const insert = (id: number, baseUrl: string | null, model: string | null) =>
      database
        .prepare("INSERT INTO voice_settings (id, base_url, model) VALUES (?, ?, ?)")
        .run(id, baseUrl, model);
    expect(() => insert(2, "https://api.openai.com/v1", "gpt-transcribe")).toThrow();
    expect(() => insert(1, null, "gpt-transcribe")).toThrow();
    expect(() => insert(1, "https://api.openai.com/v1", null)).toThrow();
    insert(1, "https://api.openai.com/v1", "gpt-transcribe");
    expect(() => insert(1, "https://api.groq.com/openai/v1", "whisper-large-v3-turbo")).toThrow();
  });
});

describe("the instance", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
  });

  afterEach(() => {
    database.close();
  });

  const name = () =>
    (database.prepare("SELECT name FROM instance").get() as { name: string | null }).name;

  it("takes a server name once and refuses changing it after", () => {
    expect(name()).toBeNull();
    database.prepare("UPDATE instance SET name = 'Work'").run();
    database.prepare("UPDATE instance SET name = 'Work'").run();
    for (const statement of [
      "UPDATE instance SET name = 'Play'",
      "UPDATE instance SET name = NULL",
      "DELETE FROM instance",
      "REPLACE INTO instance (id, challenge_key, name) VALUES (1, randomblob(32), 'Play')",
    ]) {
      expect(() => database.prepare(statement).run()).toThrow();
    }
    expect(name()).toBe("Work");
  });
});

describe("passkeys", () => {
  let database: Database;

  beforeEach(() => {
    database = Database.open(path.join(root, "agention.db"));
    database.prepare("INSERT INTO people (name, created_at) VALUES ('operator', 1)").run();
    for (const id of [1, 2]) {
      database
        .prepare(
          `INSERT INTO passkeys (id, person_id, credential_id, name, data, created_at)
           VALUES (?, 1, ?, 'p', '{}', 1)`,
        )
        .run(id, `c${id}`);
      database
        .prepare(
          `INSERT INTO browser_sessions (hash, id, person_id, passkey_id, csrf_token, created_at,
             idle_expires_at, absolute_expires_at) VALUES (?, ?, 1, ?, 't', 1, 2, 2)`,
        )
        .run(Buffer.alloc(32, id), String(id).repeat(32), id);
    }
  });

  afterEach(() => {
    database.close();
  });

  it("take the browser sessions they signed in with them", () => {
    database.prepare("DELETE FROM passkeys WHERE id = 1").run();
    expect(database.prepare("SELECT passkey_id FROM browser_sessions").all()).toEqual([
      { passkey_id: 2 },
    ]);
  });

  it("refuse a passkey link without the operator's name", () => {
    expect(() =>
      database
        .prepare("INSERT INTO passkey_links (hash, operator_name, expires_at) VALUES (?, NULL, 1)")
        .run(Buffer.alloc(32)),
    ).toThrow();
  });
});
