# Ask types: Plan

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md)
- Vehicle: the requirements in their own pull request (#380), this design in the next, then one pull
  request for the feature, since the field, the filter, and the guidance are only useful together.
- LLD: none; the HLA carries the design at the level the build needs.
- Numbering at 3b6686e7: the next migration, ADR 0029, and general API version 15 (v0.13.0 serves
  14). Each is checked again when the feature's pull request is opened, and moves if another effort
  took it or a release served 15.

## Design

- [x] Requirements drafted, reviewed privately, and accepted by the operator (ruling 2, #380).
- [x] HLA and plan drafted and reviewed privately, findings disposed.
- [x] The operator rules on a saved view's filter for older clients (E1), and the FRD records it
      (ruling 3).

## P1: ask types

Each box lands in the feature's pull request, with the docs its change makes true.

### Server and API

- [x] The migration adding `asks.type`, its hash frozen in `migrations.test.ts`; a database from
      before it reads its asks as decisions (R9).
- [x] `packages/api`: `askType`; `type` on `ask`, `askRead`, and `askSummary`; the `ask_type` filter
      among `askFilters`, and its counts; `generalApi.version` and `generalApiAddedIn.askTypes`.
- [x] Store: the type written, read on a message's asks and a thread's lead, and filtered and
      counted (R1, R6).
- [x] Older versions as the HLA's "Older versions" lists, each surface tested; `olderAnswer` as a
      list (E1).
- [x] The API reference regenerated.

Done when: an ask of each type reads back with its type, and one that stated none as a decision; the
types change nothing in the list's order, or in an ask's suggested answers and the answers it takes
(R3); a list of merges that block keeps a thread only when one ask is both; a saved view of merges
notifies of a new merge ask and not of a new decision; and a request stating version 14 meets no
type, but for a stored view's filter (ruling 3), and is refused when it sends one.

### Web UI and command line client

- [x] The type on the card and the row, none for a decision, and on every ask in the export (R5).
- [x] The **Type** filter with its counts and chip, kept in the address and in saved views (R6).
- [x] `agention-cli` prints it (R5).
- [x] Web tests of the label, the filter, its counts and chip, and the export; browser tests of
      filtering to merges, answering one, and saving that view.

Done when: a merge is labelled on its card and its row and a decision on neither; the export and
`agention-cli` give both their types; and a saved view of merges opens with the filter, its chip,
and its counts.

### Agents and collateral

- [x] The skill's types and merge guidance (R2, R8), and the generated plugins.
- [x] The released-bridge compatibility suite asserts that a bridge stating a version before types
      gets no `type` on a message's asks, on a thread's lead ask, or in the messages a stale send
      missed, and that its ask is a decision. It sends `type` only from releases that have it.
- [x] The ADR, and ADR 0001's Status naming it.
- [x] `docs/architecture.md`, `docs/web-ui.md`, `docs/operator-guide.md`, and `docs/operator-api.md`
      describe types, with no reference to this SDD.
- [x] Where an older answer leaves a field out, and `olderAnswer` as a list: `CONTRIBUTING.md` "The
      general API", `docs/architecture.md` "Versions of the APIs", and the comments in
      `packages/api/src/general-api.ts` and `apps/server/src/http/general-api-version.ts`.

Done when: gates and CI pass, and the private review loop's findings are disposed.

## P2: acceptance and closeout

- [x] A live run: an agent with the new plugin brings a pull request ready to merge as a merge ask,
      unprompted, and one to read first as a review.
- [x] The operator filters to merges on their phone, merges one, and answers it, and saves a view of
      reviews.
- [x] The feature ships in a release: 0.14.0 (agention#391).
- [x] A decision's type shown on the card and the row, and an icon for each type there and in the
      filter (rulings 4 and 5, which replace P1's "none for a decision"), with `docs/web-ui.md`, ADR
      0029's Status, and the README's screenshots.
- [x] `locked.md`, and the development contract no longer lists the effort as active.
