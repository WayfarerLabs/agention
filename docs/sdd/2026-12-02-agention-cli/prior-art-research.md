# Agention CLI: Prior Art

<!-- cspell:ignore Checkly Zechner Zechner's toolsets Supabase Poehnelt Gitea's -->

- Date: researched 2026-11-30 for agention#231; host facts rechecked 2026-12-02 against Claude
  Code's plugin and environment docs and Codex's plugin docs.
- Scope: researched for an earlier draft of this effort that gave agents a full command line. Its
  design notes, such as "HLA" references, are to that draft; the [HLA](hla.md) decides.
- Question: should Agention reach agents through a command line beside its MCP bridge, and how do
  hosts, products, and conventions shape one?

## Host facts rechecked 2026-12-02 (grade P)

- Claude Code puts a plugin's `bin/` on the Bash tool's `PATH` while the plugin is enabled, after
  the user's own entries
  ([plugin components](https://code.claude.com/docs/en/plugins/components.md), "Executables"). The
  version that introduced it is not stated. Earlier draft: HLA "Reaching the pinned release".
- `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PLUGIN_DATA` do not reach Bash commands, and a plugin's `env`
  reaches only its MCP and LSP servers (manifest reference, "Environment variables"). Earlier draft:
  the commands read the operator's variables from the shell.
- `CLAUDE_CODE_SESSION_ID` is set for Bash and changes on `/clear` and `--resume`
  ([environment variables](https://code.claude.com/docs/en/env-vars.md)). Earlier draft: HLA "Names
  and keys".
- Plugin monitors (`monitors/monitors.json`) start at session start or on a skill's first use and
  turn output lines into notifications; not in `-p` mode. Earlier draft: HLA's record, not used yet.
- Codex's [plugin docs](https://developers.openai.com/codex/plugins/build) name no `bin/` or `PATH`
  mechanism. Earlier draft: the Codex skill names the `npx` command.

## 1. CLI versus MCP for agent tools

**The 2025 consensus favored CLIs on context cost.** Simon Willison argued that "almost everything I
might achieve with an MCP can be handled by a CLI tool instead" because "LLMs know how to call
`cli-tool --help`", and noted GitHub's MCP server "famously consumes tens of thousands of tokens"
([Pr, 2025-10-16](https://simonwillison.net/2025/Oct/16/claude-skills/)). Anthropic's own "Code
execution with MCP" post made the same point from the other side: loading every tool definition
upfront and routing intermediate results through context wastes tokens, so present tools as files or
code the agent explores on demand (one example drops from 150,000 to 2,000 tokens) and keep bulky
results out of context
([P/V, 2025-11-04](https://www.anthropic.com/engineering/code-execution-with-mcp)). Cloudflare's
"Code Mode" reached the same conclusion for MCP servers themselves: two tools, `search` and
`execute`, over a typed API ([V, 2025-2026](https://blog.cloudflare.com/code-mode-mcp/)).

**Anthropic's current product guidance prefers a CLI when one exists.** Claude Code's best-practices
page: "If that system has a CLI, that's usually the easiest way in ... For a CLI it hasn't seen
before, pointing it at `--help` is enough. For systems without a CLI, there's MCP", adding that
connected servers "add their tool names and instructions to the context even when you're not using
them" ([P, current](https://code.claude.com/docs/en/best-practices)). Anthropic's tool-design guide
applies equally to CLI output: consolidate multi-step workflows into one tool, offer a concise
versus detailed response format, paginate and truncate with steering messages, and make errors say
how to fix the call rather than returning "opaque error codes or tracebacks"
([P/V, 2025-09-11](https://www.anthropic.com/engineering/writing-tools-for-agents)).

**By 2026 the measured gap mostly closed.** Hosts now defer MCP schemas: Claude Code's tool search
is on by default and loads only tool names until a tool is used (`ENABLE_TOOL_SEARCH`,
[P](https://code.claude.com/docs/en/env-vars)). Checkly re-ran a Playwright task with MCP versus CLI
plus skill and found 48-50k versus 45-48k tokens: "no big difference ... these days"
([V, 2026-07-30](https://www.checklyhq.com/blog/mcp-vs-cli-token-efficiency/)). Mario Zechner's
120-run benchmark found MCP versus CLI "truly is a wash"; what matters is tool design and output
discipline. His advice: for tools used where a shell exists, "just make a good CLI", and an MCP
server on top is then straightforward; MCP is the right choice when the client has no shell, the CLI
is too verbose, or the tool is stateful
([Pr, 2025-08-15](https://mariozechner.at/posts/2025-08-15-mcp-vs-cli/)). Scale Labs' controlled
study (50 long-horizon tasks, four models) found frontier models perform similarly on either
interface; CLI runs took more turns and 20-40% longer wall-clock; when given both, models mostly
defaulted to MCP and routed poorly ([Pr, 2026-07-08](https://labs.scale.com/blog/mcp-vs-cli)).
Arize's 500-trial GitHub eval found equal correctness but MCP costing six times more on analysis
tasks because a fixed API surface cannot compose, while recommending CLI for local,
pre-authenticated, piped work and MCP for remote, OAuth, stateful, or customer-shipped tools
([V/Pr, 2026-05-01, updated 2026-10-07](https://arize.com/blog/mcp-vs-cli-skills-for-agents-what-our-eval-found-and-which-you-should-use)).

**How hosts treat the two differently** (this matters more for Agention than token cost):

- _Claude Code_ [P]: foreground Bash defaults to 2 minutes, model-settable up to 10
  (`BASH_DEFAULT_TIMEOUT_MS`, `BASH_MAX_TIMEOUT_MS`). `run_in_background` has no time limit in an
  interactive local session; unattended sessions (`-p`, SDK, cloud) cap it at 30 minutes default, 2
  hours max. Output past about 30,000 characters becomes a file path plus preview. Critically, **any
  exit 1 counts as a failure** except for a short list (`grep`, `diff`, `test`, ...), and failures
  get a shorter excerpt ([tools reference](https://code.claude.com/docs/en/tools-reference)). The
  Monitor tool runs a script in the background and turns each stdout line into a notification;
  watches default to 5 minutes, max 30, and plugins can declare monitors that start automatically
  (same page). MCP calls: per-call timeout defaults to about 28 hours, idle timeout 30 minutes for
  stdio servers unless progress notifications arrive, results capped at 25,000 tokens, and a call
  still running after 2 minutes moves to a background task
  ([env vars](https://code.claude.com/docs/en/env-vars),
  [MCP](https://code.claude.com/docs/en/mcp)). Permissions: Bash rules match command prefixes (for
  example `Bash(agention *)`), MCP rules match `mcp__server__tool`; in auto mode a classifier
  reviews shell commands ([settings](https://code.claude.com/docs/en/settings)).
- _Codex_ [P]: MCP `tool_timeout_sec` defaults to **60 seconds** and startup to 10. Shell runs
  through "unified exec": a command returns after a short yield with a process handle the model
  polls via `write_stdin`; empty polls may wait up to `background_terminal_max_timeout` (default 5
  minutes). `shell_environment_policy` can strip variables whose names contain KEY, SECRET, or TOKEN
  ([config reference](https://learn.chatgpt.com/docs/config-file/config-reference)). A default
  per-command shell timeout is not documented; an issue reports none existed
  ([F, openai/codex#4775](https://github.com/openai/codex/issues/4775)).
- _Gemini CLI_ [P]: MCP `timeout` default 10 minutes, `trust` bypasses confirmations, and env vars
  matching `*TOKEN*`/`*SECRET*` are redacted from MCP server environments; the shell tool supports
  background PIDs, an inactivity timeout, prefix allowlists, and sets `GEMINI_CLI=1`
  ([MCP](https://geminicli.com/docs/tools/mcp-server/),
  [shell](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/tools/shell.md),
  updated 2026-10-06; the page notes Gemini CLI was succeeded by Antigravity CLI on 2026-06-18).
- _Cursor_ [F]: forum reports of a 40-tool cap on MCP tools sent to the agent, with the CLI agent
  sending all tools ([forum](https://forum.cursor.com/t/cli-mcp-tool-limits/165642)). I found no
  authoritative terminal-timeout documentation.

## 2. Products shipping both, and what they chose

- **Sentry** ships an MCP server (hosted and `npx @sentry/mcp-server`) and an agent-oriented CLI. In
  November 2026 it made `sentry mcp` launch the MCP server over stdio reusing the CLI's device-code
  login, and is moving onboarding to "a CLI-based approach" as "the least compromise". Stated
  reasons: CLI wins when agents need to page, grep, and fetch raw data through the filesystem; MCP
  wins on native discovery without prompting; harnesses are inconsistent on deferred loading,
  `instructions`, and events ([V, 2026-11-10](https://blog.sentry.io/mcp-or-cli)).
- **Playwright (Microsoft)** ships `@playwright/cli` "designed for coding agents" alongside
  Playwright MCP: CLI calls avoid large schemas and write snapshots to files the agent reads on
  demand; MCP remains for exploratory or long-running stateful loops. Named sessions via `-s` or
  `PLAYWRIGHT_CLI_SESSION`, `--json`, and `playwright-cli install --skills` to drop a skill into
  `.claude/skills` or `.agents/skills`; installed with `npm install -g`
  ([P, README](https://raw.githubusercontent.com/microsoft/playwright-cli/main/README.md)).
- **Google Workspace CLI (`gws`)**, built agents-first: JSON everywhere, runtime schema
  introspection, 100+ bundled `SKILL.md` files
  ([Pr news, InfoQ 2026-06-02](https://www.infoq.com/news/2026/06/google-workspace-cli/)). One
  practitioner reports its MCP mode was later removed
  ([Pr](https://dev.to/gys/not-everything-needs-mcp-what-google-workspace-cli-taught-us-about-ai-agent-architecture-2doe));
  unverified.
- **GitHub**: Zechner and Willison both found agents do better with `gh` than the GitHub MCP server;
  GitHub responded with default and dynamic toolsets to cut schema load
  ([P, discussion #1182](https://github.com/github/github-mcp-server/discussions/1182)).
- **Supabase** reaches agents via MCP or CLI "when they have a bash environment" and found tool
  access insufficient alone: "MCP alone is not enough. Without workflows or guidelines, agents
  guess"; MCP-plus-skill beat MCP-only
  ([V, 2026-04-09](https://supabase.com/blog/supabase-agent-skills)).
- **Vercel** ships an MCP server, a `vercel-cli` skill, and a plugin
  ([P](https://vercel.com/docs/agent-resources)). **Cloudflare** collapsed its API into a two-tool
  Code Mode MCP server. **Linear** offers API and MCP only; CLIs are community-built. I found
  nothing authoritative on Stripe's current choice.

Pattern: vendors keep both; the CLI is the primary artifact for shell-capable coding agents, MCP is
served from the same codebase or binary (often a `mcp` subcommand sharing credentials), and a skill
teaches the workflow either way.

## 3. Conventions for agent-facing CLIs

Sources: Poehnelt, "You Need to Rewrite Your CLI for AI Agents"
([Pr, 2026-03-04](https://justin.poehnelt.com/posts/rewrite-your-cli-for-ai-agents/)); InfoQ,
"Patterns for AI Agent Driven CLIs" ([Pr, 2025-08-08](https://www.infoq.com/articles/ai-agent-cli));
Anthropic tool-design guide (above); Playwright CLI and `gh` manuals [P].

- **Output**: JSON on stdout (`--json`, or JSON when stdout is not a TTY), NDJSON for streams and
  pages; diagnostics, progress, and update notices on stderr only so stdout always parses. Treat the
  output schema as a versioned contract. Field selection or a concise mode keeps results small.
- **Exit codes**: documented and stable. `gh` uses 0 success, 1 error, 2 cancelled, 4 auth required,
  and 8 for "checks pending" ([P](https://cli.github.com/manual/gh_pr_checks)); Gitea's
  `gt pr checks --watch --timeout` exits 8 while pending, default one hour
  ([P](https://man.archlinux.org/man/extra/gitea-cli/gt-pr-checks.1.en)). Errors carry a uniform
  JSON envelope with a code, message, and next step.
- **Non-interactive**: never prompt when stdin is not a TTY; `--yes` or equivalent; no pagers; honor
  `NO_COLOR`; handle SIGTERM cleanly.
- **Input hardening**: agents hallucinate rather than typo, so validate IDs and paths, reject
  control characters, and offer `--dry-run` for mutations (Poehnelt).
- **Idempotency and observability**: agents verify with follow-up reads, so mutations should be safe
  to retry and state readable by a later command (InfoQ). A client-supplied idempotency key on
  creates (Stripe-style) is the usual mechanism.
- **Auth**: tokens through env var or a config file so headless use works; avoid browser OAuth
  (Poehnelt). `gh` lets `GH_TOKEN` override stored credentials
  ([P](https://cli.github.com/manual/gh_help_environment)).
- **Discoverability**: complete `--help` with examples, plus schema introspection (`gws schema`).
  Agents still need to be told the CLI exists: Sentry calls this the CLI's main weakness, and
  Supabase, Playwright, and `gws` all ship skills for it. Short, opinionated skills beat
  encyclopedic ones (Arize).
- **Distribution**: npm global (`@playwright/cli`, Node 20+), `npx` for local use, or single binary
  (`gh`, `gws`). Skills installed by the CLI itself or by a plugin. I found no strong convention for
  update notifications beyond "stderr only, never in JSON output".

## 4. Session identity on a shared machine

- **What hosts expose**: Claude Code sets `CLAUDE_CODE_SESSION_ID` in every Bash, hook, and stdio
  MCP subprocess. For Bash and hooks it follows `/clear` and `--resume`; an MCP server "retains the
  ID it was spawned with" ([P](https://code.claude.com/docs/en/env-vars)). It also sets
  `CLAUDE_CODE_CHILD_SESSION=1`. Codex injects `CODEX_THREAD_ID` into its terminal environment
  ([P, source commit, PR #10096, 2026-02-03](https://forge.lthn.ai/core/core-agent-ide/src/commit/1dcce204fcf86ed60e65eb9f6f08dd7c0ccae4ae/codex-rs/cli));
  absent from official docs, so verify on the installed version. Gemini sets only `GEMINI_CLI=1`.
- **Patterns**: an env var naming the session (`PLAYWRIGHT_CLI_SESSION`), a `--session` flag,
  profiles (AWS, kubectl contexts), or per-process token env vars (`GH_TOKEN`). The CLI can key a
  credentials file on the host's session ID without the agent passing anything.
- **Persistence**: env exports do not survive between Claude Code Bash calls; `CLAUDE_ENV_FILE` or a
  SessionStart hook can inject variables before each command
  ([P](https://code.claude.com/docs/en/tools-reference)).
- **Risks**: tokens on argv appear in `ps`, shell history, and agent transcripts; commands and
  outputs persist in host session logs
  ([Pr, Backslash](https://www.backslash.security/blog/secrets-in-ai-agent-session-history));
  printing a token (as `gh auth token` does) puts it in context. Same-UID processes can read each
  other's files and `/proc/<pid>/environ`, so per-session files under one account separate
  identities for correctness, not security. A separate OS user is the real boundary. Hosts are
  starting to scrub: Claude Code's `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, Codex's KEY/SECRET/TOKEN
  excludes, Gemini's redaction. A CLI whose key lives in an env var named `*TOKEN*` or `*KEY*` may
  be stripped by them.

## 5. Waiting for a human

- **Blocking with timeout**: HumanLayer's `npx humanlayer contact_human` blocks until a person
  answers over Slack, email, or web, prints the answer, exits 0, and also runs as an MCP server
  ([P](https://humanlayer.vercel.app/docs/cli/contact-human)). No documented timeout, which collides
  with host limits.
- **Poll with a "pending" result**: `gh pr checks` exits 8 while pending; `--watch` blocks. For an
  agent, a wait shorter than the host's foreground cap (about 2 minutes default in Claude Code, 10
  max) that returns a structured "nothing yet" lets the agent loop. In Claude Code a non-zero code
  is shown as a failure, so "nothing yet" is safer as exit 0 with a JSON status than as exit 1.
- **Background plus notification**: the strongest Claude Code fit is a long `wait` run under Monitor
  or `run_in_background`, emitting one line per arriving answer, so the session is woken rather than
  blocked; a plugin monitor can start this automatically. Limits: Monitor watches end at 5 to 30
  minutes and need restarting; unattended background commands cap at 2 hours.
- **MCP comparison**: Codex's 60-second MCP default kills long MCP waits unless raised; Claude Code
  backgrounds a long MCP call after 2 minutes; MCP elicitation reaches a person only in interactive
  terminal sessions ([P](https://code.claude.com/docs/en/mcp)).

## Summary: what is standard, and what matters for Agention

Standard practice in late 2026: ship a CLI as the primary interface for shell-capable coding agents,
serve MCP from the same codebase (often `tool mcp` sharing the CLI's credentials), and teach both
with a short skill. Agent-facing CLIs default to JSON on stdout and diagnostics on stderr, never
prompt, document stable exit codes including "pending", take auth from env or a config file, and
offer `--help` plus a schema command. The token argument for CLIs is weaker now that hosts defer MCP
schemas; for a small tool set like Agention's it is not the deciding factor.

Choices that matter most for Agention:

1. **Waiting.** Host timeouts dominate. Design `wait` as a bounded long poll (default under 2
   minutes, `--timeout` up to 10) that exits 0 with a JSON "pending" status, plus a streaming mode
   for Monitor or background use, one line per event. This works in Claude Code and Codex without
   raising MCP timeouts.
2. **Session identity.** Key per-session credentials on `CLAUDE_CODE_SESSION_ID` or
   `CODEX_THREAD_ID` automatically, with an explicit `--session` override, so the agent never
   handles the key. Never accept the key on argv or print it. Treat same-UID file isolation as
   correctness, not security, and avoid env var names that host scrubbers strip.
3. **Exit codes and errors.** Avoid exit 1 for non-errors; return a uniform JSON error with a
   machine code and the next step to take.
4. **One codebase, two faces.** Following Sentry and Poehnelt, the bridge can become `agention mcp`
   inside the same CLI, sharing auth and logic, so neither surface drifts.
5. **Teaching.** The CLI is invisible until a skill names it. The existing Agention skill would
   carry the command reference and the wait pattern for each host.
6. **Files.** Upload and fetch fit a CLI naturally as local paths, avoiding base64 through tool
   calls.

## Refuted or do not rely on

- Token cost alone decides CLI over MCP: no, measured gaps mostly closed once hosts deferred schemas
  (Checkly, Zechner, Scale Labs above); answer size and waiting decide it for Agention.
- A plugin's environment reaches the shell: no, only its MCP and LSP servers (Claude Code manifest
  reference).
- `CODEX_THREAD_ID` is a documented contract: no, it is seen in source only; verify on the installed
  Codex before relying on it.
- A non-zero exit for "nothing yet" is harmless: no, Claude Code shows any exit 1 as a failure.
