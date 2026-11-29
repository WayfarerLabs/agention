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
- [ ] The amendment of the separate-releases requirements (FRD C4) asked of the operator, with what
      it would change, and the operator's answer recorded.

Done when the operator has accepted the FRD and the SDD has merged.

## Delivery 1: the identity and each operation's callers

A refactor that changes no route, schema or answer, and no audit event (`refactor:` commits, with
the migration its own commit).

- [ ] `identity-lld.md`: the identity's `method` and `signedInAt`; the verifiers as one function per
      method and the bearer's form choosing between them; `methods`, `actors` and `recentSignIn` on
      each declaration and where they are checked; enrollment's actor-type rule; `messages.method`.
- [ ] The identity carrying `method` and `signedInAt`, built by one verifier per method, with the
      recent-sign-in check reading `signedInAt` in place of `signedInSession`, every protection of
      FRD A4 kept and tested as before.
- [ ] Every operation declaring `methods`, `actors` and `recentSignIn`, checked before input is
      read, with a test pinning each operation's callers; the mounts serving exactly what they serve
      today.
- [ ] An append-only migration adding `messages.method`, written for every new message and `NULL`
      for older ones, not yet answered.
- [ ] Permanent docs: `docs/architecture.md` "Authentication", "Authorization", "Operations" and
      "Database"; `SECURITY.md` where it describes credentials and who may call what.

Done when `docs/api/openapi.json` is unchanged byte for byte, audit events are unchanged, every
existing test passes unchanged in intent, and `scripts/check.sh` passes.

## Delivery 2: the general API

- [ ] `general-api-lld.md`: the mount at `/api/` and its verifiers; the merged operations (HLA
      "Reads that answer for the caller"); `participants`; `method` and `authority` in the message
      answer; `Agention-API`, required, from version 9; version 9's downgrade entry for the agent
      mount; the signed request's `aud`, `htm`, `htu` and `iat`; the web mount attaching the list;
      the operator API's retirement or keeping, as the operator rules.
- [ ] The general API mount at version 9, serving the operation list to API keys and signed
      requests, with signed requests bound to their request (FRD A7).
- [ ] The agent mount serving today's agent operations at versions 1 to 8, as their own declarations
      over the same store functions, answering exactly as today through the downgrade, and gaining
      no operation; the released bridges' compatibility gate passing.
- [ ] The web mount attaching the same list with the browser session, a test holding its own routes
      to the named browser mechanics (FRD G2), and the web UI moved to `participants`, the merged
      operations and provenance, showing a key-written message as written by the operator's program,
      in the browser tests.
- [ ] The operator API retired with a `BREAKING CHANGE` and the operator API guide's mapping, or
      kept as the operator rules (FRD C2).
- [ ] The OpenAPI document generated for the general API, with the agent mount's section kept while
      released bridges use it.
- [ ] The effort's ADR (FRD E1); permanent docs: `docs/architecture.md` "HTTP API", "Operations",
      "Versions of the APIs", "API documentation" and "An external issuer"; `SECURITY.md` "Security
      model" (the promise that replaces the mount boundary) and "API keys";
      `docs/review-checklist.md` A4 and A18; the operator API guide; `docs/web-ui.md`; CONTRIBUTING
      "The agent API" and "Generated API document"; README where it names the APIs.
- [ ] Live run: an API key reading and writing threads through the general API with `curl`, and
      refused without `Agention-API`; a signed request refused on another URL and on the agent
      mount; the web UI on the general API's list.

Done when the general API serves every operation of the agent and operator APIs, the agent mount
answers as today, the web mount serves nothing outside the list but the browser mechanics, and the
live run passes.

## Delivery 3: the web-only features

- [ ] `web-features-lld.md`: each web-only route's operation, its callers (HLA "Who may call what")
      and the browser mechanics that stay web routes.
- [ ] What waits on the operator, as the operator rules (FRD open choice 3), and key and passkey
      management, Settings, transcription and which views notify as operations of the list, only a
      passkey sign-in calling the latter, recent where today.
- [ ] The web mount's own routes reduced to the browser mechanics, and the OpenAPI document marking
      the operations only a passkey sign-in may call.
- [ ] Live run: an API key refused each passkey-only operation through the general API, and the web
      UI doing each through its mount.
- [ ] Permanent docs: `docs/architecture.md` "Web-only routes"; `SECURITY.md` "Voice",
      "Notifications" and "API keys"; ADRs 0002, 0003 and 0008 where they state web-only facts; the
      operator guide; the operator API guide.

Done when the web mount's only routes outside the operation list are the browser mechanics, and
every protection of FRD A4 holds in tests from both mounts.

## Delivery 4: the bridge on the general API

- [ ] `bridge-lld.md`: the bridge's requests to `/api/` at version 9 with bound tokens, the tools'
      answers kept, telling an older server by a missing `Agention-API`, and the usage skill's rule.
- [ ] The bridge calling the general API, its tools' names and meaning unchanged, failing clearly
      against an older server.
- [ ] The usage skill's rule (FRD P2), keyed on the author with the method said, without "from their
      passkey sign-in", regenerated into both plugins.
- [ ] Permanent docs: `docs/architecture.md` "Agent bridge"; the operator guide where it states what
      agents trust; `apps/bridge/README.md`.
- [ ] Live run on Claude Code and Codex: register, approve, threads, files, the wait, and a message
      written with an API key read by the agent as the operator's, written by their program.

Done when both hosts drive every tool through the general API live, and the compatibility gate
passes for every released bridge.

## Closeout

- [ ] Every requirement traced to the delivery that met it, every material decision promoted to the
      ADR and permanent docs, and `locked.md` written.
