# Audit log: P4 Low-Level Design, retention under Settings

- Status: Reviewed on 2026-12-09, with the lead's direction from that review applied. It follows the
  operator's ruling of 2026-12-09 on which defaults change (FRD rulings, "Retention only"), and the
  operator's answers in Agention thread 512 (FRD rulings): ask 7, what "under settings" covers, as
  replaced on 2026-12-14 by sinks kept where the server starts ([Out of P4](#out-of-p4)); ask 8, how
  an upgraded server meets a lower default, "Never delete without 5 days' warning"
  ([The 5 days' wait](#the-5-days-wait)); ask 16, when Settings may shorten a window, "Confirm only"
  ([decision Q9](#q9-shortening-with-no-sink-once-confirmed)); ask 17, where a dismissal of the
  warning is kept, "This browser"; and ask 29 of 2026-12-14, accepting R8 as a whole
  ([The requirements this changes](#the-requirements-this-changes)).
- Date: 2026-12-09
- Requirements: [FRD](frd.md) R8, R9, R12, R13, and R16, and its rulings; architecture:
  [HLA](hla.md) "The table" (its Retention), "Configuration", and "Delivery"; plan item: P4 in
  [the plan](plan.md). Built on the P1 and P2 designs, [`audit-lld.md`](audit-lld.md) and
  [`audit-read-lld.md`](audit-read-lld.md), and on the general API (ADR 0011) and its version rule
  (ADR 0013).
- Base: bb43ed44, the top of the open stack (#318, #328, #331, and #333, with the session marks'
  alignment fix). `S/` is `apps/server/src/`, `A/` is `packages/api/src/`, and `W/` is
  `apps/web/src/`; every `file:line` is at that commit.

P4 moves the audit log's retention under Settings, so the operator can let the sinks hold the full
record while the database keeps what Settings' viewer needs: the database's window
(`--audit-retention-days`) is saved in the database behind a recent sign-in, with the option given
to `agention serve` still winning and Settings saying so. Settings may lengthen it, and shorten it,
asking first where no sink holds what it would remove and naming how many events that is. The file
sink's keep (`--audit-keep-days`) stays an option alone, which Settings shows read-only with how to
change it, and its default becomes every renamed file. Settings shows each sink's state and, for a
sink not set up, exactly what to add to `agention serve`. A warning, dismissible in each browser,
tells the operator when the server is within 5 days of removing events no sink holds, and sends them
to Settings to set one up; the server removes no such event until the warning has stood for 5 days,
so the database's default can drop to 30 days without an upgrade removing history unwarned. Code and
permanent docs written from this design state behavior in their own words, without requirement
numbers or pointers here.

## Where the code goes

| Where                                       | Holds                                                                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `A/audit.ts`                                | the two windows' bounds and defaults, the settings' answer and input schemas, and each sink kind's setup                                               |
| `S/audit/settings.ts` (new)                 | `auditSettingsInEffect`, `keepInEffect`, `auditWarning`, `noteWarning`, `removableEvents`, and the store's `readAuditSettings` and `saveAuditSettings` |
| `S/audit/retention.ts`                      | the prune reading the window in effect, and with no cursor waiting on the warning                                                                      |
| `S/audit/serve-options.ts`                  | the two options read as given, without their defaults, and the bounds from `A/audit.ts`                                                                |
| `S/audit/sinks/file.ts`                     | a guard so that 0 removes none                                                                                                                         |
| `S/store/sweep.ts`                          | each pass pruning under the window in effect then                                                                                                      |
| `S/audit/actions.ts`                        | `setAuditSettings`                                                                                                                                     |
| `S/errors.ts`, `A/errors.ts`                | the refusal's `would_remove`                                                                                                                           |
| `S/http/audit-operations.ts`                | the two operations                                                                                                                                     |
| `S/http/operations.ts`, `S/http/app.ts`     | `Services.auditWindows`, the windows given on the command line                                                                                         |
| `S/policy.ts`                               | their entries                                                                                                                                          |
| `S/cli.ts`                                  | the usage text; `agention serve` giving the options to the sweep, the file sink, and `createApp`                                                       |
| `S/database/migrations.ts`                  | P4's migration: `audit_settings`, with the warning's record                                                                                            |
| `W/views/settings/AuditLog.tsx`             | Retention, Delivery listing every kind with its setup, and the record note naming the window and the warning                                           |
| `W/App.tsx` and a new `W/audit-warning.tsx` | the warning above every signed-in view, and its dismissal in this browser                                                                              |

## The two windows

| Setting          | Option                     | Bounds           | Default               | What it governs                                                   |
| ---------------- | -------------------------- | ---------------- | --------------------- | ----------------------------------------------------------------- |
| `retention_days` | `--audit-retention-days N` | 0 to 36,500 days | 30 (ask 8)            | events the database removes once every sink has them; 0 keeps all |
| `keep_days`      | `--audit-keep-days N`      | 0 to 3,650 files | 0, keeping every file | renamed daily files the file sink keeps; 0 keeps every one        |

**What is in effect** is, for the database's window, the option when `agention serve` was given it,
else the value saved in Settings, else the default: the rule voice follows for its environment
(`S/store/voice-settings.ts:89`), with the command line in the environment's place. The files' keep
is the option, else the default, as it was, and only the option changes it
([decision Q10](#q10-the-files-keep-stays-an-option)). One function answers both,
`auditSettingsInEffect(db, options)`, and every reader of the database's window calls it: the prune,
the operations, and the warning, so none can disagree; the file sink, which opens before the
database, takes its keep from `keepInEffect(options)`, the same rule `auditSettingsInEffect` answers
it by.

**The bounds are one constant each**, `auditRetentionDays` and `auditKeepDays` in `A/audit.ts`,
which `auditFlags` reads for the options (`S/audit/serve-options.ts:65-72`, today reading
`maxRetentionDays` and `maxKeepDays` from `S/audit/retention.ts:13` and `S/audit/sinks/file.ts:45`),
the input schema reads for the database's window, and the migration's `CHECK` states. So the option
and Settings accept exactly the same values.

**Files keep everything by default.** `--audit-keep-days` gains 0, keeping every renamed file, as
`--audit-retention-days 0` keeps every event, and left out it now means 0
([decision Q3](#q3-files-keep-every-file-with-0)). A number still keeps only the newest that many.
`defaultKeepDays` (`S/audit/sinks/file.ts:44`) gives way to `auditKeepDays.default`, 0, in
`A/audit.ts`. **0 needs a guard:** `#prune` removes every renamed file past the first `keepDays`
with `rotated.slice(this.#keepDays)` (`S/audit/sinks/file.ts:252-261`, the slice at `:258`), so with
0 as it stands it would remove every one; `#prune` must return before it lists the directory when
the files kept are 0. The option still needs `--audit-dir`.

**An option is read as given.** `auditFlags` stops filling in the defaults
(`S/audit/serve-options.ts:82`, `:85`): `AuditOptions` carries `retentionDays` and `file.keepDays`
as `number | undefined`, given or not, and `agention serve` hands them to the sweep, the file sink,
and `createApp` as `Services.auditWindows`, beside `Services.auditSinks`
(`S/http/operations.ts:114`), as delivery 3 gave handlers the server's configuration. Tests and
`app.request` give none, so the saved value or the default is in effect.

### The migration

Appended after the last migration when it lands, with its frozen hash:

```sql
-- The audit log's settings, in one row made by the first save in Settings
-- that changes them, or by the prune recording the warning, and kept from
-- then on. retention_days is how many days the database keeps events, 0
-- keeping them forever; null until saved, or once cleared, which leaves the
-- default in effect. agention serve's own --audit-retention-days, when
-- given, wins over it. warning_since is when the prune first found standing
-- the warning of removing events no sink holds, in milliseconds since the
-- epoch. warning_retention_days is the window it stood under; both are
-- null while it does not stand. With no sink's cursor, the prune removes
-- nothing until the warning has stood for 5 days under the window in
-- effect.
CREATE TABLE audit_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER CHECK (retention_days IS NULL OR retention_days BETWEEN 0 AND 36500),
  warning_since INTEGER,
  warning_retention_days INTEGER
    CHECK (warning_retention_days IS NULL OR warning_retention_days BETWEEN 1 AND 36500),
  CHECK ((warning_since IS NULL) = (warning_retention_days IS NULL))
) STRICT;
```

- The `CHECK` enforces the bounds where the value persists. `voice_settings` has none
  (`S/database/migrations.ts:432-438`), and its rules can tighten between releases, so `readRow`
  checks its row on every read (`S/store/voice-settings.ts:71-85`); here a release that moves a
  bound moves its `CHECK` in a migration of its own, so a reader can trust a stored value.
- No row, and a row whose `retention_days` is null, both mean nothing is saved. A save clearing it
  leaves the row, and a row the prune made for the warning saves nothing.
- Nothing in it is secret, so its writes do not erase.

## The operations

| Operation           | Method and path        | Scope            | Policy entry    | Does                                                                   |
| ------------------- | ---------------------- | ---------------- | --------------- | ---------------------------------------------------------------------- |
| `readAuditSettings` | `GET /audit/settings`  | `audit:read`     | `operator`      | the windows, where each comes from, the oldest event, the warning      |
| `saveAuditSettings` | `POST /audit/settings` | `settings:write` | `recentBrowser` | saves the database's window, a shortening no sink holds once confirmed |

Declared in `S/http/audit-operations.ts` beside `listAuditEvents` and `listAuditSinks`, in the
general list, so the web mount serves them to the browser session by the same handler (review check
A18) ([decision Q2](#q2-two-general-operations)).

- **Reading** is the log's other reads' entry: a key holding `audit:read` reads the windows as it
  reads the sinks' delivery, and the store confirms the scope inside its transaction and writes
  nothing.
- **Saving** takes `recentBrowser` and `settings:write`, as `saveVoiceSettings` does
  (`S/policy.ts:142`): shortening a window removes history, which a browser left signed in must not
  do. `settings:write` stays out of every key's grant, since no rule lets a key call an operation
  needing it (`grantableScopes`, `S/policy.ts:220-234`).

### The answer

```ts
// readAuditSettings' answer, and saveAuditSettings', as the settings then
// stand.
{
  retention_days: { value: number; source: "option" | "settings" | "default" };
  keep_days: { value: number; source: "option" | "default" };
  oldest_event_at: string | null; // when the oldest event the database keeps was recorded
  warning: { deletes_at: string } | null; // when the server starts removing events no sink holds
}
```

`value` is the window in effect, 0 keeping everything; `source` is where it comes from, the files'
keep never `settings`. The bounds are `A/audit.ts`'s constants, which the web UI imports. The
warning's window is `retention_days`' own value.

### Saving

The input is `{ retention_days?: number | null; confirm_removal?: boolean }`. For `retention_days`,
left out keeps what is saved, a number in its bounds saves it, and `null` clears it, leaving the
default in effect. `confirm_removal: true` confirms a shortening that removes events no sink holds,
and is ignored where none is needed. It is not strict, so a field it does not name is ignored, as by
every other input of the general API, which one convention keeps predictable for clients; there is
no `keep_days` to send, since the files' keep is not saved. In one transaction, with `authorizeCall`
and `authorizeScope` first, as `saveVoiceSettings` (`S/store/voice-settings.ts:160-219`):

- **A window the option sets** is refused as `invalid_input`, "is set by agention serve's
  `--audit-retention-days`, so leave it out", as voice refuses a field its environment supplies
  (`S/store/voice-settings.ts:171-175`); Settings shows such a window as set there, read-only, and
  says how to change it ([decision Q1](#q1-the-option-wins-and-settings-cannot-save-under-it)).
- **Lengthening is always allowed; shortening where no sink holds what it removes, once confirmed**
  ([decision Q9](#q9-shortening-with-no-sink-once-confirmed), the operator's asks 16 and 29). A save
  shortens the window when the value it would put in effect, a number or, for `null`, the default,
  is less than the value in effect now, 0 counting as longer than any number. While a sink is set
  up, a kind in `Services.auditSinks` with its row in `audit_sinks`, it shortens with no
  confirmation: the prune then removes only events every cursor has passed
  (`S/audit/retention.ts:31-34`), each delivered to that sink. Otherwise the save needs
  `confirm_removal: true`, and without it is refused as `invalid_input` on `confirm_removal`, the
  error carrying `would_remove`, how many events the shorter window would remove, so the web UI can
  name the number when it asks. The message says what to do: confirm it, or set up a sink first.
- **The count** is `removableEvents(db, retentionDays, at)` in `S/audit/settings.ts`: the events a
  prune pass under the shorter window would remove at a time, by the prune's own rule, from the
  oldest by sequence, each older than the cutoff and passed by every cursor, up to the first that is
  not. The save counts at the first removal: with no cursor at all, 5 days from now, so the count
  takes in what ages past the window while the warning stands (an oldest event due later leaves
  nothing to count then); with only a cursor kept for a sink no longer configured, now, counting
  what that cursor has passed. Tests hold the count to what a pass removes, and to the first pass
  after the wait.
- **The refusal's shape** follows the general API's existing errors: `invalid_input` names the input
  at fault, here the confirmation missing, and the refusal carries its data in a field of the one
  error shape, as `stale` carries `missed` and `unmatched` (`A/errors.ts`), with `would_remove`
  beside them, new in version 12 with the operations. `not_allowed` is the recent sign-in's refusal,
  which the web UI answers by offering to sign in again, so a missing confirmation does not share
  it.
- **The row** takes the value given, made by the first save that changes it, and is kept, null and
  all.
- **Recorded**, when what is saved changed, as `setAuditSettings`; a save that changes nothing
  records nothing, as `renameTag` to its own name records nothing (`audit-lld.md` "Not recorded").

### What it records

| Action             | Class, activity | `resources` and their `data`                                                                                                          |
| ------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `setAuditSettings` | 6003, 3 Update  | the audit settings, `data` `{ retention_days, previous }`: the value saved after (null for cleared), and before, `{ retention_days }` |

- The resource kind `audit_settings`, `uid` `audit_settings`, no `name`, joins the kinds in
  `audit-lld.md` "Resources and entities", as `voice_settings` is there.
- Unlike voice's (`S/audit/actions.ts:420-422`), which names only the fields changed since a key
  could be among them, the value is recorded: it is not secret, and a SIEM watching for the log's
  retention cut short needs the number ([decision Q8](#q8-recording-the-values)).
- A window changed by restarting with another option records nothing, as the server's configuration
  never does (FRD, "Out of scope").

### The version

Two operations are a change to the general API's contract. At bb43ed44 version 12 is unreleased
(`A/general-api.ts:13`; v0.10.0 serves 11), so P4 joins 12 if it merges before a release serves 12,
else it is 13 with `oldest` 10; the pull request states which, read from the releases at merge, as
P2's did. The operations are new, so a client of an older version never calls them, and no older
answer is needed.

## Applying a change while the server runs

Nothing waits for a restart. Each reader of the database's window asks `auditSettingsInEffect` when
it acts, so the database row is the one place a change lands:

- **The prune** reads the window inside each batch's transaction: `sweepRegularly` takes the options
  given rather than a number (`S/store/sweep.ts:62-69`), and `pruneAuditEvents` reads the window in
  effect where it now multiplies a fixed number (`S/audit/retention.ts:39`); its cutoff stays
  `now - retention`. A save takes effect at the next pass, within 10 minutes (`sweepInterval`,
  `S/store/sweep.ts:17`), and Settings says so.
- **The file sink** keeps its keep as a number, the option or else the default, fixed at start, and
  prunes at opening and at each rotation as now (`S/audit/sinks/file.ts:95`, `:199`); only a restart
  with another option changes it.

Reading at use rather than caching keeps one source of truth: a save, a restore, and a restart with
another option all reach every reader the same way ([decision Q4](#q4-read-at-use)).

## Sink setup in Settings

Settings, Audit log's Delivery lists every kind, `stdout`, `file`, and `otlp`, not only those
`listAuditSinks` answers (`audit-read-lld.md` "Reading the sinks"):

- **A sink configured, or a cursor kept**, shows its state as today
  (`W/views/settings/AuditLog.tsx`, `AuditSinks` and `SinkState`).
- **A kind not set up** shows "Not set up", what it suits in a sentence from the HLA's "Which sink
  fits which setting", and, opened, exactly what to add to `agention serve`, then to restart it:
  - standard output: `--audit-stdout`, for a platform's log pipeline, the journal, or `docker logs`;
  - files: `--audit-dir /var/lib/agention-audit`, the guide's recommended directory, with
    `--audit-group NAME` for a collector that runs as its own user, and the guide's recipe for it;
  - OTLP: `--audit-otlp https://collector.example:4318/v1/logs`, and, only if the destination needs
    headers such as a vendor's key, `AGENTION_AUDIT_OTLP_HEADERS` in the server's environment, never
    an option, with a link to the guide's OTLP section.
- **Where the options come from.** Each kind's text to add is data in `A/audit.ts`,
  `auditSinkSetup`, a string for each kind, which the web UI shows, with `auditGroupSetup` beside it
  for the file kind's `--audit-group` line; that line and the OTLP kind's headers line are the web
  UI's own paragraphs, the latter naming `otlpHeadersVariable`, which moves to `A/audit.ts` from
  `S/audit/serve-options.ts:40`, so the server and Settings name the same variable. A test holds
  every option the setup text names, and `auditGroupSetup`'s, to one of `agention serve`'s option
  declarations, by name, rather than by parsing its example argument, which for `--audit-group NAME`
  would run `getent`. The prose around them is the web UI's own.
- Nothing here sets a sink: they stay `serve` options, and a network sink's credentials stay in the
  environment (FRD R12, R16).

## The warning

### When it stands

The prune removes an event no sink holds only when the database holds no sink's cursor at all: a
cursor, configured or kept, holds back every event after it (`S/audit/retention.ts:31-34`), so with
any cursor, only events every cursor has passed are removed, each already delivered. So the warning
stands exactly when:

- the retention in effect is not 0, and
- `audit_sinks` holds no row, and
- the oldest event, the one with the least `seq`, which the prune removes first, falls due within 5
  days: `now >= oldest.time + retention - 5 days`.

`deletes_at` is the later of `oldest.time + retention` and 5 days after the warning's record
([The 5 days' wait](#the-5-days-wait)); once past, the prune is removing events at each pass, and
the warning says so rather than counting down. With a retention of 5 days or less it stands whenever
the log holds an event, and removal waits its 5 days. A sink configured but failing or paused holds
its events back, so no warning stands for it; its own state in Delivery says why the database grows.

`auditWarning(db, retentionDays, oldest, now)` in `S/audit/settings.ts` answers it, beside
`auditSettingsInEffect`, given the oldest event's time the settings' read already has. The prune
asks it too, so the two agree by construction, and the edge tests hold them to it: at each edge, a
prune pass removes the oldest event exactly once the warning's `deletes_at` has passed, and removes
nothing while no warning stands.

### The 5 days' wait

The operator's ask 8: with no cursor, the server never removes an event until the warning has stood
for 5 days.

- **Where it is kept.** `audit_settings.warning_since` and `warning_retention_days`: when the prune
  first found the warning standing, and under which window. It is the server's own record, since the
  removal it gates happens there; the browser's dismissal, kept per browser (ask 17), never reaches
  it, so dismissing in one browser cannot hasten a removal.
- **Who writes it.** The prune, as `noteWarning` in each batch's transaction, before its deletions
  and again after them when it removed any, since removing the last event due can stop the warning,
  and a record left standing would shorten the next warning's wait if the server stopped before
  another pass: the warning standing with no record under the window in effect saves `now` and that
  window, making the row if there is none; the warning not standing clears both. A save that changes
  the window in effect clears both too, in its transaction, so a window lengthened and shortened
  again between passes cannot reuse the record from before, and so does a sink's cursor opened or
  forgotten, so a cursor opened and forgotten with no pass between, as across a stop, cannot either.
  The reads compute from it and write nothing (review check A18). The record is housekeeping,
  recorded in no event, as the sweep's other work is (FRD R1).
- **What it gates.** With no cursor, a pass removes nothing until `now` is past `deletes_at`, the
  later of the oldest event's due time and `warning_since + 5 days`; it then removes by age as
  before. With a cursor, nothing changes: the prune removes only what every cursor has passed.
- **Starting again.** Under another window, whether saved, given to `serve`, or a new default, the
  record no longer matches and the next pass records the warning anew, so a shorter window never
  inherits an older warning's 5 days: a shortening confirmed in Settings with no sink removes
  nothing until the warning has stood 5 days under it. Once the warning stops (a sink set up, a
  window of 0, or no event due within 5 days), the record clears, so when it stands again, as when
  the last sink is forgotten, it waits 5 days again.
- **Before the first record.** A read while the warning stands but no pass has recorded it, for up
  to one sweep interval, answers `deletes_at` from `now`; the pass then records a time no earlier,
  so the warning shown never promises less than the wait.
- **On an upgrade.** A server that relied on the old 365 days, with no sink and nothing saved,
  starts under 30. The sweep's first pass runs as `agention serve` starts, before it listens, finds
  the warning standing, since its oldest event is long past due, records the start, and removes
  nothing. The warning shows at once, naming the start plus 5 days, and from then each pass removes
  every event older than 30 days. A sink set up within the 5 days starts its cursor at the oldest
  event the database still keeps (`S/audit/cursors.ts:39-43`), so it receives the whole history
  first; a longer window saved in Settings, or given to `serve`, stops the warning. A server with a
  sink removes, at its first pass, the events older than 30 days that every cursor has passed, each
  already delivered.
- **In steady state** the warning stands from 5 days before the oldest event falls due, the record
  then holds that time, or up to one sweep interval after it, and removal proceeds as events fall
  due: the wait adds nothing beyond that interval. It stays standing while events keep falling due,
  and clears only after a gap in the log.
- **Limits.**
  - The wait is counted on the wall clock, which is all a record kept across restarts can use: a
    clock that jumps forward more than 5 days, as a resumed virtual machine's can, ends the wait at
    once, and one that ran far ahead and came back only lengthens it.
  - A browser that dismissed the warning under a window does not show a later warning under the same
    window, by ask 17's per-window dismissal, though the server waits its 5 days again; Settings'
    Audit log, and every browser that has not dismissed it, show it.

**It warns only of the database's removals,** as the lead decided on 2026-12-09. The files keep
every renamed file by default, and Settings never shortens their keep, so the files' removals need
no warning of their own; an option given to `serve` that removes files is the operator's own choice
at the command line.

### Where it shows

- **Above every signed-in view**, at the top of the page's content, beneath the banner, in the
  page's flow so it scrolls away rather than covering anything: "No audit sink keeps a copy of
  Agention's audit log. From DATE, the server removes events older than N days." (or, once due, "The
  server is removing events older than N days, and no audit sink keeps a copy."), then Set up a
  sink, which goes to Settings' Audit log page, whose Delivery shows how, and Dismiss. It takes no
  focus and is not a live region: it is there when the page loads, not news arriving.
- **It reads** `readAuditSettings` through `useResource`, which refreshes every 10 seconds while the
  page is visible and when it regains focus (`W/data.ts:137-144`). Like the attention counts
  (`W/attention.tsx:23-33`), it also refreshes at once when a change the page makes lands
  (`changeLanded`), so a window saved in Settings moves it without waiting. It is a small read: the
  saved row, whether `audit_sinks` holds a row, and the oldest event by its primary key.
- **Settings, Audit log always says it** in the record note, dismissed or not, since that is where
  the operator goes to act on it; dismissing hides only the notice above every view.

### Dismissed in this browser

The dismissal is this browser's, as the operator's ask 17 answered
([decision Q6](#q6-dismissed-in-this-browser-per-window)):

- **Dismiss** keeps the database's window in effect, its `retention_days.value`, under one key of
  the browser's storage, `agention.audit-warning-dismissed`, through `W/storage.ts`, as the list's
  width is kept (`W/views/pane-divider.tsx:23`). Nothing reaches the server, so dismissing records
  nothing and needs no operation.
- **It shows again** under another window: when a save in Settings, or a restart with another
  option, changes the window, the key no longer matches, and the warning describes a removal not yet
  set aside in this browser. Another browser, or this one with its storage cleared or refused
  (`W/storage.ts`, which reads nothing then), shows it until dismissed there.
- **Why the window, and nothing finer.** Once it first stands, it stands for good while nothing
  changes: each pass removes the oldest event and leaves a next one already due. A dismissal keyed
  to the oldest event would show it again every 10 minutes, and one kept for good would hide a
  shorter window saved later. The window is the one fact the operator chooses that changes what the
  warning says.

## Settings, Audit log

In order, beneath the section's description:

1. **The record note** names the database's window in effect, "the events of the last N days" or
   "every event, kept forever", where it now names the option (`W/views/settings/AuditLog.tsx:182`),
   and says the warning while it stands.
2. **Retention**, new: the database's window, a whole number with its bounds, and its source beneath
   it: set by `--audit-retention-days` when the server started, read-only, with what to change
   there; saved here, with Use the default; or the default. Save, under the recent sign-in offer
   every Settings change to a secret uses (`W/views/settings/RecentSignIn.tsx`), says that a shorter
   window removes what falls past it within 10 minutes, or, while no sink keeps a copy, once a
   warning has shown for 5 days. A save, or Use the default, that the server refuses for want of
   `confirm_removal` asks first, in place of the buttons, naming the window and the refusal's
   `would_remove`, with Shorten retention and Cancel, through the shared `Confirmation`
   (`W/components.tsx`): focus moves to Shorten retention as it asks, and once it is answered, by
   either button or Escape, back to the button it was asked from, or to Save where the save took
   that button away. Shorten retention sends the same save with `confirm_removal: true`; typing in
   the field drops the question. The server's other refusals show at the field. Beside it, the
   files' keep, read-only: its value, set by `--audit-keep-days` or the default, that it applies
   while `--audit-dir` is given, and that `--audit-keep-days` at the next start changes it.
3. **Delivery**, every kind, with its setup ([above](#sink-setup-in-settings)).
4. **Events**, as now.

## The requirements this changes

FRD R8 as first accepted gave the database's retention period to "a `serve` option" alone, 365 days
by default, removed by age alone with no destination. The operator accepted R8 as a whole in ask 29
on 2026-12-14 (FRD rulings), and R8 now states what P4 builds: 30 days by default, nothing removed
with no destination until a warning has shown for 5 days, the period set by a `serve` option or,
where none sets it, in Settings, and Settings asking before shortening it while no destination is
configured, naming what it would delete.

FRD R16 says "Sinks are configured only where the server is started. No API key, agent or browser
can add, change or remove one." This design keeps to it as it stands: the file sink's keep, a
setting of a sink, stays an option alone, which Settings only shows, so R16 needs no amendment, and
neither do ADR 0006's "no API key, agent or browser can change a sink", SECURITY.md
"Configuration"'s statement of it, or review check A20's "no API key, agent or browser can change
one".

With R8 settled, the new ADR records the decision, superseding ADR 0006's 365 days by age alone, and
SECURITY.md says where the database's window comes from.

## Security

- **Settings removes the last copy only once confirmed, and never unwarned.** The server refuses a
  save that shortens the database's window while no configured sink has its cursor unless it carries
  `confirm_removal`, the refusal counting what it would remove ([Saving](#saving)), so neither the
  web UI nor a client of the general API shortens it unasked. This is enforced in the save's
  transaction, not by the web UI. It does not stop a stolen session: a browser session with a recent
  sign-in can confirm, as the operator's ask 16 accepted. What bounds it is the 5 days' wait: with
  no cursor, the prune removes nothing until the warning has stood 5 days under the shorter window,
  which the save cannot shorten or skip, and the warning, whose dismissal each browser keeps under
  the window it was dismissed under, shows again above every view in a browser that dismissed it
  under the longer one. A cursor kept for a sink no longer configured holds back every event it has
  not passed, so what goes at once then is only what that sink received. Each save is recorded in
  `setAuditSettings`, its values with it. The files' keep is not saved at all: no sink proves it
  holds what older files do, since a sink set up later starts its cursor at the oldest event the
  database still keeps (`S/audit/cursors.ts:39-43`), never before events already pruned, so those
  files may be the only copy anywhere ([decision Q10](#q10-the-files-keep-stays-an-option)).
- **A shorter window outlives the sink it was saved under.** The rule holds at the save, not after:
  a window saved shorter while a sink was set up stays in effect when that sink's cursor is later
  removed with `agention audit forget-sink`, which works with the server stopped, or the sink is
  left out of the next start and then forgotten. Events recorded from then on go once they pass that
  window, delivered nowhere, after the warning has stood for 5 days, however short the window. The
  operator guide and `forget-sink`'s help say so, and forgetting the last cursor prints the window
  that then applies, saved in Settings or else the default, unless it is 0, with how to lengthen it.
- **No removal of the last copy without 5 days' warning.** With no cursor, the prune waits on the
  warning's record in the database, which the prune writes and which another window, a save that
  changes the window, or a stop resets ([The 5 days' wait](#the-5-days-wait)). Whoever can write the
  database can change the record, as they can remove events directly (FRD R9); nothing the API, a
  key, an agent, or a browser can do moves it earlier, since a save only clears it.
- **What remains, behind a recent sign-in:**
  - **lengthening** the database's window, which removes nothing but grows the database on the
    server's disk, as far as 0, keeping everything;
  - **shortening while a sink holds copies**, which removes Agention's own copies early, so
    Settings' viewer shows less, while the delivered copies, the log's evidence (FRD R9), stay as
    each destination keeps them. A destination's own retention, and what an OTLP partial success
    rejected for good, are outside Agention's sight, as the record note already says;
  - **shortening with no sink, once confirmed**, which removes events held nowhere else, but only
    after the warning has stood 5 days under the shorter window, time for the operator to see it,
    set up a sink, which then receives the whole history first, or save a longer window.
- **The option pins the window.** An operator who wants the database's window out of the browser's
  reach gives `--audit-retention-days`, which Settings cannot change or save under.
- **No sink is set from the browser.** Settings shows only the options to add, all static, and the
  files' keep read-only; no answer carries a sink's destination, which stays the operator's command
  line.
- **What `audit:read` now reads.** A key holding it reads, beside the log and the sinks' delivery,
  both windows in effect and where each comes from, the oldest event's time, and whether the warning
  stands and when its oldest event falls due; and, in the log, every `setAuditSettings` event's
  saved value before and after. No key can save, since `recentBrowser` names a passkey only.
  SECURITY.md "Who reads it" says so.

## Agents

No agent route, tool, or answer changes. The policy's `operator` and `recentBrowser` entries name no
session, so a signed request is refused both operations as `not_found`, recording nothing.

## Tests

- **In effect:** option, saved, default, in that order, for the database's window, and option, then
  default, for the files' keep; `AuditOptions` carrying an option given or not; both options
  accepting 0 to their maximum and refusing beyond, from the shared constants, the database's as its
  input schema does.
- **Saving:** the window set, cleared with `null`, and left out; set while the option sets it,
  refused as `invalid_input`; a field the input does not name, `keep_days` among them, ignored;
  refused without a recent sign-in, by a key, and by a signed request; `setAuditSettings` with its
  values, and none for a save that changes nothing; a save clearing it leaving the row, read as
  nothing saved.
- **Shortening:** lengthening always saved, 0 counting as longest, with no confirmation; shortened
  with a configured sink holding its cursor, with no confirmation; and with none, with only a cursor
  kept for a sink no longer configured, and with a configured sink whose cursor was forgotten,
  refused unconfirmed, `confirm_removal` false included, as `invalid_input` on `confirm_removal`
  with `would_remove` counting what it would remove, changing nothing, and saved once confirmed;
  clearing to a shorter default counting as shortening; `removableEvents` counting what a pass
  removes, a kept cursor's hold and a clock stepped back included; and a confirmed shortening with
  no sink removing what it counted only once the warning has stood 5 days under it, though an older
  window's warning had nearly run.
- **The migration:** its frozen hash; the `CHECK` refusing a window beyond its bounds.
- **Applying:** a save shortening the database's window, then a sweep pass, removing what falls past
  it with no restart; a keep of 0 removing no renamed file, which fails without the guard.
- **The warning and the prune agree:** on a fake clock, at each edge of the warning's conditions (a
  millisecond before 5 days ahead of due, at it, once due, retention 0, a cursor kept for a sink no
  longer configured, an empty log, a retention under 5 days), `auditWarning` and a prune pass run
  over the same log: the pass removes the oldest event exactly when the warning's `deletes_at` has
  passed, and nothing where no warning stands or a cursor holds it.
- **The 5 days' wait:** history older than the default warned of at once and removed 5 days after
  the first pass, not before, as on an upgrade; a window of 1 day waiting 5; a shorter window
  waiting 5 days again; a warning stopped by a cursor and standing again once it is forgotten
  waiting 5 days again; a pass removing the last event due, then a restart once the next one's
  warning stands, waiting 5 days from the restart; the read answering the wait without writing the
  record; the record's `CHECK`s; and `forget-sink` of the last cursor naming the window that
  applies, the default included, unless it is 0.
- **Coverage:** a driver for `saveAuditSettings` in the coverage test, and its event validating
  against the class schemas.
- **Policy:** the two entries, the grantable scopes unchanged; the read writing nothing.
- **Sink setup:** every option `auditSinkSetup`'s text names, and `auditGroupSetup`'s, is one of
  `agention serve`'s option declarations, by name, taking an argument exactly where it shows one.
- **The web UI:** unit tests of Retention (each source, the server's refusal shown at the field, the
  confirmation asked from Save and from Use the default, naming the count, confirmed with
  `confirm_removal`, cancelled by its button and by Escape with nothing more sent, focus moving into
  it and back, and dropped when the field changes; the recent sign-in offer, the files' keep
  read-only), Delivery's setup for each kind not set up, and the warning (shown, dismissed in this
  browser, shown again under another window, storage refused showing it, the link); browser tests
  saving a window and finding the event, and the warning above the thread list at a phone's width,
  not covering the list.
- **The OpenAPI document:** regenerated, and its parity test.

## Permanent docs

- `docs/api/openapi.json`, regenerated; `docs/operator-api.md`, reading the audit settings with
  `audit:read`.
- `A/scopes.ts:63`, `settings:write`'s description, which names only the voice settings, gaining the
  audit log's retention.
- `docs/operator-guide.md`: the options tables (`--audit-keep-days` 0 to 3,650 with every file kept
  by default, `--audit-retention-days` winning over Settings), "Audit log" and its Retention
  (setting the database's window in Settings, shortening it with no sink once confirmed and after
  the 5 days' warning, the files' keep an option alone, a shorter window outliving a sink forgotten
  later, the warning and its dismissal in each browser, the files keeping every file and the disk
  that costs), the upgrade note that files are no longer removed after 30, and its `forget-sink`
  text, which with `agention audit forget-sink --help` says that a window saved shorter stays in
  effect.
- `docs/web-ui.md` "Settings": Retention, Delivery's setup, and the warning.
- `docs/architecture.md` "Audit tables" (`audit_settings`), "Audit log" (the window read at use,
  shortening with no sink refused until confirmed, the warning), and the sweep.
- `SECURITY.md` "Audit log": "Who reads it", what a key holding `audit:read` now reads (above); the
  shortening rule, a stolen recent session able to shorten with no sink once confirmed but removing
  nothing before the 5 days' warning, the files' keep an option alone, and the option pinning the
  window; and where the database's window comes from. "Configuration" says the same of the window
  beside its sink sentence, which stands.
- A new ADR, now that the operator has accepted R8 (ask 29): the 30-day default and the 5 days'
  wait, the window's rule (the option wins over Settings, which wins over the default), shortening
  with no sink once confirmed, and the files' keep staying an option, as ADR 0006 already has it;
  ADR 0006 marked as superseded in part, as `CONTRIBUTING.md` "Architecture decision records" asks.
- `docs/review-checklist.md` A20: reading the log becomes three general operations under
  `audit:read`; the database's window read only through `auditSettingsInEffect`, and saved under the
  shortening rule, a shortening with no sink needing its confirmation. Its "no API key, agent or
  browser can change one" stands.
- `docs/live-testing.md`: the warning on a disposable local instance, naming the date 5 days on,
  saving a window, and confirming a shorter one with no sink.
- The default of 30 days, and the 5 days' wait, in the operator guide's options tables, Retention,
  and Upgrading, `serve --help`, `forget-sink`'s help and its message, SECURITY.md "Audit log",
  `docs/architecture.md`, `docs/operator-api.md`, `docs/web-ui.md`, and review check A20.
- The usage text in `S/cli.ts:77-86`, and `forget-sink`'s (`S/cli.ts:146-158`).

## Commit sequence

1. `docs(sdd): design audit retention under Settings` (this document, the FRD's ruling, and the
   plan).
2. `feat(server): set the audit log's retention in Settings`: the bounds, the options as given, the
   migration, the settings and their operations, the shortening rule, the prune reading at use, the
   files' guard, the warning, their tests, the OpenAPI document, and the server's docs.
3. `feat(web): edit the audit log's retention and show sink setup in Settings, and warn before removal`:
   Retention, Delivery's setup, the warning, their tests, and `docs/web-ui.md`.
4. `feat(server): keep audit events 30 days by default, never removing the last copy unwarned`: the
   default, the warning's record and the prune's wait, their tests, and the docs that state either.
5. `feat: confirm a shorter audit retention with no sink, asked in Settings`: the confirmation and
   the refusal's count, Settings asking first, their tests, the OpenAPI document, the ADR, and the
   docs that state the shortening rule.
6. `docs(sdd): settle audit retention's R8, a shortening with no sink confirmed`: R8 and its ruling
   in the FRD, this document, and the plan.

## Out of P4

- Setting up sinks in Settings. Sinks stay configured where the server starts (FRD R12 and R16), and
  Settings shows each one's state and the options that set one up, as the operator ruled on
  2026-12-14.
- A file sink on by default, which the operator did not pick.
- A dismissal kept on the server for every browser, which ask 17's answer, "This browser", leaves
  out.

## Decisions

Q6 and Q9 are the operator's questions, asks 17 and 16 of thread 512, Q6 answered as recommended and
Q9 answered "Confirm only", which R8 carries since ask 29; the others are the lead's to rule. Each
records the option taken and those considered.

### Q1. The option wins, and Settings cannot save under it

Taken: a window an option sets is read-only in Settings and refused by the save, as voice treats its
environment's fields. Considered: saving under an option, shown as "saved, not in effect", which
lets a value wait for the option's removal but shows a form whose save changes nothing now.

### Q2. Two general operations

Taken: `readAuditSettings` and `saveAuditSettings`, beside the log's reads. Considered: fields of
`readSettings` and a save beside voice's under `/settings`, which `browser` keeps from keys, so a
key holding `audit:read` could not read the windows; web-only routes, which ADR 0011 keeps to the
browser's own mechanics; and the warning as a field of `countAttention`, which needs no request of
its own, but whose one `olderAnswer` (`S/http/general-operations.ts:229`, applied by
`S/http/operations.ts:281-284` against a single version) already removes version 11's field, and
which answers counts for the tabs, not notices.

### Q3. Files keep every file with 0

Taken: `--audit-keep-days 0` keeps every file, the default, as 0 keeps every event for the database.
Considered: keeping every file only while the option is left out, which leaves no value of the
option that means it.

### Q4. Read at use

Taken: the prune reads the window in each batch's transaction. Considered: the settings held in
memory and updated by the save, which needs a hook from the web request to the sweep and the sink,
and a second copy a restore would leave stale.

### Q5. The warning's conditions

Taken: no cursor at all, a retention not 0, and the oldest event due within 5 days, which is exactly
when the prune will remove an event no sink received; the database's removals only, as the lead
decided. Considered: warning whenever no sink is configured, which with a cursor kept would warn of
a removal that cannot happen; and counting a failing or paused sink as none, which retention already
waits for.

### Q6. Dismissed in this browser, per window

The operator's ask 17, answered "This browser": the dismissal is kept in the browser's storage,
under the window it was dismissed under. Considered: kept on the server per operator, which follows
the operator to every device but costs a table, an operation, and its audit event; keyed to the
oldest event, which shows it again every 10 minutes; and kept for good, which hides a shorter window
later. As taken, a warning dismissed before a sink was set up does not come back in that browser
when the sink is later forgotten under the same window.

### Q7. Where it shows

Taken: above every signed-in view, in the page's flow. Considered: only in Settings, which the
operator does not visit unprompted; and in the banner, which stays on screen as the page scrolls and
would hold a phone's height for as long as the warning stands.

### Q8. Recording the values

Taken: `setAuditSettings` records the window's value before and after. Considered: only which fields
changed, as voice records, which hides the number a SIEM needs.

### Q9. Shortening with no sink, once confirmed

The operator's ask 16, "Confirm only", which R8 states since ask 29: the server always lets Settings
lengthen the database's window, and shortens it with no confirmation while a configured sink has its
cursor. Any other shortening removes events no sink holds, so the save needs `confirm_removal`, and
without it is refused as `invalid_input` on `confirm_removal` with `would_remove`, the count of what
it would remove, which Settings names as it asks. The server holds the rule, not the web UI alone,
so a client of the general API confirms as the browser does; and the 5 days' wait still applies, so
a confirmed shortening with no cursor removes nothing until the warning has stood 5 days under it.
Accepted cost, as ask 16 named it: a stolen session with a recent sign-in can confirm. Considered:
refusing any shortening with no sink, leaving it to `--audit-retention-days`, which the operator did
not pick; a confirmation the web UI alone asks, which no server rule holds; binding the confirmation
to the count shown, refused when the count has changed since, which only the passage of time moves
between the refusal and the confirmation, and which would add a second refusal without changing what
the operator decides; and Settings only ever lengthening, which leaves every shortening to the
command line even where a sink holds every copy.

### Q10. The files' keep stays an option

Taken: the files' keep is not saved in Settings, which shows it read-only with how to change it, and
is the option, else the default, as before P4; the lead's ruling of 2026-12-09. No sink makes
shortening it from Settings safe, since a sink set up later starts at the oldest event the database
still keeps and never received what was pruned before it, and lengthening alone is no use: the
default, every file, is already the longest, so Settings could never put a number in effect.
Considered: saving it in Settings, lengthening only, which leaves a field whose every save of a
number is refused, and a setting of a sink saved from the browser, against FRD R16; and shortening
it while stdout or OTLP is set up, which no sink makes safe.

### Q11. The warning's record, kept by the prune

The operator's ask 8, "Never delete without 5 days' warning", leaves where the warning's time is
kept to the design. Taken: in `audit_settings`, written by the prune, keyed to the window, and
cleared when the warning stops, a save changes the window, or a cursor opens or is forgotten
([The 5 days' wait](#the-5-days-wait)). Considered: the time the warning would have started, the
oldest event's due time less 5 days, computed with no record, which on an upgrade lies in the past
and so gives no wait; a record written by the reads, which would make reading the log write (review
check A18) and start the wait only once someone looked; a record kept for good once written, which
lets a shorter window, or a sink forgotten later, remove at once under an older warning's 5 days;
and the browser's dismissal, which is per browser and cannot gate the server. The operator's other
options, keeping 365 for servers whose log began before the change, and applying 30 at once with a
release note, were not picked.
