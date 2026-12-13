import { type RefObject, useEffect, useRef, useState } from "react";
import { matchRoute } from "../../routes.ts";
import type { ListedThread } from "./listing.ts";
import type { SessionPages } from "./SessionThreads.tsx";

// Side by side, the list follows the thread open beside it: as the open
// thread changes, its row comes into view, the list scrolling no further than
// it takes, and focus staying where it is. A row not loaded yet loads first
// when the thread page found that thread in this list, as Thread above, Thread
// below, and finishing a thread do, recording the session it found it in
// (foundIn): flat, the list's next pages, and grouped, that session's, a few
// at most. A row folded away stays so, since following never changes folds,
// and one the list does not hold, as for a thread opened by its address,
// leaves the list where it is.

// What the thread page records in the history entry of a thread it found in
// a list: that list's address, and the thread's session, agent/session.
export interface FoundIn {
  from: string;
  session: string;
}

// foundInOf reads what the history entry's state records of where its thread
// was found, if anything.
function foundInOf(state: unknown): FoundIn | undefined {
  if (typeof state !== "object" || state === null) {
    return undefined;
  }
  const { from, session } = state as Partial<Record<keyof FoundIn, unknown>>;
  return typeof from === "string" && typeof session === "string" ? { from, session } : undefined;
}

// How many loads following one thread starts at most: the thread found is
// next to a row the list had shown, so one is usually enough.
const loadsAtMost = 5;

interface Following {
  id: number;
  foundIn: FoundIn | undefined;
  loads: number;
}

// useFollowOpen follows the thread open beside the list (open) in the list at
// address, within its body, as above.
export function useFollowOpen({
  body,
  sideBySide,
  open,
  address,
  rows,
  grouped,
  flat,
  sessions,
}: {
  body: RefObject<HTMLElement | null>;
  sideBySide: boolean;
  // The address of what is open beside the list, and of the list itself.
  open: string | undefined;
  address: string;
  // The threads the list has loaded, shown or folded away.
  rows: readonly ListedThread[] | undefined;
  grouped: boolean;
  flat: { next: string | undefined; loading: boolean; failure: unknown; more: () => void };
  sessions: SessionPages;
}): void {
  const [following, setFollowing] = useState<Following>();
  const followed = useRef<string>(undefined);
  useEffect(() => {
    // One at a time, nothing is followed, so widening onto the thread open
    // follows it afresh.
    if (!sideBySide) {
      followed.current = undefined;
      setFollowing(undefined);
      return;
    }
    if (open === followed.current) {
      return;
    }
    followed.current = open;
    const route = open === undefined ? undefined : matchRoute(open);
    if (route?.name !== "thread" || !("id" in route)) {
      setFollowing(undefined);
      return;
    }
    const foundIn = foundInOf(window.history.state);
    setFollowing({
      id: route.id,
      foundIn: foundIn?.from === address ? foundIn : undefined,
      loads: 0,
    });
  }, [sideBySide, open, address]);
  const { rowsOf, statusOf, load: loadSession, more: moreOfSession } = sessions;
  useEffect(() => {
    if (following === undefined) {
      return;
    }
    const key = String(following.id);
    const link = body.current?.querySelector<HTMLElement>(
      `a.thread-link[data-thread="${CSS.escape(key)}"]`,
    );
    const done = () => setFollowing(undefined);
    if (link !== null && link !== undefined) {
      (link.closest("li") ?? link).scrollIntoView?.({ block: "nearest" });
      done();
      return;
    }
    if (rows === undefined) {
      return;
    }
    // Loaded but not drawn, it is folded away.
    const { foundIn } = following;
    if (
      rows.some((thread) => thread.id === following.id) ||
      foundIn === undefined ||
      following.loads >= loadsAtMost
    ) {
      done();
      return;
    }
    const load = (start: () => void) => {
      start();
      setFollowing({ ...following, loads: following.loads + 1 });
    };
    // A load that failed says so with its own Try again, which the list leaves
    // to the operator.
    if (!grouped) {
      if (flat.next === undefined || flat.failure !== undefined) {
        done();
      } else if (!flat.loading) {
        load(flat.more);
      }
      return;
    }
    // Grouped, its session's place shows unless a header above it is folded.
    const placed = body.current?.querySelector(
      `.session-threads[data-session="${CSS.escape(foundIn.session)}"]`,
    );
    const status = statusOf(foundIn.session);
    if (placed === null || placed === undefined || status?.failure !== undefined) {
      done();
    } else if (status?.loading !== true) {
      // A session not loaded, or one that missed a reload far from the screen,
      // loads afresh, which may bring the thread.
      if (rowsOf(foundIn.session) === undefined || status?.stale === true) {
        load(() => loadSession(foundIn.session));
      } else if (status?.next === undefined) {
        done();
      } else {
        load(() => moreOfSession(foundIn.session));
      }
    }
  }, [following, rows, grouped, flat.next, flat.loading, flat.failure, flat.more]);
}
