import { newPasskeyInput, type PushSubscriptionInput } from "@wayfarerlabs/agention-api";
import { createECDH, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBrowserSession, signOut } from "../auth/browser-sessions.ts";
import { removePasskey } from "../auth/operator-passkeys.ts";
import { issuePasskeyLink } from "../auth/passkey-links.ts";
import { beginLink, finishLink, relyingParty } from "../auth/passkeys.ts";
import { backupDatabase } from "../database/backup.ts";
import { TestAuthenticator } from "../auth/test-authenticator.ts";
import { type Identity, identityForBrowserSession } from "../identity.ts";
import {
  forgetDevice,
  refreshDevice,
  removeDevice,
  turnOffDevice,
  turnOnDevice,
} from "./notifications.ts";
import { Fixture, insertTestPasskey, testOrigin } from "./test-fixture.ts";

// A push subscription's endpoint and keys removed or replaced are gone from
// the database's files on the unblocked path once the operation returns:
// neither the database file nor its log beside it holds them, nor does a
// backup taken afterwards. Held-reader and checkpoint-error deferral are
// covered in database.test.ts.

let fixture: Fixture;

beforeEach(() => {
  fixture = new Fixture({ otherThreads: 0 });
});

afterEach(() => {
  fixture.close();
});

interface MadeSubscription {
  input: PushSubscriptionInput;
  endpoint: Buffer;
  p256dh: Buffer;
  auth: Buffer;
}

function subscription(tag: string): MadeSubscription {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const p256dh = ecdh.getPublicKey();
  const auth = randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${tag}`;
  return {
    input: {
      endpoint,
      keys: {
        p256dh: p256dh.toString("base64url"),
        auth: auth.toString("base64url"),
      },
      label: "Chrome on Android",
      can_close: true,
    },
    endpoint: Buffer.from(endpoint, "utf8"),
    p256dh,
    auth,
  };
}

function newBrowser(passkeyId = fixture.passkeyId): { identity: Identity; cookie: string } {
  const opened = fixture.db.transaction(() =>
    openBrowserSession(fixture.db, 1, passkeyId, fixture.now),
  );
  const identity = identityForBrowserSession(fixture.db, opened.hash, testOrigin);
  if (identity === undefined) {
    throw new Error("test browser session has no identity");
  }
  return { identity, cookie: opened.token };
}

function inFile(file: string, needle: Buffer): boolean {
  return existsSync(file) && readFileSync(file).includes(needle);
}

function onDisk(needle: Buffer): { database: boolean; log: boolean } {
  return {
    database: inFile(fixture.db.file, needle),
    log: inFile(`${fixture.db.file}-wal`, needle),
  };
}

const nowhere = { database: false, log: false };

function expectPresent(sub: MadeSubscription): void {
  expect(onDisk(sub.endpoint)).not.toEqual(nowhere);
  expect(onDisk(sub.p256dh)).not.toEqual(nowhere);
  expect(onDisk(sub.auth)).not.toEqual(nowhere);
}

function expectErased(sub: MadeSubscription): void {
  expect(onDisk(sub.endpoint)).toEqual(nowhere);
  expect(onDisk(sub.p256dh)).toEqual(nowhere);
  expect(onDisk(sub.auth)).toEqual(nowhere);
}

describe("A removed or replaced push subscription", () => {
  it("is in the database's files nowhere once turned off, nor in a later backup", async () => {
    const sub = subscription("turn-off-7f3a9c1e5b2d4086");
    turnOnDevice(fixture.store, fixture.operator, sub.input);
    expectPresent(sub);
    turnOffDevice(fixture.store, fixture.operator);
    expectErased(sub);
    const copy = path.join(fixture.root, "backup.db");
    await backupDatabase(fixture.db.file, copy);
    const backup = readFileSync(copy);
    expect(backup.includes(sub.endpoint)).toBe(false);
    expect(backup.includes(sub.p256dh)).toBe(false);
    expect(backup.includes(sub.auth)).toBe(false);
  });

  it("is in them nowhere once removed by id", () => {
    const sub = subscription("remove-device-0c8e2a6f4d1b9375");
    const { device } = turnOnDevice(fixture.store, fixture.operator, sub.input);
    expectPresent(sub);
    removeDevice(fixture.store, fixture.operator, device.id);
    expectErased(sub);
  });

  it("is in them nowhere once replaced on the same browser session by turnOnDevice", () => {
    const oldSub = subscription("replaced-session-3b7f1d9e5a2c8064");
    const newSub = subscription("current-session-5e1d7b3f9a2c6048");
    turnOnDevice(fixture.store, fixture.operator, oldSub.input);
    expectPresent(oldSub);
    turnOnDevice(fixture.store, fixture.operator, newSub.input);
    expectErased(oldSub);
    expectPresent(newSub);
  });

  it("erases replaced keys on refreshDevice and any displaced session subscription", () => {
    const other = newBrowser();
    const first = subscription("refresh-target-8a1c3e5b7d9f2046");
    const displaced = subscription("refresh-displaced-4d6f8a0c2e1b3579");
    turnOnDevice(fixture.store, fixture.operator, first.input);
    turnOnDevice(fixture.store, other.identity, displaced.input);
    expectPresent(first);
    expectPresent(displaced);

    const rotated = subscription("refresh-target-8a1c3e5b7d9f2046");
    refreshDevice(fixture.store, other.identity, rotated.input);
    expectErased(displaced);
    expect(onDisk(first.p256dh)).toEqual(nowhere);
    expect(onDisk(first.auth)).toEqual(nowhere);
    expectPresent(rotated);
  });

  it("is in them nowhere once forgotten as gone", () => {
    const sub = subscription("forget-gone-9b2d4f6a8c0e1357");
    const { device } = turnOnDevice(fixture.store, fixture.operator, sub.input);
    expectPresent(sub);
    forgetDevice(fixture.store, device.id);
    expectErased(sub);
  });

  it("is in them nowhere once its browser session signs out", () => {
    const browser = newBrowser();
    const sub = subscription("sign-out-1f3b5d7a9c2e4680");
    turnOnDevice(fixture.store, browser.identity, sub.input);
    expectPresent(sub);
    signOut(fixture.store, browser.identity, browser.cookie);
    expectErased(sub);
  });

  it("is in them nowhere once its passkey is removed", () => {
    const secondPasskey = insertTestPasskey(fixture.db, 1, fixture.now);
    const phone = newBrowser(secondPasskey);
    const sub = subscription("remove-passkey-2e4a6c8f0b1d3579");
    turnOnDevice(fixture.store, phone.identity, sub.input);
    expectPresent(sub);
    removePasskey(fixture.store, fixture.operator, secondPasskey);
    expectErased(sub);
  });

  it("is in them nowhere once a recovery passkey link replaces passkeys", async () => {
    const sub = subscription("recovery-link-6c8e0a2f4b1d3579");
    turnOnDevice(fixture.store, fixture.operator, sub.input);
    expectPresent(sub);
    const rp = relyingParty("https://agention.test", "Agention");
    const token = issuePasskeyLink(fixture.store, "operator");
    const ceremony = await beginLink(fixture.store, rp, token, "Recovery");
    const authenticator = new TestAuthenticator();
    await finishLink(
      fixture.store,
      rp,
      ceremony.sealedChallenge,
      newPasskeyInput.parse({ credential: authenticator.create(ceremony.options, rp.origin) }),
      testOrigin,
    );
    expectErased(sub);
  });

  it("is in them nowhere once a subscription with a long endpoint is removed", () => {
    // An endpoint near the 2,048-byte limit spills into an overflow page of
    // push_subscriptions's UNIQUE index on endpoint, which removing frees
    // rather than rewrites; check the tail directly so a missing
    // secure_delete = ON fails even when the inline table row is zeroed.
    const sub = subscription(`long-${"x".repeat(1900)}-7d9f1a3c5e2b4086`);
    const tail = sub.endpoint.subarray(-24);
    turnOnDevice(fixture.store, fixture.operator, sub.input);
    expectPresent(sub);
    expect(onDisk(tail)).not.toEqual(nowhere);
    turnOffDevice(fixture.store, fixture.operator);
    expectErased(sub);
    expect(onDisk(tail)).toEqual(nowhere);
  });
});
