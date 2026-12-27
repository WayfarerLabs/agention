# Ask types: High-Level Architecture

- Status: Current, for the requirements accepted on 2026-12-24
- Date: 2026-12-24
- Requirements: [frd.md](frd.md); plan: [plan.md](plan.md)
- Ownership: the effort lead
- Paths and names are as on `main` at 3b6686e7.

## Shape

A type is one more property of an ask, stored, read, filtered, and shown along the path that
priority and impact already take. It adds one column, one field, and one filter, and no rule that
depends on which type an ask has.

## Decisions at a glance

| Decision        | Choice                                                                                   | Why                                     |
| --------------- | ---------------------------------------------------------------------------------------- | --------------------------------------- |
| Stored as       | `asks.type`, `NOT NULL DEFAULT 'decision'`, checked against the four                     | R1, R9: existing asks need no rewrite   |
| Field           | `type`, optional when asking, always present when read                                   | R7; a stated type can be told from none |
| Filter          | `ask_type`, several of the four, one more of the filters one open ask must meet together | R6; a thread has no type of its own     |
| Order           | Unchanged                                                                                | R3                                      |
| Older versions  | The field left out of every answer, and refused with the filter in a request             | E1; ADR 0013, review check A19          |
| Pull requests   | Nothing new                                                                              | R8: the ask's message names them        |
| Decision record | An ADR amending ADR 0001's "Kinds instead of independent dimensions"                     | The ADR rejects kinds by name           |

## Data

One migration adds the column:

```sql
-- What an ask wants the audience to do: decide or tell something, review
-- something, merge a pull request, or do anything else outside Agention.
-- Asks from before types are decisions.
ALTER TABLE asks ADD COLUMN type TEXT NOT NULL DEFAULT 'decision'
  CHECK (type IN ('decision', 'review', 'merge', 'action'));
```

SQLite adds a `NOT NULL` column with a constant default without touching the rows, so the
append-only triggers on `asks` stand, and they hold the new column unchanged after it is written
(R4) with nothing added.

## The general API

In `packages/api/src/threads.ts`, `askType` is an enum of the four, whose description gives agents
R1's meanings and R2's rule. The bridge's tools take their schemas from here, so agents meet it with
no bridge code (R7).

- **`ask`** takes `type`, optional and with no default in the schema. The store writes `decision` at
  the insert when it is absent. A default would lose whether the request stated one, which refusing
  it from an older version needs, and would change the digest of an unchanged request, so a retry
  across the server's upgrade would be refused as a conflict.
- **`askRead` and `askSummary`** give `type`, on every ask, a decision's included, so a client need
  not know the default. The summary is the ask a thread leads with, which is all a row shows (R5).
- **`listFilters`** takes `ask_type`, a list of distinct types as `priority` is, just before it,
  since the filters are declared in the order the sheet offers them. It joins `askFilters`, from
  which the status it implies, turning the ask filters off with another status, and one ask meeting
  them all follow. A notifying view may use it: an ask's type never changes, so unlike `overdue` no
  view gains or loses a thread by time passing.
- **`threadCounts`** gives `ask_type`: any, and each type counted chosen alone, as priority's are.

The filter is not called `type`, since among a thread list's parameters that would read as the
thread's.

### Older versions

The change is the general API's next version: 15, since v0.13.0 serves 14. `generalApiAddedIn` gains
`askTypes`, and `seesAskTypes(identity)` in `apps/server/src/identity.ts` asks it, as `seesSnoozes`
does for snooze. For a request stating an earlier version:

- **Reads leave `type` out, in the store.** An ask is described in two places in
  `apps/server/src/store/thread-reads.ts`, and every answer that carries one goes through them:
  - `askSummaryOf`, for a thread's lead ask in lists, neighbors, waits, and deliveries.
    `ViewerAndCutoff` gains `sees_ask_types` beside `sees_snoozes`, and the query gives a null type
    without it, which `askSummaryOf` leaves out as it does an unstated effort.
  - `toAsk`, for a message's asks in threads, deliveries, and the messages a stale write or snooze
    missed. `readMessages` takes whether its reader sees types, and `checkSeenThrough` takes it to
    pass on.
- **This departs from the rule** that a field added later is left out by the operation's
  `olderAnswer`, and only rows by the store (`CONTRIBUTING.md` "The general API"). `olderAnswer`
  does not reach a refusal, and many operations' answers carry an ask. `snoozed_until` departed
  first. The rule becomes: `olderAnswer` where one operation's answer gained the field, the store
  where many answers carry it.
- **Asking with a `type` is refused** as `invalid_input`, naming the ask's field and the version
  that has it, as review check A19 wants.
- **The filter is refused** by `checkFiltersVersion`, which every read and write taking the list's
  filters already calls, for a saved view included.
- **The counts leave `ask_type` out.** `countThreads` already declares an `olderAnswer` for version
  12's snoozed counts, and a declaration holds one. `olderAnswer` becomes a list, newest version
  first, each entry applied to a request older than its own version, so each receives the answer as
  its version gave it.
- **A stored view keeps its filter** in every answer that carries the view, as one filtered by
  snooze does (ruling 3): without it, the view would be a different one.

## Store

- **Writing** (`apps/server/src/store/threads.ts`): the insert into `asks` takes the type.
- **The lead ask** (`thread-reads.ts`): `lead_ask`'s JSON gains it. No rank is needed, as nothing
  orders by type.
- **The filter** (`thread-filters.ts`): `askKeeps.ask_type` is
  `o.type IN (SELECT value FROM json_each(:ask_type))`, bound as priority's is. The list, its
  counts, neighbors, actions on every matching thread, and the notification check all read their
  conditions from there.
- **Saved views** store the list's filters whole and read them back strictly; a new optional filter
  refuses no stored view and changes none, so none is rewritten (R9).

Nothing changes in the audit log, which records an ask by number; drafts, which hold answers and not
asks; or search, which does not reach questions.

## Web UI

- **Labels** (`apps/web/src/format.tsx`): `askTypeLabel` names the four, and `askTypeIcon`
  (`icons.tsx`) gives each its icon. The card and the filter's values show both, and the row the
  icon alone (ruling 5), its word its tooltip and what a screen reader says. A merge's is the icon
  pull requests and branches already have.
- **The card** (`AskCard.tsx`) shows it first, before the priority, since it says what the rest is
  about, and **the row** (`ThreadRow.tsx`) before the question. It has no tone: color stays with
  what presses.
- **The filter sheet** gains **Type** first among the properties of open asks, checkboxes as
  **Priority** has. The chip reads "Type: Review, Merge", in the order of the enum.
- **The export** (`thread-markdown.ts`) gives every ask's before the priority, a decision's too, as
  it gives a normal priority.

## Command line client

`renderAsk` (`apps/cli/src/render.ts`) prints every ask's type after its state (R5).
`agention-cli threads` offers no filter on asks today, and gains none.

## Guidance for agents

The agention skill (`apps/agent-plugin/skills/agention/SKILL.md`) gives the types where it explains
an ask, with R2's rule. Under "Pull requests and branches" it says that a pull request waiting only
on the operator to merge it, its required checks passed, is a merge ask, never only a message, on a
message that names the pull request with its URL. Its rule on replacing an ask whose impact,
priority, or effort has changed gains the type, as when a review becomes a merge once the operator
has read the pull request (R4). Watching the pull request, withdrawing the ask, and checking
"Merged" are already there.

## Alternatives considered

- **Ready-made answers for each type, or a pull request on the ask.** Both were in the first draft
  of the requirements. The first makes the type decide how an ask is answered, which is what ADR
  0001 rejected kinds for; the second stores twice what the message already says.
- **`type` absent on a decision.** It saves a field, and every client would need to know that
  absence means decision, where absence already means an older server.
