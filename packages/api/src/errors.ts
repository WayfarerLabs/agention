import { z } from "zod";
import { threadId } from "./bounds.ts";
import { registrationStatus } from "./registrations.ts";
import { scope } from "./scopes.ts";
import { message } from "./threads.ts";

// The error codes the API answers with, on every route and in the agent
// bridge's tool errors, and the HTTP status each is sent with.
export const statusByErrorCode = {
  // The input breaks a bound, the shape or a rule about the thread's messages;
  // the error names the input at fault.
  invalid_input: 400,
  // The request states a version of the API this server does not serve, or
  // calls the agent API, which it no longer serves; the message says what to
  // update.
  unsupported_version: 400,
  // A missing, invalid, expired or revoked credential.
  unauthenticated: 401,
  // The caller may see the target, but does not hold what the change needs:
  // the role in a thread, a message's authorship, or a recent sign-in.
  not_allowed: 403,
  // The caller's credential cannot call the operation: the key lacks the scope
  // it needs, or the authorization policy keeps it to another kind of caller.
  // The message says which, scope names a missing scope, and the answer's
  // WWW-Authenticate header carries the same.
  insufficient_scope: 403,
  // The target does not exist, or the caller may not access it; the two are
  // indistinguishable by design.
  not_found: 404,
  // Another message landed on the thread after the latest one the writer had
  // seen, and the error carries the messages the writer missed; or the threads
  // an action on every thread that matches would act on are not those the
  // caller chose, and on except the error names the threads it excepts that
  // the filters do not keep.
  stale: 409,
  // A request id was reused with different content.
  request_id_conflict: 409,
  // A name the request gives already belongs to another of its kind, as a
  // group's or a tag's can, or a draft's revision the request builds on is no
  // longer current; the error names the input.
  conflict: 409,
  // A rate budget is exhausted, or the credential holds as many waits as it
  // may at once.
  rate_limited: 429,
  // The server's disk is too full to take an upload; the operator frees space.
  storage_full: 507,
  // Transcribing only: the transcription provider failed or could not be
  // reached; the message says which, never what the provider answered.
  provider_failed: 502,
  // Anything else; details go only to the server log.
  internal: 500,
} as const;

export type ErrorCode = keyof typeof statusByErrorCode;

// Request bodies and ranges are the exceptions to the table: a body over the
// size limit, one sent without a declared length (chunked), one that stopped
// arriving or took too long, and a range outside a file are invalid_input,
// sent with these statuses instead of 400.
export const oversizedBodyStatus = 413;
export const unsizedBodyStatus = 411;
export const timedOutBodyStatus = 408;
export const unsatisfiableRangeStatus = 416;

export const errorCode = z.enum(Object.keys(statusByErrorCode) as [ErrorCode, ...ErrorCode[]]);

// The one error shape, on both API mounts and in the bridge's tool errors.
// field names the input at fault, as a dotted path such as "references.2.url".
// unmatched, new in version 12 of the general API, is on a stale refusal of
// except alone: the threads except names that the filters do not keep, which
// echoes only what the caller sent, so a thread that is gone, never was, or
// is out of the caller's reach answer alike. would_remove, new in version 12
// too, is on the refusal of an unconfirmed shortening of the audit log's
// retention alone: how many events the shorter window would remove. scope is
// on an insufficient_scope refusal for a missing scope: the one that would
// grant the call. registration, new in version 14, is on the unauthenticated
// refusal of an agent's key the server knows but has not approved, and only
// once the request proved that it holds the key.
export const errorBody = z.object({
  error: z.object({
    code: errorCode,
    message: z.string(),
    field: z.string().optional(),
    missed: z.array(message).optional(),
    unmatched: z
      .array(threadId)
      .optional()
      .describe(
        "New in version 12 of the general API. On a stale refusal of an action on every " +
          "thread that matches, the threads its except names that the filters do not keep as " +
          "of its as_of; leave them out and choose again.",
      ),
    would_remove: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        "New in version 12 of the general API. On an invalid_input refusal of saving the audit " +
          "log's settings on confirm_removal: how many events the shorter window would remove " +
          "that no configured audit sink holds, counted 5 days from now while no sink's place is " +
          "kept, when the 5 days' warning has stood, else now; send the save again with " +
          "confirm_removal true to save it.",
      ),
    scope: scope
      .optional()
      .describe(
        "On an insufficient_scope refusal for a missing scope, the scope that would grant " +
          "the call; absent when the authorization policy refuses the caller whatever its " +
          "scopes.",
      ),
    registration: registrationStatus
      .optional()
      .describe(
        "New in version 14 of the general API. On an unauthenticated refusal of a request " +
          "signed by a session's key, the status of the key's registration, which is not " +
          "approved; absent when the server knows no such key or the request does not verify.",
      ),
  }),
});
export type ErrorBody = z.infer<typeof errorBody>;

// invalidInputBody describes the first problem a schema found in an input.
export function invalidInputBody(error: z.ZodError): ErrorBody {
  const issue = error.issues[0];
  const field = issue?.path.join(".") ?? "";
  return {
    error: {
      code: "invalid_input",
      message: issue?.message ?? "invalid input",
      ...(field === "" ? {} : { field }),
    },
  };
}
