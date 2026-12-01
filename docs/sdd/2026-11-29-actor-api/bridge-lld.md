# Actor API: Bridge Low-Level Design

- Status: Reviewed by the effort lead, who decided Q2 and Q4 to Q6 as recommended, decided Q1 after
  review to pass the general answers through, and recorded Q3 as settled by FRD ruling 4
  ([decisions](#decisions)).
- Date: 2026-11-30
- Requirements: [FRD](frd.md) C1, C3, C4, P2, E2, E3 and rulings 4, 7 and 8; architecture:
  [HLA](hla.md) "The bridge", "Versioning", "Sequencing against other efforts", "Risks"; plan item:
  the first box of "Delivery 4" in [the plan](plan.md); built on [delivery 1's](identity-lld.md),
  [delivery 2's](general-api-lld.md) and [delivery 3's](web-features-lld.md) designs.
- Base: agention#225's head, 9749c59, which holds deliveries 1 to 3. `S/` is `apps/server/src/`,
  `A/` is `packages/api/src/` and `B/` is `apps/bridge/src/`; every `file:line` is at that commit.

Delivery 4 moves the bridge to the general API and stops serving the agent API. The bridge calls
`/api/` at version 10 with tokens bound to their request; its tools keep their names and their
meaning, and answer the general API's shapes; it tells a server from before the general API by an
answer without `Agention-API` and fails with the operator's fix. The usage skill's trust rule is
keyed on the author with the method stated. `/api/agent/` then answers every request with the
version refusal and the fix to update the plugin and restart the session, and everything delivery 2
kept two-sided for the agent API goes. Code and permanent docs written from this design state
behavior in their own words, without requirement numbers or pointers here.

## Where the code goes

| Where                                                                                                             | Holds                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `B/general-api.ts` (renamed from `B/agent-api.ts`)                                                                | the client: `/api/` paths, `Agention-API: 10`, bound tokens, the older server told by a missing header                                            |
| `B/tools.ts`, `B/file-tools.ts`, `B/session.ts`, `B/bridge.ts`                                                    | the client's new name; `thread_get`'s description naming each message's `method`                                                                  |
| `B/released-bridges.compat.ts`, `scripts/check-agent-compatibility.sh`                                            | the agent compatibility gate, each release refused or driven by where it sends its requests                                                       |
| `apps/agent-plugin/skills/agention/SKILL.md`, `out/`, the marketplaces                                            | the trust rule keyed on the author with the method stated, regenerated into both plugins                                                          |
| `S/http/agent-api-retired.ts` (new)                                                                               | the one handler for `/api/agent` and every path under it: the version refusal, before anything else                                               |
| `S/http/app.ts`                                                                                                   | the retired path's handler before the body bounds; the agent mount and its header middleware gone                                                 |
| deleted                                                                                                           | `S/http/agent-api.ts`, `S/http/agent-api-9.ts`, `S/http/agent-api-version.ts`, `S/http/agent-operations.ts`, `A/agent-api.ts`, `A/agent-api-9.ts` |
| `S/http/verifiers.ts`, `S/auth/agent-tokens.ts`, `S/http/registration.ts`, `A/registrations.ts`                   | one binding, the general API's: the audience-only token and its claims gone                                                                       |
| `S/errors.ts`, `S/http/deadlines.ts`, `S/http/uploads.ts`, `S/identity.ts`, `S/http/operations.ts`, `S/policy.ts` | their agent branches and unions gone; the policy's `agent` group gone                                                                             |
| `S/http/openapi.ts`, `docs/api/openapi.json`                                                                      | the agent mount out of the document                                                                                                               |
| `S/http/test-harness.ts`, `S/http/file-test-support.ts`                                                           | `agent()` and the agent mount gone; registration and every session call through `signed()`                                                        |

## The bridge's requests

The client (`B/agent-api.ts:116-391`) keeps its connections, timeouts, transfers and failure
wording, and changes four things.

- **Paths.** Every path goes below `/api` in place of `/api/agent` (`B/agent-api.ts:311-319`). The
  paths below it are the same, since the general API serves the session's operations and the thread
  operations at the agent API's paths ([The tools](#the-tools)).
- **The version.** Every request states `Agention-API: 10` (`A/general-api.ts:11-13`) in place of
  `Agention-Agent-API: 9` (`B/agent-api.ts:323-331`).
- **Bound tokens.** Each token is minted for its request: `aud` the general API's audience,
  `<origin>/api/` (`S/http/verifiers.ts:86`), `htm` the request's method and `htu` its URL at the
  canonical origin without the query, the path exactly as the bridge sends it, percent-encoding
  included, as the server compares it (`S/http/verifiers.ts:88-101`,
  `S/auth/agent-tokens.ts:103-122`). The URL is the one the client builds
  (`B/agent-api.ts:311-319`), so a file's name the bridge percent-encodes (`B/file-tools.ts:191`) is
  signed as sent. `AGENTION_CONNECT` changes where a connection opens, never the URL, so a token
  through a tunnel names the origin as the server does. The lifetime stays two minutes
  (`B/agent-api.ts:24`).
- **The answer's version.** An answer is used only when it states `Agention-API` at 10 or above,
  read with `generalApiVersion` (`A/general-api.ts:19-22`), success and Agention error alike, as
  today with the agent header (`B/agent-api.ts:335-391`, `B/agent-api.ts:500-507`). A newer server
  serves version 10, since the general API's oldest stays 10 (ruling 8), or refuses it in words of
  its own.

### An older server

Every server before the general API answers a path under `/api/` that none of its mounts serves with
`404` and Agention's `not_found`, stating no `Agention-API` (`S/http/app.ts:184-185`; at the release
tags, `app.ts` at v0.1.0:109-110, v0.3.0:115-116 and v0.8.0:195-196). So the bridge's first call,
`register` on `POST /api/registrations`, meets on any released server an answer in Agention's JSON
without the header, which the bridge refuses before using it, as it refuses an older agent version
today, with the operator's fix: upgrade the server to the bridge's release or later, or pin the
plugin to the server's release and restart the session (`B/agent-api.ts:380-391`).

- **Nothing is recorded.** No released server routes `/api/registrations` or `/api/s/...`, so the
  new bridge's call records no registration and changes nothing on any of them, servers before 0.3.0
  included. The known limit of those three releases, a call acted on before the bridge refuses the
  answer, and the pending registration a newer bridge leaves on a server before 0.3.0, end with the
  agent API: they came from the bridge calling `/api/agent/`, which they serve
  (`docs/architecture.md:2088-2105`).
- **What keeps its own problem.** An answer that is not Agention's JSON, a proxy's `502` or a
  redirect, keeps the problem it names today (`B/agent-api.ts:345-372`).

### Where the version check reads

Every server since delivery 2 states `Agention-API` on every answer under `/api/` but the web
mount's (`S/http/app.ts:130`, `S/http/general-api-version.ts:20-26`), its refusals included, so an
answer from the general API never lacks it. The listener's cut-off answers state it too
(`S/http/deadlines.ts:13-22`), so a request the server cuts off reads as this server's.

## The tools

Each tool keeps its name, its input and its meaning, and calls the general operation at the path it
called on the agent API:

| Tool             | Agent API operation (`S/http/agent-operations.ts`) | General operation                              | Method and path                                                                   |
| ---------------- | -------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `register`       | `register`                                         | `register` (`S/http/registration.ts`)          | `POST /registrations` (`B/session.ts:204-209`)                                    |
| `thread_create`  | `createThread` (`:21-31`)                          | `startThread`, by its caller, a session        | `POST /s/:agent/:session/threads` (`B/tools.ts:291`)                              |
| `message_send`   | `sendMessage`                                      | `sendMessage`                                  | `POST /t/:id/messages` (`B/tools.ts:329`)                                         |
| `thread_get`     | `getThread`, shaped to version 9                   | `getThread`                                    | `GET /t/:id` (`B/tools.ts:365`)                                                   |
| `thread_list`    | `listSessionThreads`                               | `listSessionThreads`                           | `GET /s/:agent/:session/threads` (`B/tools.ts:404`)                               |
| `thread_read`    | `markRead`, shaped to version 9                    | `markRead`                                     | `POST /t/:id/read` (`B/tools.ts:429`)                                             |
| `thread_archive` | `archiveThread`                                    | `archiveThread`                                | `POST /t/:id/archive` (`B/tools.ts:445`)                                          |
| `message_wait`   | `waitForThreads` (`:33`)                           | `waitForSessionThreads`, renamed in delivery 2 | `GET /s/:agent/:session/wait` (`B/tools.ts:501`)                                  |
| `session_update` | `updateSession`                                    | `updateSession`                                | `POST /s/:agent/:session/status` (`B/tools.ts:532`)                               |
| `file_upload`    | `uploadFile`                                       | `uploadFile`                                   | `POST /s/:agent/:session/uploads` (`B/file-tools.ts:137`)                         |
| `file_get`       | `getThread`, then `readFile`                       | `getThread`, then `readFile`                   | `GET /t/:id`, `GET /t/:id/messages/:seq/files/:name` (`B/file-tools.ts:173, 191`) |

`thread_create` reaches `startThread`, which runs `createThread` for a session
(`S/http/general-operations.ts:263-278`), so a session starts its thread as on the agent API, with
the same body and answer. `message_wait` reaches `waitForSessionThreads`, the agent API's
`waitForThreads` under its general name (`S/http/agent-operations.ts:33`); the path, query and
answer are the same. The policy gives every one of these to a session's signed requests
(`S/policy.ts:96-118`).

### The tools' answers

The general answers differ from version 9's in three places, which `S/http/agent-api-9.ts:51-89`
shapes today: a thread read answers `participants` in place of `cursors`, marking read answers
`participants` too, and messages carry `method` and `authority`, a stale refusal's `missed` messages
included. The tools pass the general answers through as they are
([decision Q1](#q1-the-tools-answers)):

- **`participants` in place of `cursors`.** `thread_get` and `thread_read` answer the thread's
  participants, each with its actor, its role and how far it has read, and their descriptions say so
  (`B/tools.ts:336-339`, `B/tools.ts:424`).
- **`method` and `authority`.** Each message, a stale refusal's included, carries `method`, so the
  agent can tell what the operator typed from what their program wrote, as the usage skill's rule
  says ([The usage skill's rule](#the-usage-skills-rule)), and `authority`, which agents need not
  read until delegation (FRD P3). A message written before the method was recorded has none, which
  the rule covers.

Every other tool's answer is the general answer as it is, which is version 9's: the session's thread
list and wait, writes, archiving, registration and uploads share their operations with the agent API
today (`S/http/agent-operations.ts:19-35`). The answer cap's measures (`B/fit.ts`) count the answer
as the server sends it, so a page holds a little less than before, by each message's `method` and
`authority`.

## The usage skill's rule

The rule (`apps/agent-plugin/skills/agention/SKILL.md:176-182`) says a message whose `author.kind`
is `person` is the operator's, "the server sets that author from their passkey sign-in". It becomes
keyed on the author, with the method stated (FRD P2): such a message is the operator speaking,
through any of their credentials, since the server sets the author from who authenticated, never
from what was sent; its `method` says how, `passkey` for one they typed in Agention and `api_key`
for one their program wrote with one of their API keys, and a message without `method` predates its
recording. Each is taken exactly as their words typed at the terminal, as today. Messages from agent
sessions stay not the operator's. `thread_get`'s description names `method` beside the author.

`scripts/generate-plugins.sh` regenerates both plugins' skills and marketplaces from the source, and
its `--check` holds the outputs to it in CI (CONTRIBUTING "Generated plugins").

## The agent API's removal

### What `/api/agent/` answers

A handler for `/api/agent` and every path under it answers every request, of any method, with
`unsupported_version` (`A/errors.ts`), registered on the app right after the host check
(`S/http/app.ts:132-139`) and before the body checks and bounds (`S/http/app.ts:141-171`), so an
older bridge's upload, a body over 2 MiB, gets the refusal and not `413`. It reads no header and no
body, authenticates nothing, spends no rate budget and records nothing, as the agent API's version
refusal does today before anything else (`S/http/agent-api.ts:35`). Its message is worded for the
agent to relay, as today's refusal is (`S/http/agent-api-version.ts:27-54`): this session's Agention
plugin speaks the agent API, which this Agention server no longer serves; the fix is to update the
Agention plugin to its newest release and restart this session, resuming it to keep this
conversation ([decision Q4](#q4-the-refusals-words)).

- **It states `Agention-Agent-API`.** Every released bridge from 0.3.0 refuses an answer that states
  no agent version, or one below its own, as an older server's, and would tell the agent to upgrade
  the server (`B/agent-api.ts:380-391` and its earlier releases). So the refusal states
  `Agention-Agent-API` at the general API's version, 10, above every released bridge's, and each
  relays the server's words ([decision Q2](#q2-the-version-the-retired-path-states)). Bridges before
  0.3.0 relay any refusal.
- **`agent` stays reserved.** `isGeneralApiPath` keeps `agent` beside `web`
  (`S/http/general-api-version.ts:20-26`), so the general API's own version checks never run there.
- **It replaces the mount, and the header middleware.** `app.route("/api/agent", ...)` and
  `app.use("/api/agent/*", stateAgentApiVersion)` go (`S/http/app.ts:125-128, 181`); the handler
  sets the header itself.

### What goes

Delivery 2 kept the agent API whole beside the general API. With it gone, each of these is
one-sided:

- **The version 9 layer.** `S/http/agent-api-9.ts` and `A/agent-api-9.ts` (`cursorsResult`,
  `message9`, `threadGetResult9`, `errorBody9`), whole, as delivery 2 planned (`general-api-lld.md`
  decision Q1).
- **The mount.** `S/http/agent-api.ts`, `S/http/agent-operations.ts`, and
  `S/http/agent-api-version.ts`, whose refusal wording the retired handler takes in its own words.
  `A/agent-api.ts` (`agentApi`, `agentApiHeader`, `agentApiVersion`) goes; the server keeps the
  header's name and the stated version as the retired handler's own constants, since no bridge reads
  them any more and released bridges' contract is all they serve.
- **Tokens.** One binding, the general API's: `bindingOf` and `signedRequestVerifier` lose `service`
  (`S/http/verifiers.ts:88-131`), `TokenBinding` its audience-only form and `agentClaims` with it
  (`S/auth/agent-tokens.ts:27-33, 92-99`), and `agentTokenClaims` folds into `boundTokenClaims`
  (`A/registrations.ts:19-31`). Registration takes the binding with no `service`
  (`S/http/registration.ts:12, 50`).
- **Errors.** `ApiError.missed` holds the general API's messages alone (`S/errors.ts:17-27`).
- **The audit log's service.** `RequestOrigin.service` loses `"agent"` (`S/identity.ts:45`), which
  no request makes; events already stored keep their text.
- **The listener and the bounds.** The cut-off answer's agent header (`S/http/deadlines.ts:17-19`,
  and the comment at 139-141) and the agent upload path (`S/http/uploads.ts:28-30`).
- **The policy.** The `agent` group (`S/policy.ts:74-95`) and `"agent"` in `Call` and in the mounts'
  `group` (`S/policy.ts:172-173`, `S/http/operations.ts:154`). The `agent` rule stays: it is the
  session's own operations' rule on the general API.
- **Comments** naming the agent API as served (`S/http/general-operations.ts:118, 628`,
  `S/store/presence.ts:13`, `S/store/threads.ts:727`, `S/store/test-fixture.ts:316`).

## The OpenAPI document

The agent mount leaves the document (`S/http/openapi.ts:48-105`): its tag and declarations, its
conventions entry with version 9's error body, the `agentApiVersion` parameter and answer header
(`S/http/openapi.ts:332-349`), and the agent branch where a mount picks its security
(`S/http/openapi.ts:219`). `info.version` and its description name the general API alone
(`S/http/openapi.ts:277-283`); the description stops saying the agent API serves released bridges.
The retired path is not documented, as `/api/operator` is not. `docs/api/openapi.json` is
regenerated, and its diff removes every `/api/agent/` path and the `agent` tag.

## The agent compatibility gate

The gate installs every released bridge from npm and runs `B/released-bridges.compat.ts` against the
server at HEAD (`scripts/check-agent-compatibility.sh`, CONTRIBUTING "The agent API"). Today it
refuses a release below the agent API's `oldest` and drives every other through every tool
(`B/released-bridges.compat.ts:62-88`). After this delivery every released bridge, v0.1.0 to v0.8.0,
calls `/api/agent/`, so every one is refused.

- **Each release by where it sends.** The suite watches the first request a release makes, as it
  watches its version header today, and decides by its path: a release calling `/api/agent/` must
  get `unsupported_version` with the fix on `register` and on a second tool, with no registration,
  audit event or failure recorded and the agent header stated; a release calling `/api/` is driven
  through every tool, as today ([decision Q5](#q5-the-gates-split)).
- **Until a bridge on the general API is released,** the gate proves the refusal for every release,
  and the bridge at HEAD is proven by its own suite against the server at HEAD, as today. The first
  release from this delivery joins the driven side with no change to the gate.
- **Its time.** Nine installs and nine refusals, each a call or two and a database read, in place of
  driving the newest releases through every tool.

## How the bridge and the server releases relate

Today one release covers the server, the bridge and the plugins (`release-please-config.json`,
CONTRIBUTING "Releasing"), and the separate-releases effort, whose release lines are agention#90 and
its server compatibility gate agention#97, starts its bridge-side work after this delivery
(`docs/sdd/2026-11-22-separate-releases/message-2026-11-30-general-api-version.md` "Sequencing"). So
the release carrying this delivery is a combined one, its bridge and its server at one version.

- **A new bridge against a new server** works at version 10, and against every later server, which
  serves 10 (ruling 8).
- **A new bridge against an older server** fails on its first call with the fix, recording nothing
  ([An older server](#an-older-server)).
- **An old bridge against a new server** is refused on every call with the fix
  ([What `/api/agent/` answers](#what-apiagent-answers)).
- **An old bridge against an older server** keeps working as today.

So whichever the operator upgrades first, a session fails with the fix until the other catches up,
and keeps working once both have. The operator guide's rule, upgrade the server first and then the
plugins, keeps that window to the time between the two.

**The order of releases.** The server that stops serving the agent API must not be released before a
bridge on the general API, or an operator upgrading the server has no plugin that works with it (HLA
"Risks"). One combined release meets that by construction. Should the release lines land first, the
agent line's first release on the general API must follow a server release serving version 10 (that
effort's C2), and the server release that stops serving the agent API must follow that agent line
release; agention#90's release order gate checks only the first, so the second is a one-time order
its maintainers keep by hand. Either order cuts over hard, as ruling 4 decides: released bridges are
refused with the fix once a server without the agent API ships
([decision Q3](#q3-how-long-old-bridges-keep-working)). The separate-releases effort has this order
and its evidence in a message of its own
(`docs/sdd/2026-11-22-separate-releases/message-2026-11-30-agent-api-removal.md`).

**For the separate-releases effort,** whose artifacts this design does not change: the new bridge
never reaches anything a server before 0.3.0 acts on, so its C3 known limit and C4's note no longer
hold for bridges from this delivery on, which settles the question the amendment message leaves to
that effort's run; every released server is "older" for the new bridge, so a server compatibility
gate expects the bridge's older-server refusal from all of them; and "behind" stays unprovable
against released servers until a general API version above 10 is released.

## Tests

- **The bridge's requests**: every request goes below `/api/`, states `Agention-API: 10` and carries
  a token whose `aud`, `htm` and `htu` the server's verifier takes, a file's percent-encoded name
  and `AGENTION_CONNECT` included; the version tests of `B/tools.test.ts:236-290` move to
  `Agention-API`: an answer stating none, 9 or no version is refused, its body unused, and 10, 11
  and a huge number are taken.
- **An older server**: a server answering `404` `not_found` without `Agention-API` fails `register`
  and a second tool with the older-server problem and the fix, and the stub records that the bridge
  sent nothing further; a proxy's `502` keeps its own problem.
- **The tools' answers**: `thread_get` and `thread_read` answer the general API's `participants`;
  messages carry `method` and `authority`, a stale refusal's `missed` included; a message without a
  recorded method has none; the answer cap holds with the added fields.
- **Every tool** through the general API at HEAD, in the bridge's own suite, as today through the
  agent API (`B/tools.test.ts`, `B/file-tools.test.ts`, `B/transfers.test.ts`,
  `B/register.test.ts`).
- **The retired path**: every method on `/api/agent`, `/api/agent/registrations`, a session path and
  an upload over 2 MiB answers `unsupported_version` with `Agention-Agent-API: 10`, records no audit
  event and no registration and spends no budget; `S/http/agent-api.test.ts` becomes its test.
- **The server's tests** that call the agent mount (15 files, `harness.agent`,
  `S/http/test-harness.ts:225-241`) move to `harness.signed`, and registration through the harness
  goes through the general API.
- **The policy**: the rules hold the general and web groups alone.
- **The skill**: the plugins regenerated, `--check` passing.
- **The OpenAPI document**: regenerated, its parity test passing.
- **The agent compatibility gate**: every released bridge refused as above, in `scripts/check.sh`.
- **Live**, per the plan and below.

## The live run

On Claude Code and Codex, against the packed server from this delivery on a test bed as
`docs/live-testing.md` describes, with plugins generated for the packed bridge
(`scripts/generate-plugins.sh --bridge-package FILE --out DIR`):

1. A new session registers, the operator approves it in the web UI, and it drives every tool:
   `thread_create`, `message_send` with an ask, `thread_get`, `thread_list`, `thread_read`,
   `thread_archive`, `message_wait` woken by the operator's reply, `session_update`, `file_upload`
   and `file_get`.
2. A message the operator writes with an API key from `curl` reaches the agent with
   `method: "api_key"`, and the agent takes it as the operator's, written by their program, beside
   one typed in the web UI with `method: "passkey"`.
3. A session on the plugin of 0.8.0, from its tag's marketplace, is refused on its first call, and
   the agent relays the fix to update the plugin and restart the session; the server records
   nothing.
4. The new plugin against a released 0.8.0 server fails on its first call with the fix to upgrade
   the server, and that server records no registration.

## Permanent docs

As the plan's delivery 4 box names, each in the commit whose behavior it describes:

- `docs/architecture.md` "Agent bridge", "Agent API version" becoming the general API's version and
  an older server's answer without `Agention-API`, which no longer leaves a pending registration
  (`docs/architecture.md:2026-2105`), and "Bridge tests";
- the operator guide where it says what agents trust (`docs/operator-guide.md:836-839`, which says
  the agent API hides a message's method) and how to update the plugin, with the one-time refusal of
  plugins from before the general API (`docs/operator-guide.md:1087-1132`);
- CONTRIBUTING "The agent API", which becomes the retired path and the agent compatibility gate's
  two sides, and "Checks" where it names the gate (`CONTRIBUTING.md:278-314`);
- `apps/bridge/README.md` where it names the server's API.

The box, widened by the effort lead, also names these, since each states the agent API as served:
`docs/architecture.md` "HTTP API", "Agent operations", "Versions of the APIs" and "Agent tokens";
`SECURITY.md` (three places); `docs/review-checklist.md` (eight); `docs/live-testing.md` (seven);
`docs/development-context.md` (two); `docs/tunnel.md` (one). ADR 0011 already records that the agent
API goes when the bridge moves, and needs no change.

## Commit sequence

1. `docs(sdd): design the actor API's bridge on the general API` (this document).
2. `feat(bridge): call the general API`: the client on `/api/` at version 10 with bound tokens, the
   older server by a missing `Agention-API`, the tools' answers passed through as the general API's,
   the bridge's tests, and its docs ("Agent bridge", `apps/bridge/README.md`). The agent API is
   still served, so the gate and the server's tests are unchanged.
3. `feat(agent-plugin): take an author's method as the skill's rule says`: the usage skill's rule,
   regenerated into both plugins.
4. `feat(server)!: stop serving the agent API`, with a `BREAKING CHANGE` footer naming the plugin
   update: the retired path, the deletions of [What goes](#what-goes), the server's tests moved to
   signed requests, the gate's split, the OpenAPI document, and the docs above.
5. `docs(sdd): check delivery 4's boxes`, after the live run.

Commit 4 can split in two, each green: the retired path with the mount's removal and the tests
moved, then the one-sided leftovers ([decision Q6](#q6-splitting-commit-4)).

## Out of delivery 4

- Making the bridge a thin proxy that takes its tools from the server (agention#16).
- The separate-releases effort's work: the contract split, the behind signal, the release lines and
  the server compatibility gate (agention#73, #80, #90, #97), and its FRD amendment, the operator's.
- A bridge falling back to an older server's API (that effort's out of scope).
- Agents reading `authority` (FRD P3), and delegation.
- Session monitoring and nudge's additions, which join the general API when that effort rebases.
- Removing the old-address lookup (ruling 10, system-wide thread numbers' decision).
- A grace period for released bridges, which ruling 4 rules out (Q3).

## Decisions

The effort lead decided Q2 and Q4 to Q6 as recommended on 2026-11-30, decided Q1 against the
recommendation after review the same day, and recorded Q3 as settled by FRD ruling 4. Each records
the option taken and the alternatives considered.

### Q1. The tools' answers

Taken: pass the general answers through, so `thread_get` and `thread_read` answer `participants`,
and each message, a stale refusal's included, carries its `method` and `authority`. Nothing outside
the tests read `cursors`; no running session sees the change, since a session keeps the bridge it
started with; a shaping layer would have to be undone for delegation, when agents read `authority`;
and the plan's box promises the tools' names and meaning unchanged, not their shape. Considered, and
recommended before review: the tools answering as before, with `cursors` read from the participants,
plus each message's `method`, leaving out `authority`; and leaving `method` out too, which would
leave FRD P2's rule nothing to read.

### Q2. The version the retired path states

Taken: `Agention-Agent-API: 10`, the general API's version, which the line continued to and which is
above every released bridge's, so each relays the server's refusal. Considered: 9, the last agent
version, which a bridge at 9 also relays but which says the server speaks the version it refuses; no
header, with which every bridge from 0.3.0 tells the agent to upgrade the server, the wrong fix.

### Q3. How long old bridges keep working

Settled by FRD ruling 4, "Cut over hard": no frozen agent mount remains, so released bridges are
refused with the fix once a server without the agent API ships, and either release order in
[How the bridge and the server releases relate](#how-the-bridge-and-the-server-releases-relate)
meets it. Whether that server is the release carrying deliveries 1 to 3 depends on the operator's
release timing (Agention thread 8, ask 19), not on this design.

### Q4. The refusal's words

Taken: one message for every released bridge, naming the plugin as older than the server and the fix
to update the Agention plugin to its newest release and restart the session, resuming it to keep the
conversation, without the version the bridge states, which the handler does not read. Considered:
naming the stated version as today's refusal does, which needs reading the header for nothing the
fix depends on.

### Q5. The gate's split

Taken: decide each release by the path its first request takes, so the gate needs no list of
versions and a release on the general API joins the driven side unchanged. Considered: by version,
every release up to 0.8.0 refused, which needs updating at the first release and reads as a rule
about numbers rather than about the API a release calls.

### Q6. Splitting commit 4

Taken: two commits if each is green, the retired path with the mount's removal and the tests moved,
then the one-sided leftovers, so the breaking change reads alone in its commit. Considered: one
commit, as delivery 3's was.
