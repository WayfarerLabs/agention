import {
  type Author,
  type Effort,
  type Impact,
  type MonitorReason,
  type MonitorState,
  monitorCondition,
  type NudgeState,
  type Presence,
  type Priority,
  type SessionPresence,
  type ThreadStatus,
  type ThreadSummary,
  type WorkOutcome,
  type WorkState,
} from "@wayfarerlabs/agention-api";

// Words and times for the views.

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = (Date.parse(iso) - now) / 1000;
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) {
      return relative.format(Math.trunc(seconds / size), unit);
    }
  }
  return seconds < 0 ? "just now" : "in under a minute";
}

// Time shows when something happened relative to now, with the exact time in
// the element's machine-readable value and its tooltip.
export function Time({ value }: { value: string }) {
  return (
    <time dateTime={value} title={absolute.format(Date.parse(value))}>
      {relativeTime(value)}
    </time>
  );
}

export function absoluteTime(iso: string): string {
  return absolute.format(Date.parse(iso));
}

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

// today says whether a time falls on today's date.
const today = (iso: string, now = Date.now()) =>
  new Date(iso).toDateString() === new Date(now).toDateString();

// sinceTime says briefly when something last happened: the time of day when
// it was today, and the date when earlier.
export function sinceTime(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  return today(iso, now) ? clock.format(at) : day.format(at);
}

// Since shows when something last happened, briefly, with the exact time in
// the element's machine-readable value and its tooltip.
export function Since({ value }: { value: string }) {
  return (
    <time dateTime={value} title={absolute.format(Date.parse(value))}>
      {sinceTime(value)}
    </time>
  );
}

const dayAndClock = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// dueTime says briefly when something is due: the time of day when that is
// today; otherwise the date too, with its year when it is not this year's.
export function dueTime(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  if (today(iso, now)) {
    return clock.format(at);
  }
  return at.getFullYear() === new Date(now).getFullYear()
    ? dayAndClock.format(at)
    : absolute.format(at);
}

// DueTime shows when something is due, briefly, with the exact time in the
// element's machine-readable value and its tooltip.
export function DueTime({ value }: { value: string }) {
  return (
    <time dateTime={value} title={absolute.format(Date.parse(value))}>
      {dueTime(value)}
    </time>
  );
}

// checkInWords says when a session's agent last checked in: "last check-in
// 14:02", or "never checked in".
function checkInWords(presence: Presence): string {
  return presence.last_seen_at === undefined
    ? "never checked in"
    : `last check-in ${sinceTime(presence.last_seen_at)}`;
}

// What a session reports it is doing, in a word.
const workStateLabel: Record<WorkState, string> = {
  working: "Working",
  idle: "Idle",
  stopped: "Stopped",
};

// workStateWords says what a session reports it is doing: "Working", "Idle",
// or "Stopped · completed", with the outcome a stopped session gives.
export function workStateWords(status: { state: WorkState; outcome?: WorkOutcome | undefined }) {
  const label = workStateLabel[status.state];
  return status.outcome === undefined ? label : `${label} · ${status.outcome}`;
}

// A session's condition as its bridge last reported it, while it monitors
// the session's terminal.
export type Observed = Extract<MonitorState, { monitored: true }>;

// observedOf gives what a session's bridge last observed of its terminal,
// which the server shows only while the bridge is connected, if it monitors
// one.
export const observedOf = (presence: SessionPresence): Observed | undefined =>
  presence.monitor?.monitored === true ? presence.monitor : undefined;

// The prompt a session's screen holds at rest, after "at".
const promptWords: Partial<Record<Observed["condition"], string>> = {
  at_prompt: "its prompt",
  permission_prompt: "a permission prompt",
  other_prompt: "another prompt",
};

// stoppedByWords says what stopped a session: "a usage limit (resets
// 15:00)", with the reset time when the host showed one, or "(reset due
// 15:00)" once that time has passed, "a block", "an error", or "something"
// for a reason a newer server gives that this page does not know.
function stoppedByWords(stopped: NonNullable<Observed["stopped_by"]>, now: number): string {
  switch (stopped.reason) {
    case "usage_limit": {
      const { resets_at: resets } = stopped;
      if (resets === undefined) {
        return "a usage limit";
      }
      const when = dueTime(resets, now);
      return Date.parse(resets) <= now
        ? `a usage limit (reset due ${when})`
        : `a usage limit (resets ${when})`;
    }
    case "block":
      return "a block";
    case "error":
      return "an error";
    default:
      return "something";
  }
}

// The conditions this page knows; a newer server may report others.
const knownConditions: ReadonlySet<string> = new Set(monitorCondition.options);

// conditionWords says briefly what a session's terminal shows, as a tag says
// it. What stopped it comes first, with any prompt beside it, as in "stopped
// by a usage limit (resets 15:00), at its prompt"; a dialog with nothing
// else to say why stopped it there, as in "stopped at a permission prompt";
// otherwise "running", "at its prompt", "waiting" or "condition unknown",
// which a condition this page does not know reads as too.
export function conditionWords(observed: Observed, now = Date.now()): string {
  const { condition, stopped_by: stopped } = observed;
  const prompt = promptWords[condition];
  if (stopped !== undefined) {
    return `stopped by ${stoppedByWords(stopped, now)}${prompt === undefined ? "" : `, at ${prompt}`}`;
  }
  switch (condition) {
    case "permission_prompt":
    case "other_prompt":
      return `stopped at ${prompt}`;
    case "at_prompt":
      return "at its prompt";
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "unknown":
    default:
      return "condition unknown";
  }
}

// terminalNeedsYou says whether a session's terminal shows something for the
// operator to look at: a permission prompt or another prompt, or something
// that stopped it, whatever the reason, one this page does not know among
// them. A condition this page does not know needs nothing, as unknown does.
export const terminalNeedsYou = (observed: Observed | undefined): boolean =>
  observed !== undefined &&
  (observed.stopped_by !== undefined ||
    observed.condition === "permission_prompt" ||
    observed.condition === "other_prompt");

// ConditionClause says, as a clause, what a session's terminal shows: "its
// terminal shows it stopped at a permission prompt", or "its condition is
// unknown", as for a condition this page does not know.
export function ConditionClause({ observed }: { observed: Observed }) {
  const unknown = observed.condition === "unknown" || !knownConditions.has(observed.condition);
  return unknown && observed.stopped_by === undefined ? (
    <>its condition is unknown</>
  ) : (
    <>its terminal shows it {conditionWords(observed)}</>
  );
}

// How a session's sessions line and detail say why its bridge cannot monitor
// or nudge: what it cannot be, and why, after "Can't be monitored: " or
// "Can't be nudged: "; and its tone: setup for how the session was set up,
// which only the detail of the session open shows; trouble for what the
// operator is to look at, nudge text left at the prompt, which holds the
// nudge off until someone clears it, in the warning's color; and plain for
// the rest, the configuration's choice or what shows as the session's
// condition.
interface UnableShown {
  readonly cannot: "monitored" | "nudged";
  readonly why: string | undefined;
  readonly tone: "setup" | "trouble" | "plain";
}

const unableShown: Record<MonitorReason, UnableShown> = {
  no_socket: { cannot: "monitored", why: "no tmux socket configured", tone: "setup" },
  pane_unreachable: { cannot: "monitored", why: "the tmux pane cannot be read", tone: "plain" },
  not_one_pane: {
    cannot: "monitored",
    why: "the tmux server's pane is not this session's alone",
    tone: "plain",
  },
  unknown_profile: { cannot: "nudged", why: "harness profile unknown", tone: "plain" },
  unknown_nudge_type: { cannot: "nudged", why: "nudge type unknown", tone: "plain" },
  nudge_off: { cannot: "nudged", why: "the nudge is off", tone: "setup" },
  generic_profile: { cannot: "nudged", why: "a generic harness profile", tone: "plain" },
  claims_refused: { cannot: "nudged", why: "the server refused its nudges", tone: "plain" },
  nudge_text_left: { cannot: "nudged", why: "nudge text left at the prompt", tone: "trouble" },
};

// unableOf says how a reason is shown, and a reason a newer server gives that
// this page does not know as one it cannot be nudged for, with no why, in
// the plain tone.
export function unableOf(reason: MonitorReason): UnableShown {
  return Object.hasOwn(unableShown, reason)
    ? unableShown[reason]
    : { cannot: "nudged", why: undefined, tone: "plain" };
}

// unableReasonWords says why a session's bridge cannot monitor or nudge, as
// in "Can't be nudged: nudge text left at the prompt", or "Can't be nudged"
// alone for a reason this page does not know.
export function unableReasonWords(reason: MonitorReason): string {
  const { cannot, why } = unableOf(reason);
  return why === undefined ? `Can't be ${cannot}` : `Can't be ${cannot}: ${why}`;
}

// Unable says why a session's bridge cannot monitor or nudge, and since when,
// as in "Can't be nudged: nudge text left at the prompt since 14:05", in the
// warning's tone where that needs the operator.
export function Unable({ unable }: { unable: { reason: MonitorReason; since: string } }) {
  return (
    <span
      className={
        unableOf(unable.reason).tone === "trouble" ? "session-unable warning" : "session-unable"
      }
    >
      {unableReasonWords(unable.reason)} since <Since value={unable.since} />
    </span>
  );
}

// What the operator knows of a session that says whether it is there to see
// what they write: the state it last reported, if any, and the outcome a
// stopped one gave; its presence, with what its bridge last observed of its
// terminal and its latest nudge; whether it has an active credential; and,
// for a thread's session, whether the server finds the thread stranded or
// ignored, and whether the latest nudge came since the earliest message of
// the operator's the session has not read in it.
export interface Whereabouts {
  state?: WorkState | undefined;
  outcome?: WorkOutcome | undefined;
  presence: SessionPresence;
  credential_active: boolean;
  stranded?: boolean | undefined;
  ignored?: boolean | undefined;
  nudged_since_unread?: boolean | undefined;
}

// Why a session is not likely to see what the operator writes, with what its
// terminal shows, when its bridge observes one.
export type Absence = (
  | { kind: "stopped"; outcome: WorkOutcome | undefined }
  | { kind: "quiet"; last_seen_at: string | undefined }
  | { kind: "credential" }
  | { kind: "disconnected" }
  | { kind: "nudge"; nudge: NudgeState }
  | { kind: "ignored"; last_seen_at: string }
  | { kind: "no_nudge"; unable?: MonitorReason | undefined }
) & { observed?: Observed | undefined };

// absenceOf says why a session is not likely to see what the operator writes
// until something starts it again, if it is not. Of an ignored thread, its
// agent checked in, when it last did, without reading the thread. A session
// its bridge can nudge is away only once that will not bring it: it has no
// active credential; or its latest nudge has had no check-in since, so it is
// not responding to the nudge; or, of a stranded thread, its latest nudge,
// come since the earliest message the session has not read there, failed or
// was stopped at the terminal, or no nudge came since, as when its terminal
// never showed it ready or nudge text left at the prompt held it off, which
// it says. Waiting at its prompt, quiet or stopped, it is not away, since
// the nudge will bring it.
// Any other session is away when it stopped, with its outcome; or it is
// quiet, with when its agent last checked in; or it has no active credential;
// or its bridge is not connected, the first of them that holds. Each comes
// with what its terminal shows, where its bridge observes one. A bridge from
// before monitoring never says whether it is connected, so its session is
// never disconnected.
export function absenceOf(session: Whereabouts): Absence | undefined {
  const observed = observedOf(session.presence);
  const beside = observed === undefined ? {} : { observed };
  const seen = session.presence.last_seen_at;
  if (session.ignored === true && seen !== undefined) {
    return { kind: "ignored", last_seen_at: seen, ...beside };
  }
  if (observed?.nudge === true) {
    const nudge = session.presence.last_nudge;
    if (!session.credential_active) {
      return { kind: "credential", ...beside };
    }
    const strandedBy =
      session.stranded === true &&
      session.nudged_since_unread === true &&
      nudge?.outcome !== "sent";
    if (nudge !== undefined && (!nudge.answered || strandedBy)) {
      return { kind: "nudge", nudge, ...beside };
    }
    return session.stranded === true
      ? { kind: "no_nudge", unable: observed.unable?.reason, ...beside }
      : undefined;
  }
  if (session.state === "stopped") {
    return { kind: "stopped", outcome: session.outcome, ...beside };
  }
  if (session.presence.quiet) {
    return { kind: "quiet", last_seen_at: session.presence.last_seen_at, ...beside };
  }
  if (!session.credential_active) {
    return { kind: "credential", ...beside };
  }
  return session.presence.connected === false ? { kind: "disconnected" } : undefined;
}

// absenceWords says briefly why a session is not likely to see what the
// operator writes, as a tag says it: "stopped, completed", "last check-in
// 14:02", "never checked in", "no active credential", "not connected", "not
// responding to the nudge at 14:05", "nudge failed at 14:05", "nudge stopped
// at the terminal at 14:05", "checked in at 14:05 without reading this", "not
// nudged" or "not nudged: nudge text left at the prompt", followed by what
// its terminal
// shows, where its bridge observes one, as in "last check-in 14:02 · stopped
// at a permission prompt".
export function absenceWords(absence: Absence): string {
  const why = absenceWhyWords(absence);
  return absence.observed === undefined ? why : `${why} · ${conditionWords(absence.observed)}`;
}

function absenceWhyWords(absence: Absence): string {
  switch (absence.kind) {
    case "stopped":
      return absence.outcome === undefined ? "stopped" : `stopped, ${absence.outcome}`;
    case "quiet":
      return checkInWords({ quiet: true, last_seen_at: absence.last_seen_at });
    case "credential":
      return "no active credential";
    case "disconnected":
      return "not connected";
    case "nudge":
      return nudgeWords(absence.nudge);
    case "ignored":
      return `checked in at ${sinceTime(absence.last_seen_at)} without reading this`;
    case "no_nudge":
      return absence.unable === undefined ? "not nudged" : `not nudged: ${whyNot(absence.unable)}`;
  }
}

// whyNot says why a session cannot be nudged, after "not nudged: ".
const whyNot = (reason: MonitorReason): string => unableOf(reason).why ?? "it cannot be";

// nudgeWords says briefly what came of a session's latest nudge, as a part of
// its line says it: "not responding to the nudge at 14:05" for one sent with
// no check-in since, "nudged 14:05" for one sent and answered, "nudge failed
// at 14:05" and "nudge stopped at the terminal at 14:05". An outcome a newer
// server gives that this page does not know reads as sent.
export function nudgeWords(nudge: NudgeState): string {
  const when = sinceTime(nudge.at);
  switch (nudge.outcome) {
    case "failed":
      return `nudge failed at ${when}`;
    case "stopped":
      return `nudge stopped at the terminal at ${when}`;
    default:
      return nudge.answered ? `nudged ${when}` : `not responding to the nudge at ${when}`;
  }
}

// nudgeNeedsYou says whether a session's latest nudge is trouble for the
// operator to look at: one that failed, and one sent with no check-in since.
// One stopped at the terminal was the choice of whoever was there.
export const nudgeNeedsYou = (nudge: NudgeState): boolean =>
  nudge.outcome === "failed" || (nudge.outcome !== "stopped" && !nudge.answered);

// AbsenceReason says, as a clause, why a session is not likely to see what
// the operator writes: "it stopped, completed", "it has not checked in since
// 14:02", "it has never checked in", "it has no active credential", "its
// bridge is not connected", "it is not responding to the nudge at 14:05",
// "its nudge at 14:05 failed", "its nudge at 14:05 was stopped at the
// terminal", "it checked in at 14:05 without reading this thread", "it has
// not been nudged" or "it has not been nudged: nudge text left at the
// prompt", and what its terminal shows,
// where its bridge observes one, as in "it has not checked in since 14:02,
// and its terminal shows it stopped at a permission prompt".
export function AbsenceReason({ absence }: { absence: Absence }) {
  return (
    <>
      <AbsenceWhy absence={absence} />
      {absence.observed !== undefined && (
        <>
          , and <ConditionClause observed={absence.observed} />
        </>
      )}
    </>
  );
}

function AbsenceWhy({ absence }: { absence: Absence }) {
  switch (absence.kind) {
    case "stopped":
      return <>it stopped{absence.outcome === undefined ? "" : `, ${absence.outcome}`}</>;
    case "quiet":
      return absence.last_seen_at === undefined ? (
        <>it has never checked in</>
      ) : (
        <>
          it has not checked in since <Since value={absence.last_seen_at} />
        </>
      );
    case "credential":
      return <>it has no active credential</>;
    case "disconnected":
      return <>its bridge is not connected</>;
    case "nudge":
      switch (absence.nudge.outcome) {
        case "failed":
          return (
            <>
              its nudge at <Since value={absence.nudge.at} /> failed
            </>
          );
        case "stopped":
          return (
            <>
              its nudge at <Since value={absence.nudge.at} /> was stopped at the terminal
            </>
          );
        default:
          return (
            <>
              it is not responding to the nudge at <Since value={absence.nudge.at} />
            </>
          );
      }
    case "ignored":
      return (
        <>
          it checked in at <Since value={absence.last_seen_at} /> without reading this thread
        </>
      );
    case "no_nudge":
      return absence.unable === undefined ? (
        <>it has not been nudged</>
      ) : (
        <>it has not been nudged: {whyNot(absence.unable)}</>
      );
  }
}

// threadWhereabouts reads what a thread's audience knows of its session.
export function threadWhereabouts(thread: ThreadSummary): Whereabouts {
  return {
    state: thread.presence?.state,
    outcome: thread.presence?.outcome,
    presence: thread.presence ?? { quiet: false },
    credential_active: thread.credential_active,
    stranded: thread.stranded,
    ignored: thread.ignored,
    nudged_since_unread: thread.nudged_since_unread,
  };
}

// settledByWords says who settled a thread while it is Settled: "you" for
// the operator, who reads the web UI, and for a session, its name alone when
// it is the thread's own, whose agent the thread already names.
export function settledByWords(thread: ThreadSummary): string | undefined {
  const by = thread.settled_by;
  if (by === undefined) {
    return undefined;
  }
  const who =
    by.kind === "person"
      ? "you"
      : by.agent === thread.agent && by.session === thread.session
        ? by.session
        : authorName(by);
  return `Settled by ${who}`;
}

// asksOutcomeWords says, muted, of a thread with no ask open, that its asks
// were answered, or withdrawn, with the latest reason.
export function asksOutcomeWords(thread: ThreadSummary): string | undefined {
  if (thread.status === "answered") {
    return "Answered";
  }
  return thread.status === "withdrawn" && thread.withdrawal !== undefined
    ? `Withdrawn: ${thread.withdrawal.reason}`
    : undefined;
}

// A thread's status, as the filter sheet offers it.
export const statusLabel: Record<ThreadStatus, TerseLabel> = {
  open: { shown: "Open", spoken: "Open" },
  answered: { shown: "Answered", spoken: "Answered" },
  withdrawn: { shown: "Withdrawn", spoken: "Withdrawn" },
  none: { shown: "None", spoken: "No asks" },
};

// plural counts things in words: "1 thread", "12 threads", or with a word
// for several that is not the one's with an s, "2 branches".
export const plural = (count: number, one: string, several = `${one}s`) =>
  `${count} ${count === 1 ? one : several}`;

// byteSize says how large something is in binary units, as the limits are:
// bytes under 1 KiB, and above, to three figures: "512 B", "1.2 MiB",
// "100 MiB".
const figures = new Intl.NumberFormat("en", { maximumSignificantDigits: 3, useGrouping: false });
const byteUnits = ["KiB", "MiB", "GiB", "TiB", "PiB"];

export function byteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  let value = bytes / 1024;
  let unit = 0;
  while (Number(value.toPrecision(3)) >= 1024 && unit < byteUnits.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${figures.format(value)} ${byteUnits[unit]}`;
}

// quoted writes labels as a reader sees them chosen: “Ship it”, “Hold”.
export const quoted = (labels: string[]) => labels.map((label) => `“${label}”`).join(", ");

// The last choice on an ask's card, for the operator's own words.
export const otherLabel = "Other";

export function authorName(author: Author): string {
  return author.kind === "person" ? author.name : `${author.agent}/${author.session}`;
}

// A priority in a word, as a roll-up or a filter shows it.
export const priorityShown: Record<Priority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

export const priorityLabel: Record<Priority, string> = {
  urgent: "Urgent",
  high: "High priority",
  normal: "Normal priority",
  low: "Low priority",
};

// The tone a priority draws the eye with, where it has one.
export const priorityTone: Record<Priority, string | undefined> = {
  urgent: "danger",
  high: "warning",
  normal: undefined,
  low: undefined,
};

// A terse label, as a tag or a segment shows it, with the words assistive
// technology says for it.
export interface TerseLabel {
  shown: string;
  spoken: string;
}

// plain is a label said as it is shown.
export const plain = (text: string): TerseLabel => ({ shown: text, spoken: text });

export function Spoken({ shown, spoken }: TerseLabel) {
  return shown === spoken ? (
    shown
  ) : (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="visually-hidden">{spoken}</span>
    </>
  );
}

// An ask's effort.
export const effortLabel: Record<Effort, TerseLabel> = {
  quick: { shown: "Quick", spoken: "Quick" },
  under_15m: { shown: "≤15m", spoken: "Under 15 minutes" },
  under_1h: { shown: "≤1h", spoken: "Under an hour" },
  longer: { shown: ">1h", spoken: "An hour or more" },
};

export const impactLabel: Record<Impact, string> = {
  blocking: "Blocking",
  assuming: "Proceeding on an assumption",
  none: "Not blocking",
};
