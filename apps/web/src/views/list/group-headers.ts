import { maxHeaderName, type ThreadGrouping } from "@wayfarerlabs/agention-api";
import type { QueryValues } from "../../api.ts";
import { foldsKeptUnder } from "../../device.ts";

// Where this browser keeps the headers folded under each grouping, every
// header starting unfolded, or, once Fold all folded them all, those
// unfolded on their own since (device.ts, useFolds), each by its name
// (groupHeader, agentHeader, sessionHeader and topicHeader in packages/api).
export const groupFoldKey = (grouping: ThreadGrouping) => `agention.collapsed-groups.${grouping}`;

// The tree every grouping's headers belong to, whose names say what each
// heads whatever the grouping, so a header shown under two groupings is the
// same header (KeptFold).
export const groupFoldTree = "agention.collapsed-groups";

// How long the folds a request carries may run, in characters of its query,
// well inside what the server reads of a request's head along with its
// cookies and the list's own filters, which also keeps them far fewer than
// the most names the server takes (threadFolds in packages/api).
const foldsBudget = 4000;

// foldsOf gives the folds this browser keeps for a grouping as the threads
// above and below one take them in their query (threadFolds): whether every
// header is folded, and the names of the headers that differ, as kept. Should
// they run past the budget, it keeps those kept last, the most recently
// flipped, since the oldest are the likeliest to name headers long gone, and
// drops the rest. A name no header has, as one kept by an earlier release or
// by hand, names nothing there; one no header could have, empty, too long, or
// not well-formed text a query cannot carry, is left out.
export function foldsOf(grouping: ThreadGrouping): QueryValues {
  const { folded, except } = foldsKeptUnder(groupFoldKey(grouping));
  const sent: string[] = [];
  let length = 0;
  for (const name of [...except].reverse()) {
    if (name.length === 0 || name.length > maxHeaderName || !name.isWellFormed()) {
      continue;
    }
    length += "folds_except".length + encodeURIComponent(name).length + 2;
    if (length > foldsBudget) {
      break;
    }
    sent.unshift(name);
  }
  return {
    ...(folded ? { folds: "folded" } : {}),
    ...(sent.length > 0 ? { folds_except: sent } : {}),
  };
}
