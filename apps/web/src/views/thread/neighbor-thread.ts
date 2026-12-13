import type { ThreadNeighbors, ThreadsView } from "@wayfarerlabs/agention-api";
import { query, request, threadPath } from "../../api.ts";
import { queryOf } from "../../router.tsx";
import { foldsOf } from "../list/group-headers.ts";
import type { ListedThread } from "../list/listing.ts";

// The thread above or below, from a thread's page: the row just above or
// below it in the list the page returns to, as that list stands, with its
// filters, order, direction and grouping. That is the list Back to threads
// goes to and the list beside the thread side by side, so every layout moves
// the same way. The server answers it, placing the thread where the list's
// order puts it though the filters would leave it out, as they do a thread
// just archived or read out of a list kept to the unread, and its groups
// with it, as they stood while the list kept it. A grouped list skips the
// groups this browser folds, as the list draws them, wherever the thread
// page asks from, so a phone, which shows no list beside the thread, moves
// as the list would.

// Which way to move from a thread, by its row's place on screen.
export type Direction = "above" | "below";

// neighborsQuery is the query that asks for the threads around one in a
// list, with the folds this browser keeps for its grouping as they stand now.
export const neighborsQuery = (view: ThreadsView): string =>
  query({ ...queryOf(view), ...(view.group === undefined ? {} : foldsOf(view.group)) });

// neighborIn asks for the thread above or below a thread, by its number, in
// a list, with the folds this browser keeps for its grouping, none at the end
// of the list that way, and gives the query it asked by too.
export async function neighborIn(
  view: ThreadsView,
  id: number,
  direction: Direction,
): Promise<{ thread: ListedThread | undefined; asked: string }> {
  const asked = neighborsQuery(view);
  const found = await request<ThreadNeighbors>("GET", `${threadPath(id, "/neighbors")}${asked}`);
  return { thread: found[direction], asked };
}
