import type { AuditRecord } from "./cursors.ts";

// What a sink answers for a batch, and how long a sink waits before sending a
// batch again.

// A delivery's outcome. accepted: the destination took the batch's first
// count events, every one of them when nothing made the sink send fewer,
// rejected of them as invalid, which it will never take, so they are not sent
// again. retry: the delivery failed in a way that may pass, as a failed write
// or a destination busy or down; the batch is sent again after a backoff, or
// after the time the destination asked for, if longer. paused: the
// destination refused the delivery for good, answering status, so sending it
// again would only be refused again; the sink sends nothing more until the
// server's next start. refusedSeq names the single event the destination
// refused, when the refused request held that one alone and the refusal can
// be about it (aboutTheEvents), which agention audit skip-event moves the
// sink past. A sink's delivery that throws is a retry.
export type Delivery =
  | { outcome: "accepted"; count: number; rejected?: number | undefined }
  | {
      outcome: "retry";
      // What failed, as stderr says it: an error code or an HTTP status,
      // never a message, which can name where the sink delivers.
      reason: string;
      code?: string | undefined;
      status?: number | undefined;
      retryAfter?: number | undefined;
    }
  | { outcome: "paused"; status: number; refusedSeq?: number | undefined };

// accepted answers a delivery that took the whole batch.
export const accepted = (batch: readonly AuditRecord[]): Delivery => ({
  outcome: "accepted",
  count: batch.length,
});

// The backoff between tries of a failing sink: from first, doubling with each
// failure in a row, up to longest.
export interface Backoff {
  first: number;
  longest: number;
}

export const defaultBackoff: Backoff = { first: 1_000, longest: 5 * 60_000 };

// retryDelay answers how long a sink waits after its failures-th failure in a
// row: the backoff's step for it, jittered down by up to half with random, a
// number from 0 to 1, so sinks of several servers failing together do not
// try again together; or the time the destination asked for, if longer, up to
// the backoff's longest, the longest the sink ever waits.
export function retryDelay(
  backoff: Backoff,
  failures: number,
  retryAfter: number | undefined,
  random: number,
): number {
  const step = Math.min(backoff.longest, backoff.first * 2 ** (failures - 1));
  const jittered = step / 2 + (step / 2) * random;
  const asked = retryAfter === undefined ? 0 : Math.min(retryAfter, backoff.longest);
  return Math.max(jittered, asked);
}
