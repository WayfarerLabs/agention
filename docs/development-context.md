# Development context

Agention's development contract: the project facts that shared, project-neutral development guidance
reads for work in this repository, each pointing at the doc that records it, so it also serves as an
index of those docs.

- Integration branch: `main`
- Reviewer: `project-reviewer`, with Agention's project checks in `docs/review-checklist.md`
- Tester: none; live testing follows the shared `integration-testing` tester method with Agention's
  surfaces, layers, hunts and bed rails in `docs/live-testing.md`
- SDD location: `docs/sdd/` (`CONTRIBUTING.md` "Design documents"); active efforts: the audit log
  (`docs/sdd/2026-11-24-audit-log/`), accepted 2026-11-25, thread numbers
  (`docs/sdd/2026-11-29-thread-numbers/`), accepted 2026-11-29, drafts and live threads
  (`docs/sdd/2026-11-29-drafts-and-live-threads/`), accepted 2026-11-30, the actor API
  (`docs/sdd/2026-11-29-actor-api/`), accepted 2026-11-30, separate releases
  (`docs/sdd/2026-11-22-separate-releases/`), accepted 2026-11-22, snooze
  (`docs/sdd/2026-12-14-snooze/`), accepted 2026-12-15, and the Agention CLI
  (`docs/sdd/2026-12-02-agention-cli/`), directed 2026-12-22; SDD check: `scripts/check-sdd.sh`, in
  the "SDD records" gate of `scripts/check.sh`

## Identity and design

- Overview, values, and architecture: `README.md` (its opening, "How it works" and "What it does not
  do"); `SECURITY.md` "Security model"; `docs/architecture.md`, which describes what exists;
  `docs/adrs/0001-agention-v1-architecture.md`, the intended design and the alternatives considered
- Decision records: `docs/adrs/` (`.adr-dir`), in the format of ADR 0000; `CONTRIBUTING.md`
  "Architecture decision records"
- Permanent documentation homes, where SDD decisions are promoted before lock: `docs/adrs/`,
  `docs/architecture.md`, `docs/operator-guide.md`, `docs/web-ui.md`, `docs/operator-api.md`,
  `docs/tunnel.md`, `SECURITY.md`, `README.md`, `CONTRIBUTING.md`, `docs/review-checklist.md`,
  `docs/live-testing.md`, and this file
- Opinionated or deliberately plural (for the `project-review` principles-and-fit check):
  opinionated in the deliberate limits of ADR 0001 "Not doing"; plural in its agent hosts, Claude
  Code, Codex, Antigravity and Grok Build, whose plugins are generated from one definition, Grok
  Build using Claude Code's (ADR 0001 "Distribution: generated agent plugins"), and in its network
  path, since nothing depends on Tailscale (ADR 0001 "Transport independence")
- Load-bearing dependencies and optional integrations: ADR 0001 "Repository and supply chain", and
  `docs/architecture.md` "API contract" and "Web UI"; optional: Tailscale, one documented way to
  publish the server (`docs/operator-guide.md` "Publishing it with `tailscale serve`", ADR 0001
  "Transport independence"), an execution platform such as Agentworks, whose `AGENTION_AGENT` and
  `AGENTION_SESSION`, or Agentworks's own `AGENTWORKS_AGENT` and `AGENTWORKS_SESSION`, only default
  the session's names (`docs/operator-guide.md` "Agents"), a transcription provider for voice, off
  until the operator chooses one, reached through the OpenAI-compatible API
  (`docs/operator-guide.md` "Voice", ADR 0002), programs the operator runs that call the general API
  with an API key they created (`docs/operator-guide.md` "API keys", ADR 0003), and the browsers'
  push services (Google's, Mozilla's, Apple's, and Microsoft's), which the server sends
  notifications to, with no account, only once the operator turns notifications on for a device
  (`docs/operator-guide.md` "Notifications", ADR 0008), and a log collector or SIEM the operator
  runs, which the audit log's OTLP sink sends to over OTLP/HTTP only once the operator gives
  `--audit-otlp`, directly or through an OpenTelemetry Collector or Vector forwarding to syslog,
  GELF, or Loki (`docs/operator-guide.md` "Sending over OTLP", ADR 0006)
- Product shape, which selects the `project-review` conditional checks: long-lived managed entities
  agents, sessions, registrations and threads (ADR 0001 "Agents, sessions and threads";
  `docs/architecture.md` "Store"; `docs/operator-guide.md` "Approving agents"); persisted state and
  its source-of-truth layer: one SQLite database, which the store owns (ADR 0001 "One Node server
  and one SQLite database"; `docs/architecture.md` "Database" and "Store"); user and machine
  interfaces and their clients: the `agention` CLI (`docs/operator-guide.md` "Commands"), the
  `agention-cli` command line client, which programs and people run with an API key
  (`docs/architecture.md` "Command line client"), the agent bridge's MCP tools, which agent hosts
  run (`docs/architecture.md` "Agent bridge"), the HTTP API's web mount and the versioned general
  API, whose clients are programs the operator runs with API keys and agents' sessions with signed
  requests (`docs/architecture.md` "HTTP API"; `docs/operator-api.md`; ADR 0011), and the web UI in
  the operator's browsers (`docs/web-ui.md`); supported environment matrix: a Linux server with
  Node.js 24 or later (`docs/operator-guide.md`, its opening and "Linux: a systemd user unit"; the
  macOS launchd setup is documented as untested in "macOS: a launchd agent"), mobile and desktop
  browsers with WebAuthn's JSON helpers (`docs/operator-guide.md` "Signing in"; `docs/web-ui.md`),
  and Claude Code, Codex, Antigravity and Grok Build as agent hosts, with Node.js 24 or later for
  the bridge (`docs/operator-guide.md` "Agents" and "Installing the plugins")

## Contribution and gates

- Contribution process and commit convention: `CONTRIBUTING.md` "Commits and pull requests"
  (Conventional Commits, which release-please reads, and the pull request template in
  `.github/pull_request_template.md`), "Architecture decision records" and "Design documents"
- Toolchain pins and locked install: `.node-version`, with the npm it bundles; exact pins in each
  `package.json` and the one root `package-lock.json`; `.npmrc` (`save-exact`, `ignore-scripts`);
  `npm ci --ignore-scripts`, then `npx playwright install --only-shell chromium` for the browser
  gate (`CONTRIBUTING.md` "Prerequisites")
- Release-age setting and where dependency decisions are recorded: `.npmrc` (`min-release-age`),
  `.github/dependabot.yml` (`cooldown`); `CONTRIBUTING.md` "Dependencies"
- Format and lint (run on every edited file): `scripts/lint-files.sh` (`--fix` formats first):
  Prettier, markdownlint-cli2 and cspell (`CONTRIBUTING.md` "Formatting and spelling")
- Static and type checks: `npm run --workspaces typecheck`, `tsc --noEmit` in every workspace, or
  `npm run -w <workspace> typecheck` for one (`CONTRIBUTING.md` "Working on one component")
- Unit tests, with CI's selection: `npm run --workspaces test`, every workspace's Vitest suite,
  which CI runs whole; `npm run -w <workspace> test` for one
- Build and packaging: `npm run -w apps/server build` (the web UI, then the server's bundle) and
  `npm run -w apps/bridge build` and `npm run -w apps/cli build` (`CONTRIBUTING.md` "Building"); the
  "Build" gate packs, installs and runs each package, and `scripts/check.sh --packages DIR` keeps
  the tarballs it checked
- Security and dependency checks: `npm audit signatures` in the "Dependency integrity" gate, and for
  each released bridge in the "Agent compatibility" gate, and `npm audit --audit-level=high` in the
  "Vulnerabilities" gate of `scripts/check.sh`
- Generated outputs, their generator configuration, and drift check: `out/claude-plugin/`,
  `out/codex-plugin/`, `out/antigravity-plugin/`, `.claude-plugin/marketplace.json` and
  `.agents/plugins/marketplace.json`, generated from `apps/agent-plugin/plugin.json` and
  `apps/agent-plugin/skills/` by `apps/agent-plugin/gen/`; `scripts/generate-plugins.sh`, and
  `scripts/generate-plugins.sh --check` in the "Plugin drift" gate (`CONTRIBUTING.md` "Generated
  plugins"); and `docs/api/openapi.json`, generated from the server's operation declarations and the
  `packages/api` schemas they use by `apps/server/generate-api-docs.ts`, through
  `scripts/generate-api-docs.sh`, with the parity test `apps/server/src/http/api-docs.test.ts` in
  the "Tests" gate (`CONTRIBUTING.md` "Generated API document"); the screenshots in `docs/images/`,
  retaken by `apps/web/e2e/readme-screenshots.ts` through `scripts/generate-screenshots.sh`, with no
  drift check (`CONTRIBUTING.md` "README screenshots"); and the app icons in
  `apps/web/public/icons/`, drawn from `apps/web/public/favicon.svg` and
  `apps/web/icons/maskable.svg` by `apps/web/generate-icons.ts` through `scripts/generate-icons.sh`,
  with no drift check (`CONTRIBUTING.md` "App icons")
- Everything CI requires on a pull request, in order: `.github/workflows/ci.yml`: the `check` job
  runs `scripts/check.sh`, whose gates `CONTRIBUTING.md` "Checks" lists in order, and `oldest-node`
  runs `scripts/check.sh --fast` and `--packages` on Node 24, the oldest supported line; then
  `ci-success`, the one required check, passes only when both `check` and `oldest-node` succeeded

## Invariants and collateral

- Trust model, security checklist, and invariants reviewers check clause by clause: `SECURITY.md`
  "Security model", with "Voice", "Notifications", "API keys", "Audit log", "Attachments", "Drafts",
  "Private files", "The agent bridge", and "The command line client"; the project checks A1 to A23
  in `docs/review-checklist.md`; the deliberate limits in ADR 0001 "Not doing"
- Collateral to keep in sync: docs `README.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `docs/architecture.md`, `docs/operator-guide.md`, `docs/web-ui.md`, `docs/operator-api.md`,
  `docs/tunnel.md`, `docs/adrs/`, `docs/review-checklist.md`, `docs/live-testing.md`, this file, and
  `.github/pull_request_template.md`, the published packages' pages on npm, `apps/server/README.md`,
  `apps/bridge/README.md`, and `apps/cli/README.md`, and the screenshots of the web UI in
  `docs/images/`, which the README shows and the server package's page loads from `main` by name,
  retaken under the same names by `scripts/generate-screenshots.sh` when the views they show change;
  sample config none (the operator guide's systemd unit and launchd plist are its examples); CLI
  help and completions: the usage text in `apps/server/src/cli.ts`, `apps/bridge/src/cli.ts`, and
  `apps/cli/src/`, and no completions; product guidance: the usage skill in
  `apps/agent-plugin/skills/`, the plugin definition `apps/agent-plugin/plugin.json` and their
  generated outputs, the tool and field descriptions agents read, in `apps/bridge/src/tools.ts` and
  the `packages/api` schemas, and the operation summaries and field descriptions clients read in the
  generated `docs/api/openapi.json`
- Command or API reference: `agention --help` and each command's `--help`, with
  `docs/operator-guide.md` "Commands" and "Running the server"; `agention-mcp --help`;
  `agention-cli --help` and each command's `--help`, with `docs/operator-api.md` "The command line
  client"; the API's request and response schemas in `packages/api` (`docs/architecture.md` "API
  contract") and the bridge's tool schemas, generated from them (`docs/architecture.md` "Agent
  bridge"); the OpenAPI document of the general API, `docs/api/openapi.json`, and the page rendered
  from it, which `agention serve --api-docs` serves at `/docs/api/` (`docs/architecture.md` "API
  documentation"; `docs/operator-api.md` "Reference")

## Testing

- Supported matrix and coverage axes: the environments under **Identity and design**. CI covers
  Linux (`ubuntu-24.04`) at the Node version in `.node-version`, with the web UI in Chromium's
  headless shell, and runs the fast checks and the package check again at the oldest supported Node,
  24; other browsers, real phones, macOS and the agent hosts are covered only by live testing
  (`docs/live-testing.md`), with the evidence kinds of `docs/review-checklist.md` A16
- Maintained test harnesses: the Vitest suites beside the sources in every workspace; the server's
  in-process HTTP harness, `apps/server/src/http/test-harness.ts`, which also creates API keys and
  calls the general API with them and with signed requests, with
  `apps/server/src/auth/test-authenticator.ts`, a software passkey authenticator; the bridge's
  harness, `apps/bridge/src/test-harness.ts`, which adds to the server
  `packages/client/src/test-server.ts` runs in process over TLS bridges in process or as processes,
  released bundles among them (`docs/architecture.md` "Agent bridge"); the command line client's,
  `apps/cli/src/test-harness.ts`, over the same server; the browser tests in `apps/web/e2e/`, which
  drive the built server in Chromium with virtual authenticators and Chromium's fake microphone
  (`docs/architecture.md` "Web UI"; `CONTRIBUTING.md` "Working on one component", which says how
  they reach it); the local stub transcription provider,
  `apps/server/src/transcription/test-provider.ts`, which the server's and the browser tests share;
  and `scripts/check-sdd.test.sh`
- Test environment setup and snapshot commands: disposable state only (temporary data directories,
  homes and `TMPDIR`), with the tests of the server, `packages/client`, the bridge, and the command
  line client each in a `TMPDIR` of their own that must be empty when they finish (`CONTRIBUTING.md`
  "Working on one component"); setup is the locked install and Chromium's headless shell
  (`CONTRIBUTING.md` "Prerequisites"), and the release tags for the agent compatibility gate
  (`CONTRIBUTING.md` "Checks")
- Integration test selection or markers: none; the bridge's in-process integration tests run in its
  Vitest suite, and the browser tests run with `npm run -w apps/web test:browser` against the
  server's last build, which `scripts/check.sh --fast` skips with the builds; the agent
  compatibility suite runs only in its gate, which `--fast` also skips (`CONTRIBUTING.md` "The agent
  API")
- Test beds: local loopback runs with temporary state; a live instance behind `tailscale serve` on
  an operator-chosen host, the operator running every Tailscale command; real-phone passkey
  acceptance, and dictation with a real transcription provider, by the operator; Codex used only for
  basic plugin-integration prompts (an operator bound); Grok Build and Antigravity on the operator's
  own machine, signed in, by the steps in `docs/live-testing.md`; private inventory location: none
- Known acceptance gaps and standing issues not to re-report: the residual `fast-uri` and `katex`
  advisories recorded in `CONTRIBUTING.md` "Dependencies"; live Codex checks need an authenticated
  Codex session; the macOS launchd setup is untested (`docs/operator-guide.md` "macOS: a launchd
  agent"); installing the plugins from the repository's marketplace is in daily use on Claude Code,
  and on Codex is verified only as far as `docs/architecture.md` "Generated plugins" says; Grok
  Build and Antigravity are verified by the operator's smoke test on their own machine; dictation
  runs in no automated browser but Chromium, the only one with a fake microphone, so dictation in
  Apple browsers is untested; a PDF attachment's safety in Firefox's viewer and in Apple browsers is
  untested (`SECURITY.md` "Attachments"); Web Push in Apple browsers is untested, the operator
  having no Apple device; and the browser tests stub the page's push subscription and the
  notifications it lists, and record what the service worker shows and list and close that, since
  the headless shell has no push service and shows no notification, so delivery through a real push
  service, closing a real notification, and a browser's allowance for pushes that leave nothing
  showing are checked only on the operator's devices (`docs/live-testing.md`)

## Process

- Process labels in use (among `review-requested`, `awaiting-direction`, `sdd:<slug>`,
  `saga:<name>`, `smol-dev`): `review-requested` and `awaiting-direction`; who creates them: the
  operator
- Standing workflows the operator has authorized, with bounds: per-PR integration-test pipeline
  none; `smol-dev-loop` none; sagas none
- Fix-round wait interval: 30 minutes
- Session identifier source and commit trailer key: where `AGENTWORKS_AGENT` and
  `AGENTWORKS_SESSION` are both set, as on Agentworks, `<AGENTWORKS_AGENT>/<AGENTWORKS_SESSION>`,
  read when posting; otherwise the identifier the harness gives the session, or an honest label
  (`message-signatures`). An agent session signs all its GitHub activity with it: pull request
  descriptions, issues, comments and reviews. No trailer key: commits carry no attribution or
  session lines, and pull request descriptions none beyond the signature, a harness's own included,
  at the operator's direction
