# Thread numbers: Plan

<!-- cspell:ignore cutover -->

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); research:
  [prior art](prior-art-research.md)
- The operator accepted the FRD on 2026-11-29 with seven rulings, rulings 4 and 6 a hard cutover of
  both APIs; building starts with P1.
- Vehicle: this SDD's own pull request, then one pull request for the feature, since the cutover
  changes the server, the bridge, and the web UI together. The development contract lists no `sdd:`
  label, so the pull requests cite this directory by path. The HLA carries the design without an
  LLD.

## Design

- [x] Requirements and prior-art research drafted, with the operator's direction quoted and the open
      choices asked in Agention (thread 42 of `agention-claude/agention-claude`; agention#210;
      #211).
- [x] Requirements reviewed in the private review loop (project review and complexity pass, three
      rounds), findings disposed (#211).
- [x] The operator accepts the FRD; rulings recorded verbatim in it (#211).
- [x] HLA and plan drafted and reviewed (project review and complexity pass, two rounds), findings
      disposed (#211).
- [x] On acceptance, the development contract names this effort as active: its "SDD location"
      entry's list of active efforts gains "thread numbers (`docs/sdd/2026-11-29-thread-numbers/`),
      accepted 2026-11-29" (#211).

## P1: system-wide thread numbers

Each box lands in the feature's pull request, with the docs that its change makes true.

- [x] `packages/api`: `threadIdParams`; `id` on `threadSummary`, and `writeResult` as
      `{thread_id, seq}`; `thread_id` on references, bulk and action targets and results, and the
      push payload, which keeps its per-session fields for older service workers; agent API version
      9, oldest 9, and the three dead version constants deleted; operator API version 2, served
      alone, with the audit service name `operator/v2` (#217).
- [x] Store: one step reading a thread by id and authorizing its session, which every thread
      operation uses; references read and written by `thread_id` over the unchanged stored form; the
      search part counting `#123` as a word; the old-address lookup; bulk and action targets by
      `thread_id`; a comment beside the read-by-id function on what the per-session number serves; a
      test that a thread cannot be deleted (#217).
- [x] HTTP: the thread operations at `/t/:id`, neighbors included; the version-reshaping `added[]`
      table and `answerAsStatedVersion` removed; the old-address lookup on the web mount; the push
      record's padded length; the API reference regenerated (#217).
- [x] Audit: `ThreadRef` without `number`; names `#123` and `#123.4` (#217).
- [x] Bridge: `thread_id` on every tool that takes a thread, `/t/:id` paths, descriptions; the
      compatibility suite deciding per release (refusal below oldest, the full drive at or above,
      with differing numbers), its dead feature branches removed (#217).
- [x] Web: `/t/:id` and `/t/:id.:seq` routes and `threadHref`; the old route's lookup and redirect;
      N5's forms; opening at a message; the copy control; keys by id; the draft move at every start;
      the service worker by `thread_id`, reading old payloads, and the page accepting an old
      worker's `open-thread` (#217).
- [x] Agents' guidance: system-wide numbers, "Agention thread #123" outside Agention, listing again
      after an update; the worked example; the generated plugins regenerated (#217).
- [x] Docs: ADR 0010; `docs/architecture.md`, `docs/web-ui.md`, `docs/operator-guide.md`,
      `docs/operator-api.md`, `SECURITY.md`; review checks A3, A12, A19, and A21; ADR 0003's note
      that ADR 0010 supersedes it in part, and the comment at `operator-api.ts:12-16`;
      `CONTRIBUTING.md` "The agent API"; `docs/live-testing.md`'s surfaces; the screenshots in
      `docs/images/` retaken, since they show thread and message numbers (#217).
- [x] Tests at the levels the HLA's "Testing" names, with test setups that create a second session's
      threads first; gates and CI pass; the commit's `BREAKING CHANGE:` footer covers both APIs,
      plugin updates, and reloading open pages (#217).

Done when: the operator sees `#123` and `#123.4` throughout the web UI, opens a thread by `/t/123`
and a message by `/t/123.4`, copies a message's address, finds a thread by searching `#123` in the
web UI and the operator API, and an old address, an old notification, and a kept draft survive the
upgrade; an agent on the new bridge works by system-wide numbers and cannot reach another session's
thread; a released bridge is refused with the answer to update its plugin; the operator API answers
by `id` and `thread_id` and refuses the old shapes; the audit log names `#123` and `#123.4`.

## After review of the build

- [x] The old-format readers gathered into modules removed whole, with their own tests, and every
      remaining call site marked with agention#218 (ruling 8, #217).
- [x] A message address whose target is at or below the archive mark shows and focuses it (outside
      review M217-3, #217).

## Closeout

- [ ] Permanent docs describe system-wide thread numbers with no reference to this SDD; `locked.md`
      written; the development contract no longer lists this effort as active.
- [ ] Every reader of the old format removed in the first release more than 30 days after this one
      (ruling 8, agention#218): the old-address lookup and route, the draft move, and the old
      notification and window-message shapes with the larger push record.
