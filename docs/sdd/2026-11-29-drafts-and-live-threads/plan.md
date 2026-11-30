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

- [ ] LLD for the draft document and `useDraft`: the schema in `packages/api`, the size bound, the
      saved and pending states, the one conflict state, and the flush before a send.
- [ ] Migration 15 and the store: `drafts` with never-repeated revisions, saving at a revision, the
      `conflict` refusal, discard, and ending a draft in the send and start-thread transactions.
- [ ] Web-mount routes: `GET /drafts`, and the GET, save, and discard POSTs for thread and
      new-thread drafts, each driven by the audit coverage test as recording nothing; the web
      mount's send and start-thread inputs carrying the draft revision, with a test that an API
      key's send leaves the draft in place.
- [ ] The `draft` filter and its counts, with the web UI showing archived threads alongside it.
- [ ] `useDraft` in the thread page and the new-thread sheet: every D1 and D2 part, autosave, the
      saved state, the copy on the device and its app-wide retry, sign-out, the changed-elsewhere
      offer, and Discard; list and Sessions marks from `GET /drafts`.
- [ ] Browser drafts under the id key saved to the server as copies on revision 0.
- [ ] Files: leaving keeps the uploads a draft holds, discarding removes them, and an expired file
      shows as expired.
- [ ] Tests at the levels E2 names for D1 to D9, including: a revision never matching after a
      discard and a new draft, two devices moving different copies, the copy on the device across
      sign-out, and a draft's files reaching the per-actor cap.
- [ ] Collateral: the web UI guide, architecture, operator guide, operator API guide and OpenAPI,
      SECURITY, live testing, the review checklist, the list screenshots, and the decision record.

Done when: every box above is checked, the named tests pass, and gates and CI pass.

## P2: Threads that hold still, and reading means seen (H1 to H4, R1 to R5)

- [ ] The operator confirms ruling 3's read rule (thread 43), or the rule is changed to their answer
      before the reading work starts.
- [ ] `threadAt(messages, point)`, with unit tests over replacements, changed answers, and
      withdrawals after the point, and the loaded span extended through the point while a draft
      holds one.
- [ ] The thread page renders the view at the draft's point, offers what arrived, warns before
      clearing or moving anything of the operator's, and keeps words for changed asks and messages,
      with Send waiting on them; archiving takes the point.
- [ ] The stale refusal offers what arrived in place of the inline missed messages (H4).
- [ ] The seen observer, the input record, and the read rule; `useReading` takes the seen mark.
- [ ] Mark read on the thread page (R4).
- [ ] Agent API version 10, the usage skill, the `cursors` description, and the bridge descriptions
      on the operator's cursor, with the plugins regenerated and the compatibility gate passing (R5,
      E1).
- [ ] Tests at the levels E2 names for H1 to H4 and R1 to R5, including browser tests that opening
      and waiting reads nothing, that a jump made by the page and then waiting reads nothing, and
      that scrolling to a message and pausing reads it.
- [ ] Collateral: the web UI guide, architecture, live testing, the phone-thread screenshots, and
      the agents' usage skill.

Done when: every box above is checked, the named tests pass, and gates and CI pass.

## Closeout

- [ ] The operator's acceptance on real devices, per `docs/live-testing.md`: a reply with answers,
      notes, and a file started on the phone and finished on the desktop, found by the filter;
      messages held and shown while writing; words kept when an ask changes; reading by the rule.
- [ ] Permanent docs describe drafts, holding, and reading with no reference to this SDD.
- [ ] The effort ships in a release.
- [ ] The reader of browser drafts kept under `agention.draft.<id>` removed in the first release
      more than 30 days after the one that ships P1.
- [ ] `locked.md` written and the development contract's active list updated.
