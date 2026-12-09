# Audit log: P2 Low-Level Design, reading the log

- Status: Reviewed by the effort lead, who ruled on its [decisions](#decisions) on 2026-12-01, each
  as recommended. [As built](#as-built) records what building settled and the plans measured.
- Date: 2026-11-30
- Requirements: [FRD](frd.md) R11, R13, R14 and R16; architecture: [HLA](hla.md) "Viewer (P2)" and
  "The table"; plan item: P2 in [the plan](plan.md). Built on the P1 design,
  [`audit-lld.md`](audit-lld.md), and on the general API: ADR 0011
  (`docs/adrs/0011-actors-and-the-general-api.md`) and the actor API's designs
  (`docs/sdd/2026-11-29-actor-api/`, chiefly `web-features-lld.md`).
- Base: `main` at e058ea97, which holds the actor API's four deliveries. `S/` is `apps/server/src/`,
  `A/` is `packages/api/src/` and `W/` is `apps/web/src/`; every `file:line` is at that commit.

P2 lets the operator read the audit log in Agention: in Settings, on an API key's own entry, and
from a program through the general API. The FRD states this phase in terms of the operator API, its
scopes and its mounts, which ADR 0011 retired: there is now one general API at `/api/`, which the
web mount attaches with the browser session, and who may call an operation is the authorization
policy's (`S/policy.ts`), never the mount's or the declaration's. So reading the log is two general
operations under a new scope, `audit:read`, each with a policy entry that admits the operator
through a passkey or an API key and never an agent's session, which is FRD R14 in the policy's
terms. Code and permanent docs written from this design state behavior in their own words, without
requirement numbers or pointers here.

## Where the code goes

| Where                                         | Holds                                                                                          |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `A/scopes.ts`                                 | `audit:read`, its grant, and that it includes nothing                                          |
| `A/audit.ts` (new)                            | the query and answer schemas of the two operations                                             |
| `S/audit/read.ts` (new)                       | the store reads, `listAuditEvents` and `listAuditSinks`                                        |
| `S/audit/cursors.ts`, `S/audit/dispatcher.ts` | each sink's state written to `audit_sinks` beside its cursor                                   |
| `S/http/audit-operations.ts` (new)            | the two operations, `auditOperations`, which the general list holds after `settingsOperations` |
| `S/http/operations.ts`, `S/http/app.ts`       | `Services.auditSinks`, the sink kinds this server delivers to                                  |
| `S/cli.ts`                                    | `agention serve` giving `createApp` the kinds of the sinks it opened                           |
| `S/policy.ts`                                 | the two entries in the general group                                                           |
| `S/database/migrations.ts`                    | P2's migration: the three read indexes and the sinks' state columns                            |
| `S/http/openapi.ts`, `docs/api/openapi.json`  | the two operations and `audit:read` in the API key scheme                                      |
| `W/views/settings/`                           | the Audit log section, and an API key's recent activity                                        |

## The operations

| Operation         | Method and path     | Scope        | Policy entry | Answers                                    |
| ----------------- | ------------------- | ------------ | ------------ | ------------------------------------------ |
| `listAuditEvents` | `GET /audit/events` | `audit:read` | `operator`   | a page of events, newest first, filtered   |
| `listAuditSinks`  | `GET /audit/sinks`  | `audit:read` | `operator`   | each sink's delivery state and each cursor |

Both are declared once in `S/http/audit-operations.ts`, as `settingsOperations` are
(`S/http/settings-operations.ts:39`), and spread into the general list after them
(`S/http/general-operations.ts:619`), so the general API serves them to API keys and the web mount
serves them to the browser session by the same handler (review check A18). Both are `GET`s with no
body whose store work writes nothing.

### Who may read the log

`operator` is a person through a passkey or an API key (`S/policy.ts:49`). It is the entry
`countAttention` has (`S/policy.ts:82`), and deliberately not `browser`, the entry of the Settings
reads delivery 3 kept to a passkey sign-in (`listApiKeys`, `listPasskeys`, `readSettings` and
`readNotifications`, `S/policy.ts:130-143`): FRD R14 lets a program read the log with a key holding
`audit:read`, so the policy admits keys, and only a key holding the scope reaches it
([decision Q1](#q1-the-policy-entry)).

- **The operator in the web UI** reads it through a passkey sign-in of any age, since reading
  changes nothing; the browser session holds every scope, `audit:read` included.
- **A program** reads it with a key holding `audit:read`. Since `grantableScopes` makes a scope
  grantable once an operation the policy lets a key call requires it (`S/policy.ts:202-216`,
  `S/http/general-operations.ts:623`), `audit:read` joins the key form's scopes with no other
  change, and no key holds it unless the operator gives it. It reads every event, the history of
  what only a passkey sign-in may do included (keys' names, scopes and expiries, passkeys' names,
  which voice settings changed, devices' ids and labels, which views notify), which the operator
  ruled on 2026-12-01 (FRD rulings). So each statement that no key sees these now excepts a key
  holding `audit:read`, and SECURITY.md and the operator guide disclose all of it.
- **An agent's session** never reads it: `operator` names no session, so a signed request is refused
  as `not_found` before its input is read (`S/policy.ts:230-238`), and that refusal records nothing,
  since only a key's refusal names a credential (`S/identity.ts:301-307`).
- **A key without `audit:read`** is refused as `not_found` by the mount's scope check, and recorded
  as P1 records every scope refusal: an `authorizeScope` failure naming the key, within its budget
  and coalesced (`audit-lld.md` "Failures after authentication").

Each store read confirms `audit:read` inside its transaction with `authorizeScope`
(`S/identity.ts:273`), as `listApiKeys` confirms `keys:read` (`S/auth/api-keys.ts:113-129`) and the
test over every operation holds. There is no `ownPerson` filter: the log is the instance's, with one
operator, and a person reads all of it.

### The scope

`audit:read`, appended to `scope` (`A/scopes.ts:7-24`), with its grant in `scopeGrants`
(`A/scopes.ts:33-63`): "Read the audit log, which records every write but the operator's drafts,
every sign-in, and every credential change with the credential that made it and the address it came
from, and each sink's delivery." It includes nothing (`A/scopes.ts:69-86`). There is no write scope:
no operation writes the log, and sinks are configured only where the server starts (FRD R16).

## Reading events: `listAuditEvents`

### The query

| Field             | Type                                                          | Meaning                                                     |
| ----------------- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| `credential_kind` | `browser_session`, `api_key`, `registration`, `cli` or `none` | only events by credentials of this kind                     |
| `credential_id`   | the credential's id, 1 to 64 characters                       | with a kind that has ids, only this one credential          |
| `action`          | an action's name, 1 to 64 characters of `[A-Za-z]`            | only events of this action                                  |
| `outcome`         | `success` or `failure`                                        | only events of this outcome                                 |
| `before`          | a sequence, at least 1                                        | only events before it in the log's order, for the next page |
| `limit`           | 1 to 100, 50 when left out                                    | the most events answered                                    |

`before` and `limit` are the session log's paging (`A/sessions.ts:170-173`, `A/bounds.ts:25`):
newest first, the next page asked with `before` set to the last event's sequence, and a page shorter
than `limit` the last. `credential_id` is required with `browser_session`, `api_key` and
`registration`, and refused as `invalid_input` with `cli` and `none`, which name no credential
(`audit_events.credential_id`, `S/database/migrations.ts:700-701`), and without a kind. So every
credential filter is one credential, never a whole kind
([decision Q3](#q3-filters-and-their-indexes)). `action` is a name, not an enumeration, so a new
action is no change to the contract. There is no time filter
([decision Q3](#q3-filters-and-their-indexes)).

### The answer

```ts
{
  events: {
    seq: number;            // its place in the log's one order
    time: string;           // RFC 3339, as every time the API answers
    action: string;         // its metadata.event_code
    outcome: "success" | "failure";
    credential: { kind: CredentialKind; id?: string };
    open: boolean;          // a coalesced failure still counting, which no sink has yet
    event: object;          // the OCSF 1.9.0 object, as delivered
  }[];
}
```

The fields beside `event` are the row's filter columns (`S/database/migrations.ts:692-705`), so a
client lists and filters without reading OCSF; `event` is the stored JSON parsed, the same object a
sink delivers, which the OpenAPI document describes as an object whose layout is OCSF 1.9.0's
classes 3002, 3004 and 6003 ([decision Q5](#q5-the-event-as-an-object)). An open coalesced failure
is answered with its count so far and `open` true; once its minute has ended its count is final, as
delivered.

### How the store reads it

One statement per filter that leads, each naming its index with `INDEXED BY`, as delivery's query
names `audit_events_open` (`S/audit/cursors.ts:59-65`), so the plan never falls back to walking the
primary key past rows that do not match, and a missing index fails the statement rather than slowing
it:

| Leading filter                | Index                      | Other filters             |
| ----------------------------- | -------------------------- | ------------------------- |
| a credential                  | `audit_events_credentials` | action and outcome, tests |
| an action, with no credential | `audit_events_actions`     | outcome, a test           |
| failures, with neither        | `audit_events_failures`    | none                      |
| none, or successes alone      | the primary key            | outcome, a test           |

Each reads `WHERE <filters> AND seq < :before ORDER BY seq DESC LIMIT :limit`, in a transaction,
writing nothing. A leading filter's index ends in `seq`, so a page is a range read in order. A
second filter is tested on the leading index's rows, so its cost is bounded by the events of that
credential or action, not the log; successes are most of the log, so the primary key serves them.
Building measures each form on a log of 300,000 events, as P1 measured delivery's (`audit-lld.md`
"Reading for delivery"), and records the plans.

## Reading the sinks: `listAuditSinks`

```ts
{
  sinks: {
    kind: "stdout" | "file" | "otlp"; // otlp in version 12, left out before it
    configured: boolean;         // this server delivers to it
    delivered_seq?: number;      // its cursor, absent once forgotten
    behind?: number;             // events after its cursor, absent with no cursor
    oldest_undelivered?: string; // when the first of them was recorded
    delivered_at?: string;       // when it last delivered
    failing_since?: string;      // since when it has been failing
    error_class?: "retryable" | "refused"; // the last failure's class, while it fails; version 12
    error_code?: string;         // the last failure's error code, while it fails
    error_status?: number;       // the HTTP status it answered, while it fails; version 12
  }[];
}
```

A sink is listed when this server delivers to it or the database holds its cursor, so the answer
shows both cases the stderr lines name: a cursor no sink is configured for, which holds back
retention until `agention audit forget-sink` removes it, as `configured` false; and a configured
sink whose cursor was forgotten while the server ran, which the dispatcher stopped until the next
start, as `configured` true with no `delivered_seq`. No sink configured and no cursor answers an
empty list; Settings' record note then says no sink delivers the log anywhere else.

- **Which sinks are configured** is the server's configuration, not the database's, so it reaches
  the handler as `Services.auditSinks`, the kinds `agention serve` opened (`S/cli.ts:358`), beside
  the voice environment and push key (`S/http/operations.ts:109-113`, `S/http/app.ts:178-182`), as
  delivery 3 gave handlers the server's configuration (`web-features-lld.md` decision Q7). Tests and
  `app.request` give none.
- **Lag** is exact and constant in cost: `behind` is the latest sequence taken less the cursor,
  since sequences are without gaps (the insert trigger, `S/database/migrations.ts:711-717`) and
  pruning removes only events every cursor has passed; `oldest_undelivered` is the time of the event
  after the cursor, a primary key lookup. P1's `lagOf` counts the same events
  (`S/audit/cursors.ts:137-145`) for the stderr lines and may move to the same form.
- **The rest is the sink's state** in `audit_sinks` (below), which the dispatcher writes and the
  read reads. A delivery stalled under way, which the dispatcher names on stderr from memory, shows
  as a growing `behind` and an old `delivered_at`; it is not stored.

## The sinks' state

P1 keeps each sink's state in the dispatcher's memory (`S/audit/dispatcher.ts:55-63`) for its stderr
lines. P2 stores what the operator needs to see in `audit_sinks`, beside the cursor, written by the
dispatcher alone, in short transactions of their own outside any request:

- `delivered_at`: when the sink last delivered, set in the statement that advances its cursor
  (`advanceCursor`, `S/audit/cursors.ts:121-128`).
- `failing_since`: when the current run of failures began, set by the first failure after the sink
  last delivered and kept while failures go on, across a restart too, until it next delivers. The
  stderr line saying the sink is still failing gives this stored time.
- `error_code`: the last failure's code, the error's `code` when it is one, such as `ENOSPC` from
  the system or `ERR_STREAM_DESTROYED` from Node, null otherwise. The dispatcher's reason on stderr
  is the code or else the message (`S/audit/dispatcher.ts:66-69`); a message can name a path or,
  from P3's sink, a URL, so only the code is stored.
- **Every failure is noted**, the sink's own and a failure of reading the database alike, so
  Settings and stderr agree, on each failed delivery, with `failing_since` kept by `coalesce`.
- **Recovery** clears `failing_since` and `error_code` with the cursor's advance, as `#recovered`
  ends the failure in memory (`S/audit/dispatcher.ts:228-235`).
- **Across a restart** the stored state stays until the sink's next result: a delivery clears it,
  and a failure keeps `failing_since` and writes its own code, as P3's pause already assumes (HLA
  "Dispatcher and sinks").
- **A forgotten cursor**: the dispatcher's writes name the sink's row, so once `forget-sink` has
  removed it they change nothing, as `advanceCursor` answers today.

These writes are the server's own housekeeping, as the cursor's are, and record no event (FRD R1).
Nothing a request sends reaches them.

## The migration

P2's migration, appended after the last, with its frozen hash. It is migration 18, after the bridge
versions' 16 (agention#241) and the drafts' 17 (agention#220), which merged after this design's
base:

```sql
CREATE INDEX audit_events_credentials ON audit_events (credential_kind, credential_id, seq);
CREATE INDEX audit_events_actions ON audit_events (action, seq);
CREATE INDEX audit_events_failures ON audit_events (seq) WHERE outcome = 'failure';

ALTER TABLE audit_sinks ADD COLUMN delivered_at INTEGER;
ALTER TABLE audit_sinks ADD COLUMN failing_since INTEGER;
ALTER TABLE audit_sinks ADD COLUMN error_code TEXT
  CHECK (error_code IS NULL OR (failing_since IS NOT NULL AND length(error_code) BETWEEN 2 AND 64
    AND error_code GLOB '[A-Z]*' AND error_code NOT GLOB '*[^A-Z0-9_]*'));
```

The `CHECK` names only what P2's code writes, as P1's do (`audit-lld.md` "The migration"); P3's
migration rebuilds the table to add `otlp` and what a pause needs. The indexes add three entries to
each event's insert, in the transaction of the write it records. A `CHECK` on an added column holds
for the existing rows, whose new columns are null.

## Reading records nothing

FRD R14 holds as P1 left it: neither operation records an event, and their store work writes
nothing, which the test over every operation a read scope grants holds
(`S/http/operations.test.ts:131-155`). Two events can still surround a read, both P1's and neither
about reading: a key's first use of all, `activateApiKey`, whatever operation it calls; and a
refusal of a key lacking `audit:read`, an `authorizeScope` failure. SECURITY.md already says reads,
the log's own included, are not recorded.

## The web UI

- **Settings, Audit log** (`/settings/audit-log`), under Access after API keys
  (`W/views/settings/sections.ts:41-43`), a convenience over the recent events the database keeps
  (operator rulings, 2026-12-09):
  - **The record note** comes first, from `listAuditSinks`: the page shows only recent events, as
    many as the database keeps (`--audit-retention-days`), and to consult for anything older the
    copies delivered to the sinks this server delivers to, named by where each delivers (the daily
    files in the audit directory, standard output, an OTLP destination), each holding what it
    accepted and still keeps; or, with none configured, that no sink delivers the log anywhere else.
    It points at the operator guide's Audit log section for what can leave a copy short (an OTLP
    partial success rejecting events for good, which the cursor passes while Delivery shows the sink
    up to date, and each destination's own retention), and promises neither completeness nor
    retention of its own.
  - **Delivery**, from `listAuditSinks`, loaded and refreshed with the list's first page: each sink
    by its kind, never its destination, with when it last delivered, how many events behind it is
    and since when, and, while failing, since when and its code; a cursor no sink is configured for,
    with the failure it last had, marked as its last rather than going on, and what to run to forget
    it; or, with none, that no sink is configured.
  - **Events**, from `listAuditEvents`: a table, newest first, 50 rows at a time with Show more, a
    row to each event. Its columns: Time, brief; Action, the row's header cell, holding the row's
    disclosure button, with `aria-expanded` and, while open, `aria-controls` naming the row it
    opens; Outcome (a failure marked, with its count, and still counting while `open`); and
    Credential, by name: the browser and the passkey that signed it in for a browser session, the
    key's name, the agent and session for a registration, the user for the command line. Each name
    and the address are read from the event's OCSF fields (`audit-lld.md` "The actor and the
    credential"). Each row opens on its own a row beneath it spanning every column, with the
    credential (shown only where its column has given way), the exact time, the sequence, the
    address it came from, its path and user agent where it has them, the two ways to narrow the log
    from it, and the event's JSON. Where the table's container is narrower than 30rem, as on a
    phone, the Credential column gives way, kept in the table at no width so an opened row spans
    only the columns shown.
  - **Filters** are set from an opened row, Only this credential and Only this action, and a
    Failures only switch, each shown above the table and removed there, and carried in the address
    under the API's own query names, read back through the API's own query schema, so a filtered log
    can be linked and an address the schema refuses narrows nothing
    ([decision Q6](#q6-filters-set-from-the-events)).
- **An API key's recent activity**: each key's entry (`ApiKeyItem`,
  `W/views/settings/ApiKeys.tsx:162-286`) gains a Recent activity disclosure which, once opened,
  loads the key's ten newest events, by its credential, shown as the log's table without the
  Credential column, its opened rows naming no credential, with a link to the log filtered by the
  key. The key list makes no audit request until one is opened ([decision Q4](#q4-a-keys-activity)).

## Versioning

Two operations and a scope value are a change to the general API's contract, which bumps
`generalApi.version` by one (CONTRIBUTING "The general API", `CONTRIBUTING.md:265-276`;
`A/general-api.ts:11`; ADR 0013,
`docs/adrs/0013-general-api-versions-change-only-between-releases.md`) unless no release has yet
served the version it would bump. At e058ea97 no release serves the general API: the latest, v0.8.0,
predates it, and the operator holds releases until the drafts effort's part 2 merges (actor API FRD
ruling 12). So P2 joins version 10, as delivery 3 did (`web-features-lld.md` "Versioning"), if it
merges before the first release that serves version 10. If a release serves 10 first, P2 is version
11, `oldest` staying 10, every version answering alike: the operations are new, so a version-10
client never calls them, and the only answers that carry the new scope value, the key list's
`scopes` and `grantable_scopes`, are kept to a passkey sign-in, which only the current web UI holds.
The pull request states which, read from the releases at merge time
([decision Q7](#q7-the-version)).

## Agents

Agents reach the server only through the general API, by signed requests (ADR 0011), and none reads
the log:

- The policy's `operator` entry names no session, so a signed request is refused both operations as
  `not_found` before its input is read.
- An agent's writes are recorded by its registration, so the credential filter finds them, and their
  events name the service `api`, as the operator's programs' do (`docs/architecture.md:1307`);
  nothing here filters or groups by service, and Settings names an event's credential, not its
  service.

## Tests

- **The policy**: the general group names both operations as `operator` (`S/policy.test.ts:46`); the
  grantable scopes become today's seven and `audit:read` (`S/policy.test.ts:109`).
- **Reads write nothing and confirm the scope**: both join the tests over the general list
  (`S/http/operations.test.ts:131-155`, and the store's scope check beside it).
- **Who reads**: through the general API, a key holding `audit:read` reads both; a key without it is
  refused as `not_found` and recorded as one `authorizeScope` failure; a signed request is refused
  as `not_found` and records nothing; through the web mount, the browser session reads both. Reading
  leaves the log's latest sequence where it was, with a key already used.
- **Filters and paging**: each leading filter and each combination over a seeded log holding two
  credentials of each kind with ids, so a filter by one leaves the other out, pages joined with
  `before` matching one read of the whole, a short page last; `credential_id` required for the three
  kinds with ids and refused for `cli`, `none` and with no kind; an open failure answered with its
  count and `open`.
- **The migration**: its frozen hash; the `CHECK` refuses a message for a code, and a code with no
  `failing_since`.
- **The sinks' state**: `delivered_at` with each advance; a failure setting `failing_since` and its
  code, later failures keeping `failing_since` and writing their own code, a failure of reading the
  database noted as the sink's, recovery clearing them; a forgotten cursor's writes changing
  nothing; state from before a restart kept until the sink next delivers, and stderr's "still
  failing" line giving the stored time; `listAuditSinks` over sinks configured or not with and
  without cursors, `behind` and `oldest_undelivered` exact.
- **Secrets**: the marker test (`audit-lld.md` "Testing notes") plants a marker in a failing sink's
  error message and path and finds it in no `audit_sinks` column.
- **The web UI**: unit tests of the section and the key's disclosure; browser tests creating a key,
  using it, and finding its writes in the Audit log by Only this credential and in the key's Recent
  activity.
- **The OpenAPI document**: regenerated, and its parity test.

## Permanent docs

- `docs/api/openapi.json`, regenerated.
- `docs/operator-api.md`: reading the audit log, with `GET /audit/events` and `GET /audit/sinks`.
- `docs/operator-guide.md` "API keys" (the `audit:read` row) and "Audit log" (reading it in Settings
  and with a key).
- `docs/web-ui.md` "Settings": the Audit log section and a key's Recent activity.
- `docs/architecture.md` "Audit tables" (the indexes and the sinks' state), "Audit log" (reading,
  and the dispatcher storing the state), and the scope table.
- `SECURITY.md` "Audit log" (who may read it: a passkey sign-in or a key holding `audit:read`, never
  an agent) and "API keys" (what `audit:read` reveals: every event's credential names, addresses and
  user agents, the operator's sign-ins included).
- `docs/review-checklist.md` A20: the sinks' state written only by the dispatcher, never by a
  request; A18 needs no change, since its rules for read scopes cover `audit:read`.
- `docs/live-testing.md`: reading the log with a key and in Settings on a live instance.
- ADR 0006 needs no change: who may call an operation is the policy's (ADR 0011), and its decision
  that reads, the log's own included, are not recorded covers these.

## Commit sequence

1. `docs(sdd): design reading the audit log on the general API` (this document, the HLA and the
   plan).
2. `feat(server): read the audit log through the general API`: the scope, the migration, the store
   reads, the operations and their policy entries, the sinks' state, `Services.auditSinks`, their
   tests, the OpenAPI document, and the server's docs above.
3. `feat(web): show the audit log and each API key's recent activity in Settings`: the section, the
   disclosure, their tests and browser tests, and `docs/web-ui.md`.
4. `docs(sdd): check P2's boxes`, after the live run.

## Out of P2

- The OTLP sink, its pause and its classes (P3).
- A time filter, and filtering by a whole credential kind
  ([decision Q3](#q3-filters-and-their-indexes)).
- Recording reads of the log (FRD R14).
- Opening the log to agents, which the FRD rules out; who else may read it is a policy change.

## Decisions

The lead ruled on 2026-12-01, taking each option as recommended. Each records the option taken and
the alternatives considered.

### Q1. The policy entry

Taken: `operator`, a person through a passkey or an API key, since FRD R14 lets a key holding
`audit:read` read the log, and the policy, not the operation, carries that (actor API rulings 2 and
6). Considered: `browser`, as delivery 3 kept the Settings reads, which refuses every key against
R14 and leaves no key able to hold `audit:read`; `recentBrowser`, a recent sign-in to read, which no
read needs.

### Q2. The sinks' state as its own operation

Taken: `listAuditSinks`, apart from the events, since each answers one thing: a key's activity or a
program paging the log reads no sinks, and the sinks' state is read once per visit, not per page.
Considered: the sinks in every `listAuditEvents` answer, one request for the page but a field a
client pages past, fixed into version 10 if it ships there.

### Q3. Filters and their indexes

Taken: a credential (one, by kind and id), an action, and an outcome, each a leading index or the
primary key for successes, the others tested on its rows. Considered: a time range, which the FRD
does not ask for: with no index it walks the whole log for an old range, and with one on `time` it
must resolve times to the log's order, which a clock stepped back makes inexact; a reader goes back
in time by paging, each event carrying its time. Filtering by a whole kind, which the credential
index cannot serve in order without sorting every event of the kind.

### Q4. A key's activity

Taken: the events made with the key, by its credential, which is what the key did. Considered: also
the events naming the key as their target (its creation and revocation), which its entry already
shows as times, and which need a filter on the event's JSON or a new column.

### Q5. The event as an object

Taken: `event` answered as the parsed OCSF object, beside the filter columns. Considered: the stored
JSON text, byte for byte as sinks deliver it, which every client would parse again; the filter
columns alone, which leaves out what an event says.

### Q6. Filters set from the events

Taken: Settings sets a credential or action filter from an event's row, so the contract needs no
list of actions or credentials, and a new action changes nothing in the web UI. Considered: menus of
every credential and action, which need the action names in `packages/api` or another operation.

### Q7. The version

Taken: version 10 if P2 merges before a release serves it, else 11 with `oldest` 10, decided at
merge from the releases, as the version rule and delivery 3 did. Considered: asking the operator to
hold releases for P2 too, as ruling 12 held them for the drafts effort, which only the operator
decides and P2 does not need, since either version serves its clients alike.

## As built

What building settled, and where the code differs from the design above:

- **The plans, measured.** On 300,000 events of about 1 KB each, with no `ANALYZE`, in Node's
  `node:sqlite`, each statement's plan and mean time over 20 reads of a page of 50:

  | Filters                   | Plan                                                                                      | Time    |
  | ------------------------- | ----------------------------------------------------------------------------------------- | ------- |
  | one API key               | `SEARCH ... USING INDEX audit_events_credentials (credential_kind=? AND credential_id=?)` | 1.6 ms  |
  | one API key and an action | the same, the action tested on the key's 5,000 events                                     | 11 ms   |
  | an action                 | `SEARCH ... USING INDEX audit_events_actions (action=?)`                                  | 0.05 ms |
  | an action and failures    | the same, the outcome tested on the action's 50,000 events                                | 39 ms   |
  | failures                  | `SCAN ... USING INDEX audit_events_failures`                                              | 0.05 ms |
  | successes, or none        | `SCAN audit_events`, the primary key from its end                                         | 0.7 ms  |
  | `before` alone            | `SEARCH ... USING INTEGER PRIMARY KEY (rowid<?)`                                          | 0.04 ms |

  None sorts. A combination costs what its leading index's rows cost, as designed: the action and
  failures row matched nothing, so it walked every event of the action. A test holds each form to
  its index and to no temporary sort.

- **The statement is built from the filters given**, each a plain equality, rather than one
  statement whose filters a `NULL` parameter turns off, which no index can serve. The outcome is
  written as its literal, one of two, so the planner matches the failures' partial index; nothing a
  client sent is written into the text.
- **A configured sink with no cursor** answers neither `delivered_seq` nor `behind`, since it has no
  place in the log to be behind from.
- **The vacuum test's earlier database**, built from every migration but the last, needs no change:
  its message records the method migration 15 requires since agention#241, so P2's migration leaves
  it one an earlier database could hold.
- **The browser tests** run on a server of their own, `Audit`, which delivers to standard output, so
  Delivery shows a configured sink. The fake API of the web UI's unit tests answers an empty log and
  no sink by default.
