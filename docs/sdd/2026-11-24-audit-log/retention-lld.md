# Audit log: P4 Low-Level Design, retention under Settings

- Status: Reviewed on 2026-12-09, with the lead's direction from that review applied. It follows the
  operator's ruling of 2026-12-09 on which defaults change (FRD rulings, "Retention only"). Three of
  the operator's questions in Agention thread 512 are open and assumed as recommended: ask 7, what
  "under settings" covers ("Edit retention, show sink setup"); ask 16, when Settings may shorten a
  window ("Refuse where nothing else holds them"); and ask 17, where a dismissal of the warning is
  kept ("This browser"). Ask 8, how an upgraded server meets a lower default, is open, so the
  database's default stays at 365 days ([What ask 8 plugs into](#what-ask-8-plugs-into)). Ask 18,
  accepting amended wording of FRD R8 and R16, which this design conflicts with as they stand
  ([The requirements this changes](#the-requirements-this-changes)), blocks P4's merge.
- Date: 2026-12-09
- Requirements: [FRD](frd.md) R8, R9, R12, R13, and R16, and its rulings; architecture:
  [HLA](hla.md) "The table" (its Retention), "Configuration", and "Delivery"; plan item: P4 in
  [the plan](plan.md). Built on the P1 and P2 designs, [`audit-lld.md`](audit-lld.md) and
  [`audit-read-lld.md`](audit-read-lld.md), and on the general API (ADR 0011) and its version rule
  (ADR 0013).
- Base: e027f8cd, the top of the open stack (#318, #328, and #331). `S/` is `apps/server/src/`, `A/`
  is `packages/api/src/`, and `W/` is `apps/web/src/`; every `file:line` is at that commit.

P4 moves the audit log's two retention windows under Settings, so the operator can let the sinks
hold the full record while the database keeps what Settings' viewer needs: the database's window
(`--audit-retention-days`) and the file sink's (`--audit-keep-days`), each saved in the database
behind a recent sign-in, with an option given to `agention serve` still winning and Settings saying
so. Settings may lengthen either window, and shorten one only where a sink holds what it would
remove. The files keep every renamed file by default. Settings shows each sink's state and, for a
sink not set up, exactly what to add to `agention serve`. A warning, dismissible in each browser,
tells the operator when the server is within 5 days of removing events no sink holds, and sends them
to Settings to set one up. Code and permanent docs written from this design state behavior in their
own words, without requirement numbers or pointers here.

## Where the code goes

| Where                                       | Holds                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `A/audit.ts`                                | the two windows' bounds and defaults, the settings' answer and input schemas, and each sink kind's setup     |
| `S/audit/settings.ts` (new)                 | `auditSettingsInEffect`, and the store's `readAuditSettings` and `saveAuditSettings`                         |
| `S/audit/retention.ts`                      | `auditWarning`, beside the prune                                                                             |
| `S/audit/serve-options.ts`                  | the two options read as given, without their defaults, and the bounds from `A/audit.ts`                      |
| `S/audit/sinks/file.ts`                     | the files kept read at each prune, and a guard so that 0 removes none                                        |
| `S/store/sweep.ts`                          | each pass pruning under the window in effect then                                                            |
| `S/audit/actions.ts`                        | `setAuditSettings`                                                                                           |
| `S/http/audit-operations.ts`                | the two operations                                                                                           |
| `S/http/operations.ts`, `S/http/app.ts`     | `Services.auditOptions`, the windows given on the command line                                               |
| `S/policy.ts`                               | their entries                                                                                                |
| `S/cli.ts`                                  | the usage text; `agention serve` giving the options to the sweep, the file sink, and `createApp`             |
| `S/database/migrations.ts`                  | P4's migration: `audit_settings`                                                                             |
| `W/views/settings/AuditLog.tsx`             | Retention, Delivery listing every kind with its setup, and the record note naming the window and the warning |
| `W/App.tsx` and a new `W/audit-warning.tsx` | the warning above every signed-in view, and its dismissal in this browser                                    |

## The two windows

| Setting          | Option                     | Bounds           | Default                | What it governs                                                   |
| ---------------- | -------------------------- | ---------------- | ---------------------- | ----------------------------------------------------------------- |
| `retention_days` | `--audit-retention-days N` | 0 to 36,500 days | 365 (unchanged, ask 8) | events the database removes once every sink has them; 0 keeps all |
| `keep_days`      | `--audit-keep-days N`      | 0 to 3,650 files | 0, keeping every file  | renamed daily files the file sink keeps; 0 keeps every one        |

**What is in effect** is, for each, the option when `agention serve` was given it, else the value
saved in Settings, else the default: the rule voice follows for its environment
(`S/store/voice-settings.ts:89`), with the command line in the environment's place. One function
answers it, `auditSettingsInEffect(db, options)`, and every reader calls it: the prune, the file
sink, the operations, and the warning, so none can disagree.

**The bounds are one constant each**, `auditRetentionDays` and `auditKeepDays` in `A/audit.ts`,
which `auditFlags` reads for the options (`S/audit/serve-options.ts:65-72`, today reading
`maxRetentionDays` and `maxKeepDays` from `S/audit/retention.ts:13` and `S/audit/sinks/file.ts:45`),
the input schema reads for Settings, and the migration's `CHECK`s state. So an option and Settings
accept exactly the same values.

**Files keep everything by default.** `--audit-keep-days` gains 0, keeping every renamed file, as
`--audit-retention-days 0` keeps every event, and left out it now means 0 unless Settings saved a
number ([decision Q3](#q3-files-keep-every-file-with-0)). A number still keeps only the newest that
many. `defaultKeepDays` becomes 0 (`S/audit/sinks/file.ts:44`). **0 needs a guard:** `#prune`
removes every renamed file past the first `keepDays` with `rotated.slice(this.#keepDays)`
(`S/audit/sinks/file.ts:252-261`, the slice at `:258`), so with 0 as it stands it would remove every
one; `#prune` must return before it lists the directory when the files kept are 0. The option still
needs `--audit-dir`; the value saved in Settings applies whenever the file sink is configured, and
is kept while it is not.

**An option is read as given.** `auditFlags` stops filling in the defaults
(`S/audit/serve-options.ts:82`, `:85`): `AuditOptions` carries `retentionDays` and `file.keepDays`
as `number | undefined`, given or not, and `agention serve` hands them to the sweep, the file sink,
and `createApp` as `Services.auditOptions`, beside `Services.auditSinks`
(`S/http/operations.ts:114`), as delivery 3 gave handlers the server's configuration. Tests and
`app.request` give none, so the saved value or the default is in effect.

### The migration

Appended after the last migration when it lands, with its frozen hash:

```sql
-- The audit log's settings saved in Settings, in one row made by the first
-- save and kept from then on: each null until saved, or once cleared, which
-- leaves the default in effect. agention serve's own option, when given,
-- wins over each. retention_days is how many days the database keeps events,
-- 0 keeping them forever; keep_days how many renamed daily files the file
-- sink keeps, 0 keeping every one.
CREATE TABLE audit_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER CHECK (retention_days IS NULL OR retention_days BETWEEN 0 AND 36500),
  keep_days INTEGER CHECK (keep_days IS NULL OR keep_days BETWEEN 0 AND 3650)
) STRICT;
```

- The `CHECK`s enforce the bounds where the values persist. `voice_settings` has none
  (`S/database/migrations.ts:432-438`), and its rules can tighten between releases, so `readRow`
  checks its row on every read (`S/store/voice-settings.ts:71-85`); here a release that moves a
  bound moves its `CHECK` in a migration of its own, so a reader can trust a stored value.
- No row, and a row of nulls, both mean nothing is saved. A save clearing both leaves the row.
- Nothing in it is secret, so its writes do not erase.

## The operations

| Operation           | Method and path        | Scope            | Policy entry    | Does                                                              |
| ------------------- | ---------------------- | ---------------- | --------------- | ----------------------------------------------------------------- |
| `readAuditSettings` | `GET /audit/settings`  | `audit:read`     | `operator`      | the windows, where each comes from, the oldest event, the warning |
| `saveAuditSettings` | `POST /audit/settings` | `settings:write` | `recentBrowser` | lengthens either window, shortens it where a sink holds what goes |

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
  keep_days: { value: number; source: "option" | "settings" | "default" };
  oldest_event_at: string | null; // when the oldest event the database keeps was recorded
  warning: { deletes_at: string } | null; // when the oldest event falls due, no sink holding it
}
```

`value` is the window in effect, 0 keeping everything; `source` is where it comes from. The bounds
are `A/audit.ts`'s constants, which the web UI imports. The warning's window is `retention_days`'
own value.

### Saving

The input is `{ retention_days?: number | null, keep_days?: number | null }`, strict: a field left
out keeps what is saved, a number in its bounds saves it, and `null` clears it, leaving the default
in effect. In one transaction, with `authorizeCall` and `authorizeScope` first, as
`saveVoiceSettings` (`S/store/voice-settings.ts:160-219`):

- **A window the option sets** is refused as `invalid_input`, "is set by agention serve's
  `--audit-retention-days`, so leave it out", as voice refuses a field its environment supplies
  (`S/store/voice-settings.ts:171-175`); Settings shows such a window as set there, read-only, and
  says how to change it ([decision Q1](#q1-the-option-wins-and-settings-cannot-save-under-it)).
- **Lengthening is always allowed; shortening only where a sink holds what it removes**
  ([decision Q9](#q9-shortening-only-where-a-sink-holds-what-goes), the operator's ask 16, assumed).
  A field shortens its window when the value it would put in effect, a number or, for `null`, the
  default, is less than the value in effect now, 0 counting as longer than any number:
  - the database's window shortens only while a sink is set up: a kind in `Services.auditSinks` with
    its row in `audit_sinks`. The prune then removes only events every cursor has passed
    (`S/audit/retention.ts:31-34`), each delivered to that sink;
  - the files' keep shortens only while another sink, stdout or OTLP, is set up with its row in
    `audit_sinks`, so the events in the files it removes also went to that sink. One that sink has
    not yet delivered is still in the database, whose prune waits for its cursor. Stdout counts as
    OTLP does: either hands each event to something outside the server, and what keeps it there is
    the operator's own pipeline.
  - Otherwise the save is refused as `invalid_input` on that field, saying why and what to do: set
    up a sink (Settings, Audit log's Delivery shows how), or give `agention serve` the window's
    option, which sets it whatever the sinks.
- **The row** takes the fields given, made by the first save, and is kept, nulls and all.
- **Recorded**, when what is saved changed, as `setAuditSettings`; a save that changes nothing
  records nothing, as `renameTag` to its own name records nothing (`audit-lld.md` "Not recorded").

### What it records

| Action             | Class, activity | `resources` and their `data`                                                                                                                             |
| ------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setAuditSettings` | 6003, 3 Update  | the audit settings, `data` `{ changed, retention_days, keep_days, previous }`: the fields changed, the saved values after (null for cleared), and before |

- The resource kind `audit_settings`, `uid` `audit_settings`, no `name`, joins the kinds in
  `audit-lld.md` "Resources and entities", as `voice_settings` is there.
- Unlike voice's (`S/audit/actions.ts:420-422`), which names only the fields changed since a key
  could be among them, these values are recorded: none is secret, and a SIEM watching for the log's
  retention cut short needs the number ([decision Q8](#q8-recording-the-values)).
- A window changed by restarting with another option records nothing, as the server's configuration
  never does (FRD, "Out of scope").

### The version

Two operations are a change to the general API's contract. At e027f8cd version 12 is unreleased
(`A/general-api.ts:13`; v0.10.0 serves 11), so P4 joins 12 if it merges before a release serves 12,
else it is 13 with `oldest` 10; the pull request states which, read from the releases at merge, as
P2's did. The operations are new, so a client of an older version never calls them, and no older
answer is needed.

## Applying a change while the server runs

Nothing waits for a restart. Each reader asks `auditSettingsInEffect` when it acts, so the database
row is the one place a change lands:

- **The prune** reads the window inside each batch's transaction: `sweepRegularly` takes the options
  given rather than a number (`S/store/sweep.ts:62-69`), and `pruneAuditEvents` reads the window in
  effect where it now multiplies a fixed number (`S/audit/retention.ts:39`); its cutoff stays
  `now - retention`. A save takes effect at the next pass, within 10 minutes (`sweepInterval`,
  `S/store/sweep.ts:18`), and Settings says so.
- **The file sink** takes `keepDays` as a function, `() => number`, read at each of its prunes. Its
  first prune moves from opening (`S/audit/sinks/file.ts:95`), which runs before the database opens
  (`S/cli.ts:405`), to its first write, which follows the dispatcher's start; its others stay at
  each rotation (`:199`). A lowered value removes files at the next rotation, the first write of a
  later UTC day, and Settings says so.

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
- **Where the options come from.** Each kind's setup, its options with their example arguments and
  its environment variable, is data in `A/audit.ts`, `auditSinkSetup`, which the web UI renders.
  `otlpHeadersVariable` moves there from `S/audit/serve-options.ts:40`, so the server and Settings
  name the same variable, and a test holds every option `auditSinkSetup` names to one
  `agention serve` parses. The prose around them is the web UI's own.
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

`deletes_at` is `oldest.time + retention`; once past, the prune is removing events at each pass, and
the warning says so rather than counting down. With a retention of 5 days or less it stands whenever
the log holds an event, which is true: every event is then removed within 5 days. A sink configured
but failing or paused holds its events back, so no warning stands for it; its own state in Delivery
says why the database grows.

`auditWarning(db, retentionDays, now)` in `S/audit/retention.ts` answers it, beside the prune, whose
cutoff stays its own. The two agree because they read the same three facts by the same rule, and the
edge tests hold them to it: at each edge, a prune pass removes the oldest event exactly when the
warning says it is due, and removes nothing while no warning stands. Ask 8's "never delete without 5
days' warning" would make the prune wait on the warning, joining them
([What ask 8 plugs into](#what-ask-8-plugs-into)).

**It warns only of the database's removals,** as the lead decided on 2026-12-09. The files keep
every renamed file by default, and Settings shortens their keep only while another sink receives the
same events, so the files' removals need no warning of their own; an option given to `serve` that
removes files is the operator's own choice at the command line.

### Where it shows

- **Above every signed-in view**, at the top of the page's content, beneath the banner, in the
  page's flow so it scrolls away rather than covering anything: "No audit sink keeps a copy of
  Agention's audit log. From DATE, the server removes events older than N days." (or, once due, "The
  server is removing events older than N days, and no audit sink keeps a copy."), then Set up a
  sink, which goes to Settings, Audit log's Delivery, and Dismiss. It takes no focus and is not a
  live region: it is there when the page loads, not news arriving.
- **It reads** `readAuditSettings` through `useResource`, which refreshes every 10 seconds while the
  page is visible and when it regains focus (`W/data.ts:137-144`). Like the attention counts
  (`W/attention.tsx:23-33`), it also refreshes at once when a change the page makes lands
  (`changeLanded`), so a window saved in Settings moves it without waiting. It is a small read: the
  saved row, whether `audit_sinks` holds a row, and the oldest event by its primary key.
- **Settings, Audit log always says it** in the record note, dismissed or not, since that is where
  the operator goes to act on it; dismissing hides only the notice above every view.

### Dismissed in this browser

The dismissal is this browser's, as the operator's ask 17 is assumed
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
2. **Retention**, new: the two windows, each a whole number with its bounds, and its source beneath
   it: set by `--audit-retention-days` when the server started, read-only, with what to change
   there; saved here, with Use the default; or the default. The files' window says it applies while
   `--audit-dir` is given. While no sink is set up for a window to shorten under, its field says so
   beside it, with a link to Delivery, and the server's refusal is shown if a save meets it. Save,
   under the recent sign-in offer every Settings change to a secret uses
   (`W/views/settings/RecentSignIn.tsx`), says that a shorter window removes what falls past it
   within 10 minutes, or for the files at the next daily rotation.
3. **Delivery**, every kind, with its setup ([above](#sink-setup-in-settings)).
4. **Events**, as now.

## What ask 8 plugs into

Ask 8 decides how a server that relied on today's 365 meets a lower default. Each answer is a small
change at a place this design leaves for it:

- **Just apply it:** `defaultRetentionDays` (moved to `A/audit.ts`) becomes 30, and the
  documentation and release notes say so. On an upgraded server with no sink and no saved window,
  the first pass after the start removes every event older than 30 days, with the warning standing
  only from then on.
- **Existing servers keep 365:** the same change, and in its migration a column of its own,
  `audit_settings.kept_retention_days`, set to 365 for every database that has ever recorded an
  event (one with an `audit_events` row in `sqlite_sequence`) and has no saved window. It sits
  between the saved value and the default in the order of what is in effect, and answers as a source
  of its own, `former_default`, which Settings shows as "kept at 365 days, the default when this
  server's log began", never as saved there; a save replaces it. A new `source` value is a change to
  the contract under ADR 0013, which that change's version carries.
- **Never delete without 5 days' warning:** the prune and the warning join. With no cursor, the
  prune removes nothing until the warning has stood for 5 days: `audit_settings` gains
  `warning_since`, written by the sweep's pass when it first finds the warning standing under the
  window in effect, making the row if there is none (a row of nulls saves nothing), and cleared when
  the warning stops or the window changes; the cutoff waits until `warning_since + 5 days`, and
  `deletes_at` becomes the later of that and the oldest event's due time. That changes what
  `deletes_at` means, a change to the contract under ADR 0013. Whether a warning no one has looked
  at counts as given is then the operator's to say.

P4 builds none of these and changes no default but the files'.

## The requirements this changes

As accepted, FRD R8 says the database's retention period is "set by a `serve` option", and FRD R16
says "Sinks are configured only where the server is started. No API key, agent or browser can add,
change or remove one." This design conflicts with both: Settings saves the database's window, which
R8 gives to an option alone, and Settings sets the file sink's keep, a setting of a sink, from the
browser, which R16 forbids. ADR 0006 says the same as R16 ("no API key, agent or browser can change
a sink"), as do SECURITY.md "Configuration" and review check A20 ("no API key, agent or browser can
change one").

The operator's ruling ("put this under settings") and ask 7's assumed option ask for it, but neither
amends the requirements. So P4 does not merge until the operator accepts amended wording of R8 and
R16 (ask 18), which the lead records in the FRD; only then does a new ADR record the decision,
narrowing ADR 0006's statement for the file sink's keep as ADR 0006 narrowed two of ADR 0001's, and
do SECURITY.md and A20 change with it.

## Security

- **Settings cannot remove the last copy.** The server refuses any save that shortens a window
  unless a sink holds what the shorter window removes ([Saving](#saving)): the database's window
  only while a configured sink has its cursor, so the prune removes only events every cursor has
  passed; the files' keep only while another sink, stdout or OTLP, receives the same events, any it
  has not yet delivered still held by the database. With no sink, Settings can only lengthen. This
  is enforced in the save's transaction, not by the web UI, so a browser session, however recent its
  sign-in, removes nothing that has not left for a sink, and every shortening's `setAuditSettings`
  event is itself delivered to that sink.
- **What remains, behind a recent sign-in:**
  - **lengthening** either window, which removes nothing but grows the database or the audit
    directory on the server's disk, as far as 0, keeping everything;
  - **shortening while a sink holds copies**, which removes Agention's own copies early, so
    Settings' viewer shows less, while the delivered copies, the log's evidence (FRD R9), stay as
    each destination keeps them. A destination's own retention, and what an OTLP partial success
    rejected for good, are outside Agention's sight, as the record note already says.
- **Options pin the windows.** An operator who wants either window out of the browser's reach gives
  its option, which Settings cannot change or save under.
- **No sink is set from the browser.** Settings shows only the options to add, all static; no answer
  carries a sink's destination, which stays the operator's command line.
- **What `audit:read` now reads.** A key holding it reads, beside the log and the sinks' delivery,
  both windows in effect and where each comes from, the oldest event's time, and whether the warning
  stands and when its oldest event falls due; and, in the log, every `setAuditSettings` event's
  saved values before and after. No key can save, since `recentBrowser` names a passkey only.
  SECURITY.md "Who reads it" says so.

## Agents

No agent route, tool, or answer changes. The policy's `operator` and `recentBrowser` entries name no
session, so a signed request is refused both operations as `not_found`, recording nothing.

## Tests

- **In effect:** option, saved, default, in that order, for each window; `AuditOptions` carrying an
  option given or not; both options accepting 0 to their maximum and refusing beyond, from the same
  constants as the input schema.
- **Saving:** each field set, cleared with `null`, and left out; a window the option sets refused as
  `invalid_input`; refused without a recent sign-in, by a key, and by a signed request;
  `setAuditSettings` with its values, and none for a save that changes nothing; a save clearing both
  leaving the row of nulls, read as nothing saved.
- **Shortening:** lengthening always saved, 0 counting as longest; the database's window shortened
  with a configured sink holding its cursor, and refused with none, with only a cursor kept for a
  sink no longer configured, and with a configured sink whose cursor was forgotten; the files' keep
  shortened with the OTLP sink set up and refused with only stdout or none; clearing to a shorter
  default counting as shortening; each refusal on its field, changing nothing.
- **The migration:** its frozen hash; the `CHECK`s refusing a window beyond its bounds.
- **Applying:** a save shortening the database's window, then a sweep pass, removing what falls past
  it with no restart; a lowered `keep_days` removing renamed files at the next rotation, and 0 none,
  which fails without the guard; the file sink's first prune at its first write.
- **The warning and the prune agree:** on a fake clock, at each edge of the warning's conditions (a
  millisecond before 5 days ahead of due, at it, once due, retention 0, a cursor kept for a sink no
  longer configured, an empty log, a retention under 5 days), `auditWarning` and a prune pass run
  over the same log: the pass removes the oldest event exactly when the warning's `deletes_at` has
  passed, and nothing where no warning stands or a cursor holds it.
- **Coverage:** a driver for `saveAuditSettings` in the coverage test, and its event validating
  against the class schemas.
- **Policy:** the two entries, the grantable scopes unchanged; the read writing nothing.
- **Sink setup:** every option `auditSinkSetup` names is one `agention serve` parses, and its
  variable the one it reads.
- **The web UI:** unit tests of Retention (each source, a field held from shortening with no sink,
  the server's refusal shown, the recent sign-in offer), Delivery's setup for each kind not set up,
  and the warning (shown, dismissed in this browser, shown again under another window, storage
  refused showing it, the link); browser tests saving a window and finding the event, and the
  warning above the thread list at a phone's width, not covering the list.
- **The OpenAPI document:** regenerated, and its parity test.

## Permanent docs

- `docs/api/openapi.json`, regenerated; `docs/operator-api.md`, reading the audit settings with
  `audit:read`.
- `A/scopes.ts:63`, `settings:write`'s description, which names only the voice settings, gaining the
  audit log's retention.
- `docs/operator-guide.md`: the options tables (`--audit-keep-days` 0 to 3,650 with every file kept
  by default, both options winning over Settings), "Audit log" and its Retention (setting the
  windows in Settings, shortening only where a sink holds what goes, the warning and its dismissal
  in each browser, the files keeping every file and the disk that costs), and the upgrade note that
  files are no longer removed after 30.
- `docs/web-ui.md` "Settings": Retention, Delivery's setup, and the warning.
- `docs/architecture.md` "Audit tables" (`audit_settings`), "Audit log" (the window read at use,
  shortening refused where nothing else holds what goes, the warning), and the sweep.
- `SECURITY.md` "Audit log": "Who reads it", what a key holding `audit:read` now reads (above);
  "Configuration", once ask 18 is answered, the windows saved in Settings and the file sink's keep
  among them; and the shortening rule and options pinning the windows.
- A new ADR, written once the operator has accepted the amended R8 and R16 (ask 18): the windows'
  rule (an option wins over Settings, which wins over the default), shortening only where a sink
  holds what goes, and narrowing ADR 0006's "no API key, agent or browser can change a sink" for the
  file sink's keep.
- `docs/review-checklist.md` A20: reading the log becomes three general operations under
  `audit:read`; its "no API key, agent or browser can change one" narrowed for the file sink's keep,
  once ask 18 is answered; and the windows read only through `auditSettingsInEffect`.
- `docs/live-testing.md`: the warning on a disposable local instance, and saving a window.
- The usage text in `S/cli.ts:77-86`.

## Commit sequence

1. `docs(sdd): design audit retention under Settings` (this document, the FRD's ruling, and the
   plan).
2. `feat(server): set the audit log's retention in Settings`: the bounds, the options as given, the
   migration, the settings and their operations, the shortening rule, the prune and file sink
   reading at use with the files' guard, the warning, their tests, the OpenAPI document, and the
   server's docs.
3. `feat(web): edit the audit log's retention and show sink setup in Settings, and warn before removal`:
   Retention, Delivery's setup, the warning, their tests, and `docs/web-ui.md`.

## Out of P4

- The database's default of 30 days, which waits on ask 8 ([above](#what-ask-8-plugs-into)).
- Setting sinks in Settings, which FRD R12 and R16 rule out and ask 7 leaves for later.
- A file sink on by default, which the operator did not pick.
- A dismissal kept on the server for every browser, which ask 17's assumed answer leaves out.

## Decisions

Q6 and Q9 are the operator's questions, asks 17 and 16 of thread 512, assumed as recommended; the
others are the lead's to rule. Each records the option taken and those considered.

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

Taken: `--audit-keep-days 0` and a saved 0 keep every file, the default, as 0 keeps every event for
the database. Considered: keeping every file only while the option is left out, which leaves no way
to pin "every file" with an option over a number saved in Settings, and no value for Settings to
save it with.

### Q4. Read at use

Taken: the prune reads the window in each batch's transaction and the file sink at each of its
prunes. Considered: the settings held in memory and updated by the save, which needs a hook from the
web request to the sweep and the sink, and a second copy a restore would leave stale.

### Q5. The warning's conditions

Taken: no cursor at all, a retention not 0, and the oldest event due within 5 days, which is exactly
when the prune will remove an event no sink received; the database's removals only, as the lead
decided. Considered: warning whenever no sink is configured, which with a cursor kept would warn of
a removal that cannot happen; and counting a failing or paused sink as none, which retention already
waits for.

### Q6. Dismissed in this browser, per window

The operator's ask 17, assumed as "This browser": the dismissal is kept in the browser's storage,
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

Taken: `setAuditSettings` records the windows' values before and after. Considered: only which
fields changed, as voice records, which hides the number a SIEM needs.

### Q9. Shortening only where a sink holds what goes

The operator's ask 16, assumed as "Refuse where nothing else holds them": the server always lets
Settings lengthen a window, and shortens the database's only while a configured sink has its cursor
and the files' only while another sink, stdout or OTLP, receives the same events, any other
shortening taking a `serve` option. Considered: shortening allowed whenever, with a confirmation in
the web UI, which no server rule holds and which lets a recent sign-in remove events delivered
nowhere; and Settings only ever lengthening, which leaves every shortening to the command line even
where a sink holds every copy.
