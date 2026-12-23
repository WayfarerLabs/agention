# Agention CLI: Plan

- Status: Built, with the [FRD](frd.md)
- Date: 2026-12-02, rewritten 2026-12-22
- Delivery: this design, then P0 to P3 as one pull request each, in order

## P0: Delivery with acknowledgment

- [x] Version 14 of the general API: `GET /api/deliveries`, `POST /api/acks`, acknowledgments by key
      with the migration, and writes that raise no read mark unless told to (agention#366)
- [x] `docs/operator-api.md`, `docs/architecture.md`, `docs/operator-guide.md` "API keys",
      `SECURITY.md`, `docs/review-checklist.md`, `docs/live-testing.md`, the scope descriptions, the
      OpenAPI document, and an ADR amending ADR 0022 (agention#366)

Done when: a message handed to a key that never acknowledges it is handed out again after a restart
of the client and of the server, whatever the operator reads meanwhile.

## P1: The client for API keys (agention#339)

- [x] `packages/client` extracted from the bridge, whose suite and the released-bridge gate pass
      (agention#367)
- [x] `apps/cli`: credentials, the reading and writing commands, `api`, and `wait` with an API key
      (agention#367)
- [x] The package in `scripts/check.sh`, `release.yml`, and `release-please-config.json`
      (agention#367)
- [x] Docs: `docs/operator-api.md`, `docs/operator-guide.md`, `docs/architecture.md`, `SECURITY.md`,
      `README.md`, `CONTRIBUTING.md`, `docs/live-testing.md`, `docs/review-checklist.md`, the
      development contract, the package's README, and an ADR for the client and the package it
      shares with the bridge (agention#367)
- [x] Live run: the packed client, installed alone, against a disposable server (agention#367)

Done when: the FRD's first definition of done holds.

## P2: An agent's wait (agention#231)

- [x] The session's key file moved to `packages/client`; `wait --as`; and `register`'s answer naming
      the command (agention#368)
- [x] The usage skill and generated plugins teaching the background wait and acknowledging what was
      handled (agention#368)
- [x] The bridge's writes acknowledge nothing (agention#368)
- [x] Docs: `docs/operator-guide.md` "Agents", `docs/architecture.md`, `SECURITY.md`, and an ADR for
      one client with two kinds of credential (agention#368)
- [x] `npx` checked where `min-release-age` holds a release back, and in this repository's checkout
      (agention#368)
- [x] Live run on Claude Code, with the packages not yet published: a background wait ended by an
      answer. Run through its stream-json interface, not its interactive terminal (agention#368)

Done when: the FRD's second definition of done holds.

## P3: An agent woken by its approval (agention#369)

- [x] The refusal of an unapproved key stating its registration's status; `wait --as` with
      `--approval`, ending on approval; `register` giving it while pending; docs and the usage skill
      (agention#371)

Done when: an agent whose session is pending, with nothing else to do, is woken by the approval.

## Before the release that first publishes the package

No release pull request merges after P1 until this is done, or the release stops before the bridge
and the server are published. The operator publishes and deprecates the name's placeholder and adds
its trusted publisher, as `CONTRIBUTING.md` "One-time setup" says.

## Closeout

- [x] Permanent docs carry everything the codebase relies on; `locked.md` written; the development
      contract no longer lists this effort as active (agention#373)
