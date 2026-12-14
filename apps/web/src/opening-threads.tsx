import type { ReactNode } from "react";
import { Link, listHref, navigate } from "./router.tsx";
import { threadHref } from "./routes.ts";
import { lastThreadList } from "./tabs.ts";

// Every way the page opens a thread records the thread list the operator was
// last on (lastThreadList) as its history entry's from, the list it returns
// to. Thread above and below carry the list they searched (leaving.ts), which
// is that same list.

// openedThreadState gives the state the history entry of a thread the page
// opens records.
export const openedThreadState = (): { from: string } => ({ from: listHref(lastThreadList()) });

// openThread opens a thread by its number, as a link to it does.
export function openThread(id: number): void {
  navigate(threadHref(id), { state: openedThreadState() });
}

// ThreadLink links to a thread, by its number, recording the list it returns
// to as it is followed.
export function ThreadLink({ id, children }: { id: number; children: ReactNode }) {
  return (
    <Link to={threadHref(id)} state={openedThreadState}>
      {children}
    </Link>
  );
}
