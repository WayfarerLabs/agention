import { z } from "zod";
import { pageLimit, queryNumber, sequence } from "./bounds.ts";

// Reading the audit log: its events, newest first, and each sink's delivery.
// Each event is an OCSF 1.9.0 object, the same one the sinks deliver, beside
// the fields the log is filtered by.

// The kind of credential an event was made with: a browser session a passkey
// signed in, an API key, an agent's registration, the command line on the
// server's host, or none, as for a failed sign-in.
export const auditCredentialKind = z.enum([
  "browser_session",
  "api_key",
  "registration",
  "cli",
  "none",
]);
export type AuditCredentialKind = z.infer<typeof auditCredentialKind>;

// The kinds of credential that have an id; the others name no credential.
export const identifiedCredentialKinds: readonly AuditCredentialKind[] = [
  "browser_session",
  "api_key",
  "registration",
];

// A credential's id as the log holds it: a key's or a registration's number,
// or a browser session's id, never anything secret.
export const auditCredentialId = z
  .string()
  .regex(/^[0-9a-f]{1,64}$/, "must be 1 to 64 of 0-9 and a-f");

// An action's name, such as sendMessage or signIn.
export const auditAction = z.string().regex(/^[A-Za-z]{1,64}$/, "must be 1 to 64 of A-Z and a-z");

export const auditOutcome = z.enum(["success", "failure"]);
export type AuditOutcome = z.infer<typeof auditOutcome>;

// The filters and page of a read of the log. A credential is one credential:
// its kind, with its id for a kind that has one, and without for one that has
// none.
export const auditEventsQuery = z
  .object({
    credential_kind: auditCredentialKind
      .optional()
      .describe("only events by credentials of this kind"),
    credential_id: auditCredentialId
      .optional()
      .describe(
        "with credential_kind browser_session, api_key, or registration, which need it: the " +
          "credential's id",
      ),
    action: auditAction.optional().describe("only events of this action"),
    outcome: auditOutcome.optional().describe("only events of this outcome"),
    before: queryNumber(sequence.min(1).optional()).describe(
      "only events before this sequence, for the page after one that ended with it",
    ),
    limit: queryNumber(pageLimit),
  })
  .superRefine((query, context) => {
    const kind = query.credential_kind;
    const needsId = kind !== undefined && identifiedCredentialKinds.includes(kind);
    if (needsId && query.credential_id === undefined) {
      context.addIssue({
        code: "custom",
        path: ["credential_id"],
        message: `is required with credential_kind ${kind}`,
      });
    } else if (!needsId && query.credential_id !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["credential_id"],
        message:
          kind === undefined
            ? "needs credential_kind"
            : `names no credential with credential_kind ${kind}`,
      });
    }
  });
export type AuditEventsQuery = z.infer<typeof auditEventsQuery>;

export const auditEvent = z.object({
  seq: sequence.min(1).describe("the event's place in the log's one order"),
  time: z.string().describe("when it was recorded"),
  action: z.string().describe("its action, its metadata.event_code"),
  outcome: auditOutcome,
  credential: z.object({ kind: auditCredentialKind, id: z.string().optional() }),
  open: z
    .boolean()
    .describe(
      "whether it is a failure still counting the failures of its kind within its minute, " +
        "which no sink receives until it ends",
    ),
  event: z
    .record(z.string(), z.unknown())
    .describe(
      "the OCSF 1.9.0 event, as the sinks deliver it: Authentication (3002), Entity " +
        "Management (3004), or API Activity (6003)",
    ),
});
export type AuditEvent = z.infer<typeof auditEvent>;

// A page of the log, newest first: the next page is asked for with before set
// to the last event's sequence, and a page shorter than its limit is the last.
export const auditEventList = z.object({ events: z.array(auditEvent) });
export type AuditEventList = z.infer<typeof auditEventList>;

export const auditSinkKind = z.enum(["stdout", "file", "otlp"]);
export type AuditSinkKind = z.infer<typeof auditSinkKind>;

// The class of a sink's last failure: retryable, which the sink sends again
// after a backoff, as a failed write or a destination that is busy or down;
// or refused, a destination that refused the delivery for good, which pauses
// the sink, sending nothing more until the server's next start.
export const auditSinkErrorClass = z.enum(["retryable", "refused"]);
export type AuditSinkErrorClass = z.infer<typeof auditSinkErrorClass>;

// refusedSinkFix says what to correct for a sink paused by a destination that
// refused a delivery with an HTTP status, as the server's stderr line and
// Settings both say it: a clause that follows "paused:" or "To resume it,".
export function refusedSinkFix(status: number): string {
  const what =
    status >= 300 && status < 400
      ? "give --audit-otlp the URL it redirects to, since the sink follows no redirect"
      : status === 401 || status === 403
        ? "correct the credentials in AGENTION_AUDIT_OTLP_HEADERS, which the destination refused"
        : status === 404 || status === 405
          ? "give --audit-otlp the destination's full OTLP logs URL, such as a collector's /v1/logs"
          : status === 413
            ? "raise the destination's request size limit, which a single event exceeds"
            : "correct the destination, --audit-otlp's URL, or AGENTION_AUDIT_OTLP_HEADERS";
  return `${what}, then restart the server, which resumes the sink where it stopped`;
}

// The refusals that can be about the events a request held: their content
// (400, 422) or their size (413). Any other, such as of the sink's
// credentials or address, or a redirect, no event can cure.
const eventRefusals: ReadonlySet<number> = new Set([400, 413, 422]);

// aboutTheEvents says whether a refusal with status can be about the events
// the request held. The OTLP sink halves a request of several events such a
// refusal answers, isolating the event refused, and only such a refusal of a
// single event names that event for agention audit skip-event, which the
// server's stderr line names and Settings mentions for such a status.
export function aboutTheEvents(status: number): boolean {
  return eventRefusals.has(status);
}

export const auditSink = z.object({
  kind: auditSinkKind,
  configured: z.boolean().describe("whether this server delivers to it"),
  delivered_seq: sequence
    .optional()
    .describe(
      "the last sequence it delivered; absent for a sink whose cursor was removed while the " +
        "server ran, which delivers again from the next start",
    ),
  behind: sequence.optional().describe("the events recorded after the last it delivered"),
  oldest_undelivered: z.string().optional().describe("when the first of those was recorded"),
  delivered_at: z.string().optional().describe("when it last delivered"),
  failing_since: z
    .string()
    .optional()
    .describe(
      "since when its deliveries have been failing, kept across a restart until it next delivers",
    ),
  error_class: auditSinkErrorClass
    .optional()
    .describe(
      "while it fails, the class of its last failure: retryable, sent again after a backoff; or " +
        "refused, a destination that refused it for good, which pauses the sink until the " +
        "server's next start. Added in version 12, and left out of answers to versions 10 and 11.",
    ),
  error_code: z
    .string()
    .optional()
    .describe(
      "while it fails, the error code of its last failure, such as ENOSPC, when the failure had " +
        "one; never a message, which can name where the sink delivers",
    ),
  error_status: z
    .number()
    .int()
    .min(100)
    .max(999)
    .optional()
    .describe(
      "while it fails, the HTTP status the destination answered its last failure with, when it " +
        "answered one. Added in version 12, and left out of answers to versions 10 and 11.",
    ),
});
export type AuditSink = z.infer<typeof auditSink>;

// The sinks: each this server delivers to, and each cursor the database keeps
// for one it does not, which holds back retention until it is forgotten.
export const auditSinkList = z.object({ sinks: z.array(auditSink) });
export type AuditSinkList = z.infer<typeof auditSinkList>;
