# Read aloud and Audio Mode: Plan

- Requirements: [FRD](frd.md); research: [prior art](prior-art-research.md)
- Status: Draft. Nothing is built until the operator accepts the FRD and the HLA and plan are
  reviewed.
- Date: 2026-12-05
- Delivery: this design as one pull request, then one pull request per phase.

## Design

- [x] Requirements and prior-art research drafted, with the open choices asked in Agention (thread
      466 of `agention-claude/agention-claude`; agention#37; #283).
- [x] Requirements reviewed in the private review loop (project review and complexity pass, three
      rounds), findings disposed (#283).
- [ ] The operator accepts the FRD; rulings recorded verbatim in it.
- [ ] HLA and plan drafted and reviewed (project review and complexity pass), findings disposed.
- [ ] On acceptance, the development contract names this effort as active.

## P1: Better read aloud (R1 to R4)

Planned with the HLA.

## P2: Audio Mode (A1 to A9)

Planned with the HLA. Audio Mode sends only through the thread's existing writer, stating as
`seen_through` the last message it read aloud in full, which gives replay rather than a second send,
the stale refusal for anything new, and A8. The HLA says what an uncertain send becomes once Audio
Mode reads new arrivals, since the writer drops the request id when newer messages show.

## Closeout

- [ ] The operator's acceptance on real devices, per `docs/live-testing.md`.
- [ ] Permanent docs describe read aloud's voices and Audio Mode with no reference to this SDD.
- [ ] The effort ships in a release.
- [ ] `locked.md` written and the development contract's active list updated.
