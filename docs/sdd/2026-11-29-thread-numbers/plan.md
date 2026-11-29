# Thread numbers: Plan

<!-- cspell:ignore cutover -->

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md); research:
  [prior art](prior-art-research.md)
- The operator accepted the FRD on 2026-11-29 with four rulings, ruling 4 a hard cutover of both
  APIs; building starts with P1.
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
- [ ] HLA and plan drafted and reviewed, findings disposed.
- [x] On acceptance, the development contract names this effort as active: its "SDD location"
      entry's list of active efforts gains "thread numbers (`docs/sdd/2026-11-29-thread-numbers/`),
      accepted 2026-11-29" (#211).

## P1: system-wide thread numbers

Each box lands in the feature's pull request, with the docs that its change makes true.

- [ ] `packages/api`: `threadIdParams`; `id` on `threadSummary` and `writeResult` in place of
      `number`; `thread_id` on references, bulk and action targets and results, and the push
      payload, which keeps its per-session fields for older service workers; agent API version 9,
      oldest 9.
- [ ] Migration: `threads_no_delete`; its frozen hash.
- [ ] Store: resolving an id to its target; references read and written by `thread_id` over the
      unchanged stored form; the search part matching `#123` and `#123.4`; the old-address lookup;
      bulk and action targets by `thread_id`.
- [ ] HTTP: the thread operations at `/t/:id`, neighbors included; the old-address lookup on the web
      and operator mounts; the agent API version's empty `added[]`; the API reference regenerated.
- [ ] Audit: `ThreadRef` without `number`; names `#123` and `#123.4`.
- [ ] Bridge: `thread_id` on every tool that takes a thread, `/t/:id` paths, descriptions; the
      compatibility suite expecting each released bridge's refusal.
- [ ] Web: `/t/:id` and `/t/:id.:seq` routes and `threadHref`; the old route's lookup and redirect;
      N5's forms; opening at a message; the copy control; keys by id, drafts moved; the service
      worker by `thread_id`, reading old payloads too.
- [ ] Agents' guidance: system-wide numbers, "Agention thread #123" outside Agention, listing again
      after an update; the worked example; the generated plugins regenerated.
- [ ] Docs: ADR 0010, amending ADR 0005; `docs/architecture.md`, `docs/web-ui.md`,
      `docs/operator-guide.md`, `docs/operator-api.md`, `SECURITY.md`, review check A3,
      `CONTRIBUTING.md` "The agent API", `docs/live-testing.md`'s surfaces; the release note telling
      operators to update the plugin on every agent host with the server.
- [ ] Tests at the levels the HLA's "Testing" names; gates and CI pass.

Done when: the operator sees `#123` and `#123.4` throughout the web UI, opens a thread by `/t/123`
and a message by `/t/123.4`, copies a message's address, finds a thread by searching `#123`, and an
old address and an old notification still open their threads; an agent on the new bridge works by
system-wide numbers and cannot reach another session's thread; a released bridge is refused with the
answer to update its plugin; the operator API answers by `id` and `thread_id` and refuses the old
shapes.

## Closeout

- [ ] Permanent docs describe system-wide thread numbers with no reference to this SDD; `locked.md`
      written; the development contract no longer lists this effort as active.
