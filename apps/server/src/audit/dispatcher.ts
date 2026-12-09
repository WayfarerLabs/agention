import { aboutTheEvents, formatTimestamp, refusedSinkFix } from "@wayfarerlabs/agention-api";
import type { Store } from "../store/store.ts";
import type { SinkKind } from "./actions.ts";
import {
  advanceCursor,
  type AuditRecord,
  cursorsOf,
  lagOf,
  nextOpenEnd,
  errorCode,
  noteSinkFailure,
  type SinkFailure,
  openCursor,
  readBatch,
} from "./cursors.ts";
import { type Backoff, defaultBackoff, type Delivery, retryDelay } from "./delivery.ts";

// The dispatcher delivers the audit log to its sinks, at least once and in
// sequence: one loop per sink, from the sink's cursor, waking when a
// transaction records events and polling for what the command line records.
// A sink that fails or stalls falls behind and says so on stderr; nothing
// waits for it. A sink whose destination refused a delivery for good pauses
// until the next start, keeping its cursor and every event after it.

// A sink delivers events in sequence order to one destination, named by its
// kind, answering what became of each batch (Delivery); one that throws has
// failed in a way that may pass, and its batch is sent again.
export interface Sink {
  readonly kind: SinkKind;
  deliver(batch: readonly AuditRecord[]): Promise<Delivery>;
  close(): Promise<void>;
}

export interface DispatcherOptions {
  log: (message: string) => void;
  // How long a loop with nothing to deliver waits before reading again,
  // unless woken: what the command line records is found this way.
  pollInterval?: number;
  // How long a failed delivery waits before it is tried again.
  backoff?: Backoff;
  // How often the dispatcher checks for a stalled delivery and a report due.
  checkInterval?: number;
  // How long a sink has at shutdown to deliver what is pending.
  shutdownGrace?: number;
}

export const defaultPollInterval = 30_000;
export const defaultCheckInterval = 5_000;
export const defaultShutdownGrace = 5_000;
// How often a sink failing or stalled, or a cursor no sink is configured for,
// is named on stderr again, by the store's clock.
export const reportInterval = 15 * 60_000;
// How long a delivery may take before its sink is named as stalled.
export const stallAfter = 60_000;

// What the dispatcher keeps of each sink, in memory: its cursor, since when
// it has been failing, as audit_sinks keeps it, its failures in a row, the
// refusal that paused it, since when the delivery under way began, and when
// its trouble was last said.
interface SinkState {
  sink: Sink;
  delivered: number;
  failingSince: number | undefined;
  failures: number;
  pausedBy: Refusal | undefined;
  deliveringSince: number | undefined;
  stalled: boolean;
  reportedAt: number;
}

// A failed delivery, as the dispatcher handles it.
type Failure = Exclude<Delivery, { outcome: "accepted" }>;

// A refusal that paused a sink: the status it answered, and the sequence of
// the event it refused when the request held that one alone and the
// refusal can be about it (aboutTheEvents).
interface Refusal {
  status: number;
  single: number | undefined;
}

const at = (time: number | undefined) => (time === undefined ? "none" : formatTimestamp(time));
const behind = (count: number) => `${count} ${count === 1 ? "event" : "events"} behind`;

const reasonOf = (error: unknown) => {
  const { code, message } = error as NodeJS.ErrnoException;
  return code ?? message;
};

// retryOf takes a delivery that threw, or a failure of reading the database,
// as a retry.
const retryOf = (error: unknown): Failure => ({
  outcome: "retry",
  reason: reasonOf(error),
  code: errorCode(error),
});

// The stop's abort of a delivery under way, which is no failure of the sink.
const stopping: Failure = { outcome: "retry", reason: "the server is stopping" };

export class AuditDispatcher {
  readonly #store: Store;
  readonly #sinks: readonly Sink[];
  readonly #log: (message: string) => void;
  readonly #poll: number;
  readonly #backoff: Backoff;
  readonly #check: number;
  readonly #grace: number;
  readonly #abort = new AbortController();
  // Each sleeper's wake, and whether a recorded event wakes it as well as
  // the stop: a sink with nothing to send wakes for new events, while a
  // retry waits out its backoff.
  readonly #sleepers = new Map<() => void, boolean>();
  #states: SinkState[] = [];
  #stopping = false;
  #loops: Promise<void>[] = [];
  #checker: ReturnType<typeof setInterval> | undefined;
  #notConfiguredAt: number | undefined;

  constructor(store: Store, sinks: readonly Sink[], options: DispatcherOptions) {
    this.#store = store;
    this.#sinks = sinks;
    this.#log = options.log;
    this.#poll = options.pollInterval ?? defaultPollInterval;
    this.#backoff = options.backoff ?? defaultBackoff;
    this.#check = options.checkInterval ?? defaultCheckInterval;
    this.#grace = options.shutdownGrace ?? defaultShutdownGrace;
  }

  // start gives each sink new to the database its cursor, names on stderr
  // every cursor no sink is configured for, now and every report interval,
  // since each holds back retention, and starts each sink's loop.
  start(): void {
    this.#states = this.#sinks.map((sink) => ({
      sink,
      delivered: openCursor(this.#store, sink.kind),
      failingSince: undefined,
      failures: 0,
      pausedBy: undefined,
      deliveringSince: undefined,
      stalled: false,
      reportedAt: 0,
    }));
    this.#checkSinks();
    this.#checker = setInterval(() => this.#checkSinks(), this.#check);
    this.#checker.unref();
    this.#store.auditWake.listen(() => this.#wake("recorded"));
    this.#loops = this.#states.map((state) => this.#run(state));
  }

  // stop has every sink deliver what is pending, for up to the shutdown
  // grace, and then stops waiting for what is still under way; whatever is
  // undelivered waits in the table. Closing the sinks is left to their owner,
  // since closing one waits for its write under way.
  async stop(): Promise<void> {
    this.#stopping = true;
    clearInterval(this.#checker);
    this.#store.auditWake.listen(undefined);
    this.#wake("stopping");
    const grace = setTimeout(() => this.#abort.abort(), this.#grace);
    try {
      await Promise.all(this.#loops);
    } finally {
      clearTimeout(grace);
    }
  }

  #wake(why: "recorded" | "stopping"): void {
    for (const [wake, forEvents] of [...this.#sleepers]) {
      if (forEvents || why === "stopping") {
        wake();
      }
    }
  }

  // sleep waits for ms, or until the stop, or, forEvents, until an event is
  // recorded, whichever comes first.
  #sleep(ms: number, forEvents: boolean): Promise<void> {
    if (this.#stopping) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#sleepers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref();
      this.#sleepers.set(done, forEvents);
    });
  }

  // run delivers a sink's batches until the stop, and then what is pending,
  // until none is or a delivery fails. A sink whose cursor is removed while it
  // runs stops, and so does a sink its destination pauses.
  async #run(state: SinkState): Promise<void> {
    const { sink } = state;
    for (;;) {
      // What the delivery failed with, or undefined once it delivered.
      let failure: Failure | undefined;
      let batch: AuditRecord[] | undefined;
      try {
        batch = readBatch(this.#store, state.delivered);
        if (batch.length === 0) {
          if (this.#stopping) {
            return;
          }
          // An open failure holds back what follows it until its minute ends.
          const opens = nextOpenEnd(this.#store, state.delivered);
          const wait = opens === undefined ? this.#poll : opens - this.#store.clock() + 1;
          await this.#sleep(Math.max(1, Math.min(this.#poll, wait)), true);
          continue;
        }
        const delivery = await this.#deliver(state, batch);
        if (delivery.outcome === "accepted") {
          const through = batch[delivery.count - 1]?.seq ?? state.delivered;
          if (!advanceCursor(this.#store, sink.kind, through)) {
            this.#log(
              `audit sink ${sink.kind} stops: its cursor was removed while the server ran; ` +
                "the next start gives it a new one",
            );
            return;
          }
          state.delivered = through;
          this.#rejected(state, delivery.rejected ?? 0);
        } else {
          failure = delivery;
        }
      } catch (error) {
        failure = retryOf(error);
      }
      if (failure === undefined) {
        this.#recovered(state);
      } else if (failure.outcome === "paused") {
        this.#paused(state, {
          status: failure.status,
          single:
            failure.refused === 1 && aboutTheEvents(failure.status) ? batch?.[0]?.seq : undefined,
        });
        return;
      } else if (this.#stopping) {
        return;
      } else {
        this.#failed(state, failure);
        const random = Math.random();
        await this.#sleep(
          retryDelay(this.#backoff, state.failures, failure.retryAfter, random),
          false,
        );
      }
    }
  }

  // deliver hands a batch to its sink and answers what became of it. The
  // stop's abort ends it, whether or not the sink can stop its write: what it
  // wrote is delivered again.
  #deliver(state: SinkState, batch: readonly AuditRecord[]): Promise<Delivery> {
    const { signal } = this.#abort;
    state.deliveringSince = this.#store.clock();
    return new Promise<Delivery>((resolve) => {
      const aborted = () => resolve(stopping);
      signal.addEventListener("abort", aborted, { once: true });
      state.sink
        .deliver(batch)
        .then(resolve, (error: unknown) => resolve(retryOf(error ?? new Error("the sink failed"))))
        .finally(() => {
          signal.removeEventListener("abort", aborted);
        });
    }).finally(() => {
      state.deliveringSince = undefined;
      if (state.stalled) {
        state.stalled = false;
        this.#log(`audit sink ${state.sink.kind} is no longer stalled`);
      }
    });
  }

  // rejected says when a destination took a batch but rejected some of its
  // events as invalid, which are final and never sent again.
  #rejected(state: SinkState, rejected: number): void {
    if (rejected <= 0) {
      return;
    }
    this.#log(
      `audit sink ${state.sink.kind} delivered through sequence ${state.delivered}, but its ` +
        `destination rejected ${rejected} of those events as invalid, which are not sent again`,
    );
  }

  // recovered ends a sink's failure once it delivers again; advancing its
  // cursor cleared what audit_sinks kept of the failure.
  #recovered(state: SinkState): void {
    state.failures = 0;
    if (state.failingSince !== undefined) {
      state.failingSince = undefined;
      this.#log(
        `audit sink ${state.sink.kind} recovered; delivered through sequence ${state.delivered}`,
      );
    }
  }

  // failed notes a failed delivery in audit_sinks, whatever failed, the sink
  // or the database, so Settings and stderr agree: since when the sink has
  // been failing, which a failure before a restart keeps until the sink next
  // delivers, and the failure's class, code and status. It says so on stderr
  // when the sink starts failing in this run, and every report interval while
  // it goes on, since the time audit_sinks keeps.
  #failed(state: SinkState, failure: Failure & { outcome: "retry" }): void {
    const now = this.#store.clock();
    const starting = state.failingSince === undefined;
    state.failures += 1;
    const reason = this.#note(state, failure.reason, {
      errorClass: "retryable",
      code: failure.code,
      status: failure.status,
    });
    if (!starting && now - state.reportedAt < reportInterval) {
      return;
    }
    state.reportedAt = now;
    const lag = lagOf(this.#store, state.delivered);
    this.#log(
      starting
        ? `audit sink ${state.sink.kind} is failing: ${reason}; ${behind(lag.behind)}`
        : `audit sink ${state.sink.kind} is still failing, since ${at(state.failingSince)}: ` +
            `${reason}; ${behind(lag.behind)}, the oldest recorded ${at(lag.oldest)}`,
    );
  }

  // paused notes in audit_sinks that the sink's destination refused a
  // delivery for good, as its last failure, of class refused with the status
  // and, for a single event refused, its sequence, and says so on stderr with
  // what to correct, again every report interval (checkSinks). The sink's
  // loop then ends, keeping its cursor and every event after it, until the
  // next start, whose first result overwrites the failure.
  #paused(state: SinkState, refusal: Refusal): void {
    state.pausedBy = refusal;
    state.reportedAt = this.#store.clock();
    const reason = this.#note(state, `HTTP ${refusal.status}`, {
      errorClass: "refused",
      status: refusal.status,
      refusedSeq: refusal.single,
    });
    this.#log(
      `audit sink ${state.sink.kind} is paused: ${this.#pausedLine(state, refusal, reason)}`,
    );
  }

  // pausedLine says on one line why a sink is paused, what to correct, and
  // how far behind it is, since its backlog grows while it is. For a refusal
  // of a single event that can be about the event, it names agention audit
  // skip-event, to run before the restart.
  #pausedLine(state: SinkState, refusal: Refusal, reason = `HTTP ${refusal.status}`): string {
    const { kind } = state.sink;
    const lag = lagOf(this.#store, state.delivered);
    const refused =
      refusal.single === undefined
        ? "a delivery"
        : `a delivery of the single event at sequence ${refusal.single}`;
    const skip =
      refusal.single === undefined
        ? ""
        : `; or, if it refuses that event itself, run agention audit skip-event --data DIR ` +
          `${kind} before restarting the server`;
    return (
      `its destination refused ${refused} with ${reason}, so it sends nothing more; ` +
      `${refusedSinkFix(refusal.status)}${skip}; ${behind(lag.behind)}, the oldest recorded ` +
      `${at(lag.oldest)}`
    );
  }

  // note keeps a failure in audit_sinks and the sink's state, answering the
  // reason stderr gives, with why noting it failed, if it did.
  #note(state: SinkState, reason: string, failure: SinkFailure): string {
    let said = reason;
    try {
      state.failingSince =
        noteSinkFailure(this.#store, state.sink.kind, failure) ?? state.failingSince;
    } catch (noting) {
      said += `, and noting it failed: ${reasonOf(noting)}`;
    }
    state.failingSince ??= this.#store.clock();
    return said;
  }

  // checkSinks names each delivery that has stalled, once it has run longer
  // than stallAfter and every report interval after, without ending it; and
  // each cursor no sink is configured for, every report interval.
  #checkSinks(): void {
    const now = this.#store.clock();
    try {
      for (const state of this.#states) {
        if (state.pausedBy !== undefined && now - state.reportedAt >= reportInterval) {
          state.reportedAt = now;
          this.#log(
            `audit sink ${state.sink.kind} is still paused, since ${at(state.failingSince)}: ` +
              this.#pausedLine(state, state.pausedBy),
          );
        }
        const since = state.deliveringSince;
        if (since === undefined || now - since < stallAfter) {
          continue;
        }
        if (state.stalled && now - state.reportedAt < reportInterval) {
          continue;
        }
        state.stalled = true;
        state.reportedAt = now;
        const lag = lagOf(this.#store, state.delivered);
        this.#log(
          `audit sink ${state.sink.kind} is stalled: a delivery under way since ${at(since)}; ` +
            `${behind(lag.behind)}, the oldest recorded ${at(lag.oldest)}`,
        );
      }
      if (this.#notConfiguredAt !== undefined && now - this.#notConfiguredAt < reportInterval) {
        return;
      }
      this.#notConfiguredAt = now;
      const configured = new Set(this.#sinks.map((sink) => sink.kind));
      for (const cursor of cursorsOf(this.#store)) {
        if (configured.has(cursor.kind)) {
          continue;
        }
        const lag = lagOf(this.#store, cursor.delivered);
        this.#log(
          `audit sink ${cursor.kind} is not configured but keeps its cursor, which holds back ` +
            `retention: ${behind(lag.behind)}, the oldest recorded ${at(lag.oldest)}; ` +
            `agention audit forget-sink removes it`,
        );
      }
    } catch (error) {
      this.#log(`cannot read the audit log's sinks: ${(error as Error).message}`);
    }
  }
}
