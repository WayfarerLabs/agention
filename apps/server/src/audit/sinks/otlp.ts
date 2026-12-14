import { aboutTheEvents } from "@wayfarerlabs/agention-api";
// esbuild copies this import into the bundle, so a built server names the
// version it was built at.
import packageJson from "../../../package.json" with { type: "json" };
import type { AuditRecord } from "../cursors.ts";
import { errorCode } from "../cursors.ts";
import type { Delivery } from "../delivery.ts";
import type { Sink } from "../dispatcher.ts";
import { exportRequest } from "./otlp-records.ts";

// The OTLP sink POSTs each batch as OTLP/HTTP JSON to a logs URL, such as a
// collector's /v1/logs, with the headers the server's environment gives it,
// such as a vendor's key. What becomes of a batch follows OTLP's rules
// (sortAnswer): a busy or unreachable destination is tried again; a refusal
// that can be about the events halves a request of several, until a request
// is taken or holds a single event; and any other refusal, or such a refusal
// of a single event, pauses the sink, since OTLP forbids sending it again. It
// follows no redirect: one pauses it too, since asking again would only be
// redirected again. The URL has passed the transcription provider's base URL
// rule (serve-options.ts), and neither it nor a header reaches a reason the
// sink gives, which stderr and audit_sinks keep.

// How long a request may take, its answer included.
const otlpTimeout = 10_000;

// The ports fetch never reaches, the Fetch standard's bad ports, which a URL
// on one would fail on every request (serve-options.ts refuses them).
export const fetchBadPorts: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
]);

// The most of an answer read, for a partial success; the rest is left.
const maxAnswerBytes = 64 * 1024;

// What a destination answered a request: an HTTP status, with how long a
// retryable one asks to wait and how many records a successful one rejected;
// or no answer, as a timeout or a network error, with its error code.
export type OtlpAnswer =
  | { status: number; retryAfter?: number | undefined; rejected?: number }
  | { failure: "timeout" | "network"; code?: string | undefined };

// What becomes of a batch for an answer. halve: the request was too large,
// so the sink sends at most half as many for the rest of its run. narrow:
// the request held an event refused for its content, so the sink halves
// requests only until it has delivered the events that one held, or isolated
// the event refused.
export type AnswerSort = "accepted" | "retry" | "halve" | "narrow" | "paused";

// The statuses OTLP says may pass, so a request is sent again.
const retryable = new Set([408, 429, 502, 503, 504]);

// sortAnswer sorts an answer to a request of events events: a 2xx accepted; a
// 408, 429, 502, 503, or 504, a timeout, or a network error sent again; for a
// request of several events, a 413 halves it, and a 400 or 422 narrows it;
// and every other status pauses, a 3xx, a 401, a 404, and a 500 included, as
// does a 400, 413, or 422 for a single event.
export function sortAnswer(answer: OtlpAnswer, events: number): AnswerSort {
  if ("failure" in answer) {
    return "retry";
  }
  const { status } = answer;
  if (status >= 200 && status < 300) {
    return "accepted";
  }
  if (retryable.has(status)) {
    return "retry";
  }
  if (events > 1 && status === 413) {
    return "halve";
  }
  if (events > 1 && aboutTheEvents(status)) {
    return "narrow";
  }
  return "paused";
}

// retryAfterOf reads a Retry-After header, seconds or an HTTP date, as the
// milliseconds to wait from now, or undefined for none or one unreadable.
export function retryAfterOf(header: string | null, now: number): number | undefined {
  if (header === null) {
    return undefined;
  }
  const value = header.trim();
  if (/^\d+$/.test(value)) {
    return Number(value) * 1000;
  }
  // Every HTTP date begins with its day's name.
  const at = /^[A-Za-z]/.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

// partialRejections reads how many log records a successful answer's partial
// success rejected, at most the events sent; none for an answer that is not
// one.
function partialRejections(text: string, events: number): number {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    return 0;
  }
  const rejected = (answer as { partialSuccess?: { rejectedLogRecords?: unknown } } | null)
    ?.partialSuccess?.rejectedLogRecords;
  const count =
    typeof rejected === "number" || (typeof rejected === "string" && /^\d+$/.test(rejected))
      ? Number(rejected)
      : 0;
  return Number.isSafeInteger(count) ? Math.min(Math.max(count, 0), events) : 0;
}

// The headers the sink sets itself, or that HTTP's framing owns and fetch
// refuses, which the environment's may not name.
const reservedHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "content-type",
  "expect",
  "host",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "user-agent",
]);

// readOtlpHeaders reads headers as OTEL_EXPORTER_OTLP_HEADERS writes them:
// name=value pairs separated by commas, each value percent-encoded. It
// answers the headers, or why they are refused, never quoting a name or a
// value, which may be a key.
export function readOtlpHeaders(text: string): Map<string, string> | { problem: string } {
  const headers = new Map<string, string>();
  const pairs = text.trim() === "" ? [] : text.split(",");
  for (const [index, pair] of pairs.entries()) {
    const which = `its header ${index + 1}`;
    const equals = pair.indexOf("=");
    const name = pair.slice(0, Math.max(equals, 0)).trim().toLowerCase();
    if (equals < 0 || !/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name)) {
      return { problem: `holds ${which} without a name=value pair naming a valid header` };
    }
    let value: string;
    try {
      value = decodeURIComponent(pair.slice(equals + 1).trim());
    } catch {
      return { problem: `holds ${which} with a value that is not percent-encoded` };
    }
    if (!/^[\x20-\x7e]+$/.test(value)) {
      return { problem: `holds ${which} with a value empty or not printable ASCII` };
    }
    if (reservedHeaders.has(name)) {
      return { problem: `holds ${which}, a header the sink or HTTP itself sets` };
    }
    if (headers.has(name)) {
      return { problem: `holds ${which}, a header it gives twice` };
    }
    headers.set(name, value);
  }
  return headers;
}

export interface OtlpSinkOptions {
  url: string;
  headers: ReadonlyMap<string, string>;
  timeout?: number;
}

export class OtlpSink implements Sink {
  readonly kind = "otlp";
  readonly #url: string;
  readonly #headers: ReadonlyMap<string, string>;
  readonly #timeout: number;
  // Closing ends the request under way.
  readonly #closing = new AbortController();
  // The most events a request carries, once a 413 has halved one; it stays
  // halved for the rest of the run, so later batches are not refused alike.
  #limit = Number.POSITIVE_INFINITY;
  // While a 400 or 422 has refused a request of several events: the last
  // sequence such a request held, and the most events a request carries until
  // the sink has delivered through it. So a stray refusal shrinks no later
  // batch, while an event refused for good is isolated and pauses the sink,
  // which ends the run.
  #narrowing: { through: number; size: number } | undefined;

  constructor(options: OtlpSinkOptions) {
    this.#url = options.url;
    this.#headers = options.headers;
    this.#timeout = options.timeout ?? otlpTimeout;
  }

  // deliver sends the batch, as many of its first events as the limit and
  // any narrowing allow, halving them on each refusal that can be about them
  // until one request is taken or a single event is refused.
  async deliver(batch: readonly AuditRecord[]): Promise<Delivery> {
    let sending = batch.slice(
      0,
      Math.min(this.#limit, this.#narrowing?.size ?? Number.POSITIVE_INFINITY),
    );
    for (;;) {
      const answer = await this.#post(sending);
      const last = sending.at(-1)?.seq ?? 0;
      switch (sortAnswer(answer, sending.length)) {
        case "accepted":
          if (this.#narrowing !== undefined && last >= this.#narrowing.through) {
            this.#narrowing = undefined;
          }
          return {
            outcome: "accepted",
            count: sending.length,
            rejected: "status" in answer ? answer.rejected : 0,
          };
        case "halve":
          this.#limit = Math.ceil(sending.length / 2);
          sending = sending.slice(0, this.#limit);
          continue;
        case "narrow": {
          const size = Math.ceil(sending.length / 2);
          this.#narrowing = { through: Math.max(this.#narrowing?.through ?? 0, last), size };
          sending = sending.slice(0, size);
          continue;
        }
        case "retry":
          return "status" in answer
            ? {
                outcome: "retry",
                reason: `HTTP ${answer.status}`,
                status: answer.status,
                retryAfter: answer.retryAfter,
              }
            : {
                outcome: "retry",
                reason: answer.code ?? `a ${answer.failure} error`,
                code: answer.code,
              };
        case "paused":
          if ("status" in answer) {
            // A refusal about the events pauses only a request of a single
            // event (sortAnswer), which it names.
            return {
              outcome: "paused",
              status: answer.status,
              refusedSeq: aboutTheEvents(answer.status) ? sending[0]?.seq : undefined,
            };
          }
          throw new Error("only an answered status pauses a sink");
      }
    }
  }

  // post sends one request and reads its answer: its status, how long a
  // retryable one asks to wait, and how many records a successful one
  // rejected; or no answer, with the code of a network error, or ETIMEDOUT
  // for the sink's own timeout. A status outside 100 to 999, which no server
  // speaking HTTP sends, is no answer either. A sink closing throws instead.
  async #post(records: readonly AuditRecord[]): Promise<OtlpAnswer> {
    const timer = AbortSignal.timeout(this.#timeout);
    const signal = AbortSignal.any([this.#closing.signal, timer]);
    let response: Response;
    try {
      response = await fetch(this.#url, {
        method: "POST",
        headers: [
          ...this.#headers,
          ["content-type", "application/json"],
          ["user-agent", `agention/${packageJson.version}`],
        ],
        body: exportRequest(records),
        // A redirect is answered as it is, never followed, and pauses.
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (this.#closing.signal.aborted) {
        throw new Error("the sink is closing");
      }
      return timer.aborted
        ? { failure: "timeout", code: "ETIMEDOUT" }
        : {
            failure: "network",
            code: errorCode((error as { cause?: unknown }).cause) ?? errorCode(error),
          };
    }
    const { status } = response;
    if (status < 100 || status > 999) {
      await response.body?.cancel().catch(() => undefined);
      return { failure: "network" };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status, retryAfter: retryAfterOf(response.headers.get("retry-after"), Date.now()) };
    }
    try {
      return { status, rejected: partialRejections(await readUpTo(response), records.length) };
    } catch (error) {
      // The destination took the batch; an answer cut short says nothing of
      // records it rejected, so none are counted.
      if (this.#closing.signal.aborted) {
        throw error;
      }
      return { status, rejected: 0 };
    }
  }

  async close(): Promise<void> {
    this.#closing.abort();
  }
}

// readUpTo reads an answer's body as text, up to maxAnswerBytes.
async function readUpTo(response: Response): Promise<string> {
  const body = response.body;
  if (body === null) {
    return "";
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    size += value.byteLength;
    if (size > maxAnswerBytes) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}
