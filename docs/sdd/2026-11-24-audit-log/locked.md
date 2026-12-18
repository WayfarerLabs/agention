# Audit log: Locked

- Locked: 2026-12-15
- Shipped in: agention#123 (requirements, architecture, and plan); P1 in agention#187, released in
  0.8.0; P2 in agention#245, released in 0.10.0 as general API version 11; P3 in agention#318,
  agention#328, and agention#331, and P4 in agention#335, released together in 0.11.0 as general API
  version 12

## What shipped

- **P1, the log, standard output, and files** (agention#187). Every write on the web UI and the
  general API, every sign-in and link, and every credential change records an OCSF 1.9.0 event in
  `audit_events`, in the change's own transaction, built from typed inputs that hold no content or
  secret. Failed sign-ins and links, and refusals of an API key the server knows, are recorded once
  they have spent their rate budget, coalesced to one event per kind, and per key, each minute. A
  dispatcher in `agention serve` delivers the table at least once, in order, from a cursor per sink,
  to standard output (`--audit-stdout`) and to daily files (`--audit-dir`, with `--audit-group` for
  a collector running as its own user). Retention removes the oldest events only once every sink has
  passed them, and `agention audit forget-sink` lets go of a sink no longer configured.
- **P2, reading the log** (agention#245). `audit:read`, a grantable scope, and the general API's
  `listAuditEvents` and `listAuditSinks` under the policy's `operator` entry, with indexes by
  credential, by action, and for the failures; each sink's delivery state in `audit_sinks`;
  Settings' Audit log, filtered from an event's row; and each API key's Recent activity. Reading the
  log records nothing. In the plan, P2's checked boxes other than its version cite no pull request;
  agention#245 built them all.
- **P3, shipping over OTLP** (agention#318, agention#328, agention#331). The OTLP/HTTP JSON sink
  (`--audit-otlp`, headers from `AGENTION_AUDIT_OTLP_HEADERS`), retrying what may pass with backoff
  and `Retry-After`, and pausing a sink a destination refuses for good until the next start, shown
  as paused in Settings and the general API (agention#318); Settings' audit log as a table, saying
  first that it shows only the recent events the database keeps and where the full record is
  (agention#328, the operator's rulings of 2026-12-09); and `agention audit skip-event`, with a
  `400`, `413`, or `422` of several events halved until it narrows to the event refused
  (agention#331, the operator's rulings of 2026-12-09 and 2026-12-12).
- **P4, retention under Settings** (agention#335). The database keeps events 30 days by default, its
  window set by `--audit-retention-days`, else saved in Settings, else the default; the files keep
  every renamed file unless `--audit-keep-days` says otherwise; with no sink's cursor, nothing is
  removed until a warning has stood 5 days, shown above every view until dismissed in that browser;
  a shortening with no sink is saved only once confirmed, the refusal naming what it would remove;
  and Settings shows each sink kind's setup as the `serve` options that make it.

## Acceptance

The operator accepted the requirements on 2026-11-25 and ruled on later questions through
2026-12-14, each recorded in the FRD, which carries R8 as accepted on 2026-12-14.

Three of the definition of done's four items hold: every requirement is built, tested at its
boundary, and documented in permanent docs, as the plan's checked boxes record; the coverage test
drives every write and finds its event or none; and each phase merged and shipped in a release, as
above. The fourth asks that the operator see a key's writes in a file read by a collector, in the
web UI, and in an OpenTelemetry collector, and each phase's "Done when" names a live run; no plan
box records one.

On 2026-12-18 the lead's delegated tester ran them, not the operator, on disposable loopback
instances of the packed server built from main at daf7de4f (0.11.0), with OpenTelemetry Collector
contrib v0.167.0, checksum verified:

- **P1.** An API key's writes reached standard output, `audit.jsonl`, and `tail -F` byte for byte,
  each naming the key; the 38 events of the P1 to P3 instance validated against OCSF 1.9.0's
  published schema; the directory and file were 0700 and 0600 under umask 022, and looser existing
  modes refused the start; three scope refusals in a minute were one event with a count of 3.
- **P2.** `audit:read` read the events, filtered by key and by outcome, and the sinks, without
  moving the latest sequence; a key without it was refused as `insufficient_scope`; Settings' Audit
  log narrowed to one key at 1280 and 390 pixels wide.
- **P3.** With the Collector stopped, standard error, the sinks API, and Settings showed the sink
  failing and its lag, repeated after 15 minutes; once it restarted, every event arrived in order by
  `agention.audit.sequence`, none lost or repeated. A wrong token paused the sink with what to
  correct. Under a request size limit, a batch narrowed to the one event refused, the pause named it
  and `agention audit skip-event`, and after the skip every later event arrived. No URL secret or
  header value appeared anywhere.
- **P4.** With no sink and `--audit-retention-days 3`, the warning stood above every view naming a
  date 5 days after the start, dismissed per browser; restarted without the option, Settings saved a
  longer window, asked before a shorter one, and the warning went once standard output was a sink.

It found two places where the docs fell short of what was built: ADR 0006's summary named refused
keys Authentication, where a key refused for a call has been API Activity since P1, now corrected
there; and the operator guide did not say that a counted failure carries the first call of its kind,
which it now does. Not run: `--audit-group` with a collector as its own user, which needs host
administration; log rotation; a stalled standard output reader; `agention audit forget-sink`; and an
API key's Recent activity. The effort's one earlier live run, against an OpenTelemetry Collector
during agention#331, corrected the operator guide on when a failing sink is named again and on the
Collector's answer to a request over its size limit.

These runs were the tester's, so the fourth item holds only if the operator accepts them in place of
their own look; until the operator rules, it stays open.

## Where it lives now

ADR 0006 records the log: OCSF, the table as system of record and every sink's outbox, off-box
delivery as the evidence, pluggable sinks configured where the server starts, and what is never
recorded. ADR 0017 records retention under Settings, the 30-day default, and the 5 days' warning.
ADR 0021 records the OTLP sink: pausing on a refusal for good, narrowing a refused batch, and
skipping an event only by the operator's choice.

`docs/architecture.md` "Audit tables", "Audit log", and "What the browser keeps";
`docs/operator-guide.md` "Audit log", "Upgrading", "Backing up", and "Commands";
`docs/operator-api.md` "The audit log" and `docs/api/openapi.json`; `SECURITY.md` "Audit log" and
"API keys"; `docs/web-ui.md` "Settings"; `docs/review-checklist.md` A18 and A20;
`docs/live-testing.md`; `docs/development-context.md`'s optional integrations; the help of
`agention serve`, `agention audit forget-sink`, and `agention audit skip-event`; and in code
`apps/server/src/audit/actions.ts` and `apps/server/src/audit/fixtures/README.md`. Nothing here is
needed to understand or work on the system.

## What follows

The `serve` option that trusts a forwarded address from a configured proxy, which FRD R4 names as a
later change of its own (agention#127), is not built; until it is, the address recorded behind a
proxy is the proxy's, as the operator guide says.
