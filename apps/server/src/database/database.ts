import path from "node:path";
import {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
  type StatementSync,
} from "node:sqlite";
import { applicationId, migrations } from "./migrations.ts";
import { DatabaseOpenError } from "./open-error.ts";
import { prepareDatabaseFile } from "./database-file.ts";
import { enableIncrementalVacuum, incremental, vacuumMode } from "./vacuum-mode.ts";

export { DatabaseOpenError, type DatabaseOpenReason } from "./open-error.ts";

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

// The most the log beside the database keeps once a checkpoint empties it.
const journalSizeLimit = 16 * 1024 * 1024;

// How long, in milliseconds, a statement waits for another process's lock.
const busyTimeout = 5000;

type SqlValue = SQLOutputValue | Uint8Array;

export type SqlRow<T> = { [K in keyof T]: SqlValue };

type SqlParameters = SQLInputValue[] | [Record<string, SQLInputValue>];

// Database is the process's one connection to the Agention database. It owns
// opening, every DDL statement and migrations. Its API is synchronous, and
// every store operation runs in transaction() (BEGIN IMMEDIATE for writes) or
// readTransaction() (BEGIN DEFERRED for read-only snapshots): no write can
// interleave with another in this process, and every operation reads its
// authorization and its data in one snapshot.
//
// Deleting overwrites deleted content with zeros on the pages it writes
// anyway (secure_delete FAST). An erasing transaction, for one that removes
// or replaces a secret, also zeroes each page it frees (secure_delete ON),
// and once it commits, a checkpoint copies the log beside the database, which
// still holds the earlier versions of those pages, into the database file and
// truncates it (finishErasing). Voice's saves and clears and every removal or
// replacement of a push subscription erase.
export class Database {
  readonly #connection: DatabaseSync;
  // The database file's real path, the one SQLite opened.
  readonly file: string;
  // Where the database reports what it cannot throw: work handed on that
  // failed after its transaction committed.
  readonly #log: (message: string) => void;
  // The work the open transaction hands on once it commits (afterCommit).
  #afterCommit: (() => void)[] = [];
  // Whether the open transaction is a readTransaction, which forbids afterCommit.
  #readOnly = false;

  private constructor(connection: DatabaseSync, file: string, log: (message: string) => void) {
    this.#connection = connection;
    this.file = file;
    this.#log = log;
  }

  // open opens the database file, creating it and its directory when missing,
  // applies any migrations this release has that the file lacks, then
  // switches it to incremental vacuuming if it is not yet, logging the switch
  // of a database that held data, or why it failed. It refuses an unsafe data
  // directory or file, a file that is not an Agention database, and a
  // database written by a newer release.
  static open(file: string, options: { log?: (message: string) => void } = {}): Database {
    const log =
      options.log ?? ((message: string) => process.stderr.write(`agention: ${message}\n`));
    const real = prepareDatabaseFile(path.resolve(file), applicationId);
    const database = new Database(new DatabaseSync(real), real, log);
    try {
      // recursive_triggers makes a REPLACE that deletes a row fire its delete
      // triggers, so REPLACE cannot rewrite an append-only log either.
      // journal_size_limit truncates a log that a backup's long read let grow
      // once a checkpoint empties it.
      database.#connection.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA recursive_triggers = ON;
        PRAGMA secure_delete = FAST;
        PRAGMA busy_timeout = ${busyTimeout};
        PRAGMA synchronous = FULL;
        PRAGMA journal_size_limit = ${journalSizeLimit};
      `);
      const found = database.#migrate();
      // After the migrations, so a new database's first header, with its
      // application id, is written to the main file rather than the log.
      database.#connection.exec("PRAGMA journal_mode = WAL");
      enableIncrementalVacuum(database.#connection, log, { created: found === 0 });
    } catch (error) {
      database.close();
      throw error;
    }
    return database;
  }

  // transaction runs fn between BEGIN IMMEDIATE and COMMIT, and rolls back if
  // it throws. fn must be synchronous: a transaction that awaited would let
  // other work run inside it, so a function that returns a promise is rolled
  // back and refused. With erase, for a transaction that removes or replaces a
  // secret, it also zeroes each page the transaction frees, and once it
  // commits, finishes erasing; a failure to finish never turns the committed
  // transaction into an error, since the sweep finishes it.
  transaction<T>(fn: () => T, options: { erase?: boolean } = {}): T {
    if (options.erase !== true) {
      return this.#run("BEGIN IMMEDIATE", fn);
    }
    this.#connection.exec("PRAGMA secure_delete = ON");
    let result: T;
    try {
      result = this.#run("BEGIN IMMEDIATE", fn);
    } finally {
      this.#connection.exec("PRAGMA secure_delete = FAST");
    }
    try {
      this.finishErasing();
    } catch {
      // Only a hard error lands here, and the sweep logs it when its pass
      // fails the same way. A checkpoint another process holds up answers
      // busy rather than throwing, and a later pass of the sweep finishes it.
    }
    return result;
  }

  // readTransaction runs fn between BEGIN DEFERRED and COMMIT under
  // PRAGMA query_only = ON, taking a consistent WAL read snapshot without
  // acquiring the write lock and refusing any write, and rolls back if fn
  // throws or returns a promise.
  readTransaction<T>(fn: () => T): T {
    if (this.#connection.isTransaction) {
      throw new Error("cannot start a read transaction inside an active transaction");
    }
    this.#connection.exec("PRAGMA query_only = ON");
    this.#readOnly = true;
    try {
      return this.#run("BEGIN DEFERRED", fn);
    } finally {
      this.#readOnly = false;
      this.#connection.exec("PRAGMA query_only = OFF");
    }
  }

  #run<T>(begin: "BEGIN IMMEDIATE" | "BEGIN DEFERRED", fn: () => T): T {
    this.#connection.exec(begin);
    let result: T;
    try {
      result = fn();
      if (isPromiseLike(result)) {
        // Nothing waits for this promise; keep its outcome from surfacing as an
        // unhandled rejection after the refusal below.
        result.then(undefined, () => undefined);
        throw new TypeError("a transaction function must not return a promise");
      }
      this.#connection.exec("COMMIT");
    } catch (error) {
      this.#afterCommit = [];
      if (this.#connection.isTransaction) {
        this.#connection.exec("ROLLBACK");
      }
      throw error;
    }
    const committed = this.#afterCommit;
    this.#afterCommit = [];
    for (const task of committed) {
      try {
        task();
      } catch (error) {
        // The transaction has committed, so its caller must not see it fail.
        this.#log(`work after a commit failed: ${(error as Error).message}`);
      }
    }
    return result;
  }

  // afterCommit hands work on from the open write transaction: the task runs
  // once the transaction commits, after the tasks queued before it, and never
  // if it rolls back. A task that throws is logged, and the tasks after it
  // still run, since its transaction has committed. Outside a write
  // transaction it throws, as nothing would run it.
  afterCommit(task: () => void): void {
    if (!this.#connection.isTransaction || this.#readOnly) {
      throw new Error("afterCommit runs only inside a write transaction");
    }
    this.#afterCommit.push(task);
  }

  // finishErasing checkpoints the log into the database file and truncates
  // it, so no earlier version of a page stays in it. Another process that
  // writes, or reads a snapshot the log still serves, such as agention
  // backup, keeps it from completing, and it never waits for one, since the
  // connection, and the server's work with it, would wait too: the log is
  // left for the next call. An erasing transaction calls it once it commits,
  // and every pass of the sweep calls it, the first before the server
  // listens, so a restart finishes it too.
  finishErasing(): void {
    this.#connection.exec("PRAGMA busy_timeout = 0");
    try {
      this.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    } finally {
      this.#connection.exec(`PRAGMA busy_timeout = ${busyTimeout}`);
    }
  }

  prepare(sql: string): StatementSync {
    return this.#connection.prepare(sql);
  }

  // all executes sql and returns every row typed as T.
  all<T extends SqlRow<T>>(sql: string, ...parameters: SqlParameters): T[] {
    return (this.prepare(sql).all as (...args: SqlParameters) => unknown[])(...parameters) as T[];
  }

  // one executes sql and returns its first row typed as T, or undefined.
  one<T extends SqlRow<T>>(sql: string, ...parameters: SqlParameters): T | undefined {
    return (this.prepare(sql).get as (...args: SqlParameters) => unknown)(...parameters) as
      T | undefined;
  }

  // mustOne executes sql and returns its first row typed as T, throwing if no
  // row matched.
  mustOne<T extends SqlRow<T>>(sql: string, ...parameters: SqlParameters): T {
    const row = this.one<T>(sql, ...parameters);
    if (row === undefined) {
      throw new Error("expected a row, found none");
    }
    return row;
  }

  // incrementalVacuum says whether the database returns freed pages to the
  // disk through vacuumStep, which a database the open could not yet switch
  // does not.
  get incrementalVacuum(): boolean {
    return vacuumMode(this.#connection) === incremental;
  }

  // freePages counts the database file's pages that hold nothing.
  freePages(): number {
    const { freelist_count: count } = this.mustOne<{ freelist_count: number }>(
      "PRAGMA freelist_count",
    );
    return count;
  }

  // vacuumStep returns up to pages free pages to the disk, or every one for
  // 0. Run outside a transaction, it holds the connection only as long as
  // that takes. A prepared incremental_vacuum frees one page each time it
  // runs, so it runs through exec, which frees them all.
  vacuumStep(pages: number): void {
    this.#connection.exec(`PRAGMA incremental_vacuum(${pages})`);
  }

  close(): void {
    if (this.#connection.isOpen) {
      this.#connection.close();
    }
  }

  // Each migration runs in its own transaction, which reads the version under
  // the write lock, so two processes opening a new database at once apply each
  // migration exactly once. It returns the version the database had before.
  #migrate(): number {
    let found: number | undefined;
    for (;;) {
      const done = this.transaction(() => {
        const { user_version: version } = this.mustOne<{ user_version: number }>(
          "PRAGMA user_version",
        );
        found ??= version;
        if (version > migrations.length) {
          throw new DatabaseOpenError(
            "newer_schema",
            `the database has schema version ${version}, but this release knows only ` +
              `${migrations.length}; it was written by a newer Agention release`,
          );
        }
        const migration = migrations[version];
        if (migration === undefined) {
          return true;
        }
        if (version === 0) {
          this.#connection.exec(`PRAGMA application_id = ${applicationId}`);
        }
        this.#connection.exec(migration);
        this.#connection.exec(`PRAGMA user_version = ${version + 1}`);
        return false;
      });
      if (done) {
        return found ?? 0;
      }
    }
  }
}
