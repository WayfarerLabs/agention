import type { SessionThread } from "@wayfarerlabs/agention-api";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ApiFailure } from "../api.ts";
import { signOutMark } from "../drafts/device.ts";
import { draftKey, draftPrefix, parseDraft } from "../drafts/legacy.ts"; // Browser drafts (remove 30 days after P1 ships).
import { forget, keep, keys, read } from "../storage.ts";
import { findThreadId } from "./addresses.tsx";
import { sessionThreadOf } from "./session-thread.ts";

// Drafts kept under their old keys, by their thread's session and its number
// within it, which move to the thread's number; session-thread.ts says what
// the old format is and what removes it (agention#218).

// oldKeyThread reads the thread a draft's old key names, or nothing for any
// other key.
function oldKeyThread(key: string): SessionThread | undefined {
  let value: unknown;
  try {
    value = JSON.parse(key.slice(draftPrefix.length));
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length !== 3) {
    return undefined;
  }
  const [agent, session, thread]: unknown[] = value;
  return sessionThreadOf({ agent, session, thread });
}

// The most drafts a pass moves, as many as a browser kept.
export const maxDrafts = 50;

// Whether a pass of moveDrafts is moving drafts, which a thread's page waits
// for before it first opens with its thread's draft, for at most
// draftMoveWait milliseconds, and who follows it.
let moving = false;
export const draftMoveWait = 3_000;
const movingFollowers = new Set<() => void>();

function setMoving(value: boolean): void {
  moving = value;
  movingFollowers.forEach((follow) => follow());
}

// useDraftsMoved says whether a thread's page may first show: once no pass
// of moveDrafts is moving drafts, the thread's among them, or once the page
// has waited draftMoveWait for them, as on a stalled connection, when the
// pass goes on and a draft typed since stays as the later one. It re-renders
// when that changes.
export function useDraftsMoved(): boolean {
  const passing = useSyncExternalStore(
    (follow) => {
      movingFollowers.add(follow);
      return () => movingFollowers.delete(follow);
    },
    () => moving,
  );
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), draftMoveWait);
    return () => window.clearTimeout(timer);
  }, []);
  return !passing || waited;
}

// moveDrafts moves the drafts kept under their old keys to their thread's
// number, which find gives, at most maxDrafts in a pass, looking their
// threads up together. A page left open across the upgrade keeps such drafts
// until it is reloaded, so the web UI moves them each time it starts. A draft
// whose thread find fails as not_found for is forgotten, as is one that
// counts as none (parseDraft), without asking; one find fails for otherwise,
// as signed out or offline, is kept for the next pass. Where the thread
// already has a draft, the one kept later stays. Once the browser signs out
// the pass stops, keeping nothing. While a pass with drafts to move runs,
// useDraftsMoved waits for it.
export async function moveDrafts(
  find: (thread: SessionThread) => Promise<number> = findThreadId,
): Promise<void> {
  const old = keys(draftPrefix).flatMap((key) => {
    const thread = oldKeyThread(key);
    return thread === undefined ? [] : [{ key, thread }];
  });
  if (old.length === 0 || moving) {
    return;
  }
  setMoving(true);
  try {
    await movePass(old.slice(0, maxDrafts), find);
  } finally {
    setMoving(false);
  }
}

async function movePass(
  old: { key: string; thread: SessionThread }[],
  find: (thread: SessionThread) => Promise<number>,
): Promise<void> {
  const since = signOutMark();
  await Promise.all(
    old.map(async ({ key, thread }) => {
      if (parseDraft(read(key), Date.now()) === undefined) {
        forget(key);
        return;
      }
      let id: number | undefined;
      try {
        id = await find(thread);
      } catch (failure) {
        if (!(failure instanceof ApiFailure && failure.code === "not_found")) {
          return;
        }
      }
      const record = read(key);
      if (signOutMark() !== since || record === undefined) {
        return;
      }
      if (id !== undefined) {
        const now = Date.now();
        const moved = parseDraft(record, now);
        const there = parseDraft(read(draftKey(id)), now);
        const moves = moved !== undefined && (there === undefined || moved.kept > there.kept);
        if (moves && !keep(draftKey(id), record)) {
          return;
        }
      }
      forget(key);
    }),
  );
}
