import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backupDatabase } from "../database/backup.ts";
import { clearVoiceSettings, saveVoiceSettings } from "./index.ts";
import { Fixture } from "./test-fixture.ts";

// A provider key the operator removes is gone from the database's files once
// the call that removes it returns: neither the database file nor its log
// beside it holds it, nor does a backup taken afterwards.

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

const save = (key: string, more: { base_url?: string; prompt?: string } = {}) =>
  saveVoiceSettings(
    fixture.store,
    fixture.operator,
    {},
    {
      base_url: "http://127.0.0.1:8000/v1",
      model: "whisper",
      api_key: key,
      ...more,
    },
  );

// timesOnDisk counts the text's bytes in the database file and in its log.
function timesOnDisk(key: string): { database: number; log: number } {
  const count = (file: string) =>
    existsSync(file) ? readFileSync(file).toString("latin1").split(key).length - 1 : 0;
  return { database: count(fixture.db.file), log: count(`${fixture.db.file}-wal`) };
}

const nowhere = { database: 0, log: 0 };

describe("A removed provider key", () => {
  it("is in the database's files nowhere once voice is cleared", async () => {
    const key = "sk-cleared-7f3a9c1e5b2d4086";
    save(key);
    expect(timesOnDisk(key)).not.toEqual(nowhere);
    clearVoiceSettings(fixture.store, fixture.operator, {});
    expect(timesOnDisk(key)).toEqual(nowhere);
    const copy = path.join(fixture.root, "backup.db");
    await backupDatabase(fixture.db.file, copy);
    expect(readFileSync(copy).toString("latin1")).not.toContain(key);
  });

  it("is in them nowhere once a new key replaces it", () => {
    const old = "sk-replaced-0c8e2a6f4d1b9375";
    const replacement = "sk-current-5e1d7b3f9a2c6048";
    save(old);
    save(replacement);
    expect(timesOnDisk(old)).toEqual(nowhere);
    expect(timesOnDisk(replacement)).not.toEqual(nowhere);
  });

  it("is in them nowhere once a new base URL clears it", () => {
    const key = "sk-unused-3b7f1d9e5a2c8064";
    save(key);
    saveVoiceSettings(
      fixture.store,
      fixture.operator,
      {},
      {
        base_url: "http://127.0.0.1:9000/v1",
        model: "whisper",
      },
    );
    expect(timesOnDisk(key)).toEqual(nowhere);
  });

  it("is in them nowhere once cleared from a row too long for one page", () => {
    // The longest base URL, a prompt of 500 four-byte characters and the
    // longest key make a row of about 5 KB, more than a 4 KiB page holds, so
    // the key, its last column, sits on an overflow page, which clearing
    // frees rather than rewrites.
    const key = `sk-overflow-${"k".repeat(980)}-6a2e9c4f1b7d3058e0c5a8f2d4b6`;
    const tail = key.slice(-30);
    const baseUrl = `http://127.0.0.1:8000/${"v".repeat(2048 - 22)}`;
    save(key, { base_url: baseUrl, prompt: "\u{1F3A4}".repeat(500) });
    expect(timesOnDisk(tail)).not.toEqual(nowhere);
    clearVoiceSettings(fixture.store, fixture.operator, {});
    expect(timesOnDisk(tail)).toEqual(nowhere);
  });
});
