# 17. Audit retention under Settings, warned before removal

Date: 2026-12-14

## Status

Accepted. Supersedes in part, in [ADR 0006](0006-audit-log.md), "Retention by age, after every sink
has delivered": the database keeps events 30 days by default rather than 365, the window can be
saved in Settings where no `serve` option sets it, and with no sink's cursor nothing is removed by
age until a warning has shown for 5 days. The rest of that decision stands: events go oldest first,
only once every sink's cursor has passed them, and a sink no longer configured keeps its cursor
until `agention audit forget-sink` removes it.

## Context

ADR 0006 made the database the audit log's system of record and every sink's outbox, keeping events
365 days by default, set only by `--audit-retention-days`. The sinks carry the record off the
machine, where it is evidence, so the database need keep only what Settings' viewer of recent events
needs; the operator asked for a shorter default, and for the window to be set in Settings. A shorter
default meets servers already running with a year of history and no sink, whose upgrade would remove
most of it at the first sweep, and a window saved from the browser can remove events held nowhere
else. The operator asked that the server warn before removing what no sink holds, and that Settings
ask before shortening the window with no sink, naming what it would delete, accepting that a stolen
browser session with a recent sign-in could still confirm.

## Decision

- **30 days by default.** The database keeps events 30 days unless the window is set; 0 still keeps
  every event. The file sink keeps every renamed file by default, and its keep stays
  `--audit-keep-days` alone, which Settings shows but never changes, since a sink set up later
  starts at the oldest event the database still keeps and never receives what was removed before it.
- **The option wins over Settings, which wins over the default.** `--audit-retention-days`, when
  given, sets the window, and Settings shows it read-only; otherwise the value saved in Settings,
  behind a sign-in within the last 10 minutes, else the default. Every reader asks for the window in
  effect when it acts, so a save applies at the next sweep with no restart.
- **Nothing held nowhere else goes before 5 days' warning.** While the database holds no sink's
  cursor, the window is not 0, and the oldest event falls due within 5 days, a warning stands, at
  the top of every view of the web UI until dismissed in that browser, and always in Settings. The
  sweep records when it first finds the warning standing, under which window, and removes nothing
  with no cursor until the warning has stood 5 days. Another window, a sink's cursor, or a gap in
  the log resets the record, so a shorter window, or the last sink forgotten, waits 5 days again,
  and an upgrade to the shorter default warns at once and removes nothing for 5 days. Only the sweep
  writes the record, and a save that changes the window, a sink's cursor opened, or a cursor
  forgotten clears it; no browser's dismissal reaches it.
- **Shortening with no sink takes a confirmation.** A save that shortens the window is saved at once
  while a configured sink has its cursor, since the sweep then removes only what every cursor has
  passed. Otherwise the server refuses it unless the save confirms it, and the refusal counts the
  events the shorter window would remove, counted at the first removal, which Settings names as it
  asks. The server holds the rule, so a client confirms as the browser does, and a confirmed
  shortening with no sink's cursor kept still waits its 5 days' warning. Each save is recorded with
  its values before and after.

## Consequences

- The database stays small by default, and Settings' viewer shows a month; the sinks hold the full
  record, and with none, history older than 30 days goes after its warning.
- A stolen browser session with a recent sign-in can confirm a shorter window with no sink. With no
  sink's place kept, it removes nothing before the warning has stood 5 days under it, shown again in
  any browser that dismissed it under the longer window; an operator who wants the window out of the
  browser's reach gives `--audit-retention-days`. With only the place of a sink no longer configured
  kept, it removes at once what that sink received.
- A window saved shorter outlives the sink it was saved under: once that sink's cursor is forgotten,
  events recorded after it go once they pass that window, delivered nowhere, after the warning.
- The wait is counted on the wall clock, so a clock that jumps forward more than 5 days ends it at
  once.
- Whoever can write the database can change the warning's record, as they can remove events directly
  (ADR 0006).

## Alternatives considered

- **Keeping 365 days for servers whose log began before the change**, or **applying 30 days at once
  with a release note**, which removes history unwarned on an upgrade.
- **Refusing any shortening with no sink**, leaving it to `--audit-retention-days`, which keeps a
  stolen session from shortening it but leaves the operator no way to do so from Settings.
- **A confirmation the web UI alone asks**, which a client of the API never meets.
- **The warning's time computed from the oldest event, with no record**, which on an upgrade lies in
  the past and gives no wait; **a record the reads write**, which makes reading the log write and
  starts the wait only once someone looks; and **the warning's dismissal kept on the server**, which
  follows the operator to every device at the cost of a table, an operation, and its event.
- **The files' keep in Settings**, which could only ever lengthen a default that already keeps every
  file.
