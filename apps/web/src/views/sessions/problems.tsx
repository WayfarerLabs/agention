import type {
  ProblemSeverity,
  SessionProblem,
  SessionProblemKind,
} from "@wayfarerlabs/agention-api";
import { plural } from "../../format.tsx";
import { Mark } from "../../icons.tsx";

// A session's problems, as the sessions view shows them: the problem mark, a
// triangle in the tone of the worst of them, on the session's row and, with
// how many sessions have one, on its agent's header and its group's head,
// saying what they are for assistive technology and as a tooltip; and the
// notice of each, saying what it costs and how to fix it, only in the open
// session. An error, which stops the session's work, takes the danger's
// tone, and a warning, which only limits it, the warning's.

const markToneOf: Record<ProblemSeverity, "warning" | "danger"> = {
  warning: "warning",
  error: "danger",
};

// What each severity is called, before each problem's name on its mark.
const severityWords: Record<ProblemSeverity, string> = { warning: "Warning", error: "Error" };

// What each problem is called, on its mark, and what its notice says.
const problemWords: Record<SessionProblemKind, { name: string; notice: string }> = {
  bridge_behind: {
    name: "bridge older than the server",
    notice:
      "This session's Agention bridge is older than the server, which may offer more than it " +
      "can use. Update the Agention plugin (or agention-mcp, where it runs on its own) on this " +
      "agent's host to its newest release, and restart the session.",
  },
  bridge_too_old: {
    name: "bridge too old for the server",
    notice:
      "This session's Agention bridge is too old for this server, which refuses its calls. " +
      "Update the Agention plugin (or agention-mcp, where it runs on its own) on this agent's " +
      "host to its newest release, and restart the session.",
  },
  bridge_too_new: {
    name: "bridge too new for the server",
    notice:
      "This session's Agention bridge is newer than this server, which refuses its calls. " +
      "Upgrade the Agention server to a release that serves the bridge's version, or pin the " +
      "Agention plugin on this agent's host to the server's release, and restart the session.",
  },
};

// worstOf is the worst severity among some, undefined among none.
export function worstOf(severities: readonly ProblemSeverity[]): ProblemSeverity | undefined {
  return severities.includes("error")
    ? "error"
    : severities.includes("warning")
      ? "warning"
      : undefined;
}

// ProblemMark marks a session that has problems, naming each with its
// severity, so the words say what the tone does.
export function ProblemMark({ problems }: { problems: readonly SessionProblem[] }) {
  const worst = worstOf(problems.map((problem) => problem.severity));
  return worst === undefined ? null : (
    <Mark
      icon="problem"
      tone={markToneOf[worst]}
      label={problems
        .map((problem) => `${severityWords[problem.severity]}: ${problemWords[problem.kind].name}`)
        .join(", ")}
    />
  );
}

// ProblemsRollupMark marks a header over sessions some of which have
// problems: how many do, in the tone of the worst among them, and, for
// assistive technology and as a tooltip, how many have an error and how many
// a warning at worst. It shows nothing while none has a problem.
export function ProblemsRollupMark({ errors, warnings }: { errors: number; warnings: number }) {
  const label = [
    ...(errors === 0 ? [] : [`${plural(errors, "session")} with an error`]),
    ...(warnings === 0 ? [] : [`${plural(warnings, "session")} with a warning`]),
  ].join(", ");
  return errors + warnings === 0 ? null : (
    <Mark
      icon="problem"
      tone={errors > 0 ? "danger" : "warning"}
      label={label}
      shown={errors + warnings}
    />
  );
}

// ProblemNotices is the notice of each of an open session's problems.
export function ProblemNotices({ problems }: { problems: readonly SessionProblem[] }) {
  return problems.map((problem) => (
    <p key={problem.kind} className={`notice ${markToneOf[problem.severity]}`}>
      {problemWords[problem.kind].notice}
    </p>
  ));
}
