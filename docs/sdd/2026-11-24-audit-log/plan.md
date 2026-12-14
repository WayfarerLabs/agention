# Audit log: Plan

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); research:
  [prior art](prior-art-research.md)
- The operator accepted the FRD on 2026-11-25; building starts with P1.
- Vehicle: one pull request per phase, each merged and released before the next starts, not stacked;
  each phase is usable alone. The development contract lists no `sdd:` label, so the pull requests
  cite this directory by path instead.
- Not in these phases: the forwarded-address option FRD R4 mentions, a later change of its own.

## Design

- [x] Requirements, prior-art research, HLA and plan drafted, with the operator's direction quoted
      and four open choices (#123).
- [x] Requirements, HLA and plan reviewed (project review and complexity pass), findings disposed
      (#123).
- [x] The operator accepts the FRD; rulings recorded verbatim in it, and the HLA and plan updated
      for any choice answered otherwise (#123).
- [x] On acceptance, the development contract names this effort as active alongside pull request and
      branch links (#123).

## P1: the log, stdout and files

Design:

- [x] [`audit-lld.md`](audit-lld.md): each action's event with its exact OCSF 1.9.0 attributes,
      checked against the class schemas without profiles (including where the credential sits in
      `actor.session`, the unknown user of a failed sign-in, and required objects such as 6003's
      `src_endpoint` when the peer is unknown); the fixed `status_detail` codes; coalescing; the
      table, its indexes and triggers; how the store records inside its transactions; the options;
      whether packaged Vector and Grafana Alloy run as their own users. (#187)
- [x] The OCSF version: the lead confirmed 1.9.0 on 2026-11-26, before 1.10.0 was eligible under the
      seven-day hold-back (2026-11-27), on consumers' lag, since 1.10.0 changes nothing P1 uses;
      recorded in the LLD, to move when a later phase needs a 1.10.0 attribute. (#187)

Server:

- [x] Migration: `audit_events` (`seq` `AUTOINCREMENT`, `uid` unique, the filter columns, `event`,
      `open_until`), its triggers (no update but an open failure's count; delete only the oldest
      row, and only once every sink has passed it), the open-failure index, `audit_sinks` (each
      sink's cursor alone), `instance.uid`, and `browser_sessions.id` with existing sessions given
      one; its frozen hash. (#187)
- [x] `Credential` carries a browser session's id and passkey id; `Identity` carries the request's
      origin (peer address, user agent cut to 256 characters), set where each mount authenticates;
      the writes with no identity take an origin of their own. (#187)
- [x] The event builder: typed inputs only, a random uid, the sequence, the instance id; the OCSF
      class schemas kept as test fixtures and `ajv` added to the server's development dependencies
      at its locked version. (#187)
- [x] `recordAudit` in every mutating store function, in its transaction, waking the dispatcher with
      `queueMicrotask`; the web-only routes record theirs. (#187)
- [x] Sign-in, sign-out and passkey link use; failures recorded in their own transaction once they
      have spent their rate budget, coalesced per kind per minute with a count. (#187)
- [x] API keys: create, revoke, revocation by a passkey link (in its transaction), and first use,
      recorded in one transaction with the `last_used_at` update `authenticateApiKey` makes. (#187)
- [x] Registrations: submit, approve, reject and revoke. (#187)
- [x] Passkeys added, renamed and removed, and replaced by a passkey link, as Entity Management 3004
      like API keys; voice settings set and cleared, never with the key. (#187)
- [x] Failures after authentication (FRD R1): a live key refused for scope, and a revoked or expired
      key found by its hash, each recorded once its budget is spent and coalesced per key and code,
      with the caller's answer unchanged; the same two refused inside the store
      (`approveRegistration`'s group or tags, a key revoked or expired mid-request), recorded once
      the transaction has rolled back; an unknown key records nothing. (#187)
- [x] `agention passkey-link` records the link it issues in the same transaction. (#187)
- [x] The dispatcher: a loop per sink from its cursor, woken after a transaction that recorded
      events and by a 30-second poll; an open coalesced failure held until its minute ends; a new
      sink from the oldest retained event; a short fixed retry; 5 seconds at shutdown. (#187)
- [x] Each sink's cursor in `audit_sinks` and its state in the dispatcher's memory, and stderr lines
      when a sink starts failing, every 15 minutes while it fails, and when it recovers, naming the
      sink by kind; the cursor of a sink no longer configured kept, and named on stderr at start and
      every 15 minutes. (#187)
- [x] `agention audit forget-sink --data DIR KIND`: removes a cursor and records its event. (#187)
- [x] The stdout sink (`--audit-stdout`), acknowledging once a write has drained. (#187)
- [x] The file sink (`--audit-dir`): `audit.jsonl` rotated daily, `--audit-keep-days` (30), the
      directory 0700 and files 0600 through `packages/private-files`, or 0750 and 0640 with
      `--audit-group` (the package learning a group-readable mode), `fsync` before acknowledging.
      (#187)
- [x] `--audit-retention-days` (365, 0 for forever); pruning at start and with the upload sweep, in
      bounded batches; the usage text in `apps/server/src/cli.ts`. (#187)

Tests:

- [x] Coverage: every declared `POST` on the web, operator and agent mounts, and every web-only
      route, produces exactly its one primary event with the right credential, or none when
      declared. (#187)
- [x] Every action's event validates against the pinned class schemas. (#187)
- [x] Failures before and after authentication recorded only within their budgets, a minute of them
      one event with its count, and an unknown key never. (#187)
- [x] Atomicity: a failed write leaves no event; a failed audit insert fails the write. (#187)
- [x] Triggers: they refuse an update other than an open count (its `count` and `end_time` kept
      integers), a delete out of order, and a delete a sink has not passed. (#187)
- [x] A marker planted in every secret and content field (session cookie and its hash, CSRF token,
      key secret, link token, passkey material, the instance's challenge key, an agent's
      `Authorization` token, the transcription key and audio, message and answer text, title, file
      name and bytes) appears in no event, stderr line or `audit_sinks` row. (#187)
- [x] Dispatcher and sinks: resume from the cursor after a restart; the cursor of a sink no longer
      configured kept and `forget-sink` removing it; stdout under backpressure; file rotation,
      permissions, the group option and keep; options refused when malformed. (#187)

Collateral:

- [x] A new ADR: the audit log, OCSF 1.9.0, the table as system of record and outbox, off-box
      delivery as the tamper evidence and its limit, pluggable sinks, and what it records and never
      records. It reconciles two existing statements of ADR 0001: pruning the log is the first
      deletion of append-only history ("history is retained"), and delivering to sinks is the
      server's first outbound channel of its own ("No push"), each scoped to the audit log. (#187)
- [x] SECURITY.md: what is recorded and never recorded, credentials by non-secret ids, the files'
      modes and the group option, addresses behind a proxy, the delivered copy as the evidence and
      what it does not cover, reads of the log not recorded, and that a restore rolls the log back.
      (#187)
- [x] Operator guide: an "Audit log" section (what is recorded, the format, stdout and files,
      retention, which sink fits which setting), the options table, the `agention audit forget-sink`
      command under "Commands", and "Backing up" on restoring the log. (#187)
- [x] Architecture document: recording, the table, the dispatcher and sinks. (#187)
- [x] Review checklist: the audit check (each write records its event in its own transaction;
      nothing secret or content-bearing reaches the builder). (#187)
- [x] Live testing guide: checking delivery to stdout and a file on a live instance. (#187)

**Done when:** the coverage test lists every write; on a live instance, an API key's writes appear
in an audit file, read by a local collector tailing it, and on standard output, with the key's id
and name; gates and CI pass, and P1 ships in a release.

## P2: reading the log in Agention

Design:

- [x] [`audit-read-lld.md`](audit-read-lld.md), on the general API (ADR 0011): the two operations,
      their policy entry and scope, the filters and their indexes, the sinks' state, the web UI, and
      the version; reviewed, and its decisions Q1 to Q7 ruled by the lead on 2026-12-01, each as
      recommended.

Server:

- [x] `audit:read` in `packages/api/src/scopes.ts`, with its grant, including nothing, and the two
      operations' schemas in `packages/api`. Done when the API key scheme lists it and
      `grantableScopes` answers it beside today's seven.
- [x] `listAuditEvents` (`GET /audit/events`) and `listAuditSinks` (`GET /audit/sinks`) in the
      general list under `audit:read`, each with the policy entry `operator` in
      `apps/server/src/policy.ts`, and their store reads confirming the scope inside their
      transactions and writing nothing. Done when a key holding `audit:read` reads both through the
      general API, the browser session through the web mount, a key without it is refused as
      `not_found` and recorded as a scope refusal, and an agent's signed request is refused as
      `not_found`, recording nothing.
- [x] `listAuditEvents`: one credential, an action and an outcome as filters, each statement naming
      its index, newest first, paged by `before` and `limit`, each event with its filter columns,
      `open`, and its OCSF object. Done when every filter and combination pages to the same events
      as one read of the whole, and each statement's plan on a 300,000-event log is recorded in the
      LLD.
- [x] P2's migration: the indexes by credential, by action, and the failures, each ending in `seq`,
      and `audit_sinks`' `delivered_at`, `failing_since` and `error_code` with its check; its frozen
      hash. Done when the migration tests pass and its check refuses a message for a code.
- [x] The dispatcher storing each sink's state (last delivery with the cursor, failing since, the
      last error's code only), and `listAuditSinks` answering it with exact lag, from
      `Services.auditSinks`, which `agention serve` sets. Done when the state is right across
      failure, recovery, a restart and a forgotten cursor, and a marker in a sink's error message
      reaches no `audit_sinks` column.
- [x] The general API's version: P2 joins version 10 if it merges before a release serves 10, or
      else is version 11 with `oldest` 10, under CONTRIBUTING "The general API". Done when the pull
      request states which, read from the releases at merge. v0.9.0 and v0.9.1 serve 10, so P2 joins
      version 11, which #254 began, with `oldest` 10. (#245)

Web UI:

- [x] Settings, Audit log (`/settings/audit-log`, under Access): each sink's state, the events
      newest first with their detail and JSON, and filters set from an event's row (its credential,
      its action) and Failures only, carried in the address. Done when its unit and browser tests
      pass, at a phone's width too.
- [x] An API key's entry in Settings: Recent activity, the key's ten newest events once opened, and
      a link to the log filtered by the key. Done when a browser test finds a key's writes there.

Collateral:

- [x] The regenerated `docs/api/openapi.json`; the general API's guide (`docs/operator-api.md`) on
      reading the log; the operator guide's "API keys" and "Audit log"; `docs/web-ui.md` "Settings";
      `docs/architecture.md` "Audit tables", "Audit log" and its scope table; `SECURITY.md` "Audit
      log" and "API keys", saying what a key holding `audit:read` reads; review check A20;
      `docs/live-testing.md`. Done when each states P2's behavior and nothing points into this
      directory.

**Done when:** the operator filters the log by an API key in Settings and sees its writes; a program
with a key holding `audit:read` reads them through the general API while a key without it and an
agent's signed request are refused; gates and CI pass, and P2 ships in a release.

## P3: shipping over OTLP

- [x] `Delivery` as accepted, retry, or paused; backoff from 1 second to 5 minutes, jittered, for a
      retry; `Retry-After` honored; a paused sink sending nothing more, keeping its cursor and
      events, recorded as its last error in `audit_sinks`, of class `refused` with the status, and
      on stderr every 15 minutes with what to correct, and resumed by the next start, whose first
      result overwrites that error; a 413 halving the batch, and pausing for a single event. (#318)
- [x] Settings and the sinks' state in `listAuditSinks` showing a sink whose last error is `refused`
      as paused, with its status and what to correct; `otlp` among its kinds and `refused` among its
      last error classes, a change to the general API's contract under its version rule, and the
      regenerated `docs/api/openapi.json`. (#318)
- [x] The OTLP sink (`--audit-otlp`): OTLP/HTTP JSON, the event as a map body with promoted
      attributes, headers from `AGENTION_AUDIT_OTLP_HEADERS`, retries on a 408, 429, 502, 503, or
      504, a timeout, or a network error only, a 413 halving a batch of several events, every other
      4xx or 5xx (a 413 for a single event included) and a redirect pausing, a partial success final
      and counted; the transcription provider's URL rule, no redirect followed, a 10-second timeout.
      (#318)
- [x] Tests: the answer sort as a pure function over a table (408, 429, 502, 503, 504, a timeout,
      and a network error retry; 400, 401, 500, and 3xx pause; 413 halves, and pauses for a single
      event); against a local receiver, shape and headers, a pausing answer sending one request and
      then nothing more, partial success, 413 halving, no redirect followed, refused URLs, and the
      headers in no event, stderr line, or `audit_sinks` error. (#318)
- [x] Collateral: the operator guide's OTLP sink, saying plainly that any OTLP 4xx or 5xx other than
      408, 429, 502, 503, and 504, a plain 500 included, pauses the export until the next start,
      except that a 413 first halves a batch of several events and pauses only for a single one, and
      its collector recipes for syslog, GELF, and Loki; SECURITY.md's outbound rules; the
      architecture document; the development contract's optional integrations (a log collector or
      SIEM the operator runs); the live testing guide's collector check. (#318)
- [ ] Settings' audit log as a table, and as a convenience over the database's recent events
      (operator rulings, 2026-12-09): a row to each event, its action the row's header and
      disclosure button, its opened row spanning the columns, the Credential column giving way below
      a 30rem container; Recent activity as the same table without it; a record note first, saying
      the page shows only the recent events the database keeps and naming the configured sinks'
      copies to consult for anything older and for evidence, each holding only what its destination
      accepted and still keeps, or that none does. Done when it merges, as its own pull request
      stacked on #318. (#328)
- [ ] `agention audit skip-event --data DIR KIND` (operator ruling, 2026-12-09): a sink paused by a
      refusal of a single event moved past that one event, which the pause keeps in
      `audit_sinks.refused_seq` (a migration of its own), in one transaction with the `skipEvent`
      event naming the sink and the event; every other state (not paused or no cursor, a refusal
      naming no single event, the event already skipped) refused, changing nothing, and a busy
      database or an impossible state said on one line; the pause's stderr line naming the command
      only for a single event refused, refined by the lead on 2026-12-09 to a refusal that can be
      about the event's content or size (a `400`, `413`, or `422`), the ruling's own case (FRD, "a
      413 even alone" or "the vendor rejects its content (a 400)"); a `400` or `422` of several
      events halving the batch as a `413` does, so a refused batch narrows to the event refused
      (operator ruling, 2026-12-12). Tests: the cursor moved past exactly one event, the skip
      recorded, each refusal, the hint only for a single event's refusal about the event, a `400`
      and a `422` of several events narrowed to the event refused and skipped, a restart before the
      skip narrowing back to the same event, which the skip still reaches, a stray `400` leaving
      later batches at full size while a `413` keeps its smaller size, and a `401`, `403`, or `404`
      never halving nor naming an event. Collateral: the operator guide's OTLP section and commands,
      `--help`, the architecture document, SECURITY.md, the live testing guide, and review check
      A20. Done when it merges, stacked on #328.

**Done when:** on a live instance, an API key's writes reach a local OpenTelemetry Collector; with
the collector stopped, the lag appears on stderr, and once it restarts every event arrives, none
lost; gates and CI pass, and P3 ships in a release.

## Closeout

- [ ] Permanent docs carry everything the codebase relies on; nothing points into this directory.
- [ ] `locked.md` records what shipped.
