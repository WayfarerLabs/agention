import type { SessionSummary, ThreadsView } from "@wayfarerlabs/agention-api";
import { plural } from "../../format.tsx";
import { SettledFlag } from "../../icons.tsx";
import { FilterLink, type Scope, UnreadLink } from "../filter-links.tsx";
import { ProblemsRollupMark, worstOf } from "./problems.tsx";

// What the sessions view shows of the sessions under a session's row, an
// agent's header or a group's head: their threads' roll-up, as the thread
// list's headers show theirs (how many threads and the envelope with how many
// are unread), and their unread updates as a mark of their own, so the
// envelope means unread threads everywhere. Whether any is blocked on the
// operator shows once, as Blocked on you, beside a row's and an agent's open
// asks, and on a group's head, which has none. Every mark that stands for
// threads links to them on the thread list, narrowed to the threads of what
// it sits on and the mark's own filter, with no other filter on: the count
// to them all, the envelope to the unread, Blocked on you to those blocking
// on an ask, and the open asks to the open threads. The unread updates stand
// for the log, not for threads. Beside them, the problem mark says how many
// of the sessions have problems (ProblemsRollupMark), which link nowhere.

// What sessions hold, rolled up: how many threads the operator has not
// archived, how many of those hold messages they have not read, whether any
// blocking ask is open in them, how many log entries they have not read, and
// how many of the sessions have an error among their problems and how many a
// warning at worst.
export interface SessionsRollup {
  threads: number;
  unread: number;
  blocked: boolean;
  unread_updates: number;
  errors: number;
  warnings: number;
}

// rollupOfSession is a session's roll-up, from its summary.
export function rollupOfSession(session: SessionSummary): SessionsRollup {
  const worst = worstOf(session.problems.map((problem) => problem.severity));
  return {
    threads: session.threads.total,
    unread: session.threads.unread,
    blocked: session.open_asks.blocking_count > 0,
    unread_updates: session.unread_updates,
    errors: worst === "error" ? 1 : 0,
    warnings: worst === "warning" ? 1 : 0,
  };
}

// composeSessions rolls up sessions from their summaries: counts sum and
// blocked holds when any is.
export function composeSessions(sessions: readonly SessionSummary[]): SessionsRollup {
  const parts = sessions.map(rollupOfSession);
  return {
    threads: parts.reduce((sum, each) => sum + each.threads, 0),
    unread: parts.reduce((sum, each) => sum + each.unread, 0),
    blocked: parts.some((each) => each.blocked),
    unread_updates: parts.reduce((sum, each) => sum + each.unread_updates, 0),
    errors: parts.reduce((sum, each) => sum + each.errors, 0),
    warnings: parts.reduce((sum, each) => sum + each.warnings, 0),
  };
}

// OpenAsksLink flags how many asks are open on the operator, in the
// attention tone, linking to the open threads.
export function OpenAsksLink({ count, narrowing, label, list }: Scope & { count: number }) {
  const asks = plural(count, "open ask");
  return (
    <FilterLink
      narrowing={{ ...narrowing, status: "open" }}
      spoken={`${asks} of ${label}`}
      list={list}
    >
      <span className="flag attention">{asks}</span>
    </FilterLink>
  );
}

// SessionsRollupMarks shows a roll-up's marks on a header, its threads' count
// aside, which ThreadsLink shows, and blocked aside: the problem mark, the
// envelope and the unread updates.
export function SessionsRollupMarks({ rollup, ...scope }: Scope & { rollup: SessionsRollup }) {
  return (
    <>
      <ProblemsRollupMark errors={rollup.errors} warnings={rollup.warnings} />
      <UnreadLink unread={rollup.unread} {...scope} />
      {rollup.unread_updates > 0 && (
        <span className="flag accent">{plural(rollup.unread_updates, "new update")}</span>
      )}
    </>
  );
}

// ThreadsLink opens the thread list narrowed to the threads a roll-up holds,
// with no other filter, saying how many it holds, or only "Threads" while
// that is not known.
export function ThreadsLink({
  rollup,
  narrowing,
  label,
}: {
  rollup: SessionsRollup | undefined;
  narrowing: Partial<ThreadsView>;
  // What the link's threads are of, for assistive technology, such as
  // "builder".
  label: string;
}) {
  const shown = rollup === undefined ? "Threads" : plural(rollup.threads, "thread");
  return (
    <FilterLink className="threads-link" narrowing={narrowing} spoken={`${shown} of ${label}`}>
      {shown}
    </FilterLink>
  );
}

// StrandedLink opens the thread list on the stranded threads among those a
// ThreadsLink beside it opens, flagging how many there are, or only
// "Stranded" while that is not known, as a ThreadsLink does.
export function StrandedLink({
  stranded,
  narrowing,
  label,
}: {
  // How many are stranded, or undefined while that is not known, as when
  // sessions were left out.
  stranded: number | undefined;
  // The narrowing of the ThreadsLink beside it.
  narrowing: Partial<ThreadsView>;
  // What the link's threads are of, as a ThreadsLink's label is.
  label: string;
}) {
  const [shown, spoken] =
    stranded === undefined
      ? ["Stranded", "Stranded threads"]
      : [`${stranded} stranded`, plural(stranded, "stranded thread")];
  return (
    <FilterLink
      className="stranded-link"
      narrowing={{ ...narrowing, agent_read: "stranded" }}
      spoken={`${spoken} of ${label}`}
    >
      <span className="flag warning">{shown}</span>
    </FilterLink>
  );
}

// SettledLink opens the thread list on the Settled threads among those a
// ThreadsLink beside it opens, flagging how many there are with Settled's
// flag, as a thread's row flags one, or only "Settled" while that is not
// known, as a StrandedLink does.
export function SettledLink({
  settled,
  narrowing,
  label,
}: {
  // How many are Settled, or undefined while that is not known, as when
  // sessions were left out.
  settled: number | undefined;
  // The narrowing of the ThreadsLink beside it.
  narrowing: Partial<ThreadsView>;
  // What the link's threads are of, as a ThreadsLink's label is.
  label: string;
}) {
  const [shown, spoken] =
    settled === undefined
      ? ["Settled", "Settled threads"]
      : [`${settled} Settled`, plural(settled, "Settled thread")];
  return (
    <FilterLink
      className="settled-link"
      narrowing={{ ...narrowing, settled: "only" }}
      spoken={`${spoken} of ${label}`}
    >
      <SettledFlag>{shown}</SettledFlag>
    </FilterLink>
  );
}
