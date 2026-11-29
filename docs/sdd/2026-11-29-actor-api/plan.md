# Actor API: Plan

- Requirements: [FRD](frd.md), draft for the operator's acceptance; architecture: [HLA](hla.md);
  research: [prior-art-research.md](prior-art-research.md)
- Vehicle: pull requests in this repository, each complete on its own and merged in order: this SDD,
  then deliveries 1 to 4, each on its own branch from `main`. Each delivery carries its own LLD,
  permanent docs and tests, and checks its boxes in its own pull request, citing it. Each delivery's
  docs describe only what is true once it merges.
- Every delivery runs the private review lanes (project review, complexity pass, correctness lane)
  before it is handed off, then the gates, CI and the published-feedback rounds the operator allows.

## The SDD

- [ ] FRD, HLA, plan and prior-art research drafted, reviewed (project review, complexity pass) and
      opened as a draft pull request.
- [ ] The operator's acceptance of the FRD and rulings on its open choices, recorded verbatim.
- [ ] The separate-releases effort's sequencing settled with the operator (FRD C4, open choice 4).

Done when the operator has accepted the FRD and the SDD has merged.

## Delivery 1: credentials and verifiers

A refactor that changes no route, schema or answer (`refactor:` commits, with the migration its own
commit).

- [ ] `credentials-lld.md`: the `credentials` table and its migration from `registrations`,
      `api_keys` and `passkeys`; `messages.credential_id`; the verifier interface and where each
      verifier runs; the method policy table and the method requirement on operations; the
      identity's new shape and the audit log's actor and credential fields.
- [ ] The migration, append-only, filling `credentials` and `messages.credential_id` from today's
      rows, with tests over a database at the previous version holding every kind of credential.
- [ ] One verifier per method behind one interface, the identity built in one place from the
      credential, carrying its method; the three mounts authenticating through them unchanged.
- [ ] The method policy, checked at enrollment and on every use, and key and passkey management
      requiring the passkey method through it rather than through `signedInSession` alone.
- [ ] Permanent docs: `docs/architecture.md` "Authorization" and "Store"; `SECURITY.md` where it
      describes credentials.

Done when `docs/api/openapi.json` is unchanged byte for byte, every existing test passes unchanged
in intent, and `scripts/check.sh` passes.

## Delivery 2: the general API

- [ ] `general-api-lld.md`: the mount at `/api/`, the operation list and the operations that merge
      (HLA "Reads that answer for the caller"), `participants` and the caller's derived state,
      provenance in the message schema, the `Agention-API` header and its range, the reviewed
      exceptions to the web parity check, and the frozen mounts as adapters.
- [ ] The general API mount, serving the shared, agent and operator operations as one list, with
      `startThread`, `listThreads` and `waitForThreads` answering for the caller.
- [ ] Provenance written on every message and answered by the general API (FRD P1).
- [ ] The web mount serving the general API's list with the browser session, and the parity check
      failing on any web-only operation outside the reviewed exceptions (FRD G2).
- [ ] The agent and operator v1 mounts frozen: their schemas and OpenAPI sections unchanged byte for
      byte, and the released bridges' compatibility gate passing against the agent mount.
- [ ] The OpenAPI document generated with the general API, the web mount still undocumented.
- [ ] The effort's ADR (FRD E1); permanent docs: `docs/architecture.md` "HTTP API", "Operations" and
      "API documentation"; the operator API guide; `SECURITY.md`; CONTRIBUTING "The agent API" and
      "Generated API document"; `docs/review-checklist.md`; README where it names the APIs.
- [ ] Live run: an API key reading and writing threads through the general API with `curl`, a key
      refused key management, and the web UI working unchanged.

Done when the general API serves every operation the operator and agent APIs serve, under one
version header, with the parity check, the frozen mounts unchanged, and the live run passing.

## Delivery 3: the web-only features

- [ ] `web-features-lld.md`: each web-only route's operation, its scope (HLA "Authorization") and
      method requirement, and the reviewed exceptions that remain, if any.
- [ ] What waits on the operator, voice settings, transcription, notifications and API key
      management served as general API operations, the web mount serving them from the same list.
- [ ] The parity check's exception list holding only the browser's mechanics.
- [ ] Permanent docs: `docs/architecture.md` "Web-only routes"; the operator API guide's scopes; ADR
      0003's scope list superseded where it grows.

Done when the web mount's only routes outside the general API are the passkey ceremonies, the
browser session and signing out.

## Delivery 4: the bridge on the general API

- [ ] `bridge-lld.md`: the bridge's requests to `/api/` with `Agention-API`, the tools' answers
      kept, the older-server refusal, and the usage skill's provenance rule.
- [ ] The bridge calling the general API, its tools' names and meaning unchanged, and failing
      clearly against a server without it.
- [ ] The usage skill's rule on authority (FRD P2), regenerated into both plugins.
- [ ] Permanent docs: `docs/architecture.md` "Agent bridge"; the operator guide where it states what
      agents trust; `apps/bridge/README.md`.
- [ ] Live run on Claude Code and Codex: register, approve, threads, files, the wait, and a message
      written with an API key read by the agent as the operator's through their program.

Done when both hosts drive every tool through the general API live, and the compatibility gate
passes for every released bridge.

## Closeout

- [ ] Every requirement traced to the delivery that met it, every material decision promoted to the
      ADR and permanent docs, and `locked.md` written.
