# Drafts and live threads: Plan

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); research:
  [prior art](prior-art-research.md)
- The operator accepted the FRD on 2026-11-30. Nothing is built until the HLA and plan are reviewed.
- Vehicle: this SDD's own pull request, stacked on system-wide thread numbers (#217), then one pull
  request per phase. The development contract lists no `sdd:` label, so the pull requests cite this
  directory by path.

## Design

- [x] Requirements and prior-art research drafted, with the operator's direction quoted and the open
      choices asked in Agention (thread 43 of `agention-claude/agention-claude`; agention#212;
      #215).
- [x] Requirements reviewed in the private review loop (project review and complexity pass, two
      rounds), findings disposed (#215).
- [x] The operator accepts the FRD; rulings recorded verbatim in it (rulings 1 to 3, #215).
- [x] HLA and plan drafted and reviewed (project review and complexity pass, two rounds), findings
      disposed (#215).
- [x] On acceptance, the development contract names this effort as active (#215).

## P1: Drafts on the server (D1 to D9)

Usable on its own: drafts follow the operator between devices and are found by the filter.

- [x] LLD for the draft document and `useDraft`: the schema in `packages/api`, the size bound, the
      saved and pending states, the one conflict state, and the flush before a send (#220).
- [x] Migration 16 and the store: `drafts` with never-repeated revisions, saving at a revision, the
      `conflict` refusal, discard, and ending a draft in the send and start-thread transactions
      (#220).
- [x] Web-mount routes: `GET /drafts`, and the GET, save, and discard POSTs for thread and
      new-thread drafts, each driven by the audit coverage test as recording nothing; the web
      mount's send and start-thread inputs carrying the draft revision, with a test that an API
      key's send leaves the draft in place (#220).
- Superseded: the actor API (#225) held the web mount to its browser mechanics, so the routes became
  general operations.
- [x] Draft operations: `GET /drafts`, and the GET, save, and discard POSTs for thread and
      new-thread drafts, kept to a passkey's sign-in, each driven by the audit coverage test as
      recording nothing; the web mount's send and start-thread inputs carrying the draft revision,
      with a test that an API key's send leaves the draft in place (#220).
- [x] The `draft` filter and its counts, with the web UI showing archived threads alongside it
      (#220).
- [x] `useDraft` in the thread page and the new-thread sheet: every D1 and D2 part, autosave, the
      saved state, the copy on the device and its app-wide retry, sign-out, the changed-elsewhere
      offer, and Discard; list and Sessions marks from `GET /drafts` (#220).
- [x] Browser drafts under the id key saved to the server as copies on revision 0 (#220).
- [x] Files: leaving keeps the uploads a draft holds, discarding removes them, and an expired file
      shows as expired (#220).
- [x] Tests at the levels E2 names for D1 to D9, including: a revision never matching after a
      discard and a new draft, two devices moving different copies, the copy on the device across
      sign-out, and the leaving save adopting its answer (#220).
- [x] Collateral: the web UI guide, architecture, operator guide, general API guide and OpenAPI,
      SECURITY, live testing, the review checklist, the list screenshots, and the decision record
      (#220).

Done when: every box above is checked, the named tests pass, and gates and CI pass.

## P2: Threads that hold still, and reading means seen (H1 to H4, R1 to R5)

- [x] The operator confirms ruling 3's read rule (thread 43), or the rule is changed to their answer
      before the reading work starts (ruling 5, #220).
- [x] `threadAt(messages, point)`, with unit tests over replacements, changed answers, and
      withdrawals after the point, and the loaded span extended through the point while a draft
      holds one (#223).
- [x] The thread page renders the view at the draft's point, offers what arrived, warns before
      clearing or moving anything of the operator's, and keeps words for changed asks and messages,
      with Send waiting on them; archiving takes the point (#223).
- [x] The stale refusal offers what arrived in place of the inline missed messages (H4, #223).
- [x] The seen observer, the input record, and the read rule; `useReading` takes the seen mark
      (#223).
- [x] Mark read on the thread page (R4, #223).
- [x] The general API's version for what the audience's `read_through` means (ruling 6), the usage
      skill, the `participant` schema's `read_through` description, and the bridge descriptions of
      how far the operator has read, with the plugins regenerated and the compatibility gate passing
      (R5, E1, #223).
- [x] Tests at the levels E2 names for H1 to H4 and R1 to R5, including browser tests that opening
      and waiting reads nothing, that a jump made by the page and then waiting reads nothing, that a
      scroll which never brings a new message on screen leaves it unread (ruling 5, #220), and that
      scrolling to a message and pausing reads it (#223).
- [x] Collateral: the web UI guide, the general API guide, architecture, live testing, the
      phone-thread screenshots, and the agents' usage skill; the phone-thread screenshots regenerate
      unchanged and the inbox ones changed (#223).

Done when: every box above is checked, the named tests pass, and gates and CI pass.

## The kept draft's notice (D2, ruling 9)

- [x] Closing the new-thread sheet by **Close**, Escape, or a phone's back gesture while its draft
      holds anything leaves a short notice on the page beneath, saying the draft is kept for the
      session, with **Discard draft**, which drops the draft and its files at once as the sheet's
      does (ruling 10), then says so alone for a few seconds and goes (ruling 11); it takes no
      focus, announces politely, stays clear of the foot bars, and goes by itself unless hovered or
      focused, when dismissed, on navigation, or as the sheet opens again; with unit and browser
      tests and the web UI guide, architecture, and live-testing collateral (#292, #307, #312,
      #316).

Done when: the box above is checked, the named tests pass, and gates and CI pass.

## Closeout

- [ ] The operator's acceptance on real devices, per `docs/live-testing.md`: a reply with answers,
      notes, and a file started on the phone and finished on the desktop, found by the filter;
      messages held and shown while writing; words kept when an ask changes; reading by the rule.
- [x] Permanent docs describe drafts, holding, and reading with no reference to this SDD (#220,
      #223, #292, #307, #312, #316).
- [x] The effort ships in a release (v0.9.0, #216).
- [ ] The reader of browser drafts kept under `agention.draft.<id>` removed in the first release
      more than 30 days after the one that ships P1.
- [ ] `locked.md` written and the development contract's active list updated.
