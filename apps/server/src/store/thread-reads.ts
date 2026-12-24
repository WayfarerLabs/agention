import {
  type AnswerRead,
  type AskRead,
  type AskSummary,
  type AskType,
  type Participant,
  type Participants,
  type Effort,
  effort,
  formatTimestamp,
  type Impact,
  type Marks,
  maxListedAsks,
  type Message,
  type Priority,
  priority,
  type Reference,
  type Suggestion,
  type ThreadStatus,
  type SummaryLinks,
  type ThreadSummary,
  type Withdrawal,
  type WorkOutcome,
  type WorkState,
} from "@wayfarerlabs/agention-api";
import type { Database } from "../database/database.ts";
import { type Identity, type Method, seesAskTypes, seesSnoozes } from "../identity.ts";
import { readAttachments } from "./attachments.ts";
import { readLinks, summaryLinksFor } from "./code-links.ts";
import { authorFrom, authorOf } from "./directory.ts";
import { seenStep } from "./presence.ts";
import type { Store } from "./store.ts";

// Reads of threads and messages, as a viewer sees them now. Everything about a
// thread beyond its stored title and roles comes from the live_messages and
// open_asks views, so these queries derive and never store it.

// rankIn ranks a column by its value's place in levels, from 0; any other
// value ranks null. The levels are the API's own, never input.
function rankIn(column: string, levels: readonly string[]): string {
  return `CASE ${column} ${levels.map((level, rank) => `WHEN '${level}' THEN ${rank}`).join(" ")} END`;
}

// priorityRank ranks a priority, most pressing first, as priority.options
// lists them. Every value ranks: the asks table's CHECK holds an ask's to
// those levels.
export const priorityRank = (column: string): string => rankIn(column, priority.options);

// effortRank ranks an effort, quickest first, as effort.options lists them;
// null when unstated. Every stated value ranks, as for priorityRank, and an
// effort filter takes only some of them.
export const effortRank = (column: string): string => rankIn(column, effort.options);

// A sort key past every answer-by time, so asks without one sort last.
export const noAnswerBy = Number.MAX_SAFE_INTEGER;

// The open-asks order of a thread's asks, over open_asks as o: by priority,
// then blocking first, then earliest answer-by, then lowest number, which
// within a thread is oldest first, a message's own asks in the order given.
export const askOrder =
  `${priorityRank("o.priority")}, o.impact <> 'blocking', ` +
  `COALESCE(o.answer_by, ${noAnswerBy}), o.number`;

// Which open ask a thread leads with: the first, in order, of those keeps
// admits, both over open_asks as o.
export interface Lead {
  keeps: string;
  order: string;
}

// The most pressing of every open ask.
const mostPressing: Lead = { keeps: "1", order: askOrder };

// The parameters every query threadsSeen starts binds: the viewer's actor,
// the quiet cut-off, the time before which a session last seen is quiet, and
// whether the viewer's snoozes, and the types of asks, are read, 1 or 0.
export interface ViewerAndCutoff {
  viewer: number;
  quiet_before: number;
  sees_snoozes: number;
  sees_ask_types: number;
}

// viewerAndCutoff gives the viewer and the quiet cut-off now, and what is read
// for them of what a version of the general API added, everything unless a
// request states an older one: their snoozes, without which every thread reads
// as not snoozed (seesSnoozes), and the types of asks (seesAskTypes). A session
// is quiet once unseen for the server's threshold and the step its stamp may
// lag by, so a session that keeps calling never is.
export function viewerAndCutoff(
  store: Store,
  viewer: number,
  now: number,
  sees: { snoozes: boolean; askTypes: boolean } = { snoozes: true, askTypes: true },
): ViewerAndCutoff {
  return {
    viewer,
    quiet_before: now - store.quietAfter - seenStep,
    sees_snoozes: Number(sees.snoozes),
    sees_ask_types: Number(sees.askTypes),
  };
}

// viewingOf gives what viewerAndCutoff does for the identity viewing.
export function viewingOf(store: Store, identity: Identity, now: number): ViewerAndCutoff {
  return viewerAndCutoff(store, identity.actor, now, {
    snoozes: seesSnoozes(identity),
    askTypes: seesAskTypes(identity),
  });
}

// snoozedBy says whether a thread, read as thread, is snoozed by the mark
// read as mark: the mark's snooze reaches its latest message, so a later
// message, either party's, ends the snooze with no write. Nothing here reads
// the clock: a snooze lasts until the wake pass clears it (snoozes.ts). It is
// null where the mark holds no snooze, and false where :sees_snoozes is 0.
export const snoozedBy = (mark: string, thread: string): string =>
  `(:sees_snoozes AND ${mark}.snooze_seq >= ${thread}.last_seq)`;

// quietOf says whether the sessions read as sessions are quiet: never seen,
// or last seen before the quiet cut-off a ViewerAndCutoff binds.
export function quietOf(sessions: string): string {
  return `(${sessions}.last_seen_at IS NULL OR ${sessions}.last_seen_at < :quiet_before)`;
}

// testThread says whether the thread read as thread is a test thread: one
// whose audience is a session's test actor, which holds only the test
// messages that session schedules to itself.
export function testThread(thread: string): string {
  return `EXISTS (
    SELECT 1 FROM actors x WHERE x.id = ${thread}.audience_actor_id AND x.test_session_id IS NOT NULL
  )`;
}

// latestPosition answers the position, in message_positions, of the latest
// message of any thread but a test thread, 0 with none: where the operator's
// list and wait across sessions stand. A test message's delivery never moves
// it, though a later message's position can still stand past a test
// message's, leaving a gap there. It reads positions from the latest down,
// stopping at the first outside a test thread; the CROSS JOIN holds that
// order, which the planner would otherwise trade for a scan of every thread
// once statistics exist.
export function latestPosition(db: Database): number {
  const row = db.one<{ pos: number }>(
    `SELECT p.pos FROM message_positions p CROSS JOIN threads t ON t.id = p.thread_id
     WHERE NOT ${testThread("t")} ORDER BY p.pos DESC LIMIT 1`,
  );
  return row?.pos ?? 0;
}

// threadsSeen starts a query over the threads that scope admits, as the
// viewer sees them now: a WITH clause defining `seen`, with the names, the
// viewer's marks, the other party, the unread count (live messages by the
// other party after both the read and the archive mark, since an archived
// message is never unread), how many live messages it holds, whether the
// thread is archived for the viewer (the archive mark reaches its latest
// message, so all its messages are), whether it is snoozed for the viewer,
// with when the snooze ends (snoozedBy), its topic, the roll-ups of its open
// asks, the open ask it leads with (lead_*, absent when lead admits none),
// its status (rolling up the asks on a live message or that a live message
// withdraws: open while any is open; otherwise withdrawn when every one is
// withdrawn, answered when there are any, and none when there are none)
// with, while withdrawn, the latest live withdrawal, the first of its
// message's, whether it is Settled, since its latest message, which is always
// live, settles it, with that message's author (settler_*, absent unless
// Settled), its session's presence and the state and outcome it last
// reported, whether the other party has not read a live message of the
// viewer's, and whether the thread is stranded: so, while the session is
// quiet, has no active credential or has stopped; the operator's group for
// its session, which only the operator's list shows; and whether it is a test
// thread. Whatever scope admits, it holds a test thread only for the viewer
// that is its requester, the session itself, so no read of the operator's,
// nor of another session's, ever counts or lists one. scope reads the
// threads as t, their sessions as s and their agents as g. narrows keeps
// threads by what base holds of each, read as th: its own fields, its
// session's and agent's, the viewer's marks, and its topic. Every column of
// seen is the thread's own, so narrowing changes no row it keeps; it only
// spares building the rest of each row, and rolling up the asks, of the
// threads it leaves out. Callers bind a ViewerAndCutoff and whatever lead's
// and narrows' conditions name, and select from seen.
export function threadsSeen(scope: string, lead: Lead = mostPressing, narrows = "1"): string {
  return `
    WITH base AS (SELECT * FROM (
      SELECT
        t.id, t.session_id, t.number, t.title, t.created_at, t.last_seq,
        g.name AS agent_name, s.name AS session_name,
        IIF(t.requester_actor_id = :viewer, t.audience_actor_id, t.requester_actor_id)
          AS other_actor_id,
        t.audience_actor_id = :viewer AS audience,
        latest.created_at AS updated_at, latest.session_pos AS latest_pos,
        latest.settles AS settled, settler_person.name AS settler_person,
        settler_agent.name AS settler_agent, settler_session.name AS settler_session,
        COALESCE(mark.read_seq, 0) AS read_seq,
        COALESCE(mark.archived_seq, 0) AS archived_seq,
        COALESCE(${snoozedBy("mark", "t")}, 0) AS snoozed,
        IIF(${snoozedBy("mark", "t")}, mark.snooze_until, NULL) AS snoozed_until,
        EXISTS (
          SELECT 1 FROM registrations r WHERE r.session_id = t.session_id AND r.status = 'approved'
        ) AS credential_active,
        s.last_seen_at,
        ${quietOf("s")} AS quiet,
        reported.state AS session_state, reported.outcome AS session_outcome,
        member.group_id, grouped.name AS group_name,
        ${testThread("t")} AS test,
        (
          SELECT l.topic FROM live_messages l
          WHERE l.thread_id = t.id AND l.topic IS NOT NULL ORDER BY l.seq DESC LIMIT 1
        ) AS topic
      FROM threads t
      JOIN sessions s ON s.id = t.session_id
      JOIN agents g ON g.id = s.agent_id
      JOIN messages latest ON latest.thread_id = t.id AND latest.seq = t.last_seq
      LEFT JOIN actors settler ON latest.settles AND settler.id = latest.actor_id
      LEFT JOIN people settler_person ON settler_person.id = settler.person_id
      LEFT JOIN sessions settler_session ON settler_session.id = settler.session_id
      LEFT JOIN agents settler_agent ON settler_agent.id = settler_session.agent_id
      LEFT JOIN thread_marks mark ON mark.actor_id = :viewer AND mark.thread_id = t.id
      LEFT JOIN session_group_members member ON member.session_id = t.session_id
      LEFT JOIN session_groups grouped ON grouped.id = member.group_id
      LEFT JOIN session_updates reported ON reported.session_id = t.session_id
        AND reported.seq = (
          SELECT max(u.seq) FROM session_updates u WHERE u.session_id = t.session_id
        )
      WHERE (${scope})
        AND (NOT ${testThread("t")} OR t.requester_actor_id = :viewer)
    ) th WHERE ${narrows}),
    placed AS (
      SELECT o.*, asking.created_at AS asked_at,
        row_number() OVER (PARTITION BY o.thread_id ORDER BY ${askOrder}) AS place,
        (${lead.keeps}) AS kept,
        row_number() OVER (PARTITION BY o.thread_id, (${lead.keeps}) ORDER BY ${lead.order})
          AS kept_place
      FROM open_asks o
      JOIN messages asking ON asking.thread_id = o.thread_id AND asking.seq = o.seq
      WHERE o.thread_id IN (SELECT id FROM base)
    ),
    open_summary AS (
      SELECT o.thread_id,
        json_group_array(json_object('number', o.number, 'seq', o.seq) ORDER BY o.place)
          FILTER (WHERE o.place <= ${maxListedAsks}) AS open_list,
        count(*) AS open_count,
        -- A later message's asks always take higher numbers, so the earliest
        -- open ask has both the lowest number and the lowest sequence.
        min(o.number) AS earliest_number, min(o.seq) AS earliest_seq,
        min(${priorityRank("o.priority")}) AS ask_priority_rank,
        min(o.answer_by) AS ask_answer_by,
        max(o.impact = 'blocking') AS ask_blocking,
        max(IIF(o.lead, o.number, NULL)) AS lead_number,
        max(IIF(o.lead, ${priorityRank("o.priority")}, NULL)) AS lead_priority_rank,
        max(IIF(o.lead, o.impact = 'blocking', NULL)) AS lead_blocking,
        max(IIF(o.lead, o.answer_by, NULL)) AS lead_answer_by,
        max(IIF(o.lead, ${effortRank("o.effort")}, NULL)) AS lead_effort_rank,
        max(IIF(o.lead, o.asked_at, NULL)) AS lead_since,
        max(IIF(o.lead, json_object('number', o.number, 'seq', o.seq, 'question', o.question,
          'type', IIF(:sees_ask_types, o.type, NULL), 'impact', o.impact,
          'priority', o.priority, 'effort', o.effort, 'answer_by', o.answer_by), NULL)) AS lead_ask
      FROM (SELECT placed.*, kept AND kept_place = 1 AS lead FROM placed) o
      GROUP BY o.thread_id
    ),
    rolled_asks AS (
      SELECT a.thread_id, count(*) AS rolled_count,
        count(*) FILTER (WHERE a.withdrawn) AS withdrawn_count
      FROM (
        SELECT a.thread_id,
          EXISTS (
            SELECT 1 FROM live_messages l WHERE l.thread_id = a.thread_id AND l.seq = a.seq
          ) AS live,
          EXISTS (
            SELECT 1 FROM withdrawals w
            JOIN live_messages lw ON lw.thread_id = w.thread_id AND lw.seq = w.seq
            WHERE w.thread_id = a.thread_id AND w.ask = a.number
          ) AS withdrawn
        FROM asks a
        WHERE a.thread_id IN (SELECT id FROM base)
      ) a
      WHERE a.live OR a.withdrawn
      GROUP BY a.thread_id
    ),
    joined AS (
      SELECT base.*,
        (
          SELECT count(*) FROM live_messages l
          WHERE l.thread_id = base.id AND l.actor_id <> :viewer
            AND l.seq > max(base.read_seq, base.archived_seq)
        ) AS unread,
        (SELECT count(*) FROM live_messages l WHERE l.thread_id = base.id) AS message_count,
        base.archived_seq > 0 AND base.archived_seq = base.last_seq AS archived,
        r.open_list, COALESCE(r.open_count, 0) AS open_count,
        r.earliest_number, r.earliest_seq,
        r.ask_priority_rank, r.ask_answer_by,
        COALESCE(r.ask_blocking, 0) AS ask_blocking,
        r.lead_number, r.lead_priority_rank, r.lead_blocking, r.lead_answer_by,
        r.lead_effort_rank, r.lead_since, r.lead_ask,
        CASE
          WHEN r.open_count > 0 THEN 'open'
          WHEN rolled.rolled_count IS NULL THEN 'none'
          WHEN rolled.withdrawn_count = rolled.rolled_count THEN 'withdrawn'
          ELSE 'answered'
        END AS status,
        EXISTS (
          SELECT 1 FROM live_messages l
          WHERE l.thread_id = base.id AND l.actor_id = :viewer AND l.seq > COALESCE((
            SELECT m.read_seq FROM thread_marks m
            WHERE m.actor_id = base.other_actor_id AND m.thread_id = base.id
          ), 0)
        ) AS unread_by_other
      FROM base
      LEFT JOIN open_summary r ON r.thread_id = base.id
      LEFT JOIN rolled_asks rolled ON rolled.thread_id = base.id
    ),
    seen AS (
      SELECT joined.*,
        IIF(joined.status = 'withdrawn', (
          SELECT json_object('ask', w.ask, 'seq', w.seq, 'reason', w.reason) FROM withdrawals w
          JOIN live_messages lw ON lw.thread_id = w.thread_id AND lw.seq = w.seq
          WHERE w.thread_id = joined.id ORDER BY w.seq DESC, w.ask LIMIT 1
        ), NULL) AS latest_withdrawal,
        -- Besides quiet, the session is not live: no approved registration,
        -- or stopped. bridgeVersionOf (presence.ts) reads live the same way,
        -- but for a stopped session whose refused bridge has called since,
        -- which can read no thread either, so it stays stranded here.
        joined.unread_by_other AND (
          joined.quiet OR NOT joined.credential_active OR joined.session_state IS 'stopped'
        ) AS stranded
      FROM joined
    )`;
}

export interface ThreadRow {
  id: number;
  session_id: number;
  number: number;
  title: string;
  created_at: number;
  last_seq: number;
  agent_name: string;
  session_name: string;
  other_actor_id: number;
  audience: number;
  updated_at: number;
  latest_pos: number;
  settled: number;
  settler_person: string | null;
  settler_agent: string | null;
  settler_session: string | null;
  read_seq: number;
  archived_seq: number;
  snoozed: number;
  snoozed_until: number | null;
  credential_active: number;
  last_seen_at: number | null;
  quiet: number;
  session_state: WorkState | null;
  session_outcome: WorkOutcome | null;
  group_id: number | null;
  group_name: string | null;
  unread_by_other: number;
  status: ThreadStatus;
  unread: number;
  message_count: number;
  archived: number;
  topic: string | null;
  open_list: string | null;
  open_count: number;
  earliest_number: number | null;
  earliest_seq: number | null;
  ask_priority_rank: number | null;
  ask_answer_by: number | null;
  ask_blocking: number;
  lead_number: number | null;
  lead_priority_rank: number | null;
  lead_blocking: number | null;
  lead_answer_by: number | null;
  lead_effort_rank: number | null;
  lead_since: number | null;
  lead_ask: string | null;
  latest_withdrawal: string | null;
  stranded: number;
  test: number;
}

// typeOf gives an ask's type as a read carries it: on every ask, or on none,
// as null, for a request stating a version of the general API from before types
// (seesAskTypes). The contract's types describe the server's own version, so
// the answer to an older one is held to them here.
function typeOf(type: AskType | null): { type: AskType } {
  return (type === null ? {} : { type }) as { type: AskType };
}

function askSummaryOf(json: string, now: number): AskSummary {
  const ask = JSON.parse(json) as {
    number: number;
    seq: number;
    question: string;
    type: AskType | null;
    impact: Impact;
    priority: Priority;
    effort: Effort | null;
    answer_by: number | null;
  };
  return {
    number: ask.number,
    seq: ask.seq,
    question: ask.question,
    ...typeOf(ask.type),
    impact: ask.impact,
    priority: ask.priority,
    ...(ask.effort === null ? {} : { effort: ask.effort }),
    ...(ask.answer_by === null ? {} : { answer_by: formatTimestamp(ask.answer_by) }),
    overdue: ask.answer_by !== null && ask.answer_by < now,
  };
}

// toThreadSummary describes a row of seen, with its summary's links. An ask
// is overdue once its answer-by time is before now. The thread's audience
// also sees its session's presence, with the state and outcome it last
// reported, and whether the thread is stranded.
export function toThreadSummary(row: ThreadRow, now: number, links: SummaryLinks): ThreadSummary {
  const rank = row.ask_priority_rank === null ? undefined : priority.options[row.ask_priority_rank];
  return {
    agent: row.agent_name,
    session: row.session_name,
    id: row.id,
    title: row.title,
    created_at: formatTimestamp(row.created_at),
    updated_at: formatTimestamp(row.updated_at),
    last_seq: row.last_seq,
    ...(row.topic === null ? {} : { topic: row.topic }),
    read_through: row.read_seq,
    unread: row.unread,
    message_count: row.message_count,
    archived: row.archived === 1,
    open_asks: {
      asks:
        row.open_list === null
          ? []
          : (JSON.parse(row.open_list) as { number: number; seq: number }[]),
      count: row.open_count,
      ...(row.earliest_number === null || row.earliest_seq === null
        ? {}
        : { earliest: { number: row.earliest_number, seq: row.earliest_seq } }),
      ...(row.lead_ask === null ? {} : { lead: askSummaryOf(row.lead_ask, now) }),
      ...(rank === undefined ? {} : { priority: rank }),
      ...(row.ask_answer_by === null ? {} : { answer_by: formatTimestamp(row.ask_answer_by) }),
      blocking: row.ask_blocking === 1,
      overdue: row.ask_answer_by !== null && row.ask_answer_by < now,
    },
    status: row.status,
    ...(row.latest_withdrawal === null
      ? {}
      : { withdrawal: JSON.parse(row.latest_withdrawal) as Withdrawal & { seq: number } }),
    links,
    ...(row.settled === 1
      ? {
          settled_by: authorFrom({
            person: row.settler_person,
            agent: row.settler_agent,
            session: row.settler_session,
            // A test message never settles its thread.
            test: 0,
          }),
        }
      : {}),
    credential_active: row.credential_active === 1,
    ...(row.audience === 1
      ? {
          presence: {
            ...(row.last_seen_at === null
              ? {}
              : { last_seen_at: formatTimestamp(row.last_seen_at) }),
            quiet: row.quiet === 1,
            ...(row.session_state === null ? {} : { state: row.session_state }),
            ...(row.session_outcome === null ? {} : { outcome: row.session_outcome }),
          },
          stranded: row.stranded === 1,
        }
      : {}),
    ...(row.test === 1 ? { test: true as const } : {}),
    ...(row.snoozed_until === null ? {} : { snoozed_until: formatTimestamp(row.snoozed_until) }),
  };
}

// readThread reads one thread as the viewer sees it now.
export function readThread(
  store: Store,
  threadId: number,
  viewing: ViewerAndCutoff,
  now: number,
): ThreadSummary {
  const row = store.db.mustOne<ThreadRow>(`${threadsSeen("t.id = :thread")} SELECT * FROM seen`, {
    thread: threadId,
    ...viewing,
  });
  return toThreadSummary(row, now, summaryLinksFor(store.db, [threadId])(threadId));
}

// summariesOf describes rows of seen, reading their summaries' links for
// those rows alone.
export function summariesOf(db: Database, rows: ThreadRow[], now: number): ThreadSummary[] {
  const links = summaryLinksFor(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => toThreadSummary(row, now, links(row.id)));
}

export interface ThreadParties {
  id: number;
  requester_actor_id: number;
  audience_actor_id: number;
}

// A party's marks as participantsOf reads them: how far it has read the
// thread, and when its snooze ends while it has the thread snoozed.
interface PartyMarks {
  read_seq: number;
  snoozed_until: number | null;
}

// participantsOf reads the thread's parties, its requester first, with how
// far each has read it and, for the party with the thread snoozed, which only
// the operator can be, when the snooze ends. A request stating a version of
// the general API from before snooze (seesSnoozes) reads no snooze.
export function participantsOf(
  db: Database,
  thread: ThreadParties,
  snoozes: boolean,
): Participants {
  const party = (actor: number): PartyMarks =>
    db.one<PartyMarks>(
      `SELECT mark.read_seq, IIF(${snoozedBy("mark", "t")}, mark.snooze_until, NULL)
         AS snoozed_until
       FROM thread_marks mark JOIN threads t ON t.id = mark.thread_id
       WHERE mark.actor_id = :actor AND mark.thread_id = :thread`,
      { actor, thread: thread.id, sees_snoozes: Number(snoozes) },
    ) ?? { read_seq: 0, snoozed_until: null };
  const entry = (actor: number, role: "requester" | "audience"): Participant => {
    const marks = party(actor);
    return {
      actor: authorOf(db, actor),
      role,
      read_through: marks.read_seq,
      ...(marks.snoozed_until === null
        ? {}
        : { snoozed_until: formatTimestamp(marks.snoozed_until) }),
    };
  };
  return [
    entry(thread.requester_actor_id, "requester"),
    entry(thread.audience_actor_id, "audience"),
  ];
}

// marksOf reads an actor's own marks on a thread.
export function marksOf(db: Database, actor: number, threadId: number): Marks {
  const row = db.one<{ read_seq: number; archived_seq: number }>(
    "SELECT read_seq, archived_seq FROM thread_marks WHERE actor_id = ? AND thread_id = ?",
    actor,
    threadId,
  );
  return { read_through: row?.read_seq ?? 0, archived_through: row?.archived_seq ?? 0 };
}

interface MessageRow {
  seq: number;
  actor_id: number;
  method: Method | null;
  created_at: number;
  text: string | null;
  detail: string | null;
  message_references: string | null;
  replaces_seq: number | null;
  topic: string | null;
  settles: number;
  live: number;
  replaced_by: number | null;
}

interface AskRow {
  number: number;
  seq: number;
  question: string;
  suggestions: string;
  multiple: number;
  type: AskType;
  impact: Impact;
  priority: Priority;
  effort: Effort | null;
  answer_by: number | null;
  fallback: string | null;
  open: number;
  answer_seq: number | null;
  answer_declined: number | null;
  answer_picks: string | null;
  answer_text: string | null;
  withdrawal_seq: number | null;
  withdrawal_reason: string | null;
}

interface AnswerRow {
  seq: number;
  ask: number;
  declined: number;
  picks: string | null;
  text: string | null;
  ask_seq: number;
  ask_question: string;
  ask_suggestions: string;
  ask_live: number;
}

// answerParts describes a stored answer: whether it declined, the picked
// indexes with the labels the ask gave them, and the answerer's own words.
function answerParts(
  declined: number,
  picks: string | null,
  text: string | null,
  suggestions: string,
) {
  const indexes = picks === null ? undefined : (JSON.parse(picks) as number[]);
  const offered = JSON.parse(suggestions) as Suggestion[];
  return {
    declined: declined === 1,
    ...(indexes === undefined
      ? {}
      : { picks: indexes, labels: indexes.map((index) => offered[index]?.label ?? "") }),
    ...(text === null ? {} : { text }),
  };
}

function toAsk(row: AskRow, askTypes: boolean): AskRead {
  return {
    number: row.number,
    question: row.question,
    suggestions: JSON.parse(row.suggestions) as Suggestion[],
    multiple: row.multiple === 1,
    ...typeOf(askTypes ? row.type : null),
    impact: row.impact,
    priority: row.priority,
    ...(row.effort === null ? {} : { effort: row.effort }),
    ...(row.answer_by === null ? {} : { answer_by: formatTimestamp(row.answer_by) }),
    ...(row.fallback === null ? {} : { fallback: row.fallback }),
    open: row.open === 1,
    ...(row.answer_seq === null || row.answer_declined === null
      ? {}
      : {
          answer: {
            seq: row.answer_seq,
            ...answerParts(row.answer_declined, row.answer_picks, row.answer_text, row.suggestions),
          },
        }),
    ...(row.withdrawal_seq === null || row.withdrawal_reason === null
      ? {}
      : { withdrawal: { seq: row.withdrawal_seq, reason: row.withdrawal_reason } }),
  };
}

function toAnswer(row: AnswerRow): AnswerRead {
  return {
    ask: row.ask,
    question: row.ask_question,
    ask_seq: row.ask_seq,
    ask_live: row.ask_live === 1,
    ...answerParts(row.declined, row.picks, row.text, row.ask_suggestions),
  };
}

// groupBySeq gathers rows by the message they belong to.
function groupBySeq<T extends { seq: number }>(rows: T[]): Map<number, T[]> {
  const grouped = new Map<number, T[]>();
  for (const row of rows) {
    let bucket = grouped.get(row.seq);
    if (bucket === undefined) {
      bucket = [];
      grouped.set(row.seq, bucket);
    }
    bucket.push(row);
  }
  return grouped;
}

// readMessages reads up to limit messages after the given sequence, in order,
// as they read now: whether each is live and what replaced it, and whether it
// settles the thread; its pull
// requests and branches, and its files, in the order it gave them, each file
// marked when its contents are gone; each ask's
// number, whether it is open, and its live answer or live withdrawal; each
// answer's ask, with its question, and whether that ask is still live; and
// each withdrawal, all as the two views define them. An ask has at most one
// live answer or live withdrawal, and never both, since each needs an open
// ask and a replacement answers or withdraws again the asks its message did.
// askTypes says whether its reader sees the asks' types (seesAskTypes).
export function readMessages(
  db: Database,
  threadId: number,
  after: number,
  limit: number,
  askTypes: boolean,
): Message[] {
  const rows = db.all<MessageRow>(
    `SELECT m.seq, m.actor_id, m.method, m.created_at, m.text, m.detail, m.message_references,
       m.replaces_seq, m.topic, m.settles,
       EXISTS (SELECT 1 FROM live_messages l
         WHERE l.thread_id = m.thread_id AND l.seq = m.seq) AS live,
       (SELECT r.seq FROM messages r
        WHERE r.thread_id = m.thread_id AND r.replaces_seq = m.seq) AS replaced_by
     FROM messages m WHERE m.thread_id = :thread AND m.seq > :after
     ORDER BY m.seq LIMIT :limit`,
    { thread: threadId, after, limit },
  );
  const last = rows.at(-1)?.seq;
  if (last === undefined) {
    return [];
  }
  const span = { thread: threadId, after, last };
  const asks = groupBySeq(
    db.all<AskRow>(
      `SELECT a.*,
         EXISTS (SELECT 1 FROM open_asks o
           WHERE o.thread_id = a.thread_id AND o.number = a.number) AS open,
         n.seq AS answer_seq, n.declined AS answer_declined, n.picks AS answer_picks,
         n.text AS answer_text, w.seq AS withdrawal_seq, w.reason AS withdrawal_reason
       FROM asks a
       LEFT JOIN answers n ON n.thread_id = a.thread_id AND n.ask = a.number
         AND EXISTS (SELECT 1 FROM live_messages l
           WHERE l.thread_id = n.thread_id AND l.seq = n.seq)
       LEFT JOIN withdrawals w ON w.thread_id = a.thread_id AND w.ask = a.number
         AND EXISTS (SELECT 1 FROM live_messages l
           WHERE l.thread_id = w.thread_id AND l.seq = w.seq)
       WHERE a.thread_id = :thread AND a.seq > :after AND a.seq <= :last
       ORDER BY a.number`,
      span,
    ),
  );
  const answers = groupBySeq(
    db.all<AnswerRow>(
      `SELECT n.*, a.seq AS ask_seq, a.question AS ask_question,
         a.suggestions AS ask_suggestions,
         EXISTS (SELECT 1 FROM live_messages l
           WHERE l.thread_id = a.thread_id AND l.seq = a.seq) AS ask_live
       FROM answers n JOIN asks a ON a.thread_id = n.thread_id AND a.number = n.ask
       WHERE n.thread_id = :thread AND n.seq > :after AND n.seq <= :last
       ORDER BY n.seq, n.ask`,
      span,
    ),
  );
  const withdrawals = groupBySeq(
    db.all<Withdrawal & { seq: number }>(
      `SELECT seq, ask, reason FROM withdrawals
       WHERE thread_id = :thread AND seq > :after AND seq <= :last
       ORDER BY seq, ask`,
      span,
    ),
  );
  const files = readAttachments(db, span);
  const links = readLinks(db, span);
  return rows.map((row) => {
    const attached = files.get(row.seq);
    const own = asks.get(row.seq);
    const answered = answers.get(row.seq);
    const withdrew = withdrawals.get(row.seq);
    const author = authorOf(db, row.actor_id);
    return {
      seq: row.seq,
      author,
      ...(row.method === null ? {} : { method: row.method }),
      // Until delegation, every message speaks with its author's authority.
      authority: author,
      created_at: formatTimestamp(row.created_at),
      live: row.live === 1,
      ...(row.replaced_by === null ? {} : { replaced_by: row.replaced_by }),
      ...(row.replaces_seq === null ? {} : { replaces: row.replaces_seq }),
      ...(row.text === null ? {} : { text: row.text }),
      ...(row.detail === null ? {} : { detail: row.detail }),
      ...(row.message_references === null
        ? {}
        : {
            references: answeredReferences(
              db,
              threadId,
              JSON.parse(row.message_references) as StoredReference[],
            ),
          }),
      ...links.get(row.seq),
      ...(attached === undefined ? {} : { attachments: attached }),
      ...(row.topic === null ? {} : { topic: row.topic }),
      ...(own === undefined ? {} : { asks: own.map((ask) => toAsk(ask, askTypes)) }),
      ...(answered === undefined ? {} : { answers: answered.map(toAnswer) }),
      ...(withdrew === undefined
        ? {}
        : { withdrawals: withdrew.map(({ ask, reason }) => ({ ask, reason })) }),
      ...(row.settles === 1 ? { settles: true as const } : {}),
    };
  });
}

// A reference as a message stores it: a thread of the message's session by
// the thread's number within it, under thread, which is how every message
// has stored one (storedReferences in threads.ts, answeredReferences).
export type StoredReference = Omit<Reference, "thread_id"> & { thread?: number };

// answeredReferences turns a thread's messages' stored references into the
// form the API answers: each thread they name, by its number within the
// thread's session as messages store it (storedReferences), named by its id.
// A stored reference names a thread of the session, since threads are never
// deleted; one that names no thread there, which only a database changed by
// hand holds, keeps its URL or identifier without the thread, or is left out
// when it has neither, rather than failing the read.
function answeredReferences(
  db: Database,
  threadId: number,
  stored: StoredReference[],
): Reference[] {
  return stored.flatMap(({ thread, ...reference }) => {
    if (thread === undefined) {
      return [reference];
    }
    const named = db.one<{ id: number }>(
      `SELECT named.id FROM threads t
       JOIN threads named ON named.session_id = t.session_id AND named.number = ?
       WHERE t.id = ?`,
      thread,
      threadId,
    );
    if (named !== undefined) {
      return [{ ...reference, thread_id: named.id }];
    }
    return reference.url !== undefined || reference.identifier !== undefined ? [reference] : [];
  });
}

// pageOf splits rows read with one extra past the limit into a page and
// whether more follow.
export function pageOf<T>(rows: T[], limit: number): { rows: T[]; more: boolean } {
  return rows.length > limit ? { rows: rows.slice(0, limit), more: true } : { rows, more: false };
}
