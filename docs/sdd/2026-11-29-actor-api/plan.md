# Actor API: Plan

- Requirements: [FRD](frd.md), accepted by the operator on 2026-11-30 (ruling 2); architecture:
  [HLA](hla.md); research: [prior-art-research.md](prior-art-research.md)
- Vehicle: pull requests in this repository, each complete on its own and merged in order: this SDD,
  then deliveries 1 to 4, each on its own branch from `main` after system-wide thread numbers has
  shipped (ruling 3): its design (agention#211) and its implementation (agention#217) merged. Each
  delivery carries its own LLD, permanent docs and tests, and checks its boxes in its own pull
  request, citing it. Each delivery's docs describe only what is true once it merges.
- Every delivery runs the private review lanes (project review, complexity pass, correctness lane)
  before it is handed off, then the gates, CI and the published-feedback rounds the operator allows.

## The SDD

- [x] FRD, HLA, plan and prior-art research drafted, reviewed (project review, complexity pass) and
      opened as a draft pull request (agention#213).
- [x] The operator's acceptance of the FRD and rulings on its open choices, recorded verbatim
      (rulings 2 to 6, agention#213).
- [x] FRD G2's list of browser mechanics amended to name system-wide thread numbers' old-address
      lookup for as long as it is served, put to the operator in Agention and their answer recorded
      as a ruling (ruling 9, agention#213).
- [x] The operator's answer on who carries the amendment of the separate-releases requirements (FRD
      C4) recorded (ruling 7), and the amendment drafted as a message in that effort's SDD for the
      operator to decide on there
      (`docs/sdd/2026-11-22-separate-releases/message-2026-11-30-general-api-version.md`,
      agention#213).
- [x] FRD C1 amended so the cutover happens once and the general API then serves every version from
      10, put to the operator in Agention and their answer recorded (ruling 8, agention#213).

Done when the operator has accepted the FRD and the SDD has merged.

## Delivery 1: the identity and the authorization policy

A refactor that changes no route, schema or successful answer, and no audit event (`refactor:`
commits; the migration shares its commit with writing the method, since its trigger refuses a
message written without one). Asking the policy before input means a request refused for two reasons
gets the policy's refusal first (`identity-lld.md`, decision Q2).

- [x] `identity-lld.md`: the identity's `method` and `signedInAt`; the verifiers as one function per
      method and the bearer's form choosing between them; the authorization policy's module, its
      rules as data and where every mount asks it; enrollment's actor-type rule; `messages.method`
      (agention#222).
- [x] The identity carrying `method` and `signedInAt`, built by one verifier per method, with the
      recent-sign-in check reading `signedInAt` in place of `signedInSession`, every protection of
      FRD A4 kept and tested as before (agention#222).
- [x] One authorization policy deciding every operation's callers before input is read, and asked
      again with the time then inside the protected work of every entry needing a recent sign-in,
      its rules reproducing exactly what each mount allows today, with tests pinning every
      operation's entry, refusing an operation it does not name, and refusing a request admitted
      inside the recent-sign-in window whose protected work runs after it; no declaration gaining a
      field for it (agention#222).
- [x] An append-only migration adding `messages.method`, written for every new message and `NULL`
      for older ones, not yet answered (agention#222).
- [x] Permanent docs: `docs/architecture.md` "Authentication", "Authorization", "Operations" and
      "Database"; `SECURITY.md` where it describes credentials and who may call what (agention#222).

Done when `docs/api/openapi.json` is unchanged byte for byte, audit events are unchanged, every
existing test passes unchanged in intent, and `scripts/check.sh` passes.

## Delivery 2: the general API

- [x] `general-api-lld.md`: the mount at `/api/` and its verifiers; the merged operations (HLA
      "Reads that answer for the caller") on system-wide thread addresses; `participants`; `method`
      and `authority` in the message answer; `Agention-API`, required, at version 10 and oldest 10,
      and its refusal worded for any caller; the signed request's `aud`, `htm` and `htu`; the web
      mount attaching the list; the operator API's replacement and its mapping (agention#224).
- [x] The general API mount at version 10, serving the operation list to API keys and signed
      requests, with signed requests bound to their request (FRD A7), and refusing a missing version
      or one outside its range, 10 to its own, with its fix (FRD C1) (agention#224).
- [x] The agent API left served as system-wide thread numbers leaves it, until delivery 4
      (agention#224).
- [x] The web mount attaching the same list with the browser session, a test holding its own routes
      to the named browser mechanics plus, until delivery 3, the web-only feature routes it names
      (what waits on the operator, key and passkey management, Settings, transcription and
      notifications), and the web UI moved to `participants`, the merged operations and provenance,
      showing a key-written message as written by the operator's program, in the browser tests
      (agention#224).
- [x] The operator API no longer served, with a `BREAKING CHANGE` and the operator API guide's
      mapping from each of its operations to the general API's (FRD C2) (agention#224).
- [x] The OpenAPI document generated for the general API, with no notion of which methods may call
      an operation (agention#224).
- [x] The effort's ADR (FRD E1); permanent docs: `docs/architecture.md` "HTTP API", "Operations",
      "Versions of the APIs", "API documentation" and "An external issuer"; `SECURITY.md` "Security
      model" (the policy that replaces the mount boundary) and "API keys";
      `docs/review-checklist.md` A4 and A18; the operator API guide; `docs/web-ui.md`; CONTRIBUTING
      "The agent API" and "Generated API document"; README where it names the APIs (agention#224).
- [x] Live run: an API key reading and writing threads through the general API with `curl`, and
      refused without `Agention-API` and on the old operator API; a signed request refused on
      another URL; the web UI on the general API's list (agention#224).

Done when the general API serves every operation of the agent and operator APIs, the operator API is
gone, the web mount serves nothing outside the list but the browser mechanics and the web-only
feature routes delivery 3 moves, and the live run passes.

## Delivery 3: the web-only features

- [x] `web-features-lld.md`: each web-only route's operation, its policy entry (HLA "One
      authorization policy") and the browser mechanics that stay web routes (agention#225).
- [x] What waits on the operator, open to keys under `threads:read` (ruling 6), and key and passkey
      management, Settings, transcription and which views notify as operations of the list, the
      policy allowing only a passkey sign-in on the latter, recent where today (agention#225).
- [x] The web mount's own routes reduced to the browser mechanics, the parity test's temporary list
      of web-only feature routes emptied, so FRD G2 holds in full (agention#225).
- [x] Live run: an API key reading what waits on the operator and refused each operation the policy
      keeps to a passkey sign-in, through the general API, and the web UI doing each through its
      mount; a push subscription was unreachable in the headless browser, so turning a device on and
      removing a real one were driven as routes only (agention#225).
- [x] Permanent docs: `docs/architecture.md` "Web-only routes"; `SECURITY.md` "Voice",
      "Notifications" and "API keys"; ADRs 0002, 0003 and 0008 where they state web-only facts; the
      operator guide; the operator API guide; `docs/review-checklist.md` A4 and A18;
      `docs/web-ui.md`; `docs/live-testing.md` (agention#225).

Done when the web mount's only routes outside the operation list are the browser mechanics, and
every protection of FRD A4 holds in tests from both mounts.

## Delivery 4: the bridge on the general API, and the cutover

- [x] `bridge-lld.md`: the bridge's requests to `/api/` at version 10 with bound tokens, the tools'
      answers passing the general answers through, telling an older server by a missing
      `Agention-API`, the usage skill's rule, and the agent API's removal (agention#230).
- [x] The bridge calling the general API, its tools' names and meaning unchanged, failing clearly
      against an older server (agention#230).
- [x] The agent API no longer served, `/api/agent/` answering every request with the version refusal
      before anything it sent is recorded, with the fix to update the plugin and restart the session
      (FRD C1) (agention#230).
- [x] The usage skill's rule (FRD P2), keyed on the author with the method said, without "from their
      passkey sign-in", regenerated into both plugins (agention#230).
- [x] Permanent docs: `docs/architecture.md` "Agent bridge", "HTTP API", "Agent operations",
      "Versions of the APIs" and "Agent tokens"; the operator guide where it states what agents
      trust and how to update the plugin; CONTRIBUTING "The agent API"; `apps/bridge/README.md`;
      `SECURITY.md`; `docs/review-checklist.md`; `docs/live-testing.md`;
      `docs/development-context.md`; `docs/tunnel.md`; `docs/api/openapi.json` (agention#230).
- [x] Live run on Claude Code and Codex: register, approve, threads, files, the wait, a message
      written with an API key read by the agent as the operator's, written by their program, and a
      plugin from before this delivery refused with its fix. Run on Claude Code, the released v0.8.0
      bridge and plugin refused there too; Codex, which cannot load a plugin for one run without
      changing the host's installed one, covered by a static check of its rendered plugin and the
      bridge both hosts share, as the operator ruled (FRD ruling 13) (agention#230).

Done when Claude Code drives every tool through the general API live, Codex is covered as FRD ruling
13 settles, and an older plugin is refused with its fix.

## Closeout

- [ ] Every requirement traced to the delivery that met it, every material decision promoted to the
      ADR and permanent docs, and `locked.md` written.
