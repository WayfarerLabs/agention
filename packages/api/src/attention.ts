import { z } from "zod";
import { sequence } from "./bounds.ts";

// What waits on the operator, counted for the web UI's navigation and any
// client of theirs, each in the view that clears it: the threads not archived
// that hold an unread message, the thread list's total with Unread the only
// filter on; and, which only a caller that may read sessions is told, the
// registrations waiting for approval, pending and not expired, and the live
// sessions whose bridge the server refuses for the API version it speaks, and
// the sessions with an error among their problems.
export const attentionCounts = z.object({
  unread_threads: sequence,
  pending_registrations: sequence
    .optional()
    .describe("The registrations waiting for approval; absent for a caller without sessions:read."),
  refused_bridges: sequence
    .optional()
    .describe(
      "The sessions whose bridge_version is too_old or too_new, whose calls the server " +
        "refuses; absent for a caller without sessions:read.",
    ),
  failing_sessions: sequence
    .optional()
    .describe(
      "The sessions with a problem whose severity is error; absent for a caller without " +
        "sessions:read. Added in version 11, and left out of answers to version 10.",
    ),
});
export type AttentionCounts = z.infer<typeof attentionCounts>;
