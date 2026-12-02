# Test messages: Plan

- Requirements: [FRD](frd.md); architecture: [HLA](hla.md)
- The operator asked for this effort in Agention on 2026-12-02 and ruled that it ships before the
  nudge stack (ruling 4).
- Vehicle: one pull request carrying this SDD and the feature, since the feature is small and
  touches the server, the bridge and the agents' guidance together. The HLA carries the design
  without an LLD.
- Numbering: migration 18, ADR 0015 and general API version 11. The nudge stack, which merges after,
  moves to migrations 19 and 20 and ADRs 0016 and 0017, and adds its fields to the same unreleased
  version 11.

## Design

- [x] Requirements drafted, with the operator's direction quoted and their answers recorded as
      rulings (thread 434 of `wf-agention-dev/wf-agention-apimcp`).
- [ ] The operator accepts the FRD; rulings recorded verbatim in it.
- [ ] HLA and plan drafted and reviewed with the build, findings disposed.
- [ ] On acceptance, the development contract names this effort as active.

## P1: test messages

Each box lands in the feature's pull request, with the docs its change makes true.

- [ ] Migration 18: the `actors` table rebuilt with a session's test actor as a third kind; the
      `test_messages` table of due rows; triggers holding T7 (only the test actor writes messages
      into a test thread, and it writes nowhere else); its hash frozen in `migrations.test.ts`.
- [ ] `packages/api`: the `test` author kind, `test` on a thread summary and thread, the
      `scheduleTest` input and answer, and general API version 11 with oldest 10.
- [ ] Store: scheduling (a test thread started when none is named, the limit of 5, the named
      thread's checks); the delivery pass, delivering due rows and deleting them in one transaction,
      then notifying; test threads left out of the `reached` scope, the session list's counts,
      `threadKept` and the old-address lookup; `authorizeThread` answering a test thread to anyone
      but its session as not found; ordinary writes into a test thread refused.
- [ ] HTTP: the `scheduleTest` operation and its policy entry (`agent` only); version 10 answers
      leaving test threads out; the audit coverage test listing `scheduleTest` as unrecorded, with
      the reason; the API reference regenerated.
- [ ] Server: the delivery pass started once the database is ready and stopped before it closes, in
      `cli.ts`, beside the sweep.
- [ ] Bridge: the `message_test` tool; the released-bridge compatibility suite.
- [ ] Agents' guidance: a short section in the agention skill on testing that messages arrive, and
      that a test message is never the operator's words; the generated plugins regenerated.
- [ ] Docs: ADR 0015 (the test actor and test traffic invisible to the operator);
      `docs/architecture.md` (the actor kinds, the tools, the delivery pass);
      `docs/operator-api.md`; `SECURITY.md` (test messages carry no authority);
      `docs/operator-guide.md` (agents can test that they receive messages; the operator never sees
      it); the review checklist; `docs/live-testing.md`'s surfaces.
- [ ] Tests at the levels E2 names, including delivery across a restart, each hidden surface, and
      version 10's answers; gates and CI pass.
- [ ] Live run: an agent on Claude Code schedules a test message, carries on, and receives it
      through its waiter within a minute of its due time; the operator's web UI shows none of it.

Done when: the definition of done in the FRD holds.

## Closeout

- [ ] Permanent docs describe test messages with no reference to this SDD; `locked.md` written; the
      development contract no longer lists this effort as active.
