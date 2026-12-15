# Audit log: High-Level Architecture

- Status: The FRD is accepted with the operator's rulings; this HLA follows them.
- Date: 2026-11-24
- Requirements: [FRD](frd.md), R1 to R17
- Research: [prior-art research](prior-art-research.md)
- Code facts cite `apps/server/src/` as `S/` and `packages/api/src/` as `A/`, at `main` e69bf39;
  "Viewer (P2)" is at `main` e058ea97, after the general API (ADR 0011) replaced the operator API,
  and [`audit-read-lld.md`](audit-read-lld.md) designs it

This effort adds an audit log to the Agention server:

- an event for every write, sign-in and credential change, built in OCSF 1.9.0 JSON and saved in the
  same transaction as the change;
- an append-only `audit_events` table that is both the system of record and every sink's outbox;
- a dispatcher that delivers the table to pluggable sinks, at least once, from a cursor per sink:
  standard output and files;
- then reading the log in Agention: in Settings, and through the general API under an `audit:read`
  scope;
- then an OTLP/HTTP logs sink (FRD R10).

No agent route, tool or answer changes.

## Decisions at a glance

- **The event is written with the change** (R7), inside the store's own transaction, so neither
  exists without the other. Sinks read the table afterwards and never touch a request.
- **OCSF 1.9.0** (FRD R6): Authentication 3002 for sign-ins, API Activity 6003 for writes, and
  Entity Management 3004 for API keys, passkeys and registrations. One object everywhere: the same
  bytes in a file or on standard output, the same fields in an OTLP body.
- **The exact credential, never a secret.** Browser sessions gain a random, non-secret id, since
  today a session is known only by its cookie's hash (`browser_sessions` in
  `S/database/migrations.ts:104-112`). API keys and registrations already have ids.
- **Tamper evidence is the copy that has left the box** (FRD R9): each event has a unique id and a
  sequence, and there is no hash chain.
- **A small Sink interface and a dispatcher with one cursor per sink**, in the database. A failing
  sink falls behind and says so; nothing waits for it. A sink whose destination refuses a request
  for good pauses, keeping its events and cursor, rather than resending what the protocol forbids
  resending.
- **Sinks are configured where the server starts**, by `serve` options, one per kind; a network
  sink's credentials come from the environment only.
- **Retention prunes the oldest events only**, and only those every sink has delivered, which a
  trigger enforces.
- **Beyond writes:** refusals of a known API key that matter for security (FRD R1). Reads, the log's
  own included, are not recorded.
- **Failures are coalesced**: one event per kind of failure, and per key, each minute, with a count,
  since anyone who can reach the server can cause them.

## Where it runs

```text
browser / API key / agent --request--> mount: authenticate -> Identity (+ credential, origin)
                                          |
                                          v
                            store function, in BEGIN IMMEDIATE:
                              change rows ... + INSERT audit_events (event JSON)
                                          |  COMMIT
                                          v
                              wake --> dispatcher (in agention serve)
                                          |  per sink: SELECT after cursor, deliver, advance cursor
                         +----------------+----------------+
                         v                v                v
                      stdout         file (rotated)   OTLP/HTTP logs (P3)
                   (PaaS logs)     (homelab tailer)    (collector, vendor)

agention passkey-link (CLI) --> same database, same INSERT, delivered by the server's next poll
agention audit forget-sink (CLI) --> removes a sink's cursor, with its own event
```

## Components

### Recording

**Identity carries what an event needs.** `Credential` (`S/identity.ts:14-17`) gains the browser
session's id and its passkey id beside the hash, which stays for the store's own lookups and never
reaches an event. `Identity` (`S/identity.ts:28-32`) gains the request's origin: the connection's
peer address and the `User-Agent` header, set where the mount authenticates. The few writes with no
identity (sign-in, link use, registration submit) take an origin of their own.

**The store writes the event.** Every mutating store function, already one transaction each
(`S/database/database.ts:75-93`), calls `recordAudit(db, identity, event)` inside that transaction,
after its change, with the action, its target and any details. The function builds the event and
inserts the row. A failed insert fails the transaction, and with it the write (R16).

**Every write is covered.** The coverage test walks every `POST` operation declaration
(`S/http/operations.ts`) and every web-only route (`S/http/web-api.ts:151-245`), fails on any it has
no driver for, holds the one list of declarations that record nothing (the read marks), and checks
every other declaration's name against the LLD's action table, so a new mutation cannot be added
silently (see Testing). The web-only routes call the store's recording functions directly.

**Failures with no actor.** A failed sign-in or link has rolled back, or never opened, its
transaction. Its event is recorded in a transaction of its own, after the failure spends its rate
budget (`failedSignIn`, `failedLink` in `S/http/rates.ts`); requests refused because the budget is
spent are not recorded. The budgets bound CPU, not storage: `failedSignIn` alone admits about 14,400
failures a day from anyone who can reach the server, and `failedKeyAuth` about 86,400. So failures
are coalesced: the first failure of a kind (and, after authentication, of a key) in a minute records
an event; later ones in that minute raise its count, in the same row, until the minute ends and the
event is final and deliverable. The worst case is then one event per kind and key per minute,
whatever the attacker's rate. The event keeps the first failure's origin.

**Failures after authentication** (FRD R1). Two refusals of a key the server has identified are
recorded as failures naming it, each in a transaction of its own after the refusal has spent its
rate budget and coalesced as above, and neither changes the answer, which stays the same for every
refusal (`S/auth/api-keys.ts:190-192`):

- a live key without the operation's scope, refused as `not_found` by the mount before it reads any
  input (`addOperations` in `S/http/operations.ts`), within the key's own `apiKey` budget;
- a revoked or expired key, which `authenticateApiKey` found by its hash but refuses, within the
  `failedKeyAuth` budget. An unknown key names no credential and is not recorded.

Two refusals of the same kinds come from inside a store function, whose transaction rolls back, and
are recorded the same way once it has: `approveRegistration` refusing a group or tags to a key
without `sessions:write`, a scope refusal; and an operation's own check of the credential refusing a
key revoked or expired since it authenticated, as a long poll's can be.

**Reads of the log** (FRD R14) record nothing: `listAuditEvents` and `listAuditSinks` (P2) are
general API `GET`s whose store work writes nothing, as review check A18 requires of every operation
a read scope grants.

**Cascades.** One action that changes several credentials records an event for each: a passkey link
replacing the operator's passkeys records the sign-in, each passkey removed and added, and each live
API key revoked (ADR 0003, "Recovery revokes keys"). No field correlates them, as the FRD asks for
none; they share the new browser session as their credential, their time, and their path, in
consecutive sequences. Browser sessions an action ends (a sign-in replacing the browser's session, a
passkey's removal, a link) are named in that action's event, not in events of their own.

**First use of a key.** `authenticateApiKey` (`S/auth/api-keys.ts:194-226`) already writes
`last_used_at` when it is null or an hour old, in a statement of its own outside any transaction
(`S/auth/api-keys.ts:215-217`). When it is null, that update and the first-use event run together in
one transaction instead.

**The command line.** `agention passkey-link` opens the database itself (`S/cli.ts:385-428`) and
issues the link in a store transaction, so it records its event there, as the server would. Its
actor is the operating system user running the command; it has no request origin. The server's
dispatcher, which polls as well as waking on its own commits, delivers it.

**Request origin.** The server reads no forwarded header (`S/http/app.ts:127`;
`S/http/rates.ts:3-5`), so the address recorded is the connection's peer: behind `tailscale serve`
or a platform's router, the proxy's. A later `serve` option, off by default, may trust a forwarded
header only from a configured proxy's address (FRD R4); this effort does not build it. A request
answered in process (`app.request`, the test harness) has no peer address, and its `src_endpoint`
names it `unknown`.

### The table

`audit_events`, one row per event:

- `seq`: `INTEGER PRIMARY KEY AUTOINCREMENT`, so a sequence is never reused, even after pruning
  empties the table. One SQLite writer at a time means sequences commit in order with no gaps a
  reader can see.
- `uid`: a random UUID, the event's `metadata.uid`, unique. After a restore, new events reuse
  sequence numbers a destination has already seen; their uids are new, so deduplication by uid never
  drops them.
- `time`, `class_uid`, `action`, `outcome`, `credential_kind`, `credential_id`: copies of the
  event's fields for filtering, indexed for reading by P2's own migration: by credential, by action,
  and the failures, each ending in `seq`.
- `event`: the event's JSON text, exactly as built, never re-serialized.
- `open_until`: for a coalesced failure, the end of its minute; the dispatcher delivers no event
  until it has passed, so a count is final when it leaves.

Triggers, like the other append-only tables' (`messages_no_update` and `messages_no_delete` at
`S/database/migrations.ts:206-213`):

- no `UPDATE`, except raising an open coalesced failure's `count` and moving its `end_time` on,
  within its minute and before any sink has it;
- a `DELETE` only of the oldest row, and only of a row every sink's cursor has passed.

`audit_sinks`, one row per sink: its `name` and `delivered_seq`, its cursor. P2's migration adds its
state for `listAuditSinks` and Settings: when it last delivered, since when it has been failing, and
its last error's code, never a message, a response body or a credential, written by the dispatcher
alone. Until then the dispatcher keeps that state in memory for the stderr lines.

**Retention** (FRD R8): `--audit-retention-days`, 30 by default, 0 for forever; from P4, it may
instead be saved in Settings, the option still winning ([retention design](retention-lld.md)).
Pruning runs at start and with the upload sweep every 10 minutes (`apps/server/src/store/sweep.ts`),
in bounded batches, deleting events older than the period that every sink has delivered. While a
sink is failing, the table grows; its lag shows why.

**Backups and restore.** The table is in `agention.db`, so `agention backup` carries it and a
restore rolls it back, cursors included: sinks then receive again what they had after the backup's
cursor, which their uids deduplicate, and new events reuse the sequences that followed, under new
uids. A destination holding events past the restored sequence sees the numbers reused under new
uids, and knows the reuse for a rollback. The operator guide's "Backing up" says so.

### Events

Every event is an OCSF 1.9.0 object, built by one module from typed inputs only. No request body
reaches it; besides bounded, grammar-checked names and media types, the only text a client chooses
freely, the user agent, is cut to 256 characters. A success's path is the routed path, whose
parameters the operation's schemas accepted; a failure's is the matched route pattern
(`c.req.routePath`), never the raw path.

- `class_uid`, `category_uid`, `activity_id`, `type_uid`, `class_name`, `activity_name`;
- `time` (epoch milliseconds), `severity_id` (1 Informational, 2 Low for a failure), `status_id` (1
  Success, 2 Failure) and, on failure, `status_detail` (a fixed reason code);
- `metadata`: `version` "1.9.0", `product` (name `Agention`, vendor `Wayfarer Labs`, the server's
  version), `reporter` (the instance's id as `uid`, and the server's name once stored), `uid`,
  `sequence`, `log_name` "audit", and `event_code` the action's stable name in every class;
- on a coalesced failure, `count`, `start_time` and `end_time`;
- `actor`, and the class's own objects: for 6003 `api` and `resources`; for 3002 `user`, `session`,
  and `service`, the server's name and origin, which 3002 requires; for 3004 `entity`, as it stands
  after the action, with what it was in its `data` (`data.previous_name` for a rename) rather than
  the deprecated `entity_result`;
- `src_endpoint`, always present: `ip` when known, else `name` `unknown`, and `hostname` for the
  command line; `http_request` (`http_method`, `url.path`, `user_agent`) for a request;
- `unmapped.credential`: the credential in Agention's own terms, so one field answers "which
  credential" across all three classes.

**The instance.** Each database holds a random, non-secret uid, made once by P1's migration, which
every event carries in `metadata.reporter.uid`. Sequences are per database, so the instance id lets
a destination shared by several servers tell their events apart and find gaps in each server's
sequence.

**Classes, credentials, and actions.** Writes are API Activity 6003; sign-ins, sign-outs, link use,
and refused keys are Authentication 3002; API keys, passkeys, registrations, the operator a first
link creates, and passkey links are Entity Management 3004. Each credential's exact placement, every
action's class, activity, and what it names, and the map of every write to its event are in the
[LLD](audit-lld.md), checked against the class schemas without profiles: schema.ocsf.io's export
applies profiles by default, which makes `cloud` and `osint` required. Fields a class requires are
always present, so 6003's `src_endpoint` is sent even where the peer is unknown, as in an in-process
request. Resource identifiers are stable ids (`thread:<id>`, with `name` the thread's
`<agent>/<session>/<number>`, never its title), plus names the operator chose for groups, tags, keys
and passkeys.

Not recorded: reads, the audit log's included (FRD R14); transcriptions (no database write); the
idle-expiry extension of `GET /session`, hourly `last_used_at`, passkey counters and sessions'
`last_seen_at` (`S/store/presence.ts:22-26`), which agents' calls stamp, `GET`s included; the upload
sweep; credentials expiring; and `agention backup`, which opens the database read-only.

**Worked example.** API key 7, named `ci-deploy`, archives thread 118 (`claude/builder/42`) through
the operator API:

```json
{
  "class_uid": 6003,
  "category_uid": 6,
  "activity_id": 3,
  "type_uid": 600303,
  "class_name": "API Activity",
  "activity_name": "Update",
  "time": 1795564800123,
  "severity_id": 1,
  "status_id": 1,
  "metadata": {
    "version": "1.9.0",
    "product": { "name": "Agention", "vendor_name": "Wayfarer Labs", "version": "0.7.0" },
    "reporter": { "uid": "8d0f5a523c1e4b7a9e246f1b0c9d2a37", "name": "Work" },
    "uid": "3f2b8c1e-5d4a-4e8f-9a61-0c7d2e9b4f15",
    "sequence": 4211,
    "log_name": "audit",
    "event_code": "archiveThread"
  },
  "actor": {
    "user": { "uid": "person:1", "name": "operator", "type_id": 2 },
    "session": { "credential_uid": "api_key:7" }
  },
  "api": { "operation": "archiveThread", "service": { "name": "operator/v1" } },
  "src_endpoint": { "ip": "127.0.0.1" },
  "http_request": {
    "http_method": "POST",
    "url": { "path": "/api/operator/v1/s/claude/builder/threads/42/archive" },
    "user_agent": "tmux-agents/0.3"
  },
  "http_response": { "code": 200 },
  "resources": [{ "type": "thread", "uid": "thread:118", "name": "claude/builder/42" }],
  "unmapped": { "credential": { "kind": "api_key", "id": 7, "name": "ci-deploy" } }
}
```

The address is the loopback because the server sits behind `tailscale serve`. On a file sink this is
one line, without the indentation.

### Dispatcher and sinks

```ts
// A sink is named by its kind, which its cursor and stderr lines carry.
interface Sink {
  readonly kind: "stdout" | "file";
  // Delivers events in sequence order. Resolves once the destination took
  // the whole batch; throws when it did not, and the batch is sent again.
  deliver(batch: readonly AuditRecord[]): Promise<void>;
  close(): Promise<void>;
}
interface AuditRecord {
  seq: number;
  uid: string;
  time: number;
  json: string;
}
```

One loop per sink, in `agention serve` only:

```text
loop:
  batch <- events after the sink's cursor, at most 100 events or 1 MiB
  if empty: wait for a wake (a commit that recorded events) or 30 seconds
  deliver(batch)
  resolved: cursor <- the batch's last sequence, in a short transaction
  threw:    note the failure; wait 5 seconds, then send the batch again
```

P3 adds what the OTLP sink needs beside resolving and throwing: a failure that may pass carrying the
destination's `Retry-After`, waited out with a backoff that doubles from 1 second to 5 minutes,
jittered; and a pause, for a destination that refused the request for good, which ends that sink's
loop until the next start. The rest of this section describes the outcomes as P3 has them.

- **Never dropped, never resent against the protocol.** A failure that may pass is `retry`: for
  OTLP, a 408, 429, 502, 503, or 504, a timeout, or a network error; for stdout and a file, any
  failed write, which nothing forbids repeating and which a freed disk or a fixed permission ends. A
  destination that refuses a request for good is `paused`: for OTLP, every other 4xx or 5xx, which
  OTLP forbids retrying
  ([Retryable Response Codes](https://opentelemetry.io/docs/specs/otlp/#retryable-response-codes)),
  400 Bad Data by name ([Bad Data](https://opentelemetry.io/docs/specs/otlp/#bad-data)), and a
  redirect. OTLP leaves a 3xx to HTTP; the sink pauses on one because it follows no redirect, so
  sending the request again would only get the same redirect. Sorting an answer into retry, pause,
  halve, or narrow (below) is a pure function of the answer.
- **A paused sink** keeps its cursor and every event after it, so nothing is skipped (FRD R11)
  unless the operator chooses to (below), and retention keeps them (R8). It sends nothing more.
  `audit_sinks` records the pause as the sink's last error, of class `refused` with the answer's
  status, which the next start's first result overwrites as any result does; no column marks it. Its
  stderr line says it is paused and that the destination or the sink's options need correcting, and
  repeats every 15 minutes while it stays paused, with how far behind it is, since its backlog
  grows. A pause arrives with the OTLP sink in P3, which is when Settings and the sinks' state in
  `listAuditSinks` start showing one: a sink whose last error is `refused`, a class P3 adds, shows
  as paused, with its status and what to correct. Sinks change only on restart (Configuration), so
  the next start of `agention serve`, after the operator corrects the destination or the options,
  resumes it from its cursor. A start with neither corrected sends that batch once more and pauses
  again: one delivery per start, never a loop. A destination that refuses one event itself, too
  large alone or rejected for its content, would refuse it again; halving (below) narrows the
  refused batch to that event, and when the refused request held that event alone and its status was
  a 400, 413, or 422, `audit_sinks` also keeps the event's sequence and the stderr line names
  `agention audit skip-event` ([Forgetting a sink](#forgetting-a-sink)).
- **A refusal about the events, and partial success, are neither.** A 400, 413, or 422, which can be
  about the events' content or size, halves a batch of several events, a smaller request rather than
  the same one again, until a request is taken or holds a single event, so a refused batch narrows
  to the one event refused however many are behind it (the operator's ruling, 2026-12-12); a single
  event so refused pauses the sink. A 413's smaller size holds for the rest of the run; a 400's or
  422's only until the events the refused request held are delivered, so a stray refusal shrinks no
  later batch. A 401, 403, 404, or any other refusal, which no event can cure, pauses at once. An
  OTLP partial success is a success whose rejected records are final, per the protocol (R11): the
  sink advances past them, counts them, and logs the count.
- **Lag.** For each sink: events behind the head, the age of the oldest undelivered, and the last
  error, `refused` for a paused sink. `agention serve` writes a stderr line when a sink starts
  failing, every 15 minutes while it fails or stays paused, and when it recovers
  (`S/cli.ts:224-227`), naming the sink by its kind, never its URL. Settings show it from P2.
- **Wake.** `recordAudit` wakes the dispatcher with `queueMicrotask`, which runs once the store's
  synchronous transaction has ended; a wake after a rollback finds nothing new and is harmless. The
  30-second poll picks up what the command line wrote.
- **Start and stop.** A sink new to the database starts from the oldest retained event, so a new
  destination receives every event Agention still holds (R11). A sink no longer configured keeps its
  cursor, which holds back retention, and `agention serve` writes a stderr line at start and every
  15 minutes naming it and how far behind it is: one start without a sink's option, such as a
  missing platform variable, must not let retention prune what that sink never received.
  `agention audit forget-sink` removes the cursor. A sink's cursor is keyed by its kind, since each
  kind is configured at most once, so changing the OTLP URL or the file directory keeps the cursor:
  the new destination starts where the old one stopped. To give it every retained event instead,
  stop the server, run `forget-sink` for that kind, and start it, which gives the sink a new cursor
  at the oldest retained event. At shutdown each sink gets 5 seconds to finish its batch; whatever
  is undelivered waits in the table.
- **Backlog on disk.** Undelivered events stay in the database, so a sink that fails, is paused, or
  is no longer configured grows it by every event recorded meanwhile, on the same finite disk as the
  rest of the data, until it delivers or is forgotten. Its stderr lines say how far behind it is.

**stdout.** One JSON line per event. `agention serve` writes nothing else to standard output (its
own lines go to stderr). Node writes to a pipe asynchronously, so a batch is acknowledged only once
its write has drained, and backpressure holds the loop. Drained means handed to the local stream,
not collected: the event has left the box (FRD R9) only once the platform's log pipeline has carried
it off.

**file.** `--audit-dir DIR` writes `DIR/audit.jsonl`, rotated daily at UTC midnight, the rotated
file named for its UTC date, keeping the newest `--audit-keep-days` rotated files (30 by default;
from P4, every file by default, the [retention design](retention-lld.md)). The directory is created
0700, or refused if any other user has any access to it, and files are 0600, through
`packages/private-files` as the data directory is. `--audit-group NAME` is for a collector that runs
as its own user, as packaged Vector and Grafana Alloy do (LLD): the directory is 0750 and files
0640, in that group, which the server's user must belong to; other users still have no access. A
batch is written and `fsync`ed before it is acknowledged. The file is on the same box, so it is
evidence against the box (FRD R9) only once a collector has shipped it elsewhere.

**otlp** (P3). `--audit-otlp URL` POSTs OTLP/HTTP JSON to the full logs URL (a collector's
`/v1/logs`, Loki's `/otlp/v1/logs`). Resource attributes `service.name` `agention` and
`service.version`; one log record per event with `timeUnixNano`, `severityNumber` 9 (13 for a
failure), `eventName` `ocsf.<class>`, the event as a map `body`, and `ocsf.class_uid`,
`ocsf.activity_id` and `agention.audit.sequence` as attributes. Retries only on a 408, 429, 502,
503, or 504, a timeout, or a network error, honoring `Retry-After`. Headers, such as a vendor's API
key, come from `AGENTION_AUDIT_OTLP_HEADERS` in the `OTEL_EXPORTER_OTLP_HEADERS` format. The URL is
checked by the transcription provider's rule (`S/transcription/base-url.ts`): HTTPS anywhere but
link-local and metadata addresses, plain HTTP only on the operator's own network, and no user
information, query or fragment. It follows no redirect and times out after 10 seconds. The policy
above (backoff, `Retry-After`, the pause on a refusal for good, and halving) arrives with it; until
then the two local sinks retry at a short fixed interval and never pause.

### Configuration

```text
--audit-stdout
--audit-dir /var/lib/agention-audit  [--audit-group agention-audit]  [--audit-keep-days N]
--audit-otlp https://otel.lan:4318/v1/logs            (P3)
AGENTION_AUDIT_OTLP_HEADERS=api-key=...               (P3)
--audit-retention-days 365
```

Each kind is configured at most once, by options like every other `serve` setting
(`S/cli.ts:38-65`). Options take no secrets, and the URL rule keeps a credential out of the usual
places in a URL; a token embedded in a URL's path cannot be told apart, so no stderr line or
Settings page shows a sink's URL, only its kind. Sinks change only on restart. From P4, the
database's retention window may instead be saved in Settings, an option given to `serve` still
winning ([retention design](retention-lld.md)); the sinks, and the files' keep, stay options. The
usage text in `S/cli.ts` and the operator guide's options table (`docs/operator-guide.md:110-120`)
list the options.

### Forgetting a sink

`agention audit forget-sink --data DIR KIND` removes a sink's cursor, so retention no longer waits
for it, and records an event naming the sink and the sequence it had delivered. It opens the
database as `agention passkey-link` does, so it works whether or not the server runs; a sink still
configured gets a new cursor at the next start.

`agention audit skip-event --data DIR KIND`, from the operator's ruling of 2026-12-09, moves a sink
paused on one event its destination refuses itself past that event, and records an event naming the
sink and the event skipped, which the destination receives once the sink resumes. It opens the
database as `forget-sink` does and acts only on the event the pause kept; every other state, a
refusal of several events or any other status included, changes nothing. The sink stays paused until
the next start, which resumes it from the event after. [`audit-lld.md`](audit-lld.md) designs it.

### Viewer (P2)

[`audit-read-lld.md`](audit-read-lld.md) designs this phase.

FRD R13 and R14 name an operator API scope, and reading the log through the operator API with a key
holding `audit:read`. The general API replaced the operator API (actor API FRD ruling 5, ADR 0011),
keeping its operations, scopes and keys, so this design reads both requirements as the general API:
`audit:read` is a scope of the general API, and a program reads the log there with a key holding it.

- Two operations of the general API under a new scope, `audit:read`, which the general API serves to
  API keys and the web mount to the browser session by the same handler (ADR 0011):
  `listAuditEvents` (`GET /audit/events`), filtering by one credential, an action and an outcome,
  newest first and paged by sequence, each event with its filter columns and its OCSF object; and
  `listAuditSinks` (`GET /audit/sinks`), each sink's delivery state and lag, and each cursor no sink
  is configured for.
- Who may read is the authorization policy's (`S/policy.ts`): both take the `operator` entry, a
  person through a passkey or an API key (FRD R14), never an agent's session. A browser session
  holds every scope; `audit:read` becomes grantable to keys with the operations, and no key holds it
  unless the operator gives it.
- Settings, Audit log: the sinks' state, then the events, filtered from an event's row, each event's
  detail as its fields and its JSON.
- An API key's entry in Settings lists its recent events, through `listAuditEvents` filtered by the
  key.

## Which sink fits which setting

| Setting                               | Sink                          | Notes                                                                |
| ------------------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| Fly.io                                | stdout                        | Fly Log Shipper (Vector) forwards; watch it, it can stall silently   |
| Render                                | stdout                        | Render's log streams forward over syslog TLS or HTTPS                |
| Railway                               | stdout, or otlp               | No native drain; run a Vector forwarder, or send OTLP to a collector |
| Cloud Run                             | stdout                        | A JSON line becomes `jsonPayload` in Cloud Logging                   |
| Azure Container Apps                  | stdout                        | Lands in Log Analytics, from which Sentinel reads                    |
| Datadog, Elastic Cloud, Grafana Cloud | otlp, or file via an agent    | Directly, or through the vendor's agent or a collector               |
| Splunk, HEC-compatible SIEMs, Cribl   | file, via a forwarder         | Universal Forwarder, or a collector's HEC exporter                   |
| Homelab, systemd, Docker              | file, or stdout               | stdout lands in the journal or `docker logs`                         |
| Homelab with Wazuh                    | file                          | `localfile` with `log_format json`                                   |
| Homelab with Loki                     | otlp                          | Loki 3.x at `/otlp/v1/logs`; keep ids out of labels                  |
| Homelab with Graylog                  | file, or otlp to a collector  | Graylog takes OTLP over gRPC only; a collector forwards GELF         |
| Syslog receivers (rsyslog, syslog-ng) | file or otlp, via a collector | Vector, Fluent Bit or the OTel Collector forwards over syslog TLS    |

## Data model additions

| Where                       | Holds                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit_events` (new)        | seq, uid, time, class, action, outcome, credential kind and id, event, open_until; P2 adds indexes by credential, by action, and the failures |
| `audit_sinks` (new)         | name, delivered_seq; P2 adds last delivery, failing since, last error (class, code)                                                           |
| `browser_sessions.id` (new) | a random, non-secret id, unique; existing sessions given one by the migration                                                                 |
| `instance.uid` (new)        | the instance's random, non-secret id, made by the migration, never changed                                                                    |

One migration per phase that needs one, each with its frozen hash, rolling back as a whole.

## Security model additions

FRD R5 and R16 state the rules; the design adds:

- **Typed inputs only** reach the builder, and a test plants a marker in every secret and content
  field and finds it in no event, stderr line or `audit_sinks` row. Credentials are named by
  non-secret ids, never the cookie or its hash.
- **Bounded failures:** every failure event, before or after authentication, is recorded only within
  a rate budget it has already spent, and coalesced to one event per kind and key per minute; the
  user agent is cut to 256 characters, and a failure's path is the route's pattern, never the raw
  path, so the user agent is the only string a client chooses that reaches an event.
- **Addresses** are the peer's, unverified; behind a proxy, the proxy's (FRD R4).
- **Destinations hold activity metadata**, never content; the operator guide says their access
  controls then apply. Readers in Agention are the operator alone, through a passkey sign-in or a
  program with a key holding `audit:read`, as the authorization policy admits them; never an agent.
  A key holding `audit:read` reads every event, the history of what only a passkey sign-in may do
  included, as the operator ruled on 2026-12-01 (FRD rulings): credential names, addresses and user
  agents, the operator's sign-ins included, keys' names, scopes and expiries, devices, and which
  views notify, which SECURITY.md discloses where it describes the scope.
- **Review checklist:** a new check: every write records its event in its own transaction; nothing
  secret or content-bearing reaches the builder; sink credentials only from the environment.

## Testing

- **Coverage:** the in-process harness (`S/http/test-harness.ts`) drives every `POST` declaration on
  the web, operator and agent mounts, and every web-only route, fails on any without a driver, and
  finds exactly the events the LLD's map lists, with their credential, or none for the read marks.
- **Schema:** every action's event validates against the pinned OCSF 1.9.0 class schemas, kept as
  test fixtures, with `ajv`, already in the lockfile through the bridge, added to the server's
  development dependencies at its locked version.
- **Atomicity:** a write that fails after recording leaves neither change nor event; a failed audit
  insert fails the write.
- **Triggers:** they refuse an update other than an open failure's count, a delete that is not the
  oldest, and a delete a sink has not passed.
- **Secrets:** the marker test above, over every action, with markers in the session cookie and its
  hash, the CSRF token, an API key's secret, a passkey link token, passkey material, the instance's
  challenge key, an agent's `Authorization` token, the transcription key and audio, the OTLP
  headers, and message, answer, title and file content.
- **Beyond writes:** a key refused for scope and a revoked or expired key each record a failure
  naming the key, only within their budgets, with the caller's answer unchanged; an unknown key
  records nothing; a minute of failures of one kind is one event with their count, delivered only
  once its minute has ended; reading the log records nothing.
- **Restore:** events recorded after restoring a copy reuse its later sequences under new uids.
- **Forgetting a sink:** the cursor of a sink no longer configured survives a start and holds back
  retention; `forget-sink` removes it and records its event.
- **Dispatcher:** a fake sink's partial acknowledgments and failures; a restart resuming from the
  cursor; a stalled sink not delaying a write; with OTLP (P3), `Retry-After` and backoff on a fake
  clock, and a paused sink sending nothing more, keeping its cursor and events, and resuming from
  that cursor at the next start.
- **OTLP's answer sort** (P3): the pure function, as a table of cases: a 408, 429, 502, 503, or 504,
  a timeout, and a network error retry; a 401, 403, 404, 500, or 3xx pauses; a 413 halves the batch
  and a 400 or 422 narrows it, and each pauses for a single event.
- **Sinks:** stdout backpressure with a slow stream; file rotation, permissions, the group option
  and `--audit-keep-days`; OTLP (P3) against a local receiver: shape, a pausing answer sending one
  request and then nothing more, partial success, halving to the event refused, before and after a
  restart, a 413's smaller size kept and a stray 400's not, a redirect not followed, refused URLs.
- **Configuration:** the options refused when malformed, such as a group the server's user is not
  in.
- **Live:** the operator's instance with a local Vector or OpenTelemetry Collector, per
  `docs/live-testing.md`.

## Decision record

1. **OCSF 1.9.0 JSON** (FRD R6, the operator's choice). The only open security taxonomy most SIEMs
   read or translate. Pinned 1.9.0, confirmed over 1.10.0 (2026-11-20) for consumers' lag (LLD);
   only long-lived classes and attributes. _Alternatives:_ **a flat object of Agention's own**,
   about half the size, with no class or activity to choose per action, read as plain JSON by every
   tool, which is how all but Splunk, Datadog, Google SecOps and Security Lake read OCSF too;
   **ECS**, native to Elastic only; **CEF or LEEF**, flat key-value with fragile escaping that
   cannot carry nested actors and resources.
2. **Classes 3002, 6003 and 3004.** _Alternative:_ User Management 3007 (Add and Remove Programmatic
   Credentials) for API keys and passkeys, the class that superseded Account Change; 3004 is older
   and more generic, so older parsers know it, and registrations fit it too.
3. **The table is the system of record and the outbox**, written in the change's transaction.
   _Alternatives:_ log lines only, which lose events in any outage and cannot back a viewer; an
   in-memory queue, unbounded or lossy; a second database file, which breaks the one transaction.
4. **No hash chain; off-box delivery is the evidence** (FRD R9). Whoever can write the database can
   recompute a chain, so it catches only accidents and naive edits, never removal of the oldest
   events; a delivered copy holds against the box. _Alternatives:_ a SHA-256 chain over the stored
   bytes with a verify command; that chain with signed checkpoints sent to the sinks, whose key
   lives on the box they guard against.
5. **Sink interface, cursors in the database, at least once.** _Alternatives:_ Vault's
   refuse-if-no-device, which would let a sink block the operator; Kubernetes' bounded batch buffer,
   which drops.
6. **stdout and files; OTLP/HTTP later** (FRD R10, the operator's choice). _Alternatives:_ no
   network sink, a collector tailing the files; OTLP and an HTTP sink with a Splunk HEC mode.
   _Deferred either way:_ syslog over TLS, GELF, Loki push and cloud APIs, which a collector
   reaches; each direct integration is auth code, tests and a secret. OTLP is written as JSON by our
   own code, since the JavaScript logs SDK is not stable.
7. **`serve` options, one per kind; credentials from the environment** (FRD R12). _Alternatives:_ a
   repeatable sink spec with names, for several sinks of one kind, which no setting needs; a
   configuration file, the server's first.
8. **Metadata only; titles and file names out** (FRD R5).
9. **Retention by age, after every sink has delivered** (FRD R8; 30 days by default, the operator's
   choice, and with no sink never before a warning has shown for 5 days). _Alternative:_ prune
   regardless, recording a gap event.
10. **The viewer before network shipping** (FRD R13): it answers which credential did what, the
    question the log exists for.
11. **A random uid per event; order by sequence.** Deduplication survives a restore, and reused
    sequences under new uids mark it. _Alternative:_ a start event naming the latest sequence, which
    adds a class and says nothing the reuse does not.
12. **The peer address, no forwarded headers**, as the rate budgets already decided (FRD R4); a
    `serve` option trusting a configured proxy is a later change of its own.
13. **A non-secret browser session id**, added by migration, since the hash is all a session has.
14. **Passkeys as Entity Management 3004**, like API keys, so a SIEM's credential-change rules catch
    them. _Alternative:_ API Activity 6003, as ordinary writes.
15. **Security failures after authentication** (FRD R1, the operator's choice), bounded by the
    existing budgets and coalesced.
16. **Failures coalesced per kind and key per minute**, because the rate budgets bound CPU, not
    storage. _Alternative:_ a fixed daily cap, which hides an attack's later failures entirely.
17. **Reads, the log's own included, not recorded** (FRD R14), keeping every read free of writes.
    _Alternative:_ recording reads of the log, as OWASP advises, with review check A18 gaining one
    exception.
18. **Read marks not recorded** (FRD R1): the most frequent writes, saying nothing about what a
    credential did to the work.
19. **Sinks no longer configured keep their cursors until `forget-sink`**, so one start without a
    sink's option cannot prune what it never received. _Alternative:_ a grace period, which still
    prunes after a long enough mistake.
20. **A refusal for good pauses the sink until the next start** (FRD R11), keeping its events and
    cursor. The one exception is the operator's explicit choice: `agention audit skip-event` moves a
    sink past a single event its destination refuses itself (the operator's ruling, 2026-12-09),
    recording the skip. _Alternatives:_ retrying it at the longest backoff, which OTLP forbids;
    skipping a rejected batch or event automatically, which loses events R11 promises without anyone
    choosing to; a pause that survives restarts until the sink's options change, which needs a
    stored fingerprint of a URL and headers that can carry secrets, to spare one rejected request
    per start; a pause stored in `audit_sinks` until the operator clears it with
    `agention audit resume-sink KIND`, modeled on `forget-sink`, which needs no fingerprint and
    sends nothing while nothing is corrected, but costs a column, a command, and its event, and
    makes every fix two steps: a correction restarted without the command leaves the sink paused and
    its backlog growing, while a pause that ends at the next start ends with the restart every
    correction needs anyway.
21. **Reading the log is two general API operations under `audit:read`, admitted by the policy's
    `operator` entry** (FRD R13 and R14, read through ADR 0011, which replaced the operator API and
    its scopes on mounts with one general API and an authorization policy). _Alternatives:_ the
    `browser` entry of the Settings reads, which refuses every key against R14; one operation
    answering the sinks' state with every page of events ([`audit-read-lld.md`](audit-read-lld.md)
    decision Q2).
22. **The database's retention window comes from a `serve` option, else Settings, else the default**
    (P4, the operator's rulings of 2026-12-09 and FRD R8 as amended on 2026-12-14), behind a fresh
    sign-in, 30 days by default; a shorter window while no configured sink holds what it removes is
    saved only once the operator confirms it, the server refusing the save without that confirmation
    and naming how many events it would remove, and nothing no sink holds is removed before the
    warning has shown for 5 days; the files' keep stays an option alone, keeping every file by
    default; and the warning is dismissed per browser. _Alternatives:_ options only, as before P4;
    refusing any shortening with no sink, which the operator declined for the confirmation (ask 29);
    the files' keep in Settings too, which could only ever lengthen a default that already keeps
    everything, since a sink added later never holds what the database pruned before it; Settings
    setting the sinks, which moves a credential into the database against R16 and which the operator
    declined (ask 30) ([`retention-lld.md`](retention-lld.md)).

## Delivery

One pull request per phase, each merged and released before the next starts; each is usable alone:

1. **P1:** the table, events for every write and the security failures, stdout and file sinks with
   their options, retention, `forget-sink`, and each sink's state and stderr lines.
2. **P2:** reading the log: Settings, an API key's recent activity, and the general API's operations
   under `audit:read`.
3. **P3:** the OTLP sink, with backoff, `Retry-After`, and the pause.
4. **P4:** retention under Settings (operator ruling, 2026-12-09): the database's window edited in
   Settings behind a fresh sign-in, a `serve` option still winning; the files keeping everything by
   default; each sink's setup shown with the options that set it up; and a one-time warning, before
   the database removes an event no sink received, that points to setting one up. The
   [retention design](retention-lld.md) carries it.

Each carries its collateral; see the [plan](plan.md).
