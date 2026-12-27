# Architecture

This document describes what exists in the repository today. Its design, and the alternatives
considered, are recorded in [ADR 0001](adrs/0001-agention-v1-architecture.md).

## Overview

Agention is one server process over one SQLite file. Three kinds of client reach it, each with a
credential of its own: the agent bridge, with requests the session's key signs, and the operator's
programs, with API keys, on the general API at `/api/`, and the web UI on the web mount at
`/api/web/`. The agent API that bridges before the general API called, at `/api/agent/`, is no
longer served: every request there is told to update the plugin. Every mount is an adapter over the
same store operations, which enforce authorization themselves, and one authorization policy decides
what each credential reaches.

```mermaid
flowchart LR
  agent["Agent session"] -- "MCP tools, over stdio" --> bridge["Agent bridge<br>agention-mcp"]
  bridge -- "/api/<br>token signed with the session's key" --> http
  browser["Web UI<br>in the operator's browser"] -- "/api/web/<br>passkey sign-in, session cookie" --> http
  program["The operator's programs"] -- "/api/<br>API key" --> http
  subgraph server["agention serve"]
    http["HTTP API"] --> auth["Authentication"] --> store["Store"] --> db[("SQLite")]
  end
```

An ask travels like this:

1. The agent calls a bridge tool, such as `thread_create`. The bridge signs a short-lived token for
   the request with the session's key and sends it to the general API
   ([Agent bridge](#agent-bridge)).
2. The mount turns the token into an identity ([Authentication](#authentication)), then reads the
   request through its schema in `packages/api` ([API contract](#api-contract)), and a
   [store](#store) operation appends the message in one transaction. A message is never edited or
   deleted ([Database](#database)).
3. The web UI, which refreshes every 10 seconds while it is visible, shows the thread
   ([Web UI](#web-ui)). The operator answers, which appends a message of their own through the web
   mount.
4. That write wakes the long polls waiting on the session, so the agent's `message_wait` answers at
   once with the thread.

This document holds what binds two components, and what someone outside the code can observe. What
one file does and why is in that file's header comment, and this document names the file.

The rest of this document uses these terms:

| Term                   | Meaning                                                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Requester and audience | A thread's two roles: the agent session it belongs to, which alone asks, and the operator, who alone answers; the one exception is a session's own hidden test thread, whose audience is its test actor ([ADR 0015](adrs/0015-test-messages.md)) |
| Live message           | A message no later one replaces ([Messages and asks](#messages-and-asks))                                                                                                                                                                        |
| Open ask               | An ask still waiting for its answer ([Messages and asks](#messages-and-asks))                                                                                                                                                                    |
| Thread status          | A thread's roll-up of its asks ([Derived state](#derived-state))                                                                                                                                                                                 |
| Settled                | A thread whose latest message settles it: either party's claim, in a message saying why, that its matter is over ([Derived state](#derived-state))                                                                                               |
| Marks                  | Each party's own read and archive marks on a thread ([Marks](#marks))                                                                                                                                                                            |
| Quiet                  | A session the server has not heard from lately ([Presence, quiet and stranded](#presence-quiet-and-stranded))                                                                                                                                    |
| Stranded               | A thread whose session is not there to read what the operator wrote ([Presence, quiet and stranded](#presence-quiet-and-stranded))                                                                                                               |

## Components

Agention is TypeScript on Node, in npm workspaces with one lockfile.

| Component                | State                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/api`           | The API contract: zod schemas for every route's requests and responses, which are also their bounds, the error codes and the scopes, and their JSON Schema for the API's documentation.                                                                                                                                          |
| `packages/build`         | The bundle build the published packages use, one esbuild file each, and the builds of the web UI's diagram frame and service worker scripts, with the license notices of the npm packages each includes.                                                                                                                         |
| `packages/client`        | The general API's client: the transport, the address it connects at, the settings that say where the server is, sessions' key files and the tokens they sign, and what can go wrong. The bridge and the command line client each bundle it.                                                                                      |
| `packages/private-files` | The private-file rule that the server's database, sessions' key files, and an API key's file obey. Each published package bundles it.                                                                                                                                                                                            |
| `apps/server`            | The `agention` CLI: `serve` runs the HTTP API, with agent, passkey and API key authentication, over the database, identity and store, and delivers the audit log; `passkey-link` prints a one-use link that registers the operator's passkeys; `backup` copies the database; `audit` forgets a sink's cursor, or skips an event. |
| `apps/bridge`            | The `agention-mcp` agent bridge: a stdio MCP server whose tools make requests on the general API, signed with the session's key.                                                                                                                                                                                                 |
| `apps/cli`               | The `agention-cli` command line client: commands that read, wait for, and answer threads through the general API with an API key, and `wait` for a session with its own.                                                                                                                                                         |
| `apps/web`               | The React web UI, built with Vite, which the server package ships and serves: passkey sign-in and the operator's views.                                                                                                                                                                                                          |
| `apps/agent-plugin`      | The canonical plugin definition and usage skill, and the generator that renders the Claude Code, Codex and Antigravity plugins.                                                                                                                                                                                                  |
| `scripts/`               | The checks CI runs, file linting, plugin generation, the generation of the API's OpenAPI document, the redrawing of the web UI's app icons, and the retaking of the README's screenshots.                                                                                                                                        |

## Source and packages

Node runs the TypeScript sources directly, by stripping their types, so development and the plugin
generator need no build step; Vitest compiles the sources for the tests. `packages/api` needs no
build either: its `exports` point at its source.

The server, the bridge, and the command line client each build into one esbuild bundle, which is
what their npm packages contain. The packages declare no dependencies, so installing any of them
resolves nothing beyond what the repository's lockfile built. Each bundle embeds its package's
`package.json` at build time and reports that version. Each package carries a copy of the
repository's `LICENSE` and a `README.md` of its own for its npm page.

The server's build first runs the web UI's build and copies it into the package's `web/` directory.
The web UI's build is Vite's, followed by a pass of its own that builds the diagram frame's script
with esbuild, through `packages/build`, as one classic script named for its content's hash, which
`web/diagram-frame.json` names for the server ([The diagram frame](#the-diagram-frame)). A second
pass builds the service worker's script the same way, as `service-worker.js`, the same name in every
release ([The service worker](#the-service-worker)). Beside each file in `web/assets/` the server's
build then writes a Brotli copy, which the server serves ([The web UI's files](#the-web-uis-files)),
and it fails on a file there whose name does not have the form of one ending in a content hash.

### License notices

Beside each bundle the build writes `THIRD-PARTY-NOTICES.txt`, the license of every npm package the
bundle includes and, for the server, of every package in the web build, which Vite, the parse
worker's build, and the frame's and the service worker's passes report, and of the Material Symbols
whose path data the web UI's icons copy, with the license copied beside them.

- **Inlined packages.** An included package whose own build inlined other npm packages names them in
  its files' region or path comments. The notices include those too, read from copies the bundling
  package lists under `devDependencies` at the inlined versions, and the build fails if one is
  missing.
- **Missing license text.** The build fails for a package whose notice would carry no license text.
  `packages/build` supplies, per package version, text a package's own files do not give it, such as
  license terms that live only in a README.
- **The Eclipse Public License.** A package under the EPL, such as `elkjs`, which Mermaid lays out
  diagrams with, always needs that text: the copyright notices in its code, which minification
  strips, and a statement of where its source code is available. The frame's script opens with a
  comment that carries it and names the server package's notices, and the build fails for a package
  under the EPL without it.

### Package checks

The checks pack each package as npm would publish it, confirm it declares no dependencies and ships
both license files and a `README.md`, then install it from the tarball outside the repository and
run its command through `node_modules/.bin`, which must print the package's version. The installed
server is also started on loopback, and must serve the web UI its package ships and answer the API.

## API contract

`packages/api` defines, as zod schemas, the requests and responses of every route, by area in the
modules of `packages/api/src`, and exports the inferred types the server, the bridge and the web UI
share. Among them:

- starting a thread, sending a message, reading a thread, a session's thread list and its long poll,
  the operator's wait across sessions, and deliveries and acknowledging them;
- read, unread and archive marks; the operator's thread list with its total and, grouped, its
  groups' roll-ups; the counts of what each filter value keeps; bulk read and archive; and the
  operator's actions on many threads, named or matching the list's filters;
- registration submit and state, the registrations list and approval;
- a session's status update and the status it answers with, and the status a session's writes report
  or infer; the sessions view's page of agents, each with its tags and its sessions; what waits on
  the operator (`packages/api/src/attention.ts`); a session's log and the operator's read mark on
  it; and the operator's start of a thread on a session;
- the operator's session groups and tags: the list of them, creating, renaming, recoloring, ordering
  and removing groups, creating, renaming, recoloring and removing a tag, and setting a session's
  group and an agent's or a session's tags, on their own or with an approval;
- the operator's saved views (`packages/api/src/saved-views.ts`): a view's id and name, the bound on
  how many an instance holds, a view as read, with its whole thread list, the list of them, and
  saving, renaming and replacing one;
- the browser session's state, the passkey ceremonies' inputs and the operator's passkey list;
- the operator's settings: voice's settings and their bounds, the base URL rule (`checkBaseUrl`),
  the hosted presets, the types a recording is sent as, a transcription's answer, and the space
  attachments take;
- files (`packages/api/src/files.ts`): the limits on files and pending uploads, a file's name and
  reference, an upload's query and result, a message's `attachments` as written and as read, a
  thread's file list and file totals, and the types: the type an upload declares (`declaredTypeOf`),
  the type a name's extension suggests (`typeOfName`), and the type a file is served as and its
  disposition (`servedTypeOf`, `dispositionOf`), which the server serves by and the web UI shows by;
- pull requests and branches (`packages/api/src/code-links.ts`): a GitHub repository as
  `owner/name`, a pull request's number, a branch's name under git's own rules
  (`git check-ref-format --branch`), at most 255 code points, and an entry's optional URL; a
  message's lists, each of at most 20 and naming an entry once; the short forms `owner/name#135` and
  `owner/name:branch`, their parsers, and the key, the short form with the owner and name folded to
  lower case, as GitHub compares them, the number and the branch never folded, as git compares
  branch names; `readCodeLink`, which reads what the operator writes in the web UI, a GitHub URL of
  a pull request or a branch or either short form; and a thread's roll-up of each;
- the scopes, `<resource>:<access>`, and which each includes (`holdsScope`); an API key's secret,
  name, scopes and expiry, the key list, a new key with its secret, a revoked key, and the bound on
  the keys the operator holds ([API keys](#api-keys));
- the general API's version and the header that carries it, and a thread's participants;
- the claims of an agent's token, bound to its request, and the error shape.

### Bounds

The schemas are the bounds:

- Text lengths count Unicode code points, and required text needs a character other than white
  space.
- Single-line plain fields refuse line breaks, control characters and invisible format characters.
- A URL is accepted only if `isLinkableUrl` would show it as a link.
- An optional list, such as a message's references, is omitted rather than empty.
- A message's text, a summary read first, holds at most 1,000 code points, and its detail, the
  Markdown long form beside it, at most 20,000. Every message's schema refuses detail without text,
  naming `detail`. The descriptions of both fields say what each carries, since the bridge's tools
  show them to agents.

Query parameters are read into the same schemas as body fields; a filter of several values repeats
its parameter, once for each, and a parameter repeated where one value is taken is refused.
`invalidInputBody` turns a schema failure into the error shape, naming the field at fault as a
dotted path.

The Zod request schemas stay non-strict so browser-owned WebAuthn and PushSubscription payloads keep
their extra members and shared schemas remain composable, while the general API (in every served
version, [ADR 0028](adrs/0028-refuse-unknown-general-api-inputs.md)), the web mount's shared
operations, and the bridge's tools refuse unknown fields through `unknownField`
([General API version](#general-api-version)).

### Entry points of their own

The registration code, which the bridge and the server both derive from a session key, has its own
entry point, `@wayfarerlabs/agention-api/registration-code`, because it uses `node:crypto` and must
stay out of the web bundle. It takes a key the `publicKey` schema has accepted.

The name grammar, `namePattern`, has one as well, `@wayfarerlabs/agention-api/name-pattern`, a
module that imports nothing, so the web UI's route table, which the service worker shares, loads it
without the schemas or Zod. The package's main entry point exports it too.

How long a push may wait on its push service, `pushLifetime`, has one too,
`@wayfarerlabs/agention-api/push-lifetime`, for the same reason: the service worker loads it without
the schemas or Zod. The main entry point does not export it.

The schemas' JSON Schema, for the API's documentation, has its own entry point too,
`@wayfarerlabs/agention-api/json-schemas`, which only the server imports, so the web bundle never
carries it. `JsonSchemas` describes a schema in one direction, what a client sends or what the
server answers, with zod's own `z.toJSONSchema`, which carries each field's description.

- **Components.** The named schemas it lists, such as `Message` and `ThreadSummary`, are described
  once each, as components that every description holding one references by `$ref`: each component
  is the body zod gives the named schema under the `$defs` of a description that holds it, and the
  descriptions name it by its plain id.
- **Directions.** A schema reads the same both ways unless it has defaults or reads text into
  values, or holds one that does, so such a named schema is described in one direction only, as
  `Ask` is only sent and `AskRead` only answered. A component its descriptions would give two
  bodies, or a cycle no named schema breaks, throws.
- **Answers.** An answer's description never forbids properties it does not list, since a version
  may add response fields.

### The origin

`canonicalOrigin` reads the HTTPS origin a person configures, the server's `--origin` and the
bridge's `AGENTION_URL` alike, into its one spelling, and refuses anything that is not exactly an
origin with a domain name, including an explicit default port and an IP address, for which browsers
refuse passkeys. A domain name is labels of 1 to 63 letters, digits and hyphens, at most 253
characters in all, once an internationalized name is converted to ASCII. A refusal quotes at most
the first 100 characters of the value. Passkeys, browser checks and agent tokens are bound to that
string, so both ends must spell it alike.

## Private files

[SECURITY.md](../SECURITY.md#private-files) states the private-file rule that the server's data
directory and database, the audit log's directory and files, the bridge's key files, and an API
key's file obey. `packages/private-files` holds the functions that apply it, private or shared with
a reading group, and the `PrivateFileError` they refuse with, which each caller words in its own
error; every published package bundles it.

## Database

The server opens one `node:sqlite` connection per process (`apps/server/src/database/`), at the
database's real path. Opening refuses, before SQLite reads the file, a data directory, database file
or file beside it that breaks the private-file rule, and a file whose SQLite header is not
Agention's. A refusal is a `DatabaseOpenError` whose `reason` says which rule failed.

Migrations are an ordered list of SQL scripts; `PRAGMA user_version` records how many have run, and
a database written by a newer release is refused. Every table is `STRICT`, and times are Unix
milliseconds. `all()`, `one()`, and `mustOne()` are the typed helpers for queries that return rows.
`transaction()` runs one synchronous function under `BEGIN IMMEDIATE`, so no write interleaves with
another in the process, and `readTransaction()` runs read-only store operations under
`BEGIN DEFERRED` with `PRAGMA query_only = ON`, taking one WAL read snapshot without acquiring the
write lock and refusing any write; neither transaction helper nests. Work a write transaction hands
on with `afterCommit` runs once the transaction commits, in the order it was handed on, and never
after a rollback; `afterCommit` is refused outside a write transaction (including inside
`readTransaction()`). Notifications' closes leave this way
([Closing notifications](#closing-notifications)).

### Messages and asks

Messages are append-only, with their asks, answers and withdrawals, enforced by triggers that also
catch `REPLACE`. A message's asks, answers and withdrawals are rows of their own:

- **An ask** is numbered within its thread, from 1 in the order asks are written and a message's own
  in the order given, and is never renumbered. Its `type`, what it wants of the audience, is one of
  four, which a check holds: `decision`, `review`, `merge`, or `action`. An ask whose request stated
  none is stored as a decision, and so is every ask from before types. It is one more field beside
  its impact, priority, effort, and answer-by: the operator's list can filter by it, and no other
  rule or order reads it ([ADR 0029](adrs/0029-ask-types.md)).
- **An answer** belongs to its message and names the number of the ask it answers, and reads back
  with that ask's question, so a reader knows what it answers.
- **A withdrawal** belongs to its message and names the number of the ask it withdraws, with the
  requester's reason.

A message may also settle its thread, a column of its own: a check holds that a settling message has
text and is never a thread's first, and the store holds that it leaves no ask open
([Writing a message](#writing-a-message)).

A message records the method of the credential it was written with, `method`: `passkey` for the
operator's browser session, `api_key` for one of the operator's API keys, or `signed_request` for an
agent's registration. The identity supplies it, never the request. A trigger refuses a message
written without one, or with any other value: no `CHECK` can require a method of new messages while
those written before the column was added keep `NULL`, which says it was not recorded, and a later
method then replaces the trigger rather than rebuilding the table. Each message answers it
([General operations](#general-operations)), left out for one written before it was recorded.

Two views define once, for every query, which messages are live (`live_messages`: no later message
replaces them) and which asks are open (`open_asks`: on a live message, and no live message answers
or withdraws them).

A thread's number is its row id, one across the system, which SQLite gives out one past the largest,
so in the order threads are created; threads are never deleted, so no number is given twice. A
thread also keeps a number counting from 1 within its session, which nothing the APIs answer or
accept carries: a message's stored references name a thread of its session by it, under `thread`,
and a write's digest hashes it, so a retry across the change to system-wide numbers keeps its
answer, with the store translating at one write site and one read site; the web mount looks up the
thread an address from before names by it, and the push payload carries it for older service workers
([ADR 0010](adrs/0010-threads-numbered-across-the-system.md)).

Those two, and the web UI's readers of old addresses, old draft keys and older service workers'
notifications, are the old format, which the first release more than 30 days after the one that
numbered threads across the system removes (agention#218). Each lives in a module of its own,
removed whole: `packages/api/src/old-format.ts`, `apps/server/src/store/old-format.ts`,
`apps/server/src/http/old-format.ts` and `apps/web/src/old-format/`, with its tests, and every call
into them carries a comment naming agention#218.

Messages, marks and a thread's roles name actors. An actor is exactly one of three kinds, which a
check holds: a session, a person, or a session's test actor, the author of the test messages that
session schedules to itself ([Test messages](#test-messages)). A test thread is a thread whose
audience is its session's test actor, with the session its requester; triggers hold that roles, that
only the test actor writes into a test thread, each message text alone, and that it writes nowhere
else. `test_messages` holds the test messages scheduled and not yet delivered, each in a test
thread, which a trigger holds, and never changed; delivering one deletes its row. The migration that
added the test actor rebuilt `actors` inside its transaction, where foreign keys cannot be turned
off, by deferring them, so the commit fails unless every row naming an actor finds it again.

A thread changes only its latest sequence, which a trigger holds. A session records when it was last
seen, kept to the minute. Checks hold the rest of what the store keeps true: one operator, whose id
is 1; a registration's session set exactly when it is approved or revoked; and a message's detail
only beside its text.

`message_positions` gives every message a position among all messages, in the order they are
written, which the operator's wait across sessions counts from. A message has no stable integer key
of its own: it is keyed by its thread and sequence, and its table's rowid is no column's alias, so
`VACUUM` may renumber it. A position is an `INTEGER PRIMARY KEY AUTOINCREMENT`, which keeps its
value and is never reused, so positions never go backwards. A trigger gives each message its
position as it is written, triggers refuse every update and delete of a position, and the migration
that added the table numbered the messages already written in the order they were stored.

### Search indexes

Two full-text indexes serve search, both matching word prefixes with case and accents ignored:

- `thread_titles` holds every thread's title. A trigger fills it as a thread is created, and it
  relies on titles never changing.
- `message_texts` holds the text and detail of every message that has text. It keeps no copy of
  them, only each message's thread and sequence, since a message has no integer key of its own for
  an external-content index to rest on. A trigger fills it as a message is written, since messages
  are append-only, and a search joins its rows to `live_messages`, so a replaced message no longer
  matches.

### Session status, groups and tags

A session's status lives only in its log, `session_updates`, append-only by the same triggers as
messages. Each entry, numbered from 1 within its session, holds the session's whole status after it
(its state, the outcome it stopped with, its title, goal and percent), its own note, the credential
behind it and whether the server inferred it. The current status is therefore the entry with the
highest number, read through the primary key, and nothing about it is stored on the session. A check
holds an outcome exactly beside the stopped state, and an inferred entry only as working, without a
note. `session_marks` holds each actor's read cursor on a session's log, as `thread_marks` holds one
on a thread.

A session row keeps what its calls leave: `last_seen_at`, when an approved credential of it last
called, and `api_version`, the API version its bridge last stated on a call by an approved key,
served or refused, null until its first one, and `refused_at_seq`, the sequence of the session's
latest status entry, 0 with none, when such a call was last recorded as refused for its version
([Presence, quiet and stranded](#presence-quiet-and-stranded)). The agent API's versions, 1 to 9,
and the general API's, from 10, are one line, so one integer holds either. A partial index on the
approved registrations by session serves every read that asks whether a session holds one.

The operator's session groups are rows of their own, `session_groups`, each with a name unique
ignoring the case of ASCII letters, since a group can be empty and renamed, a color, and a position
in the operator's order, unique by an index. A group keeps its id when renamed, and ids never
repeat, so a filter or fold naming a removed group never reaches a later one.
`session_group_members` is keyed on the session, so a session sits in at most one group, and
removing a group takes its memberships with it by a cascade.

A tag is a row of its own too, `tags`, with a unique name and a color, and exists until it is
removed; an agent (`agent_tags`) or a session (`session_tags`) carries it by its name, a foreign key
whose cascades rename it everywhere it is carried and take it off everything when it is removed. A
check holds each color to the palette. Agents and sessions are never deleted, so no membership or
tag outlives what it is on.

### Saved views' table

The operator's saved views are rows of `saved_views`, each a name unique ignoring the case of ASCII
letters, as a group's is, and one thread list, `view`, the JSON object the list's view schema
(`threadsView`) parsed it into, every part included, those at their default when it was saved among
them. A check holds `view` to a JSON object. A view is the operator's configuration, not a log, so
it changes in place, and ids never repeat, so nothing naming a removed view reaches a later one.
`notifies`, off by default, says whether the view notifies the operator's devices
([Notifications](#notifications)); no saved views operation answers it, though replacing a view's
list with one a notifying view cannot have turns it off ([Rules](#rules)).

### Drafts' table

The operator's drafts are rows of `drafts` (migration 17), one for each thread they reply to and one
for each session they would start a thread on: the actor, exactly one of `thread_id` and
`session_id`, which a check holds to, `content`, the draft as a JSON object of at most 1,048,576
bytes, its `revision`, and when it last changed. Partial unique indexes keep one row for each actor
and thread and each actor and session. A row stays once written: a draft that ends, sent or
discarded, keeps its row with `content` null, so its revision is never used again and a save built
on the draft before it is refused. Triggers let `revision` only rise, keep a row's key from
changing, and refuse removing a row. The server checks the JSON's shape as it saves (`threadDraft`
and `newThreadDraft` in `packages/api`); the table holds only its size and that it is an object. A
draft lives in the database, so backups hold it with the threads; the sweep leaves it as it is.
`ended_by` keeps the request id of the write that sent and ended a draft, and `draft_spent_sends`
the request ids of sends whose words a later save kept as a draft ([Drafts](#drafts)).

### File tables

Files have three tables:

- `files` holds one row per upload: its random reference, the name and declared type it was uploaded
  with, its size, as its `Content-Length` declared it before any byte arrived, who uploaded it, in
  which session and with which registration, and, once every byte has arrived, its SHA-256 and when
  it completed. A file is pending until a message first names it, which `attached_at` records.
- `file_chunks` holds its bytes, in chunks of 1 MiB numbered from 0, all full but the last, in a
  rowid table, since rows of 1 MiB would leave a `WITHOUT ROWID` tree's pages one row each.
- `attachments` holds the files each message carries, in the order it gave them, each under a name
  unique within the message, append-only as messages are. A trigger marks a file attached as the
  first message names it, with that message's time, and a check refuses attaching a file that is not
  complete.

Triggers let a file's row change only by completing once and being attached once, keep a chunk's
bytes from ever changing, and refuse removing an attached file or any of its chunks. A file is
missing when its last chunk is gone, which is what a future purge, deleting all of a file's chunks,
would leave; a zero-byte file never is.

`message_links` holds the pull requests and branches each message names, a row for each, in the
order the message gave them: the kind, the entry's key, its repository, number or branch and URL as
written. A check holds a pull request's row to a number without a branch, and a branch's to a branch
without a number; a message names a key once; and triggers keep the rows append-only, as messages
are. An index on the key serves the filters, which read the thread and sequence from it alone.

### Settings and API keys

`voice_settings` holds at most one row, what the operator's Settings last saved for voice: the base
URL and model in effect when it was saved, the environment's included, so the row always records the
address its key was entered for, an optional prompt (Settings' additional context), and an optional
key. Turning voice off deletes the row, erasing its key ([Erasing secrets](#erasing-secrets)). Which
provider it means is worked out from its base URL, never stored apart from it.

`api_keys` holds the operator's API keys: each one's name, its scopes as a JSON array, the SHA-256
of its secret, which is unique, and when it was created, when it expires (null for a key without an
expiry, and otherwise after its creation), when it was last used, kept to the hour, and when it was
revoked. A revoked or expired key keeps its row, so the operator's list can show it, until the
cleanup [Browser sessions, stored secrets and cleanup](#browser-sessions-stored-secrets-and-cleanup)
describes. Ids never repeat, so an id names one key for good. `start_pos` is the position, in
`message_positions`, of the latest message when the key was created, or when the migration that
added the column ran: none at or before it is delivered to the key.

`api_key_acks` holds how far each key has acknowledged each thread, one row for a pair, apart from
`thread_marks`, which holds the operator's and the agents' own marks. A key's rows are deleted with
the key's ([Deliveries](#deliveries)).

### Audit tables

`audit_events` holds the [audit log](#audit-log), one row per event: `seq`, its place in the log's
one order, `AUTOINCREMENT`, so a sequence is never reused while the database lives, even once
retention empties the table; `uid`, a random UUID; `event`, the OCSF JSON as the builder wrote it;
copies of its time, class, action, outcome and credential for filtering; and `open_until`, the end
of a coalesced failure's minute. Its triggers hold the log to its rules:

- each insert takes the next sequence, and its JSON carries its own `seq` and `uid`;
- no update, except an open failure's, before any sink has it: its `count` rises and its `end_time`
  moves on within its minute, both staying integers, and nothing else changes; or it closes, its
  `open_until` becoming null and nothing else changing;
- a delete only of the oldest row, and only once every sink's cursor has passed it.

`audit_events_open`, a partial index on `open_until`, holds only the coalesced failures; the three
queries that look for open ones, coalescing's and delivery's two, name it with `INDEXED BY`, since
without `ANALYZE`, which the server never runs, SQLite would answer their `min(seq)` by walking the
primary key, the whole backlog. A failure is open while its minute's end is ahead and at most a
minute ahead: one further ahead was recorded before the clock stepped back, and counts as closed.

Reading the log ([Reading the log](#reading-the-log)) walks one of three more indexes, each ending
in `seq` so a page is a range in the log's order: `audit_events_credentials`, by credential kind and
id; `audit_events_actions`, by action; and `audit_events_failures`, partial, the failures alone.

`audit_sinks` holds each sink's cursor, keyed by its kind, `stdout`, `file`, or `otlp`, the last
sequence it delivered, which a trigger lets move only forward, and its delivery, which the
dispatcher alone writes: `delivered_at`, when it last delivered, and, while its deliveries fail,
`failing_since` and the last failure's class, code, and status, with `refused_seq` for a refusal of
a single event. `error_class` is `retryable`, sent again after a backoff, or `refused`, a
destination that refused a delivery for good, which pauses the sink until the next start;
`error_code` is an error's code, such as `ENOSPC` from the system or `ERR_STREAM_DESTROYED` from
Node, which its `CHECK` holds to that form, so no message, which can name where a sink delivers, is
kept; and `error_status` is the HTTP status a destination answered, three digits. `refused_seq` is
the sequence of the one event a refusal was of, when the refused request held that event alone and
the refusal can be about it, which `agention audit skip-event` moves the sink past; its `CHECK`
holds it to a refusal, never behind the cursor. Its `CHECK`s hold a class to every failure, a status
to every refusal, and none of the four once the failure ends. `instance.uid` is the instance's
random id, made once by the migration and never changed, which every event carries. `audit_settings`
holds the database's retention window saved in Settings, and the warning's record, in one row of
`id` 1 made by the first save that changes the window, or the prune's first record of the warning,
and kept from then on: `retention_days`, 0 to 36,500, null until saved or once cleared, its `CHECK`
holding it to the bounds both the option and the save accept, so a reader trusts it; and
`warning_since` and `warning_retention_days`, when the prune first found the warning standing and
under which window, both null while it does not stand, which its `CHECK` holds together
([Retention](#retention)). `browser_sessions.id` is each browser session's random id, which names it
where its cookie must not; the migration rebuilt the table to add it as a unique, constrained
column, giving every open session one.

### Incremental vacuuming

The database uses incremental vacuuming, so the pages that removing an upload frees return to the
disk a step at a time. `apps/server/src/database/vacuum-mode.ts` switches a database whose header
still says no vacuuming, after its migrations, with a `VACUUM` that rewrites the whole file; its
comments say why that cannot be a migration. Reading the header means a backup restored from an
older release switches too.

`VACUUM` builds its copy in SQLite's temporary directory (`SQLITE_TMPDIR`, else `TMPDIR`, else
`/var/tmp`, else `/tmp`), needing about the database's size free there, and as much again beside the
database. A switch of a database that held data before the open is logged once it is done, and one
of a new database is not. A switch that fails logs why and the space it needs, and the open carries
on without it: freed pages then stay in the file for reuse, the sweep skips its vacuum, and the next
open tries again.

Every open also sets `journal_size_limit` to 16 MiB, so a log that a backup's long read let grow is
truncated.

### Erasing secrets

Every open sets `secure_delete` to `FAST`, so SQLite overwrites deleted content with zeros on the
pages it writes anyway, which costs no writes; a page a deletion frees whole keeps its content until
it is reused or the vacuum returns it. An erasing transaction, `transaction(fn, { erase: true })`,
is for one that removes or replaces a secret: it runs with `secure_delete` `ON`, so each page it
frees, such as a long voice row's overflow page, is zeroed too, and restores `FAST` however it ends.
Removing an upload does not erase, so it never writes the upload's size again. Content deleted
before an open first set `secure_delete` can remain in free space until SQLite reuses that space. A
backup copies the database's pages as they stand, free space included.

The log beside the database still holds the earlier versions of the pages a deletion touched until a
checkpoint copies it into the file and empties it. So once an erasing transaction commits,
`transaction()` runs `finishErasing()`, a `wal_checkpoint(TRUNCATE)` that leaves the log empty.
Every save and clear of voice's settings erases
([Voice settings in effect](#voice-settings-in-effect)), and every removal or replacement of a push
subscription erases as well (turning a device on, refreshing it, turning it off, removing it,
forgetting a gone endpoint, signing its browser session out, or removing or replacing its passkey).

The checkpoint cannot complete while another process writes, or reads a snapshot the log still
serves, such as a backup under way. It runs with a busy timeout of 0 rather than the connection's 5
seconds, so it never holds the connection, and the server's work with it, waiting for that process,
and restores the busy timeout however it ends; its failure never fails the committed transaction.
Every pass of the [sweep](#the-sweep) runs it again, the first before the server listens, so a log
that another process, a stop, or a crash left holding a removed secret is emptied then.

### Migration tests

A test freezes the text of every migration by its SHA-256. A migration a release has shipped is
never edited, so a schema change is always a new migration, which adds its hash; an edit to a
migration no release has shipped updates its hash. Others open databases that earlier migrations
wrote under every later one, and check that their rows are kept, that the messages already written
get positions in the order they were written, and that the full-text index finds them.

### Backup

`agention backup` (`apps/server/src/database/backup.ts`) copies the database without the `Database`
class, so it never migrates it. It checks the database file as opening does, refusing a missing one,
and opens it read-only; like any read-only connection to a database in WAL mode, that may leave
SQLite's empty `-wal` file and its `-shm` beside a database no server has open, which the next
server to open it uses as its own.

It creates the copy itself, with the private-file rule applied to the copy's directory and with mode
0600, refusing a file that exists, one beside which SQLite would find a journal or log of its own,
and, before creating anything, one at the database's own journal, log or shared-memory path. The
copy is the database as it stood at one moment, whatever a server writes meanwhile, and it must pass
`PRAGMA quick_check`; a backup that fails removes what it created. The file's comments say how each
step keeps that.

## Store

Every operation (`apps/server/src/store/`) takes the caller's identity, the target the request
names, and input its schema has already parsed.

### Authorization

Who may call an operation is decided first, by one authorization policy (`policy.ts`). Its rules are
data, keyed by the list an operation belongs to (the general API's operations, which the web mount
attaches too, or the web mount's own routes) and by its name within that list, and each gives the
actor types and methods that may call it and whether a sign-in within the last 10 minutes must stand
behind the call. An operation the rules do not name is refused to every caller, as one outside a
credential's scopes is ([Refusing a call](#refusing-a-call)), and a call needing a recent sign-in
without one is `not_allowed`. Every mount asks the policy before reading any input
([Operations](#operations)). The work behind each route whose rule needs a recent sign-in asks it
again, inside its transaction with the time then, so a request admitted just inside the window whose
work runs after it is refused; the work behind the others confirms that the credential is still live
and, for an operation, that it holds the operation's scope. The rules give, of the general API's
operations, a thread's operations but snoozing, and starting one, to either party through any
method, the session's own status, thread list and wait and scheduling its test messages to a
session's signed requests, deliveries and acknowledging them to an API key or a session's signed
request, never a passkey, the operator's keys, passkeys, Settings, notifications, transcribing,
drafts, snoozing and unsnoozing, and saving the audit log's settings to a passkey alone, and the
rest to the operator through a passkey or an API key; and the web mount's own routes, the browser's
mechanics, to a passkey alone. A change to who can act as the operator or where their voice goes,
saving the audit log's settings, and turning a device on or removing one need a recent sign-in. A
caller the rules refuse is answered as [Refusing a call](#refusing-a-call) says, and an API key so
refused is recorded in the audit log ([Audit log](#audit-log)). No operation's declaration, schema
or documentation carries any of this, so who may call an operation changes in the rules alone.

#### Refusing a call

A call the caller's credential cannot make is answered `insufficient_scope`, status 403, with the
challenge of RFC 6750, section 3, in `WWW-Authenticate` (ADR 0018). One for want of a scope, refused
by `scopeRefused` (`identity.ts`) at the mount or in the store, names the scope that would grant it
in the error's `scope` and in the challenge,
`Bearer error="insufficient_scope", scope="threads:write"`, and the input field too, in `field`,
when the scope is a field's, as an approval's group or tags need `sessions:write`. One the rules
refuse, by `policyRefused`, carries no scope, since none would grant it, and the challenge
`Bearer error="insufficient_scope"`; its message names the methods the operation's rule admits. The
error handler (`http/app.ts`) adds the challenge to an `insufficient_scope` answer alone. Every
version of the general API the server serves answers so, an exception to a released version never
changing (ADR 0018). A target out of the caller's reach, or one that does not exist, stays
`not_found`.

Enrollment keeps a rule of its own beside the policy: only a person enrolls a passkey or an API key,
for their own account, and only a person approves a session's key.

An identity holds scopes, `<resource>:<access>` ([HTTP API](#http-api)): a browser session holds
every one, an API key those the operator gave it, and an agent's registration `threads:write` over
its own session.

Inside the operation's transaction, `authorizeScope` confirms the credential is still live (the
registration approved, the browser session unexpired, the API key neither revoked nor expired) and
that it holds the scope the operation requires, refusing one without it as `insufficient_scope`
([Refusing a call](#refusing-a-call)). An operation on one session uses `authorize`, which does the
same and confirms the credential grants the target session, an unknown session and someone else's
both failing as `not_found`. An operation on one thread uses `authorizeThread`, which reads the
thread by its number with its session and authorizes that session before reading any of its content,
so an unknown number and another session's thread both fail as `not_found`, as does a test thread to
any identity that does not see test threads: the operator's, through any credential, and a session's
through a version of the general API from before them ([Test messages](#test-messages)).

The mounts refuse a missing scope too, before reading any input, but every operation confirms its
own, so each adapter over the store is held to the same scopes.

### Writing a message

A write checks, in order:

1. request-id replay;
2. roles: only the requester asks, withdraws asks or sets a topic, and only the audience answers;
3. staleness;
4. that a stopped session's message gives its state ([Session status](#session-status));
5. the rules that depend on the thread's messages, below, with the message's `attachments` last
   ([Attachments on a message](#attachments-on-a-message)).

The rules that depend on the thread's messages:

- **A replacement** names a live message of the writer's own.
- **Answers.** Each answer names an open ask and fits it, and a message answers an ask at most once.
  A replacement answers again every ask the message it replaces answered that is still live, and
  none its requester since revised or retracted, an answer to such an ask going with the replaced
  message, and may answer open asks besides.
- **Withdrawals.** Each withdrawal names an open ask, the replaced message's own included, and a
  message withdraws an ask at most once. A replacement withdraws again every ask the message it
  replaces withdrew, with the same reason or a new one, whether or not the ask's own message is
  still live, so a withdrawal is never undone.
- **Open asks of a replaced message.** A replacement of a message holding open asks asks each again
  or withdraws it by name: its asks and its withdrawals of those asks number at least as many as it
  holds open, since a replacement's asks are numbered anew and the count is what can be checked.
- **A thread reference** names a thread in the same session.
- **Settling.** Either party may settle a thread with any later message, never its first, which
  carries no such field. Its text says why, a rule the request's schema holds. Once the message is
  written with its own asks, answers and withdrawals, no ask of the thread may be open, so what the
  message itself resolves counts; a refusal names the open asks and tells the requester to withdraw
  them, or the audience to answer or decline them, in that message or before.

Refusals name asks by their numbers.

An answer is a decline, or distinct picks among the ask's suggested answers and the answerer's own
words, at least one of them: an ask without suggested answers takes own words alone, and one that
allows a single answer takes one pick at most. The own words are part of the answer, notes beside
its picks or the whole answer without them, plain text apart from the message's Markdown text and
detail, which are any additional information.

A later message carries some part unless it replaces another, a rule the request's schema holds,
since no constraint on a message's row sees the rows of its own. A thread's first message may carry
nothing, since its title speaks for it. A replacement carrying nothing retracts the message it
replaces, which the rules above allow only while that message holds no open ask. A replacement is a
whole message: what it leaves out, its detail and its settling included, is gone with the message it
replaces.

The write appends the message with its asks and answers and raises the writer's read mark in the
same transaction, never lowering it: to the message the write says its writer read through
(`read_through`, at most `seen_through`), and at least through each message whose asks the write
answers or declines, since answering reads them. Without `read_through`, a message on the general
API raises it only for those asks from version 14 on, and through the new message in an older
version, as the web mount's does. The writer's own message is never unread to them either way, since
unread counts only the other party's messages, so a write stating less leaves the other party's
later messages unread ([ADR 0022](adrs/0022-a-write-reads-only-as-far-as-its-writer-read.md)). From
version 14 on, stating `seen_through` itself, everything the writer could have read, reads through
the new message too. The bridge's `message_send` never states `read_through`. A writer for whom the
thread is archived keeps it archived, its archive mark moving to its own message.

A write answers with the thread's number, `thread_id`, and the message's sequence. A retry of the
same request id gets that same answer, while a retry with any part changed, its detail or its
settling included, is a request-id conflict. A stale write appends nothing, so its retry may reuse
the id.

### Derived state

Everything a thread shows beyond its title, roles and latest sequence, such as its topic, open asks,
status, unread count and count of live messages, is derived in queries over the two views
([Messages and asks](#messages-and-asks)), never stored.

A thread's status rolls up the asks on its live messages and those a live message withdraws, so an
ask its own message's replacement withdrew counts and a revised ask does not. It is the first of
these that holds:

1. `none`, when there are none;
2. `open`, when any of those asks is open;
3. `withdrawn`, when every one is withdrawn, and the status carries the latest such withdrawal;
4. `answered`, for the rest.

It is the same whoever views it.

A thread is Settled while its latest message settles it ([ADR 0009](adrs/0009-settled-threads.md)).
That message is always live, since only a later message replaces another, so any later message ends
Settled: a reply from either party, a replacement that does not settle again, or a retraction. The
summary's `settled_by` names the settling message's author while the thread is Settled, read from
the latest message the summary's query already joins, and is absent otherwise; its sequence and time
are the summary's `last_seq` and `updated_at`. Settling reads and archives nothing for anyone.

A thread's summary lists at most 50 of its open asks, the most pressing, beside their count and the
earliest.

### Presence, quiet and stranded

Every call a session's signed request authenticates on the general API, and `register` from an
approved key, the first call of every conversation, marks its session seen before its own work, in a
transaction of its own, so a call refused later still counts. Marking it seen records the general
API version the call stated too, which the general API's first check has already found it serves and
puts on the request's context.

- It writes only while the registration is still approved, so a revocation that commits as a token
  is verified stamps nothing.
- It stamps the last seen only when that moves it a minute or more, or when the last seen is after
  now, so a clock stepped back never holds it still. It records the version whenever that differs
  from the one recorded, whatever the minute, and a call that changes neither writes nothing: one
  statement does both, its condition matching no row then.
- A stamp that fails is logged and the call carries on, since presence is advisory.
- A pending registration has no session, so its calls mark nothing.

A call the server refuses for its version records the version too, though it marks nothing seen
([ADR 0012](adrs/0012-recording-a-refused-bridge-version.md);
`apps/server/src/http/refused-versions.ts`): a call to the general API stating a version outside the
ones served, and every call to the agent API's place
([Versions of the APIs](#versions-of-the-apis)).

- **Which token.** Before refusing, the server finds the approved registration whose key signed the
  request's token, reading only its headers. It looks the key up first, so a token naming any other
  key costs one indexed lookup, and checks the signature only for an approved registration's key: as
  the general API checks a signed request's token, a registration's or a session's call alike, or,
  at the agent API's place, as bridges from before the general API made one, `aud` the server's
  origin exactly and `exp` within the token lifetime.
- **What it records.** The stated version, for the agent API the `Agention-Agent-API` header, a
  missing one read as 1, as those bridges meant it, and only a version that API had; a version too
  large for an integer is recorded as the largest the column holds. With it goes `refused_at_seq`,
  the sequence of the session's latest status entry then, so the status log, never the clock, orders
  a refusal against a stop. It writes when the version differs or a status entry has arrived since:
  status entries come only from served calls, and changes of version only as often as each key's
  budget for refused calls allows. It records nothing else: no last seen, no audit event and no
  failure. A served call clears `refused_at_seq`. A failure to record is logged at most once a
  minute.
- **Its budget.** No shared budget is spent: the failed-authentication budget is shared, so bridges
  of an old release calling with keys the server does not know could spend it for every agent. An
  approved key's token spends a token of that key's budget for refused calls, at the key's own rate
  but apart from it, since it is spent before the signature is checked and a forged token naming the
  key must not spend its agent's. Once it is spent, the server skips the check and the recording.
- **The refusal** stays as it was, whatever the recording does.

How a session's bridge stands with the server, its `bridge_version`, is read from its recorded
version while the session is live, holding an approved registration and not stopped
(`bridgeVersionOf` in `apps/server/src/store/presence.ts`): `too_new` above the server's version
(`generalApi.version`), `too_old` below the oldest it serves (`generalApi.oldest`), `behind` below
its own, and `current` otherwise. A session with no recorded version has none, nor does a stopped or
revoked one, which restarting the session does not fix; one started again reports a state other than
`stopped`, and one approved afresh holds an approved registration, either of which gives it one
again. A bridge the server refuses can report no state, so a stopped session whose recorded version
is refused stands again once a refused call was recorded with the stop already its latest entry
(`refused_at_seq` at or above the stop's sequence), however close in time; one the server's upgrade
alone made refused while it is stopped stays without one until its bridge calls. The server's
versions are read where the reads are built, never stored, so once an upgrade moves them, every live
session stands as its recorded version now does, before it calls again. A session two bridges share
records whichever called last.

A session's `problems` follow from what its summary says (`problemsOf` in the same file), each its
`kind` and its `severity`, errors first: a bridge `behind` the server is a `bridge_behind` warning,
since it works with less, and one `too_old` or `too_new` a `bridge_too_old` or `bridge_too_new`
error, since the server refuses its calls. A current bridge, and one that stands nowhere, is none.

A session is quiet when it has not been seen within `agention serve --quiet-minutes`, 15 by default,
and the minute a stamp may lag, so a session that keeps calling never is, or when it was never seen.

A thread is stranded when it holds a live message of the operator's that the session has not read
while the session is quiet, has no active credential or has stopped: the agent is not there to read
it.

Both are derived in queries against the request's clock, and only the thread's audience, the
operator, sees them, with the state and outcome the session last reported, which say why it is
stranded; a grouped list's presence for a session or an agent carries neither.

### Session status

A session reports its status itself, on its status route or beside a write, which only a session's
own signed requests may send. A thread it starts or a message it sends may carry a state, with its
outcome, and a note, which apply as an update with them would, in the write's transaction once the
write has passed its checks. A write that fails therefore changes no status, and a retry of the same
request id applies nothing again.

The server infers one change of its own. A write the session makes to one of its threads (starting
it, a message, a read or unread mark, archiving) while it is idle and reports nothing of its status
marks it `working`, since a session that writes is doing something. The server logs that change as
an inferred entry, keeping every field but the state, with no note. A write that reports a status
takes it exactly as an update would, so every change the server infers is marked inferred. Nothing
else is inferred:

- reads and waits change nothing, since an idle session checks for answers by design;
- a stopped session stays stopped, since only it can say why it writes;
- a session that never reported stays without a status;
- the operator's writes, whose mounts take no status, change nothing.

No other call changes the status.

A message, a new thread's first included, that gives no state while the session is stopped is
refused as `invalid_input` on `state`, before anything is written (`checkStateGiven` in
`apps/server/src/store/sessions.ts`). The session was started again, or has one more thing to say
before it stops, and it says which by sending the message again with a state, so one at work again
does not go on showing the operator's threads as stranded. A read or unread mark and archiving are
not refused, since a session may tidy its threads as it stops, nor is a message stating a version of
the general API before 15, which leaves the session stopped.

Each update merges into the current status:

- **State.** A state replaces the state, `stopped` with the outcome the update must give, and
  `working` and `idle` with none, so a stopped session stays stopped until it reports one of them. A
  session that first reports without a state is `working`, since it is running.
- **Title, goal and percent.** Each sets its field, and a goal other than the current one clears the
  percent unless the update gives one. A field left out is unchanged, and nothing clears a field.
- **Note.** The note belongs to its entry alone.

An update whose merged status equals the current one and that carries no note appends nothing, so an
update carries no request id: repeating one changes nothing, unless it carries a note, which is
logged again. Updates are exempt from the stale rule and the latest wins, since only the session
writes its status.

The operator reads a session's log newest first, with their read mark on it, which marking read
raises up to the latest entry and never lowers; the entries above it are the session's unread
updates.

### The sessions view's page

The sessions view's page pages the agents in name order for the operator, each with its tags and at
most 500 of its sessions, saying when it leaves any out: those working or idle first, then those
that never reported, then stopped ones, each latest seen first. Each session carries:

- its presence, by the formula threads use;
- its group and tags;
- its approved registrations, with their ids and codes;
- its status with the latest entry's note, none after an inferred one, and as `updated_at` when that
  entry was written;
- its unread updates;
- how many of its threads the operator has neither archived nor snoozed, with how many of those hold
  messages the operator has not read, how many are stranded, and how many are Settled, counted for
  every session of the page in one statement grouped over the threads as the operator sees them;
- how many asks are open in all its threads but those the operator has snoozed, with how many of
  those are blocking, which is what waits on the operator, counted in one statement grouped over the
  open asks;
- `bridge_version`, how its bridge stands with the server while it is live
  ([Presence, quiet and stranded](#presence-quiet-and-stranded)), left out otherwise;
- its `problems`, which follow from those facts, empty while it has none.

The operator can never archive a thread holding an ask open to them, so their thread list shows
every thread counted, and its `snoozed` filter the threads these counts leave out. What the web UI's
navigation counts is a read of its own, `countAttention`
([General operations](#general-operations)).

Two reads reach every session, those an agent's 500 leave out included, each under `sessions:read`:

- **One session.** `getSession`, on `GET /s/:agent/:session`, answers the session as the page
  summarizes each it lists, from the same statements (`summarizer` in `store/sessions.ts`), and
  `not_found` for a session that does not exist.
- **Finding by name.** `findSessionNames`, on `GET /sessions/names`, answers at most `limit`, 20 by
  default and 100 at most, agents and sessions whose names hold `search`, ignoring case: first those
  whose names start with it, then those holding it later on, each by the name matched, an agent
  before its namesake session, and sessions sharing a name by their agents'. An agent's name and a
  slash leading `search` narrow it to that agent's sessions. A fragment can fall anywhere in a name,
  so no index finds it: one statement tests every agent's and session's name, or every one of the
  agent's sessions, and sorts those holding it before taking the limit (`store/session-names.ts`). A
  name is short and the test a plain substring search, so a broad search of a hundred thousand
  sessions takes milliseconds.

### Session groups and tags

The operator sorts sessions into groups and tags agents and sessions, and nothing else does: listing
them needs `sessions:read` and every change to them `sessions:write`, scopes no agent's registration
holds, so to an agent none exists.

- **Names.** A group's name is plain text on one line, trimmed, 1 to 100 code points, unique
  ignoring the case of ASCII letters; a tag's is a name, as a topic's is. A name another group or
  tag already has is refused as `conflict`, naming `name`, whether either is created or renamed.
- **Colors.** A color is one of a fixed palette of eight named tones, `gray`, `red`, `orange`,
  `yellow`, `green`, `teal`, `blue` and `purple`, which each client draws to suit its themes; any
  other is `invalid_input`. A group or a tag created without a color takes the palette's in turn,
  each kind its own: the color after as many as there are groups, or tags, already.
- **Bounds.** An instance holds at most 200 groups, and an agent or a session carries at most 20
  tags; past either bound a write is `invalid_input`. A tag is a row keyed by its name, which the
  tags agents and sessions carry name by a foreign key, and an instance keeps at most 500, so the
  list of them is whole unless an upgrade carried more tags in use than that, which it then says it
  left out; creating one past the cap, directly or by setting tags, is `invalid_input`.
- **Groups.** A group's rename changes its name only, so a filter by its id keeps working, and
  removing it leaves its sessions in no group. Setting a session's group names it by id, or none.
- **The order of groups.** A new group goes last in the operator's order, and ordering the groups
  gives every group's id once, in the order wanted: a list naming any other set, as when another
  client created or removed a group since, is `invalid_input` on `groups` and changes nothing, so
  two clients' orders never interleave, and the later whole order stands.
- **Tags.** Renaming a tag renames it on every agent and session carrying it, and removing one takes
  it off all of them. Setting an agent's or a session's tags gives the whole set, and creates, with
  its color in turn, any tag it names that does not exist.
- **With an approval.** Approving a registration may also give the session's group, by id or none,
  and its tags, which apply in the approval's transaction, so a new session never shows without
  them, and which need `sessions:write` beside `sessions:approve`: to an identity without it, they
  are refused, naming the field and the scope ([Refusing a call](#refusing-a-call)), and nothing
  applies. A group is named by its id there as everywhere, so a client creates a new one first; a
  tag by its name, which creates it as setting tags does. Agents' tags are set on their own, since
  an agent's tags count for every session it has.
- **The list** gives every group in the operator's order, with its color and how many sessions it
  holds, and every tag, at most 500, in name order, with its color and how many agents and how many
  sessions carry it, none for a tag nothing carries, saying when it leaves any out.

### Saved views

A saved view (`apps/server/src/store/saved-views.ts`; [ADR 0007](adrs/0007-saved-views.md)) is a
name and one thread list: every filter, the order, its direction and the grouping, the value the web
UI's address names a list by. Listing them needs `saved-views:read` and every change
`saved-views:write`, scopes no agent's registration holds, so to an agent none exists.

- **Names.** A view's name is plain text on one line, trimmed, 1 to 100 code points, unique ignoring
  the case of ASCII letters. A name another view already has is refused as `conflict`, naming
  `name`, whether the view is saved or renamed. Views are listed by name, in the same collation.
- **Bound.** An instance holds at most 200, past which saving one is `invalid_input`; a bound that
  keeps the list's answer bounded, not one real use reaches.
- **Writing** parses the view with `threadsView`, so a list the thread list would refuse is
  `invalid_input`, naming the part, and stores the parsed value whole, its defaults included. A view
  so keeps the list as it was saved: should a release change a default, a view keeps its own, while
  the address, which leaves defaults out, follows the new one.
- **Reading** parses the stored text with `threadsView.strict()`: persisted state, checked rather
  than trusted, so a view the schema refuses, or holding a part it does not have, fails loudly as a
  server error, never a guess. A change to `threadsView` that would refuse a stored view, or change
  what one keeps, ships with a migration rewriting the stored views, so the strict read never meets
  one and a view keeps the threads it was saved to keep.
- **What a view names.** Groups are named by id, which a rename keeps and a removal never gives to
  another, so a view naming a removed group keeps no threads. Tags are named by name, so `renameTag`
  rewrites the `tag` list of every view naming the tag in its own transaction, keeping a name the
  rename would give twice once, where it first stood; removing a tag rewrites nothing, so a view
  naming it keeps no threads, until a tag of that name exists again, which it then matches, as the
  list's address would. Agents and sessions are never renamed or removed, and a topic, pull request
  or branch no thread carries keeps no threads: every filter by name narrows, never widens.

### Threads the operator starts

The operator starts a thread on a session with a title and a first message of text, with its detail,
its references, pull requests and branches, and its files, uploads of theirs to that session,
checked as any first message's are. It is the same operation, `startThread`, as a session's start of
a thread with the operator, its handler choosing by the caller's actor type. A session's first
message may carry nothing, its title speaking for it, but the operator's needs text, references,
pull requests, branches, or files, as a reply needs a part, and its detail needs text beside it. The
session stays the thread's requester and the operator its audience, so a start by the operator
carrying none of those parts, or carrying asks, a topic or a session's status, is refused, and
nothing is started. The session reads the thread as the operator's words and replies in it.

The thread starts whatever the session's state or credential, stranded from the start when the
session is not there to read it; the operator's read mark reaches their message, and the session's
long polls wake. A retry with the same request id is answered as the first was, and one with other
content is a request-id conflict, as for a session's own thread, which a session still starts only
in itself.

### Drafts

The store's drafts (`apps/server/src/store/drafts.ts`, over the rows of `store/draft-rows.ts`) are
the operator's alone: each call authorizes the thread or session for the identity, under
`drafts:read` to read and `drafts:write` to save or discard, scopes no key holds, so a thread or
session the operator cannot see is `not_found`. They are general operations (`draft-operations.ts`):
`listDrafts` on `GET /drafts`, and a thread's `readThreadDraft`, `saveThreadDraft` and
`discardThreadDraft` on `GET /t/:id/draft`, `POST /t/:id/draft` and `POST /t/:id/draft/discard`,
with the same three for a new thread's draft under `/s/:agent/:session/`. The authorization policy
keeps each to a passkey's sign-in, so only the web UI reaches them; an API key or an agent is
refused ([Refusing a call](#refusing-a-call)). Saving or discarding one records no audit event,
since a draft changes nothing anyone else sees, and the audit coverage test drives each with no
events.

- **Reading** answers the draft and its revision, or none with the revision it ended at, revision 0
  for a key that never had one. With `known`, the draft is left out while it is still at that
  revision, so a page polling for changes reads a few bytes.
- **Saving** states the revision it builds on and saves a whole draft: a revision other than the
  current one is a `conflict` on `revision`, and an empty draft ends it. A draft over 1 MiB, counted
  as the UTF-8 bytes of its JSON, is `invalid_input` on `draft`. Each save raises the revision by
  one.
- **Discarding** ends the draft at a stated revision, with the same refusal. Every end, by a discard
  or an empty save, moves the key on to a new revision, even for a draft already ended or a key that
  never had one, so a save stated at the revision before, arriving after the end, is refused.
- **Listing** (`GET /drafts`) names the threads and sessions with a live draft, most recently
  changed first, at most 500 of each, and says when it left any out. Given `thread` and `session`,
  at most 100 of each, it answers instead which of those have a live draft, all of them.

A web write that sends from a draft states `draft_revision`, and the write ends the draft in its own
transaction when it appends and the key is at that revision, moving the key on to the next revision,
ended, even where no draft was live, as when the page sent before its first save, and keeping the
write's request id on the ended draft, which reads answer as `ended_by` until words are saved again,
an end that moves the ended draft on keeping it: a copy the page kept as the send went is then known
to have been sent by the draft ending with that write's own request id, and by nothing else that
ends it. A save names, as `pending_sends`, the sends of its words that did not land as far as the
page knows, and the server spends them as it lands (`draft_spent_sends`, whose rows nothing removes,
one small row for each such send followed by a save, as messages keep every request id already): a
spent write stating an older revision than its draft's is refused and appends nothing, so words a
save kept as the draft are never sent as well by a send landing late. A newer revision is a draft
written elsewhere since, which survives. Its answer says where the draft stands (`webWriteResult`),
so the page learns whether something newer is there. A replay appends nothing and so ends nothing,
and the revision is left out of the write's digest, so a retry is the same request whatever revision
it states. A write through an API key, or by an agent, never reaches a draft.

### Uploads

An upload (`apps/server/src/store/files.ts`) begins in one transaction, which authorizes the session
under `threads:write` and refuses it while its writer holds 20 pending uploads, or would hold more
than 1 GiB of them by their declared sizes with this one, counting those still arriving and not
those expired. It then inserts the file's row with a reference of 16 random bytes in base64url, and
adds the file to the process's set of uploads in flight. A writer may run several uploads at once.

Each chunk is written in a transaction of its own, which confirms the scope as every store call does
and re-checks the credential, so the upload of a revoked agent's registration or a revoked or
expired API key stops within one chunk. Completing checks that the bytes received number the
declared size, and records the hash and the time.

Any failure after the upload begins, a body cut off, a revoked credential or a length that does not
match among them, removes the file and its chunks in one transaction; a removal that itself fails is
logged and left to the sweep. A completed upload no message names expires 24 hours after it
completed, unless its writer removes it first, as the web UI does for a file removed from a draft or
a draft discarded ([Web UI](#web-ui)). A draft names its uploads but attaches nothing, so an upload
a draft holds still expires on time.

### Attachments on a message

A message's `attachments` are checked last of the write's message rules (`checkAttachments` in
`store/attachments.ts`):

- Each `upload` must name a file of the writer's own, uploaded in the thread's session, complete,
  not yet attached and not expired. Anything else, another writer's or another session's upload
  included, is `invalid_input` at `attachments.N.upload` in the same words, so a reference learned
  elsewhere tells nothing.
- Each `keep` needs `replaces` and must name a file of the replaced message, under its name there,
  and the message carries it again.
- The names resolved, given, kept or an upload's own, must differ after NFC normalization.

Attachments are part of the digest a request id covers, and the replay runs before the check, so a
retry whose first attempt consumed its uploads answers as the first did. A message may carry files
alone; a replacement that keeps files does not retract the message it replaces, and one that does
not keep a file leaves it with the replaced message.

What reads back:

- **A message** carries its attachments, in order: each file's name, reference, size, declared type,
  and whether it is missing.
- **A thread's files** are those its live messages carry: a replaced message still reads back with
  its own, but they count toward the thread only while a live message, such as a replacement that
  kept them, carries them.
- **A thread's answer** carries `files`, the count and bytes of those distinct files.
- **A thread's file list** gives each file once, with the live message that carries it, newest
  first, paged by an opaque cursor; a file has at most one live carrier, since an upload is attached
  once and only a replacement keeps a file.
- **The settings' `storage`** counts every completed file, pending ones included, since that is the
  disk they take, and their bytes.

### Pull requests and branches on a message

A message's pull requests and branches (`store/code-links.ts`) are written with it, in the same
transaction, and read back with it as written, in its order; a message may carry them alone, and the
digest a request id covers includes them. A replaced message keeps its own lists, which play no part
in the roll-up; its replacement counts when it names an entry again.

Every writer names them: agents on any message, `thread_create` and `message_send` alike; the
operator from the web UI's composer and new-thread sheet; and programs through the general API, on a
message and on the operator's start of a thread, which may name a pull request alone
([Threads the operator starts](#threads-the-operator-starts)). An agent's start needs only its
title.

- **A thread's answer** carries their roll-up, `pull_requests` and `branches`, derived in a query
  over `live_messages`, never stored: each key its live messages name, once, as its latest live
  mention wrote it, with the URL of the latest live mention that gave one, the most recently
  mentioned first and a message's own in its order, at most 500 of each with `truncated` saying the
  least recent were left out.
- **A thread's summary** carries `links`, by the roll-up's rules: how many distinct pull requests
  and branches its live messages name, and, while they name exactly one entry in all, that entry as
  the roll-up lists it, so a list row shows it without reading the thread.
- **The thread lists' filters** take one pull request and one branch by short form on a session's
  list, and up to 50 of each on the operator's. Each keeps the threads whose live messages name an
  entry's key, which are exactly those whose roll-up lists it; the filter, the roll-up and the
  summary all read the same live mentions (`liveLinks`). Fifty branches at the longest name make a
  list's query longer than Node's 16 KiB limit on a request's head, which refuses the request whole;
  a real list of branches is far shorter.

### The sweep

The sweep (`store/sweep.ts`) removes what the server keeps no longer: the audit log's events past
the retention in effect as each pass runs ([Retention](#retention)), then the uploads no message
will name, those past their expiry ([Uploads](#uploads)) and those left incomplete that are not in
the set of uploads in flight. `agention serve` runs it once before it listens, when nothing is in
flight, so every incomplete upload goes, and then every 10 minutes; a part that fails is logged and
the next pass tries again. It leaves drafts as they are, however old.

When a pass freed pages on a database using incremental vacuuming, it returns them to the disk 2,048
pages, 8 MiB, at a time. Last, it empties the database's log, which finishes erasing a removed
secret when another process held that up or the server stopped first
([Erasing secrets](#erasing-secrets)). The set of uploads in flight is in the process, so one server
serves a database, as the long poll's notifier already requires.

### Test messages

A session schedules a test message to itself (`store/test-messages.ts`), so it can find out whether
a message reaches it the way the operator's would, which depends on how its agent runs.

- **Scheduling.** `scheduleTest` takes a delay of 0 to 3,600 seconds, the message's text, a test
  message saying it is one without it, and one of the session's test threads; naming none, it starts
  a test thread, whose first message, from the test actor, the session has already read, so it wakes
  nothing. It refuses a thread that is not one of the session's test threads, unknown and another
  session's alike, scheduling nothing. It answers the thread and when the message is due. Only a
  session's own signed requests reach it, and only through version 11 of the general API or later.
  It reports no status.
- **Delivery.** `agention serve` runs a pass once as it starts, before it listens, and every 15
  seconds after. Each pass delivers every row due by then, oldest due first, each in a transaction
  of its own: it deletes the row and appends the message as the test actor, recording the
  registration that scheduled it and `signed_request`, under a request id holding the row's id,
  which `AUTOINCREMENT` never reuses. Once the pass is done it wakes the waits of each session it
  wrote to. A message is so delivered within a minute of its due time, and one that fell due while
  the server was down as it starts. A delivery that fails is logged and stays for the next pass.
- **Reading.** Once delivered, a test message is an ordinary message of the session's thread:
  unread, waking the session's wait and moving its `since`, read, marked unread and archived as any
  other. A thread's summary says `test: true` for a test thread.
- **Only the session sees them.** `threadsSeen`, the one query every read of threads goes through,
  holds a test thread only for the viewer that is its requester, the session itself, so the
  operator's lists, counts, roll-ups, waits, search, neighbors and actions on matching threads, the
  session list's thread counts and the check of whether a thread notifies never meet one. The reads
  that do not go through it hold the same: `authorizeThread` answers a test thread to the operator
  as not found, and so does the lookup of old addresses. Where the operator's list and wait stand
  among every message, `as_of` and an empty wait's `since`, counts no test message, so a delivery
  alone never moves it; a later message's position can still stand past a test message's, leaving a
  gap there. A session's own list and wait leave its test threads out for a request stating a
  version of the general API from before them. No message may reference a test thread. A session's
  marks on a test thread infer no status, and nothing about one notifies: delivery is no agent
  credential's write.
- **No audit events.** Scheduling, delivery and archiving a test thread record nothing in the audit
  log; a refused schedule is recorded as any refusal is ([Audit log](#audit-log)).

### Marks

Marking read, marking unread and archiving move only the caller's own marks on a thread; they write
no message and wake no one.

- **Marking read** raises the read mark and never lowers it.
- **Marking unread** names a message, at most the thread's latest, and lowers the read mark to just
  before it, never raising it, so it cannot claim a message the caller has not seen.
- **Archiving** raises the archive mark through a message, carried on over the caller's own messages
  that directly follow it, archiving all of a thread being archiving through its latest. It is
  refused while an ask open to the caller sits in a message at or before it.

A thread is archived for the caller exactly while its archive mark reaches its latest message, so
another party's new message brings it back, and the caller's own keeps it archived; no party ever
sees the other's archive mark.

The operator's mark row also holds `notified_seq`, the message that last notified them of the
thread, which the server sets, never a party. Raising the read or archive mark to it or past it
clears it, so the thread notifies again after the operator reads it, marking it unread later
included, and closes its notification on the operator's devices once the write commits
([Closing notifications](#closing-notifications)).

The operator's mark row also holds their snooze on the thread: `snooze_seq`, the latest message they
had seen when snoozing, and `snooze_until`, when it ends, set and cleared together, with a partial
index on `snooze_until` for the wake pass; and `wakes`, how many of the operator's snoozes of the
thread ended at their wake time while still in effect, which every notification and close of it
carries ([Closing notifications](#closing-notifications);
[ADR 0020](adrs/0020-snoozing-a-thread.md)).

- **Snoozing** (`snoozeThread`, `apps/server/src/store/snoozes.ts`) states the latest message the
  operator saw, as a write does, and is refused as `stale`, with the messages missed, when the
  thread has a later one, and as invalid past its latest; the wake time is in the future and at most
  365 days ahead. It replaces a snooze already there, and clears and closes the thread's notified
  mark (`clearsNotified`, through the watermark, which is the latest message). The audit log records
  it, and unsnoozing, as it records archiving.
- **Unsnoozing** clears both columns, and notifies of nothing; a thread with no snooze is left as it
  is, and the call is recorded all the same, as archiving is.
- **The wake pass** (`wakeSnoozesRegularly`), started by `agention serve` once the server listens,
  after the push sender exists, so a start that fails before serving ends no snooze, runs every 15
  seconds and once as the server starts, as the test messages' delivery pass does, and stops before
  the database closes. It clears each mark whose `snooze_until` has come, the earliest first, each
  in a transaction of its own, so one that fails stays for the next pass; for a snooze still in
  effect it raises `wakes` by one and runs the notification check in that transaction
  ([The check](#the-check)), and hands what it decides to the sender's `afterWake` after the commit.
  It writes nothing else, and the audit log records nothing of it, since it has no actor. As the
  server stops, the pass stops before the sender does, so no wake commits a notified mark the sender
  would not send.

A thread is snoozed for its viewer exactly while the snooze mark reaches its latest message
(`snoozedBy` in `apps/server/src/store/thread-reads.ts`), so any later message, the agent's or the
operator's own, ends it with no write, and the mark it leaves behind is inert until the wake pass
clears it at its wake time, checking nothing. Nothing reads the clock: a snooze lasts until the pass
clears it, so the list and the push agree on the moment it ends. Each read binds `:sees_snoozes`
beside the viewer, 0 for a request stating a version of the general API from before snooze
([Versions of the APIs](#versions-of-the-apis)), which reads every thread as not snoozed. An agent
sees the operator's snooze as `snoozed_until` on the operator's entry among a thread's participants,
and nothing else of the operator's marks but their read mark.

Unread messages are the live ones by another actor after both the read and the archive mark: an
archived message is never unread, so an agent that archives a thread without reading it is not woken
for it again. Since an answer is never retracted and every new ask arrives after the mark, a thread
holding an ask open to the caller is never archived for it.

### Filters

A list holds the threads not archived for the caller, its own new threads included, and with
`include_archived` the archived ones too. The operator's list also leaves out the threads they have
snoozed ([Marks](#marks)). Every other narrowing is a filter. Filters combine with AND, and the
values of one that takes several combine with OR. Both lists take these:

| Filter   | Keeps the threads                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search` | Whose title holds every word of its text as the start of a word; in the operator's list also those one of whose live messages holds every word in its text and detail together |
| `status` | Of one status                                                                                                                                                                  |
| `unread` | With unread messages                                                                                                                                                           |
| `topic`  | On a topic, a name as an agent's and a session's are: one bare topic name in a session's list, and up to 50 in the operator's, each written `agent/session/topic`              |

`search` quotes each word, so the text is never read as query syntax, and matches messages through
the index and the view that [Search indexes](#search-indexes) describes, so live keeps its one
definition. Each word matches as the start of a word. In the operator's list, a word naming a thread
by its number, `#123`, or a message of it, `#123.4`, written alone or in a sentence's punctuation,
as `(#123)` or `#123.`, matches whole, so `#12` does not find 123, and also keeps thread `#123` when
the search's other words match it, or when it has no others, so `#123` alone keeps that thread
beside those whose messages mention it. An agent's title search reads no numbers. A session's list
also takes one `pull_request` and one `branch`, each by its short form, of which the operator's list
takes several.

The operator's list also takes these:

| Filter                      | Keeps the threads                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `settled`                   | `only`: Settled ([Derived state](#derived-state)). `hide`: not Settled. Absent, both                                                                               |
| `draft`                     | `only`: with a live draft of the operator's ([Drafts](#drafts)), archived ones included. `hide`: without one. Absent, both                                         |
| `snoozed`                   | `only`: snoozed for the operator ([Marks](#marks)), archived ones included. Absent, the list leaves them out                                                       |
| `ask_type`                  | With an open ask of one of the types given, each named once                                                                                                        |
| `priority`                  | With an open ask at one of the priorities given, each named once and matched exactly                                                                               |
| `impact`                    | With an open ask blocking, or assuming                                                                                                                             |
| `overdue`                   | With an open ask past its answer-by                                                                                                                                |
| `effort`                    | With an open ask that states that effort or less, so an ask stating none meets no effort filter                                                                    |
| `agent_read`                | `unread`: with a live message of the operator's that the session has not read. `stranded`: stranded ([Presence, quiet and stranded](#presence-quiet-and-stranded)) |
| `agent` and `session`       | Of those agents or sessions, up to 50 of each, a session written `agent/session`                                                                                   |
| `session_group`             | Whose session is in one of up to 50 of the operator's groups, named by id, `none` naming no group. A group that was removed keeps nothing                          |
| `tag`                       | Whose session or agent carries one of up to 50 tags. A tag nothing carries or that was removed keeps nothing                                                       |
| `pull_request` and `branch` | Whose live messages name one of up to 50 short forms of each, the short forms naming each entry once by its key                                                    |

`draft: only` turns off the list's own rules that leave archived and snoozed threads out, so a draft
on a thread the operator archived or snoozed is found, and its counts count those threads too.
`snoozed: only` turns off the rule leaving archived threads out, and lists snoozed threads alone in
the order chosen for the list. A session's own list needs nothing of its own, an agent having no
snoozes. Every read defined as the list is, its counts, the unread count, the threads above and
below, an action on every thread that matches, and each saved view, the starting Blocking asks among
them, follows. A request stating a version from before snooze that names `snoozed`, or one from
before ask types that names `ask_type`, is refused (`checkFiltersVersion`). Agents never reach these
filters, and an API key's list reads the drafts of the operator the key belongs to.

`ask_type`, `priority`, `impact`, `overdue` and `effort` are the filters on the properties of open
asks. Together they keep the threads holding one open ask that meets them all, so any of them keeps
only open threads. One definition of each filter's condition serves the list, its total, its counts
and its roll-ups.

Every filter keeps a thread by that thread alone, so a list can leave threads out before building
them. Filters needing nothing rolled up from a thread's messages and asks narrow the threads first
(`narrowsBase` in `listParts`, `apps/server/src/store/thread-filters.ts`), before the rest of each
thread's row is built and the list is ranked: those on the thread's own fields, its session's, and
its agent's, and those looking a thread up in an index of their own, as search, pull requests,
branches, and drafts do. Those naming sessions, agents, topics, or tags find their sessions' threads
by index, so a list narrowed by one of them costs about what it holds. Filters on what is rolled up
from a thread's messages and asks keep threads after. The rule leaving archived threads out reads
only a thread's own fields too, but keeps threads after, since, measured, narrowing by it costs more
than it spares. Counting each value of a filter by agent, session, topic, group, or tag narrows
nothing, since each count lists every one holding a thread.

### Sort orders

A session's list has one order, which the operator's list calls `priority` and takes by default. The
operator's list takes four more with `sort`. Each order ranks some threads, which come first:

| Order      | Ranks                                       | In this order                                                                                                                        |
| ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `priority` | The threads leading with an open ask        | By their most pressing open ask, the first in the open-asks order: its priority, then blocking, then earliest answer-by, then oldest |
| `due`      | The threads whose lead ask has an answer-by | Soonest first                                                                                                                        |
| `effort`   | The threads whose lead ask states an effort | Quickest first, and those alike in priority order                                                                                    |
| `latest`   | Every thread                                | By its latest message, newest first                                                                                                  |
| `created`  | Every thread                                | By when it was created, newest first                                                                                                 |

The threads an order does not rank follow those it does: under `due` and `effort` the other threads
with open asks, in priority order, and then, as under `priority`, the rest by latest message.

- **Search** keeps the order rather than ranking.
- **`created`** orders by the thread's row id, which SQLite gives out one past the largest, so it
  keeps the order of creation whatever the clock did, and within a session it is the order of the
  threads' numbers, which are given out the same way.
- **The lead ask**, the one a thread's summary names as `lead`, is the first in the order's own
  among the open asks that meet the filters on asks: the most pressing in the priority, latest and
  created orders, the soonest answer-by in the due order, and the quickest stated effort in the
  effort order.
- **`reverse`**, on the operator's list, reverses the threads its order ranks, every key and tie
  among them, and leaves the others after them as they were; it never changes a thread's lead.
- **Ties** break on the thread's number, and across sessions first on the session, so the positions
  a session's own list gives out say nothing about other sessions.

Lists page by keyset cursors, each bound to its order, its direction and its grouping, so a cursor
another gave out is refused; a cursor is at most 1,024 characters, room for a grouped list's
position, three sets of keys. All of these keys change as threads do, so a thread that changes
between two pages can be skipped or repeated, and the next refresh shows it.

Beside a page, the operator's list says how many threads it holds, and where it stands among every
message (`as_of`). Read with `started_since`, an `as_of` it answered, new in version 12 of the
general API and refused from a request stating an older one, it marks each thread on the page with
no message at or before that position `started_since`, the threads an action on every thread that
matches as of it leaves out; each roll-up counts its threads so marked as `started_since_count`,
which composing roll-ups sums, and the list counts every one it holds the same way. The list itself,
its total and its roll-ups' other counts stay as they are now: no read answers the list as it stood
at an earlier position. Bulk read and archive take each thread through the message the list showed;
bulk archive skips the threads holding an ask open to the operator and names them.

### Actions on many threads

The operator's actions on many threads (`store/thread-actions.ts`) do one action to each, through
one message:

- mark it read;
- mark it unread from the latest live message of the other party at or before that message, leaving
  out a thread with none;
- mark it read and archive it; or
- decline every ask open to the operator at or before that message first, then mark it read and
  archive it.

Archiving keeps out a thread holding an ask open to the operator at or before the message, as bulk
archive does, and the answer names it with those asks.

- **On threads named one by one**, at most `maxActionThreads` (500), each once, the message is the
  latest the list showed.
- **On the threads matching the list's filters**, it is each thread's latest message at or before
  the list's `as_of`, the position of the latest message in `message_positions` when the list was
  read, which the operator's list answers with; a thread with none is left out. Which threads match
  is decided as the action runs, since a thread can come to match with no new message, as when a
  deadline passes or a tag changes, so the request states how many it expects, the list's total as
  the operator saw it, and is refused as `stale` on `expected` when they number otherwise, and as
  `invalid_input` when more than `maxActionThreads` match. It can name threads to leave out,
  `except`, as the web UI does for those unselected after selecting the whole list: `expected` still
  counts every thread that matches, those excepted among them, so a change in the list is caught as
  before, and a request excepting a thread that no longer matches, or never did, is refused as
  `stale` on `except`, acting on none, its error's `unmatched` naming each such thread. That check
  comes before the count's, so one refusal names every one, which the caller leaves out before it
  chooses again; it echoes only the ids sent, so a thread gone, never there, or out of the caller's
  reach answer alike. `except` is new in version 12 of the general API, and a request stating an
  older version is refused as `invalid_input` on it, since a server of that version would ignore it
  and act on the threads it names; `generalApiAddedIn` names that version.

Nothing newer than that message is acted on, so a retry reaches the same messages. Declining writes
messages from the operator in each thread holding such asks, answering each with a decline, at most
`maxAnswers` to a message in ask order, so each stays one the operator can replace, through the same
append as every message and with request ids the server makes, the exception ADR 0001 records. A
thread holding asks to decline and a newer message is left as it was, since the write would answer
and read what the operator has not seen. Declining wakes the session once the call commits. One call
is one transaction: when any thread is refused, nothing is done.

### Grouped lists

Each thread in the operator's list carries its session's group, which no agent's list shows. With
`group`, the operator's list orders its threads by their group, then by the sort, so a group's
threads arrive together. Each level is placed by its first thread under the sort, reversed or not:

- **By session group** (`group=session_group`): each session's group, no group being one of its own,
  and each session within it.
- **By session:** each session.
- **By topic:** each session, and each topic within it.
- **By agent:** each agent, and each session within it.

A group's place is its first thread's keys, which a cursor carries beside the thread's own. As a
moved thread does in the flat list, a change that moves a group ahead of a page's cursor skips that
group's remaining threads for the rest of that pass, and one that moves it behind repeats them, so a
group can come in two runs. The next load from the first page shows the list whole, and the web UI
reloads from the first page on every refresh. A change that moves a group's first thread moves the
whole group, so while every thread the list keeps is in one session group, it can skip or repeat the
rest of the pass.

Every page of a grouped list carries the roll-up of each session holding a thread the list keeps,
with its group, and, grouped by topic, of each of its topics:

- how many threads, and how many unread;
- whether any holds a blocking ask open to the caller, and the highest priority of an open ask;
- whether all are archived for the caller;
- each session's presence: when it was last seen and whether it is quiet.

`composeRollup` rolls up groups into the one holding them, as the web UI does for a session group's
sessions and an agent's, and `composePresence` sessions' presence into their agent's, quiet when all
are and last seen when the latest was.

### Counts

The operator's counts take the list's filters and say, for each value of each filter but search, how
many threads it keeps with every other filter as it is.

- **A filter taking one value, and ask types and priorities.** Each value is counted by running the
  list's own total with that value chosen, an ask type or a priority chosen alone whatever that
  filter's own choices, so one rule says what the list keeps: any status, and every status but
  `open`, with the filters on asks off, as choosing it turns them off, and each value of a filter on
  asks with `open` chosen, as choosing it chooses `open`.
- **Agents, sessions and topics.** Each one holding a thread has its own count, whatever that
  filter's own choices are, each kind counted in one statement grouped by it with that filter's
  condition off.
- **Groups and tags.** So does each group holding a thread, in the operator's order, beside the
  count of threads in no group, and each tag that a session holding a thread, or its agent, carries,
  a thread counting once for a tag both carry.
- **Pull requests and branches.** Each has its count likewise, of the distinct threads whose live
  messages name it, as its latest mention wrote it. Keys gather without end, so each kind lists only
  the entries naming a thread the other filters keep, by their latest mention among those threads in
  `message_positions` order, newest first, and the oldest are the ones left out; an entry left out
  still filters by its short form.
- **`snoozed`** counts the list as it is, snoozed threads left out, as `hide`, and with only them,
  as `only`.
- **`reset`** is the total with no filter on.

Counts and roll-ups list at most 500 agents, sessions, topics, tags, pull requests and branches
each, the first in name order, in the list's or by latest mention, and say when they leave any out.

### Waits

A session's long poll (`waitForThreads`, in `apps/server/src/store/wait.ts`) and the operator's wait
across sessions (`waitForEverySession`) share one loop: poll in a transaction that authorizes, wait
on the notifier, poll again.

An in-process notifier wakes them once a change commits:

- A write, or a registration's revocation, wakes the long polls waiting on the session, and with
  them the waits across every session.
- Revoking an API key and ending a browser session, by signing out, signing in again on that
  browser, removing the passkey that signed it in or replacing the passkeys through a link, wake the
  waits across every session alone, since no session's own changed.

A session's long poll counts from a position among the session's own messages. The operator's needs
`threads:read` and counts from a position in `message_positions`, in an opaque cursor of a kind no
session's wait gives out, so neither takes the other's. From version 14 of the general API on, it
refuses an API key, which takes [deliveries](#deliveries) instead.

A session's wait answers its threads whose latest unread message, live and not its own, is past
`since`, the oldest such message first, so its own message in a thread it left unread does not wake
it. Before version 14 of the general API it goes by each thread's latest message, as the operator's
does.

The operator's wait answers the threads of every session the identity reaches that hold messages the
viewer has not read and whose latest message is past `since`, oldest activity first, each naming its
session, with the position its answer covers: the last thread's latest message when the page is
full, and otherwise the latest message's. Passing that back as `since` wakes the client for no
message it was already told of, and a full page continues with the threads it left out; a `since`
past the latest position counts as none, as a session's own does. It also polls again when its
credential expires, so an expiry ends the wait with the credential's refusal, as a revocation does.

Every message wakes every such wait to poll again, so one credential, an API key or a browser
session, holds at most 4 at once, a key's [deliveries](#deliveries) counted with them, which the
store's `OperatorWaits` (`apps/server/src/store/operator-waits.ts`) counts in the server process, as
the notifier holds the waits. The operation takes a place once the request is authenticated and its
input read, for a wait longer than 0, which answers at once and takes none, and gives it back
however the wait ends: answered, run out, left by its client, ended by its credential's end or
failed. One past the limit is refused at once as `rate_limited`, with a `Retry-After` of a second,
and no held wait ends to make room.

### Deliveries

`GET /deliveries` (`deliver` in `apps/server/src/store/deliveries.ts`) is the long poll that answers
messages until their client acknowledges them, by `POST /acks` (`acknowledge` in
`apps/server/src/store/marks.ts`).
[The general API's guide](operator-api.md#waiting-and-acknowledging) gives its rules, and
[ADR 0026](adrs/0026-delivery-until-acknowledged.md) the reasons. It runs in the waits' loop, a
key's on every session's channel, in one of the key's 4 places, and a session's on its own channel,
which takes none.

- **The caller's mark** is a key's row in `api_key_acks`, and nothing at or before its `start_pos`
  waits for it; for a session, it is the row in `thread_marks`, by the further of its read and
  archive marks, as `unread` counts.
- **The query** goes thread by thread, in an order its `CROSS JOIN`s hold. A thread's latest
  position and the mark pass over it first; in the rest it walks the positions past the mark, about
  0.1 ms for each 1,000, before it reads a message. With 20,000 threads, all acknowledged, a poll
  takes about 8 ms.
- **The answer** takes messages in `message_positions` order, which each thread's sequences follow,
  and stops at `limit` or `maxDeliveredBytes`, but never before the first, so an `ack` covers
  nothing left out.
- **Acknowledging** writes the key's row, or raises the session's read mark, leaving an idle session
  idle, unlike marking read, since a session acknowledges as it goes on waiting. It wakes no wait
  and, like the read marks, records nothing in the audit log.

## HTTP API

`apps/server/src/http/` serves one Hono application on `@hono/node-server`, with two mounts: the
general API at `/api/` (`general-api.ts`), for an API key acting as the operator and a request a
session's key signed, the agent bridge's; and the web mount at `/api/web/`, for the web UI. The
general API is every path under `/api/` whose first segment is neither `web` nor `agent`.

- **The general API** takes an API key or a signed request, as `Authorization: Bearer`, and the
  bearer's form chooses the verifier: a key is `agention_` and 43 base64url characters, a signed
  request a compact JWS, and anything else is refused as `unauthenticated`, spending the failed-key
  budget. It refuses any request carrying a cookie, so a browser's sign-in never reaches it, and
  needs no CSRF token or `Origin`, since a browser never sends a bearer on its own. Its checks
  before any route, the operator API's old address, the version and the cookie, run for its paths
  alone (`general-api-version.ts`), so they never reach the web mount.
- **The agent API's place**, `/api/agent` and every path under it, where bridges released before the
  bridge moved to the general API still call, answers every request `unsupported_version`, right
  after the host check and before the body checks or anything else, with the fix to update the
  Agention plugin and restart the session (`agent-api-retired.ts`), having recorded the version an
  approved key's token states ([Presence, quiet and stranded](#presence-quiet-and-stranded)). It
  states `Agention-Agent-API: 10`, the version the line continued to as the general API's, since
  each such bridge from 0.3.0 takes an answer stating a version below its own for an older server's
  and would tell the agent to upgrade the server instead. That 10 is a contract with bridges already
  released, so it stays as the general API's version moves on. The refusal comes before the body is
  read, so the listener's deadlines never cut a request there in practice; should one, its answer
  states 10 too, as a safeguard. The refusal spends no shared budget.
- **The web mount** takes only the browser session's cookie, and refuses any request carrying an
  `Authorization` header, so no token or key rides a cookie's authority.

What each credential then reaches is the authorization policy's decision, not the mount's
([Authorization](#authorization)).

### Operations

Most routes are operations (`operations.ts`), each declared once: its name, method and path, a
one-line summary, the scope it requires, its path, query and body schemas and its response schema
from `packages/api`, and its handler, which the compiler holds to those schemas. The API's
documentation is built from the same lists ([API documentation](#api-documentation)).

A mount builds its routes from a list of operations. Each route:

1. authenticates;
2. asks the authorization policy whether the identity may call the operation
   ([Authorization](#authorization));
3. refuses an identity without the operation's scope ([Refusing a call](#refusing-a-call)), before
   reading any input;
4. reads the path, the query and a JSON body through their schemas;
5. answers what the handler returns, as JSON.

The store confirms the scope again inside the operation's transaction
([Authorization](#authorization)).

An operation whose body or answer is bytes, a file's or a recording's, declares it as bytes
(`BytesBody`, `BytesAnswer`), with what the documentation says of it: the mount reads no such body,
the handler reads the bytes from the request, and it answers a response it built, its bytes
streamed.

A handler runs with the store and the server's configuration (`Services`): the voice settings the
environment supplies, the transcription provider and the push public key, which Settings,
transcribing and notifications read, the kinds of the audit sinks configured, which `listAuditSinks`
answers ([Reading the log](#reading-the-log)), and the retention windows `agention serve`'s options
gave, `Services.auditWindows`, each undefined when not given ([Retention](#retention)).

### General operations

General operations (`general-operations.ts`) are every operation of the general API, each with the
one scope it requires. Being in the list is what puts an operation on the general API, so one left
out is not there, and the authorization policy decides who may call each one in it. The list holds a
thread's operations (`thread-operations.ts`), starting a thread, the session's own status, thread
list, wait and scheduled tests, and the operator's operations below, with the sessions directory,
logs, groups and tags in `session-directory-operations.ts`, what the web UI's Settings manage (the
API keys, passkeys, settings, transcribing and notifications) in `settings-operations.ts`, the
operator's drafts in `draft-operations.ts` ([Drafts](#drafts)), and reading the audit log and saving
its retention in `audit-operations.ts`. The web mount attaches the same list to the browser session,
which holds every scope, so the web UI calls each operation the general API serves, by the same
handler and under the same rule, but for sending a message and starting a thread: both lists are
built from one declaration (`generalOperationsFor`), and the web mount's (`web-operations.ts`) take
`draft_revision` and answer where the draft stands, as [Drafts](#drafts) describes. The policy
refuses the session's own operations to the browser ([Refusing a call](#refusing-a-call)).

- **Starting a thread** is one operation, `startThread`, on `POST /s/:agent/:session/threads`: a
  session starts one with the operator, and the operator starts one on a session
  ([Threads the operator starts](#threads-the-operator-starts)).
- **Sending a message** takes the session's status beside it, which only the session itself may
  send; the operator's message carrying one is refused.
- **What waits on the operator.** `countAttention` on `GET /attention` counts the threads holding a
  message the caller has not read, the thread list's total with Unread the only filter on, and, only
  for a caller holding `sessions:read`, the registrations waiting for approval, the live sessions
  whose `bridge_version` is `too_old` or `too_new`, and the sessions with an error among their
  `problems`, which it leaves out otherwise. It is the operator's, through a passkey or an API key.
- **Two waits.** The session's own, `waitForSessionThreads` on `GET /s/:agent/:session/wait`, beside
  its thread list, and the operator's across sessions, `waitForThreads` on `GET /wait`, each answer
  what their own caller reads, so each stays an operation of its own. The second refuses an API key
  from version 14 on, which takes [deliveries](#deliveries) instead, as a session may.
- **A thread's participants.** Reading a thread, marking it read or unread, snoozing and unsnoozing
  it, and bulk read answer its `participants`, each with its actor, its role and its read mark, and
  the operator's with `snoozed_until` while they have it snoozed ([Marks](#marks)).
- **A message's provenance.** Each message answers the `method` that wrote it, `passkey`, `api_key`
  or `signed_request`, leaving it out for one written before it was recorded, and its `authority`,
  which is its author.
- **Kept to a passkey's sign-in.** The API keys (`GET /keys`, `POST /keys`,
  `POST /keys/:id/revoke`), the passkeys (`GET /passkeys`, `POST /passkeys/:id/name`,
  `POST /passkeys/:id/remove`), the settings (`GET /settings`, which includes the space attachments
  take, `POST /settings/voice` and `POST /settings/voice/clear`), transcribing
  (`POST /transcriptions`, whose body is a recording sent as `audio/webm`, `audio/mp4` or
  `audio/ogg`, at least 1,000 bytes, under the same body cap as every other; [Voice](#voice)), and
  the notifications (`GET /notifications`, `POST /notifications/devices/:id/remove`,
  `POST /notifications/views` and `POST /notifications/views/:id/remove`;
  [Notifications](#notifications)), the operator's drafts, reading, saving, and discarding them
  ([Drafts](#drafts)), saving the audit log's retention (`POST /audit/settings`;
  [Retention](#retention)), and snoozing a thread and unsnoozing it (`POST /t/:id/snooze` and
  `POST /t/:id/unsnooze`, under `snoozes:write`; [Marks](#marks)), since a key's snooze could set
  off a notification at its wake time, are operations, documented as every other, which the policy
  keeps to the browser session, so no key or signed request reaches them whatever its scopes.
  Removing a passkey ends the browser sessions it signed in in the store, this one's included, and
  answers `signed_out`; it sets no cookie, and the cookie left naming the ended session lets nothing
  in until the browser drops it. Transcribing spends no rate budget.
- **The scopes a key may hold** are those some operation the policy lets an API key call requires
  (`grantableScopes` in `policy.ts`), which `agention serve` gives the store, since the store cannot
  reach the operations; the key list answers them as `grantable_scopes` and the key form offers
  them, and the store refuses creating a key with another as `invalid_input` on `scopes`, so no key
  holds a scope that grants it nothing today and would widen what it reaches the day the policy
  opens an operation to keys.

| Scope                   | Grants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `threads:read`          | The thread list (`GET /threads`), its counts (`GET /threads/counts`), the threads above and below one in it (`GET /t/:id/neighbors`), the wait across sessions (`GET /wait`), deliveries (`GET /deliveries`) and acknowledging them (`POST /acks`), what waits on the operator (`GET /attention`), a thread with its messages, a thread's files and the file a message carries                                                                                                                                |
| `threads:write`         | Starting a thread on a session, sending a message, marking a thread read or unread and archiving it, bulk read and archive (`POST /reads` and `POST /archives`), the actions on many threads, named (`POST /threads/actions`) or matching the list's filters (`POST /threads/actions/matching`), and uploading a file and removing a pending upload; reading or archiving a thread, and writing in it as far as the write reads it, close its notifications ([Closing notifications](#closing-notifications)) |
| `sessions:read`         | The sessions view (`GET /sessions`), a session (`GET /s/:agent/:session`), finding agents and sessions by name (`GET /sessions/names`), a session's log (`GET /s/:agent/:session/updates`), the groups and tags (`GET /groups-and-tags`) and the registrations (`GET /registrations`)                                                                                                                                                                                                                         |
| `sessions:write`        | The log's read mark and the groups' and tags' writes, each a POST naming its action (`/groups`, `/groups/order`, `/groups/:id/name`, `/groups/:id/color`, `/groups/:id/remove`, `/tags`, `/tags/:tag/name`, `/tags/:tag/color`, `/tags/:tag/remove`, `/s/:agent/:session/group`, `/s/:agent/:session/tags` and `/agents/:agent/tags`)                                                                                                                                                                         |
| `sessions:approve`      | Approving, rejecting and revoking a registration, with `sessions:write` too for an approval that gives the session's group or tags                                                                                                                                                                                                                                                                                                                                                                            |
| `saved-views:read`      | The saved views (`GET /saved-views`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `saved-views:write`     | Saving, renaming, replacing and removing a saved view (`POST /saved-views`, `/saved-views/:id/name`, `/saved-views/:id/view` and `/saved-views/:id/remove`), which changes what notifies when the view notifies                                                                                                                                                                                                                                                                                               |
| `keys:read`             | The API keys (`GET /keys`), with the scopes a new key may hold                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `keys:write`            | Creating and revoking a key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `passkeys:read`         | The passkeys (`GET /passkeys`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `passkeys:write`        | Renaming and removing a passkey                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `settings:read`         | The settings (`GET /settings`), with the space attachments take                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `settings:write`        | Saving and clearing the voice settings, and saving the audit log's retention (`POST /audit/settings`)                                                                                                                                                                                                                                                                                                                                                                                                         |
| `transcriptions:create` | Transcribing a recording (`POST /transcriptions`)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `notifications:read`    | The devices that receive notifications and which views notify (`GET /notifications`)                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `notifications:write`   | Removing a device, and turning a view's notifying on and off                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `drafts:read`           | The operator's drafts (`GET /drafts`), a thread's draft (`GET /t/:id/draft`) and a new thread's (`GET /s/:agent/:session/draft`)                                                                                                                                                                                                                                                                                                                                                                              |
| `drafts:write`          | Saving and discarding a thread's draft and a new thread's                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `snoozes:write`         | Snoozing a thread and ending a snooze early (`POST /t/:id/snooze` and `POST /t/:id/unsnooze`); snoozing closes the thread's notifications, and its end at its wake time may notify                                                                                                                                                                                                                                                                                                                            |
| `audit:read`            | The audit log (`GET /audit/events`), its sinks' delivery (`GET /audit/sinks`), and its settings (`GET /audit/settings`)                                                                                                                                                                                                                                                                                                                                                                                       |

A write or approve scope includes its resource's read, and neither includes the other; no key holds
the scopes of the operations kept to a passkey's sign-in, which the browser session holds as it
holds every scope. Two writes reach across resources, as intended: renaming a tag, under
`sessions:write`, renames it in the saved views naming it too, so they keep their meaning; and
replacing or removing a view that notifies, under `saved-views:write`, changes what notifies, ending
its notifying when the new list has a filter on that a notifying view refuses or the view goes
([Notifications](#notifications)). A test over the list holds every operation a read scope grants to
a `GET` without a body whose store work writes nothing, but for acknowledging, which writes only a
key's own acknowledgments or a session's read mark.

### Agent operations

A session's own operations are general operations: its status, starting a thread in it, its thread
list, its long poll, `waitForSessionThreads`, and scheduling a test message to itself,
`scheduleTest` ([Test messages](#test-messages)), which the policy gives to its signed requests
alone. The operations on one thread and on a session's uploads (`thread-operations.ts`) are shared
by both mounts, a thread's under `/t/:id`, by its number across the system, and the uploads under
`/s/:agent/:session`, so the role, message and file checks have one handler each:

- a thread (`/t/:id`);
- a message, with the session's status beside it;
- its read and unread marks and archiving;
- a thread's files, a file a message carries, an upload and removing one ([Files](#files)).

Each names its scope, and an agent's registration holds `threads:write` over its own session, which
covers every one. Registration, the one route a key not yet approved may call, authenticates against
the key its token carries, so its route is built by hand from its declaration.

The long poll answers at once while a thread in the session has unread messages newer than its
`since`, and otherwise ends when such a message commits, when its credential is revoked, when the
client disconnects, when the server shuts down, or when its wait runs out. The operator's wait
across sessions, `GET /wait`, answers and ends the same way across every session, and also when its
API key or browser session ends or expires ([Waits](#waits)).

### Web-only routes

Web-only routes are plain routes on the web mount, which no key or signed request can call: the
browser's own mechanics, which hold a cookie or the browser's own device, and nothing else. A test
holds the web mount's routes to the general list and these alone (`admission.test.ts`).

- the browser session (`GET /session`), the sign-in and passkey link ceremonies and signing out;
- adding a passkey on this browser, a ceremony with its challenge cookie;
- this browser's own device: turning it on (`POST /notifications/devices`), refreshing its
  subscription (`POST /notifications/devices/refresh`) and turning it off
  (`POST /notifications/devices/off`) ([Notifications](#notifications));
- the lookup from a thread's old web address, while old addresses are served.

Each of them that acts with an identity authenticates the browser session, then asks the
authorization policy, under the route's own name, before reading any input
([Authorization](#authorization)).

### Input and errors

Every route reads its path, query and body through the shared schemas, so input outside a bound
fails as `invalid_input` before any operation runs, and maps failures to the shared error shape and
its statuses. Across every served general API version (and on the web mount's shared operations,
leaving browser-owned passkey and push-subscription ceremony payloads lenient), operations also
refuse unknown query parameters, unknown JSON request body fields at any depth through
`unknownField` in `packages/api` (naming the parameter or dotted field path), and non-empty bodies
on operations that take none ([ADR 0028](adrs/0028-refuse-unknown-general-api-inputs.md)). Anything
that is not an API error is logged and answered as `internal`, with no details. Unknown API routes
answer `not_found`; on the general API, a request must first state a version the server serves
([Versions of the APIs](#versions-of-the-apis)).

A request body on an API route must declare its length, so its size is known before anything is read
or authenticated: a chunked body is answered with status 411, and one over its bound with
status 413. An upload's bound is 100 MiB, the largest file; every other body's is 2 MiB, which holds
a message with every field at its bound. The bound is chosen by `isUploadRequest`
(`apps/server/src/http/uploads.ts`), from the path Hono routes on any mount, with dot segments
resolved and the query ignored, which the listener's deadlines read too, so both always agree; with
a `Content-Length` the bound compares the header alone and reads nothing. A JSON body that is not
valid UTF-8 is refused, never repaired.

### Host and security headers

Every request's `Host` must be the origin's host, so a page on another name that resolves to the
server cannot reach it, and no forwarded header is read for it.

Every response carries the security headers: a content security policy that allows only the server's
own scripts, styles, images, media, web app manifest, workers, and connections, `blob:` images and
the diagram frame as its only frame, and no framing of its own pages, HSTS, `nosniff`, `DENY`
framing, no referrer, and `no-store`. `worker-src 'self'`, under which the web UI starts its
Markdown parse worker from its own assets, states what `script-src 'self'` already implies for
workers, so a later change to scripts cannot widen them.

The security headers middleware sets every one of them after the route has run, replacing what the
route set, except those the route declared its own for its response with `ownHeaders`
(`apps/server/src/http/own-headers.ts`). Four kinds of response do:

- the diagram frame's page, its policy and framing ([The diagram frame](#the-diagram-frame));
- the files under `assets/` in the web UI's build, their caching
  ([The web UI's files](#the-web-uis-files));
- a file's response, its policy and caching ([Files](#files));
- the API documentation's page, its policy ([API documentation](#api-documentation)).

### Versions of the APIs

The general API continues the line of versions the agent API began: the agent API's ended at 9, and
the general API's starts at 10. It serves every version from its `oldest`, which only a maintainer's
decision moves, and a released version never changes: the first change to its contract after a
release, a change in meaning included, bumps it, and later changes before the next release join that
version ([CONTRIBUTING.md](../CONTRIBUTING.md#the-general-api)). Two exceptions apply across every
served version by the operator's rulings: a call outside the caller's scopes or the authorization
policy answers `insufficient_scope` ([Refusing a call](#refusing-a-call), ADR 0018), and unknown
query parameters, unknown JSON body fields at any depth, and bodies on operations that take none
answer `invalid_input` ([ADR 0028](adrs/0028-refuse-unknown-general-api-inputs.md)).

The general API speaks `generalApi` in `packages/api`, version 15, and serves versions 10 to 14 too,
10 the oldest.

- **Answers.** Every answer on the general API, the refusals of the checks before it and `not_found`
  included, states the server's version in the `Agention-API` header, set by the first middleware
  for the general API's paths, and so does an answer the listener's deadlines cut off there.
- **Requests.** A request must state the version its client speaks there; one stating none is
  refused as `unsupported_version`, naming the header and the versions served. A version is read
  whole, however many digits it has, and a header that is not a positive integer written without
  leading zeros is `invalid_input`, naming it. A request the checks let through carries the version
  it states on its context, where a session's call is recorded as speaking it, which is how the
  sessions view tells how a session's bridge stands
  ([Presence, quiet and stranded](#presence-quiet-and-stranded)).
- **Older versions.** When a version adds a field while an older one is still served, an answer to a
  request stating the older version leaves the field out, so a bridge never has to fit a field it
  does not know within its answer cap. An operation whose answer a later version added to declares
  what an older answer leaves out (`olderAnswer` in `apps/server/src/http/operations.ts`), and the
  mount applies it; the web mount's answers are always at the server's own version, since the server
  serves its own web UI. Version 11 added each session's `problems` to `listSessions`,
  `failing_sessions` to `countAttention`, reading the audit log, its two operations and the
  `audit:read` scope, and reading one session and finding sessions by name, operations an older
  client never calls or reads. The store leaves out instead an addition of whole rows rather than
  fields, and a field that many operations' answers carry, or that a refusal carries, which no
  `olderAnswer` reaches. The version a request states reaches the store on its identity's origin:
  `generalApiAddedIn` in `packages/api` names the version that added each. Version 11 added test
  messages, so a request stating version 10 is answered without test threads, never meets a `test`
  mark or author, and finds no `scheduleTest`. Version 12 added the audit log's OTLP sink, whose row
  `listAuditSinks` leaves out of an answer to an earlier version, and each sink failure's
  `error_class` and `error_status`, which its `olderAnswer` leaves out, request fields, which the
  store refuses from a request stating an earlier version rather than ignore them as its server
  would: `except` on acting on every thread that matches, `started_since` on the thread list, and
  `folds` and `folds_except` on finding the threads above and below one, and reading and saving the
  audit log's settings, operations an older client never calls. Version 12 also places the groups of
  a thread those leave out though the filters would, as the list placed them while it kept the
  thread; the store answers a request stating an earlier version with them placed by the threads the
  list keeps, as that version answered. Version 12 also added snoozing: a request stating an earlier
  version reads every thread as not snoozed (`seesSnoozes`, bound as `:sees_snoozes` in every read
  of threads), so its lists, counts, unread count, threads above and below, actions on every
  matching thread, and the sessions view's counts hold snoozed threads, and no summary or
  participant carries `snoozed_until`; `countThreads` leaves out the `snoozed` counts by its
  `olderAnswer`, and the store refuses the `snoozed` filter, in a list's query or a saved view's,
  from it. A saved view the operator gave the filter still carries it when listed. Snoozing and
  unsnoozing are the browser's alone, which an older client never reaches. Version 13 added
  `read_through` to sending a message, which the store refuses from a request stating an earlier
  version, whose server would read the thread through the new message. Version 14 added deliveries
  and acknowledging them, which the store answers an earlier version as not found; refuses an API
  key the wait across sessions; and has a message without `read_through` raise its writer's mark
  only for the asks it answers, and one stating its `seen_through` as `read_through` raise it
  through itself. It also added the error's `registration`, which a refusal leaves out for an
  earlier version. Version 15 refuses a stopped session's message that gives no state, which the
  store takes from an earlier version, leaving the session stopped. Version 15 also added ask types.
  The store leaves `type` out of every ask it answers an earlier version (`seesAskTypes`), those of
  the messages a stale write missed included: `:sees_ask_types`, bound in every read of threads,
  governs a thread's lead ask, and `readMessages` is told for a message's asks. It refuses an ask
  stating a `type` from an earlier version, and the `ask_type` filter in a list's query or a saved
  view's, and `countThreads` leaves out that filter's counts by its `olderAnswer`. A saved view the
  operator gave the filter still carries it when listed.
- **Refusals.** A request stating a version above the server's or below its oldest is refused as
  `unsupported_version`, status 400, before its body is read or the call's own authentication,
  naming the versions the server serves, never its release. Before refusing, the server reads only
  its headers, to record the version on the session whose approved key signed its token
  ([Presence, quiet and stranded](#presence-quiet-and-stranded)).
- **The operator API's address.** `/api/operator` and every path under it answer
  `unsupported_version`, naming the general API and its header, since the operator API it served is
  no longer served ([ADR 0011](adrs/0011-actors-and-the-general-api.md)).

The agent API is no longer served: its place refuses every request with the fix to update the
plugin, stating `Agention-Agent-API: 10`, having recorded the version an approved key's call states
([HTTP API](#http-api)).

The web mount is not versioned: the server serves its own web UI, always in step.

The audit log names each mount's service: `api` for the general API, and `web`.

### The web UI's files

Every path that is not an API route serves the web UI: a file of the Vite build, or the UI's index
page for any other path, whose router shows the route. The exceptions answer `not_found`: every path
under `/assets` that names no file of the build, since the UI has no route there, and every path
under `/docs/api` while the API's documentation is not served.

The server prepares the index page once, as it starts, writing its name, HTML-escaped, into the
page's title and its `application-name` and `apple-mobile-web-app-title` metadata, and never serves
the page's file as it is. A test holds that the web UI's source page carries each of those places
exactly once. A server built without the UI serves a placeholder page instead.

The build's files under `assets/`, which are named for their content, are cached for good
(`public, max-age=31536000, immutable`). Each is served as the Brotli copy the package's build wrote
beside it when the browser accepts Brotli, as browsers do over HTTPS, and otherwise as it is, with
`Vary: Accept-Encoding`. The index page, like every file outside `assets/`, is neither cached nor
encoded, the service worker's script, `/service-worker.js`, among them. The server compresses
nothing as it runs, so the sizes of compressed answers tell nothing about private content.

The index page links the web app manifest, `/manifest.webmanifest`, which makes the UI installable
as an app: on a phone's home screen or a desktop's, opening `standalone` at `/`, scoped to the whole
origin, with the app icons in `/icons/`. The server prepares it once, as it starts, from the build's
file, with its own name as the manifest's `name` and `short_name`, so two servers installed on one
device are told apart as their pages are, and serves it as `application/manifest+json`. Chromium
installs it from its menu without a service worker (Chrome 108 on Android, 112 on desktops);
Chrome's own install prompt, which the operator guide's install steps do not rely on, still needs a
service worker with a `fetch` handler, which the web UI's push-only worker does not have
([Revisiting Chrome's installability criteria](https://developer.chrome.com/blog/update-install-criteria)).

### The diagram frame

`/diagram-frame` (`apps/server/src/http/diagram-frame.ts`) serves the page the web UI frames to draw
diagrams ([Diagrams](#diagrams)), which loads one script, the one `diagram-frame.json` in the build
names; a manifest that names no script of the build stops the server from starting.

The page's response carries its own content security policy, `sandbox allow-scripts`, nothing
allowed but that script, named by its full URL, and inline styles, and `frame-ancestors` naming the
server's origin, with `X-Frame-Options: SAMEORIGIN`. The script is served as the build's other files
under `assets/` are ([The web UI's files](#the-web-uis-files)).

### Files

The routes on files are among the operations both mounts share under `/s/:agent/:session`
([Agent operations](#agent-operations)), behind each mount's own authentication and the scopes in
the table under [General operations](#general-operations). An API key's uploads are the operator's,
as its messages are, so they share the operator's pending limits ([Uploads](#uploads)), and the web
UI can name one in a message.

#### Uploading

`POST /s/:agent/:session/uploads?name=<name>` takes the file's bytes as the raw body, with its
`Content-Length` and a `Content-Type` read as its declared type: the type's essence, lowercased,
under its standard name where it has a common alias, or `application/octet-stream`. In order:

1. the app's checks of the host, the length and the bound;
2. the mount's checks and authentication, from headers alone;
3. the name, a file name of 1 to 200 code points on one line, with no `/` or `\`, not `.` or `..`,
   and no white space at either end;
4. the free-space floor;
5. the start of the upload, with its limits;
6. the bytes, a chunk at a time;
7. the completion.

The floor refuses an upload as `storage_full`, status 507, unless the disk holding the database, by
`statfs`'s blocks available to an unprivileged user, would keep 1 GiB free beyond this file and
every byte still to arrive across all incomplete uploads.

The answer is the upload's reference, name, size, declared type, the type it is served as, and when
it expires. An agent's upload spends one request of its key's budget, as any call does, and so does
an API key's; the browser session's spends none.

A refused upload leaves its body unread, and `@hono/node-server` then reads it for at most 500 ms or
64 MiB before closing the connection, so a refusal goes out first and no refused upload holds the
server longer.

#### Removing an upload

`POST /s/:agent/:session/uploads/:upload/remove` removes one of the writer's own completed uploads
that no message names, uploaded in that session, with its bytes, so it stops counting against the
writer's pending limits at once. Any other reference, another writer's, another session's, one
attached, one still arriving, or one a live draft of the writer's still names, is `not_found`, as
for a reference that names nothing. A page removes an upload once the draft it held no longer names
it, but another page or device can have saved it back into the draft meanwhile, so the server keeps
it while any live draft names it.

An upload still arriving has not yet answered with its reference; ending its request stops it, and
the server removes what arrived. The web UI's **Remove** calls it for an uploaded file; the bridge
has no tool for it.

#### Reading a file

`GET /t/:id/files?cursor=&limit=` lists the files a thread's live messages carry, each once with the
message that carries it, its author and its time, newest first, up to 50 a page by default.

`GET` and `HEAD /t/:id/messages/:seq/files/:name?file=<reference>` read the file a message carries
under a name, percent-encoded in the path and compared after NFC normalization
(`apps/server/src/http/files.ts`).

- **What it names.** The thread must be the session's, the message the thread's and the name the
  message's, and `file`, when given, the reference of that file, or the read is `not_found`. The web
  UI always gives it, so a URL always names the same bytes, and a copy cached before a restore from
  an older backup never shows in place of a later file. A missing file is `not_found`, saying its
  contents are missing.
- **Ranges.** A single range, `bytes=a-b`, `bytes=a-` or `bytes=-n`, is answered 206 with
  `Content-Range`, reading only the chunks it covers. Several ranges, another unit or a malformed
  header are answered 200 with the whole file. A range starting at or beyond the end, any range of
  an empty file included, is 416 `invalid_input` with `Content-Range: bytes */<size>`.
  `If-None-Match` and `If-Range` are ignored, since the bytes at a URL never change. `HEAD` reads no
  chunk.
- **Streaming.** The body streams a chunk at a time, each read in its own transaction, which
  confirms the scope as every store call does and re-checks the credential, so a revoked or expired
  agent's registration, browser session or API key stops it within one chunk. The first chunk is
  read before the answer starts, so a credential revoked meanwhile or a chunk that is gone is
  answered as any refusal is.
- **Failures after the answer starts.** A read that fails later, at a refused credential, a missing
  chunk or anything else, is logged once through the server's log, naming the file, the chunk and
  why (an internal error with its stack, as every internal error is logged), and drops its
  connection, so the client sees the body cut short rather than ended.

#### A file's headers

`Content-Type` is the served type:

| Declared type                                                                     | Served as                   |
| --------------------------------------------------------------------------------- | --------------------------- |
| PNG, JPEG, GIF, WebP or SVG (`image/svg+xml`)                                     | The declared type           |
| PDF                                                                               | The declared type           |
| `video/mp4`, `video/webm` or `video/ogg`                                          | The declared type           |
| `audio/mpeg`, `audio/mp4`, `audio/ogg`, `audio/webm`, `audio/wav` or `audio/flac` | The declared type           |
| Every `text/` type, and JSON, XML, NDJSON, YAML and TOML                          | `text/plain; charset=utf-8` |
| Anything else                                                                     | `application/octet-stream`  |

No served type is a script or style type, so the app's own policy can never be pointed at a file.

`Content-Disposition` is `attachment` for SVG and `application/octet-stream`, `inline` for the rest,
with an ASCII fallback name and the name itself in RFC 5987's `filename*`.

Beside `Content-Length`, a file answers with `Accept-Ranges: bytes`, a strong `ETag` of its SHA-256
in hex, `Cross-Origin-Resource-Policy: same-origin`,
`Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'` and
`Cache-Control: private, max-age=31536000, immutable`, the last two declared its own, and the other
security headers, the general API's version on the general API included.

#### Refusals on bodies and files

| Situation                                                                                            | Code            | Status |
| ---------------------------------------------------------------------------------------------------- | --------------- | ------ |
| A body sent chunked                                                                                  | `invalid_input` | 411    |
| A body over its bound, an upload's over 100 MiB                                                      | `invalid_input` | 413    |
| A body that stopped arriving, or took over 30 seconds                                                | `invalid_input` | 408    |
| Pending uploads at their limit, by count or bytes                                                    | `invalid_input` | 400    |
| An upload's bytes not numbering its `Content-Length`                                                 | `invalid_input` | 400    |
| A message's `attachments` refused                                                                    | `invalid_input` | 400    |
| The disk under the free-space floor                                                                  | `storage_full`  | 507    |
| An unknown thread, message or name, or a file's missing bytes                                        | `not_found`     | 404    |
| An upload to remove that is not the writer's pending one, or that a live draft of the writer's names | `not_found`     | 404    |
| A range outside the file                                                                             | `invalid_input` | 416    |

## API documentation

`apps/server/src/http/openapi.ts` builds one OpenAPI 3.1 document of the general API from the
operation lists the mounts build their routes from, so it cannot describe a route, field or bound
the server does not have.

- **Operations.** Each operation has its path, an `operationId` of its API's name and its own, such
  as `apiListThreads`, its summary, its parameters and body described as input and its answer as
  output, its API's version header on the request and the answer, and its authentication. On the
  general API, every operation offers the `apiKey` bearer scheme, whose description lists every
  scope with what it grants, with the scope the operation requires, and the `signedRequest` scheme
  alike, so the document says nothing of which callers the policy lets call what; registration
  offers the signed request alone.
- **Files.** An upload's body is described as any media type, `*/*`, with what its `Content-Type`
  declares, and a file read's answer as its served types, with the `Range` header, 206 and 416.
- **Refusals.** Every refusal is one shared `error` response, whose description gives each error
  code's status.
- **Schemas.** The schemas come from `@wayfarerlabs/agention-api/json-schemas`
  ([API contract](#api-contract)), so each named schema is described once under `components.schemas`
  and referenced wherever it appears.

Rules a schema enforces only in code, zod refinements such as a key's scopes never repeating, are
absent from the JSON Schema, so the document may describe less than the server checks, never more; a
request breaking such a rule answers `invalid_input`, naming the field when the rule concerns one.

The document is committed at `docs/api/openapi.json`, written by `scripts/generate-api-docs.sh`, and
a test in the server's suite fails while the committed document differs from what the code
generates, so every change to the contract is reviewed as a change to that file.

### The served page

`agention serve --api-docs` serves the document at `/docs/api/openapi.json` and, at `/docs/api/`, a
page the server renders from it once, as it starts (`api-docs.ts`): the API's description, the
authentication schemes and the error response, each mount's operations with their method, path,
summary, authentication and scope, parameters, body and answer, and a section for each shared
schema, which every reference to it links to. `/docs/api` leads to the page with a permanent
redirect.

The page is static HTML with no script or style, and everything it shows from the document is
escaped. It is served under a content security policy of its own, `default-src 'none'` with no base,
form action or framing allowed, so it loads, runs and submits nothing, whatever it holds.

Both are served without sign-in, since they describe the contract and no data. Without the flag,
every path under `/docs/api` answers the JSON `not_found`, never the web UI's page.

## Authentication

`apps/server/src/auth/` turns credentials into the identities the store takes. Every operation's
transaction then confirms the credential is still live ([Authorization](#authorization)).

An identity (`identity.ts`) names its actor and whether that actor is a person or a session, the
method its credential was verified by (a passkey, through the browser session its sign-in opened, an
API key, or a request signed by a session's key), the credential itself, what it may reach, and the
request it arrived as. Only a passkey has a sign-in, so only its identity carries when the sign-in
opened the browser session, which is what a recent sign-in is measured from. One builder per method
makes each identity, so the method, the credential and the sign-in time always agree.

A mount authenticates through one verifier (`http/verifiers.ts`) per method: the passkey verifier on
the web mount, and on the general API the API key verifier or the signed-request verifier, chosen by
the bearer's form ([HTTP API](#http-api)). A verifier knows its method alone and spends its method's
rate budgets ([Rate budgets](#rate-budgets)). What a mount checks of every request, those that act
before any identity exists included, stays the mount's: the refusal of a cookie or of
`Authorization`, the web mount's `Origin`, and each API's version.

### Agent tokens

Each request carries a compact JWS signed with the session's Ed25519 key. Its header names the key
as `kid` and the algorithm as `EdDSA`, the only one accepted; its claims bind it to its audience
(`aud`), the general API's own, `<origin>/api/`, and to its request, and expire within 300 seconds
of the server's clock (`exp`). The server finds the registration by key, verifies the signature
against the key, checks the claims, and admits only an approved registration. Its refusal of one
that is not approved states the status in the error's `registration`, `expired` for one pending past
its hour. That comes after the signature is verified, so only the key's holder learns it.

- **Its request.** `htm` is its method as sent, `HEAD` included, and `htu` its URL without the
  query, its path as sent, percent-encoding included and dot segments resolved as a URL parser
  resolves them, each compared with the request it arrived on. A token missing either is refused;
  any other claim, such as `iat`, is ignored, since the expiry alone bounds a token's life.
- **Registration** (`POST /api/registrations`) takes a token bound the same way, checked against the
  key it submits.
- **What it covers.** A token covers neither the body nor the query, so whoever captures one in
  transit can repeat that method and path with another body until it expires, which TLS and the
  short lifetime bound.

Every refusal of an agent's credential, including one inside the operation, such as a long poll a
revocation ends, tells the agent to call `register`, which reports what the operator still has to
do. A token for another audience is refused with a message naming the general API's. The
registration route verifies the token against the key it names, which may be new.

### Passkeys

`@simplewebauthn/server` runs the ceremonies with user verification required and discoverable
credentials, so sign-in names no one. A new passkey's relying party carries the server's name, and
its user name and display name the server's and the operator's, as `Work · morgan`, the server's
first so that an authenticator shortening a long user name keeps it: a passkey belongs to a host
name, so servers sharing one under different ports tell theirs apart by it.

A ceremony's begin stores nothing: it seals the challenge, the ceremony's kind and a five-minute
expiry with the instance's challenge key, an HMAC key made with the database, into the
`__Host-agention-<port>-challenge` cookie. `<port>`, in this cookie's name and the session's, is the
port of the server's origin, 443 when it names none: a browser keeps one set of cookies for a host
whatever its port, so servers sharing a host under different ports each read only their own.

Finish accepts only a seal that key verifies, of its kind and unexpired, and a successful finish
records the challenge as used until it expires, so no flood can fill anything and no finished
ceremony can be replayed. The answer must come from the exact origin and not from another site's
frame, and a sign-in's user handle must be the one stored with its passkey.

### Several passkeys

The operator holds at most 20 passkeys, which share one WebAuthn user id and each carry a name. A
browser session records the passkey that signed it in, and goes with it when it is deleted.

Adding a passkey on the device in hand is a registration ceremony run by a signed-in browser, whose
options exclude the passkeys already held; a passkey already registered is refused, and so is a
21st, when its ceremony begins and again when it finishes, so ceremonies running side by side cannot
pass the limit. Adding one and removing one need a session opened within the last 10 minutes, and
the last passkey cannot be removed. Another device signs in with a passkey the operator holds,
through the browser's cross-device sign-in, and adds its own there.

### Passkey links

Links come only from `agention passkey-link`, on the server's machine, so holding a passkey never
yields one. A link is valid for 15 minutes, and issuing one revokes every unused link. Finishing it,
in one transaction that also consumes it, creates the operator the first time, and afterwards
replaces their passkeys, which ends every browser session and revokes every API key that has not
already ended, waking any wait they hold. A replacement keeps the WebAuthn user id, so an
authenticator overwrites the old passkey instead of keeping it.

### API keys

The operator creates a key in Settings, with a name, one or more of the scopes a key may hold
([General operations](#general-operations)) and an expiry: 7, 30, 60 or 90 days, a time after now
and at most 365 days away, or none. Its secret, `agention_` and 256 random bits in unpadded
base64url, so people and secret scanners recognize one, is answered once, as the key is created.

- **Recent sign-in.** Creating and revoking a key need a session opened within the last 10 minutes,
  as passkey changes do; listing them does not, and the list says whether the sign-in is recent, as
  the passkey list does.
- **Limit.** The operator holds at most 20 keys that are neither revoked nor expired, counted in the
  creating transaction.
- **The list** holds every key, newest first, with its scopes, its status and its times, a revoked
  or expired one included until it is deleted, as below.
- **On the general API,** the key must exist, unrevoked and unexpired, so a revoked key is refused
  from its next request, a wait it holds ends at once, and a file it is uploading or reading stops
  within a chunk ([Uploads](#uploads), [Reading a file](#reading-a-file)).
- **Refusals.** Every refusal of a key is the same `unauthenticated`, telling the client to check
  the key or create a new one in Settings, so it never says whether a key existed.
- **Use.** A key's use is recorded at most hourly, and its first use in the audit log too, in the
  same transaction.
- **Reach.** A key acts as the operator over every session, within its scopes and what the
  authorization policy lets a key call ([Authorization](#authorization)): never a session's own
  status, thread list or wait, which refuse it ([Refusing a call](#refusing-a-call)). The policy
  keeps some of the operator's operations to a passkey's sign-in
  ([General operations](#general-operations)), so no key reaches them.

### Browser sessions, stored secrets and cleanup

A finished sign-in or link opens a session in the `__Host-agention-<port>-session` cookie (`Secure`,
`HttpOnly`, `SameSite=Strict`), closing the one the browser held before. The session ends after
seven days without use or thirty days after it opened. Every web mutation also needs the session's
CSRF token in `X-CSRF-Token` and an `Origin` equal to the origin.

Each browser session also has an id of its own, 128 random bits in hexadecimal, which is not a
secret and names it in the audit log, where its cookie and the cookie's hash must not appear.

Browser sessions, links and API keys are 256 random bits, stored only as their SHA-256. Expired
sessions, links and used challenges are deleted whenever their table is next written, and so are
registrations that expired while pending, and revoked and expired API keys are deleted when a key is
next created or revoked, so no timer runs.

## An external issuer

An issuer of agent credentials other than Agention's own registrations, such as an organization's
identity provider, would change Agention in these places:

- **The credential.** `Credential` in `apps/server/src/identity.ts` is a closed union of a
  registration, a browser session and an API key; an issuer's credential would be a fourth kind, and
  every check that branches on the kind, such as `checkCredential`, would take it.
- **The status call.** A session's status update accepts only a registration's credential, and so do
  a write's report and the inference from a write (`updateSession` and `statusOnWrite` in
  `apps/server/src/store/sessions.ts`).
- **The session log.** Each entry in `session_updates` names the registration that wrote it, in a
  column that is never null.
- **The signals.** Whether a session holds a working credential (`credential_active`, in the thread
  list and the registrations' queries) and its last-seen stamp (`markSeen`, which the general API
  calls for a signed request) are both keyed on registrations.

Everything else keys on agents and sessions themselves, not on the credential that let them in.

## Voice

`apps/server/src/store/voice-settings.ts` reads and writes the voice settings, and
`apps/server/src/transcription/` reaches the provider.

### Voice settings in effect

The environment may supply the base URL, the model and the key (`AGENTION_TRANSCRIPTION_URL`,
`_MODEL` and `_KEY`), which `agention serve` reads once at start, each under the bounds and base URL
rule a save is held to, refusing to start, naming the variable but never its value, on one that
breaks them or on a key without a base URL.

- **What is in effect** is the environment's base URL and model, else the row's, and voice is on
  while both exist.
- **The key in effect** is the environment's, else the row's only while the base URL in effect is
  the row's.
- **A save,** which needs a recent sign-in, refuses a field the environment supplies, writes the
  base URL and model then in effect, and keeps the stored key only when none is given and the base
  URL written is the stored one, so a changed address, from the request or the environment, never
  receives a saved key. A hosted preset's base URL needs a key in effect.
- **A removed key.** Every save and clear is an erasing transaction, so a key that turning voice off
  or a save clears or replaces is gone from the database's files
  ([Erasing secrets](#erasing-secrets)). Saves are rare, so a save erases whether or not its key
  changes.
- **Answers.** No answer carries more of a key than its last four characters: `GET /settings` says
  whether a saved one is set, saved for another address, or missing, gives the key in effect's last
  four as `key_ending`, none of a key shorter than 16, and says which fields the environment
  supplies.
- **A row the rules refuse.** The row is checked against the rules a save is held to on every read,
  each transcription's included; one they refuse, as a later release's stricter rule can, is
  reported as invalid and never used, and a clear or a save replaces it.

### The base URL rule

The base URL rule has two halves. `normalizeBaseUrl`, in `packages/api`, reads a URL into its stored
form, which the web UI and the server both use. `checkBaseUrl`
(`apps/server/src/transcription/base-url.ts`) judges the host that form holds: link-local addresses,
the cloud metadata addresses outside them, the unspecified address and multicast are never reached,
and plain http only `localhost` and the operator's own network. An address in the NAT64 well-known
prefix is refused as the IPv4 address it embeds would be, and is never the operator's own network;
one in the local-use prefix is refused outright. The file's comments name the ranges and give the
reasons. A host name other than `localhost` is not resolved; over https, the provider's certificate
binds it.

### The transcription provider

`TranscriptionProvider` is the one interface a transcription goes through, and `openAiCompatible`
its one implementation: `POST {base URL}/audio/transcriptions`, `multipart/form-data` with the
recording under a file name for its type, the model, `response_format=json` and the prompt, and a
bearer key when one is set. It follows no redirect, never retries, and reads at most 1 MiB of the
answer, whose `text` must be a string. It gives up after 60 seconds, and the browser abandoning its
request aborts it, through the request's signal, which `@hono/node-server` aborts when the client
disconnects.

A failure, `fetch`'s own included, becomes a `ProviderFailure` of one kind:

- unreachable;
- redirected (a 3xx answer, which is never followed);
- timed out;
- cancelled;
- the key refused (401 or 403);
- rate limited (429);
- the request refused (400 or 404);
- another status;
- an answer that is not a transcript.

`transcribe` (`POST /transcriptions`) answers it as `provider_failed`, status 502, with a message
naming the kind and never the provider's body, and logs only the kind and status. An upload the
browser abandons before it arrives whole is logged as cancelled too.

A transcript that is the prompt sent, ignoring case, punctuation and the spacing between words, is
answered as empty, since Whisper sometimes answers silence with its prompt.

## Notifications

<!-- cspell:ignore VAPID aes128gcm -->

The server notifies the operator's devices through Web Push to the web UI
([ADR 0008](adrs/0008-web-push-to-the-operator.md)): when an agent's message leaves a thread that a
saved view which notifies keeps, it encrypts the thread's title and why it needs the operator to
every device that turned notifications on, once while the thread needs them. When it stops needing
them, the server closes the notification on every device that can close it
([ADR 0016](adrs/0016-closing-notifications-on-every-device.md);
[Closing notifications](#closing-notifications)). At the wake time of a snooze the operator set, the
wake pass runs the same check, so a thread a notifying view keeps then notifies again
([ADR 0020](adrs/0020-snoozing-a-thread.md)).

### Rules

A rule is a saved view whose `notifies` is on (`apps/server/src/store/notifications.ts`). It follows
the view: a rename keeps it, a replaced list is what the next check matches, and removing the view
ends it. The migration that added notifying added one starting view, Blocking asks, notifying, with
the impact filter alone, numbered past a name already taken and skipped beside 200 views.

- **Refused filters.** `refusedFiltersOn` in `packages/api/src/notifications.ts` names the filters a
  notifying view cannot have on: search, overdue, the agent's reading, and snoozed, which could
  never keep a thread as it notifies, since a thread notifies only once its snooze has ended.
  Turning notifying on refuses a view with one on, naming it, and `replaceSavedView` turns
  `notifies` off in its own update when the new list has one on, so no notifying view ever has one.
  A migration that rewrites stored views does the same for a view its rewrite gives one.
- **Who sets them.** Only `notifyView` (`POST /notifications/views`) and `stopNotifying`, which the
  policy keeps to a passkey's sign-in; no saved views operation answers `notifies`, so no key learns
  which views notify, but for a key holding `audit:read`, which reads each turn in the audit log
  ([Reading the log](#reading-the-log)). A key holding `saved-views:write` changes what notifies
  only by replacing or removing a view, the second write across resources of
  [General operations](#general-operations).

### The check

`agention serve` gives the store an `afterAgentMessage` hook, which thread start and message append
call after their transaction commits, only for an agent's write and never for a replay; elsewhere it
does nothing, so the store does no network work. The check (`checkThread`) judges the thread at its
latest message, in one transaction: its own after an agent's message (`checkNotification`), or the
wake pass's, as a snooze still in effect ends ([Marks](#marks)). While no device is on it sends
nothing and marks no thread, so a device turned on later is not denied a thread already marked; a
mark left from before the last device went is still cleared by the rules below, with no close to
send. Otherwise:

- **A notified mark the operator has read or archived past** is spent: it closes, and the thread is
  judged afresh by the rules below. A wake can notify of a message the operator had already read,
  and opening the thread then reads nothing new, so no read clears that mark; the agent's next
  message finds it spent and notifies.
- **A thread the operator has snoozed** closes its notification, when its mark is set, and never
  notifies, whatever the views' filters: a message ends a snooze before its check runs, so only the
  operator snoozing between a message and its check meets this.
- **A settling latest message** closes the thread's notification, when its mark is set, and never
  notifies, whatever the views' filters.
- **Any other** is matched against each notifying view's filters, through the list's own count
  scoped to the thread (`threadKept` in `apps/server/src/store/thread-filters.ts`), so a rule never
  means what its view would not show, and its order and grouping play no part. With the mark set, a
  thread no view keeps any more closes its notification, so its next match notifies again, and one a
  view still keeps changes nothing. With the mark clear, a match sets the operator's `notified_seq`
  to the latest message, carrying the thread's `wakes`, and returns the payload and the devices. A
  wake's latest message can be the operator's own, when they wrote and then snoozed; their read mark
  plays no part, as for an agent's message.

Closing clears the mark and hands it on after the commit, as every write that clears it does
([Closing notifications](#closing-notifications)). The check never fails the write it follows,
logging an error instead.

The payload is the thread's number and the message that notified, the thread's wake count (`wake`),
its title, why it needs the operator: `blocking`, `urgent`, `open`, or `message`, from its open
asks, and the thread's agent, session and number within the session, for older service workers.
Never a message's text.

### Push keys and the sender

`push/vapid.ts` makes the server's P-256 key at the first start that finds none, keeps it in the
instance row, where a trigger stops it changing, and derives its public half, which browsers
subscribe with. It signs each push service's token (RFC 8292) with `jose`, whose subject is the
project's URL, reusing it for 11 of its 12 hours. `push/encryption.ts` encrypts with `aes128gcm`
(RFC 8291) on `node:crypto`, padding every record to 1088 octets, so every body is 1190 bytes; its
test matches RFC 8291's worked example byte for byte, and an independent implementation, `http_ece`,
decrypts what it makes.

`push/sender.ts` sends a notification to every device, and a close to every device that can close,
in parallel, after checking the endpoint again (`push/endpoint.ts`: HTTPS, the default port, no user
information, a known push service's host at a dot boundary), with `TTL` the push lifetime, one day
(`packages/api/src/push-lifetime.ts`), `Urgency: high`, no `Topic`, no redirect followed, and a
10-second timeout, the same for both, so nothing in a push's headers, size, or content tells a close
from a notification; only which devices receive it differs. A 5xx, a 429, a timeout, or a failed
request is tried again 10 and then 45 seconds later. Before each try it checks, in one read with no
wait before the request, that the device's row still has the keys it found and, for a notification,
that the thread's mark still names the pair, the wake count and the message, so a device removed or
re-keyed meanwhile, or a thread read or notified anew, a wake's notification of the same message
included, gets nothing; for a close, that the device can still close and no newer notification moved
the mark past the close's pair, since that notification replaces the closed one on the device; a
mark naming no message, as a wake that notified nothing leaves, is no newer notification. A 200,
201, or 202 records when the device last received a send; a 404 or 410 removes the device. When no
device accepted a notification, the mark is cleared while it still names the pair, so the next agent
message tries again, and closes it as any clearing does: no device shows this one, but its close
covers an older notification of the thread whose own close this one cancelled. On shutdown, the mark
of a notification no device has accepted yet is cleared; one a device accepted keeps it. The wake
pass hands a notification it decided on to `afterWake`, which sends it the same way. Log lines name
a device by its id and its push service's host, never its endpoint's path, keys or token.

### Devices

`push_subscriptions` holds each device's endpoint (unique, in the canonical form of the WHATWG URL
parser, so one subscription is never stored twice under two spellings), its `p256dh` and `auth`
keys, the passkey that signed it in (cascading), the id of the browser session that registered or
last refreshed it, with no foreign key so the session's expiry leaves it, a label from the browser
and platform, whether its service worker can close a notification (`can_close`), when it was turned
on, and when a push service last accepted a send. At most 10.

The web UI states `can_close` each time it turns the device on or refreshes it: it asks the
registration's active worker, the one pushes reach, over a `MessageChannel`, and states true only
when the worker answers, within 3 seconds as it turns the device on, just after the worker became
active, and within 10 as it refreshes, since the browser may first have to start a worker gone idle,
which on a slow phone takes seconds (`apps/web/src/push/subscription.ts`). A worker from before
closing has no listener and never answers, and would show a close as a generic notification, so such
a device is never sent one; a page from before closing sends no field, which the server takes as
false. A new worker waits until every window of the web UI closes, so a device closes from the first
start or refresh after that.

- **On** (`POST /notifications/devices`) needs a recent sign-in, refuses an endpoint the server will
  not send to and keys that do not decode to a P-256 point and 16 octets, updates an endpoint it
  already holds as Refresh does, and otherwise takes the place of this browser session's device.
  Both update a changed `can_close`, which counts as a change for the audit log.
- **Refresh** (`POST /notifications/devices/refresh`), which the web UI sends as it starts and after
  an in-app sign-in, updates only an endpoint the server holds, moving it to this browser session;
  any other is `not_found`, and the web UI shows the device as stopped.
- **Off** (`POST /notifications/devices/off`), on the web mount, removes the device this browser
  session holds, with no recent sign-in, since it is turning this device off, and is `not_found`
  when it holds none.
- **Remove** (`removeDevice`, `POST /notifications/devices/:id/remove`) removes any device by its
  id, this browser's included, and needs a recent sign-in, which the policy decides before reading
  the id.
- Signing out removes the device its session holds; a new sign-in on the same browser does not, and
  its next refresh moves it. Removing a passkey removes its devices by the cascade.

### The service worker

The web UI's service worker (`apps/web/src/service-worker/service-worker.ts`), built in a pass of
its own to `/service-worker.js` and registered at every start, is push-only: no `fetch` handler and
no cache, and what it keeps is the closes it handled and the notifications it showed
([Closing notifications](#closing-notifications)). Its script keeps one name in every release, since
a browser keeps one registration per script address, and browsers fetch it whole as the web UI
starts, to look for a new release, so it loads no schema library and stays a few kilobytes: it
checks a push's payload, and the thread's identifiers in it, by hand. It shows each push with the
thread's number and title, as in "#123 Release checklist", why in words ("Blocking ask", "Urgent
ask", "Open ask", "New message"), and a tag of the thread, so a later one replaces it, keeping in
its data the thread's number, the message that notified (`seq`) and the thread's wake count
(`wake`), and when it showed it (`shown_at`); a close push it reads closes rather than shows, and
anything else it cannot read shows a generic notification. It answers the page's question whether it
closes notifications (`can-close`) with the question itself, on the port it came with. A click
focuses a window on a route of the web UI, the focused one first, and posts it the thread to open,
which `apps/web/src/push/open-thread.ts` navigates to; with none, it opens a window at the thread's
route. The route is built from the thread's number with the router's own `threadHref`, and windows
are judged by its `matchRoute` (`apps/web/src/routes.ts`), so another page of the origin, such as
the API's documentation, is never chosen. A payload naming the thread by its session and its number
within it alone, as a server before threads were numbered across the system sent, and a notification
an older worker showed, whose data names it so, still show and open: the worker opens the old route,
and posts the old message shape (`sessionOpenThreadMessage`), which the page accepts as well and
opens at the old route; the web UI resolves that route through the web mount's lookup
(`GET /s/:agent/:session/threads/:number/id`) and replaces the address with the thread's own, all in
`apps/web/src/old-format/`. Older workers live on beside a new page until every window closes, since
the web UI never calls `skipWaiting`, so the payload keeps the per-session fields they read until
the first release more than 30 days after the one that numbered threads across the system. The web
UI keeps whether the operator turned this device on in the browser's storage, and refreshes only
while it is set.

### Closing notifications

A notification closes on every device that can close it once its thread stops needing the operator
([ADR 0016](adrs/0016-closing-notifications-on-every-device.md)), and, while the web UI is open on a
device, on that device by the page's own clearing below.

**On every device, by a close push.** The operator's notified mark on a thread leaves when the
operator reads or archives the thread through the message that notified, by any means, the bulk
operations, the thread actions, the operator's own message as far as it reads, and an API key's
write included; when an agent's message leaves it kept by no notifying view; and when an agent's
message settles it ([The check](#the-check)); when the operator snoozes the thread, or the check
finds it snoozed; and when the sender clears the mark of a notification no device accepted. Every
clearing goes through one function (`closeNotified` in `apps/server/src/store/notified.ts`), inside
the write's transaction, which clears the mark while it names the pair, the wake count and the
message, and hands it to the store's `afterNotifiedCleared` with the database's `afterCommit`, so a
write that rolls back sends nothing; a read or archive finds the mark its raise reaches first
(`clearsNotified`), and the raise itself leaves the mark alone. `agention serve` sets that hook to
the sender, which sends a close, `{ "type": "close", "thread_id": ..., "seq": ..., "wake": ... }`,
the pair of the notification it closes, to every device whose worker can close
([Devices](#devices)), padded and with headers as a notification's
([Push keys and the sender](#push-keys-and-the-sender)). No other path sends a close.

The worker (`apps/web/src/service-worker/closes.ts`) identifies every push and notification by the
pair (`wake`, `seq`), compared wake count first, a push or notification naming no `wake` read as 0,
as a server and a worker from before snooze send and keep, so a wake's notification of a message
shows past the close of the same message. It closes the thread's notifications, by its tag, whose
pair is at or below the close's, or which name no message, as a worker before closing showed them,
and shows nothing more, even where none remains: the browser's allowance for pushes that leave
nothing showing covers it, and past it the browser shows its own quiet notice. Push services keep no
order, so a close can arrive before its notification, and an older notification after a newer one,
which would replace the newer under the thread's tag and leave it to the older one's close. The
worker therefore keeps, in an IndexedDB database of its own (`agention-service-worker`, stores
`closes` and `shown`, `push-record.ts`), for each thread the highest pair a close named and the
highest it showed, each replaced only by an equal or higher pair, so a snooze's close arriving after
the wake's notification it preceded leaves that notification showing and its pair kept, a row from
before snooze, which keeps no `wake`, read at 0, each with when that highest one arrived, and never
shows a notification at or below either, nor, once either is kept, one naming no message, which a
server from before closing sent and is older. It handles one push at a time, each once the one
before it finished, and a close writes its record before it looks for notifications while a
notification looks at the record again once it shows, so whichever of a notification and its close
finishes second finds the other, even when an old worker and a new one handle pushes at once during
an update. A lower close leaves a thread's record, its time included, so a record older than the
push lifetime covers nothing that can still arrive, and is removed as the worker handles any push;
that lifetime also bounds a server restored from a backup, whose thread ids and messages roll back,
to hiding a new notification of a reused thread id for at most a day. A failed record still closes
what shows, and shows a notification as without it. A notification naming its thread by its session
and its number within it alone, which an older worker showed, has no thread number for a close to
match, and stays until opened or dismissed.

**On this device, while the web UI is open.** The web UI closes its own device's notifications while
it is open (`apps/web/src/push/clearing.ts`): those of a thread with nothing unread for the
operator, which covers reading and archiving, those of a Settled thread, the settling's own
included, even while the thread stays unread in the list, and those of a thread the operator has
snoozed, which a device whose worker cannot close otherwise keeps. A wake's notification never
closes for its snooze: a state asked for before the wake was asked before it showed, and one asked
for after carries no snooze. While signed in, the page lists the notifications shown, reads each
one's thread number from its data, and asks each thread's state once (`GET /t/:id?limit=1`), closing
those no longer needed; a failed request leaves its notification showing. It looks as the page
starts, on the views' refresh interval while the page is visible, when the window regains focus or
the page becomes visible, and after each change the page makes lands; a trigger during a look runs
one more look after it, never two at once. It asks nothing while none is shown. The worker keeps
when it showed each notification in its data (`shown_at`), and the page closes only one shown before
it asked for the state it judges by, so a push that arrives meanwhile stays until the next look, and
the page lists them again before closing, since a browser may close by tag and a notification listed
before the requests may since have been replaced under it. A notification an older worker showed
keeps no time, so nothing says it was shown before the state the page asked for: the page leaves it,
asking nothing for it, and it stays until opened, dismissed, or replaced by one from the current
worker. After an upgrade the older worker serves until every window of the web UI closes. Whether a
thread still matches a notifying view is not judged here, since the page has only the thread's
summary; the server's close covers a thread that falls out of the notifying views.

## Rate budgets

Token buckets in `apps/server/src/http/rates.ts` keep one kind of traffic from starving another, and
none is keyed on the source address.

- **A key's own budget.** A request signed by a key the server has a registration for spends that
  key's own budget, whether it is a pending agent checking its registration or an approved agent's
  session call, and a request carrying a live API key spends that key's own (`apiKey`). A key's
  bucket that has refilled is dropped when another key's is added, so the server holds buckets only
  for keys that spent recently, however many it has ever seen.
- **One budget per class.** Everything else spends one budget per class: registrations of new keys,
  failed agent authentication, failed API key authentication, a bearer of neither a key's nor a
  signed request's form on the general API included (`failedKeyAuth`), failed passkey sign-ins and
  failed passkey links. Every class but new registrations is charged only for a request that failed,
  after it was checked, so draining one never refuses a valid key, passkey or link, and beginning a
  ceremony costs nothing unless its passkey link is refused.

A call refused for the API version it states, on the general API or at the agent API's place, spends
no shared budget, and an approved key's token spends that key's budget for refused calls, apart from
its own ([Presence, quiet and stranded](#presence-quiet-and-stranded)).

An exhausted budget answers `rate_limited`, with a `Retry-After` header, as does a wait across
sessions, or a key's for deliveries, past its credential's limit ([Waits](#waits)). The
[operator guide](operator-guide.md#rate-budgets) lists the rates.

## Audit log

Every sign-in and credential change, and every write but a few, records an event, an OCSF 1.9.0 JSON
object, in `audit_events` ([Audit tables](#audit-tables)), which is both the log's system of record
and every sink's outbox. The operator guide's "What it records" says which writes are recorded and
which are not, and SECURITY.md "Audit log" what never is.

### Recording

- **An identity carries its request.** `Identity` (`apps/server/src/identity.ts`) carries the
  request it arrived as, `RequestOrigin`, which `requestOrigin` (`http/origin.ts`) reads where each
  mount authenticates: the client's address (`http/client-address.ts`,
  [ADR 0030](adrs/0030-trust-a-client-address-from-named-proxies.md)), the user agent cut to 256
  code units, the method, the routed path, the matched route's pattern, the mount, the server's
  origin, which a sign-in's event names as its service with the server's stored name, and, on the
  general API, the version the request states, which decides what the store's answers leave out
  ([Versions of the APIs](#versions-of-the-apis)). A browser session's credential carries its id and
  passkey beside its hash, which only the store's lookups use. The writes with no identity yet, a
  sign-in, a link and an agent's registration, take an origin of their own.
- **In the change's transaction.** Every store function whose write is recorded calls `recordAudit`
  (`audit/record.ts`) inside its transaction, after its change, with the action and its typed input,
  so neither the change nor its event exists without the other, and a failed insert fails the write.
  It reads the actor's names, the instance's id and name, and the next sequence, builds the event
  (`audit/events.ts`), inserts it, and wakes the dispatcher with `queueMicrotask`, which runs once
  the synchronous transaction has committed or rolled back.
- **Typed inputs only.** The action table (`audit/actions.ts`) holds one entry per action: its
  class, its activity, and its `build`, whose parameter types the action's input: ids, numbers,
  flags, and the names the operator and agents chose and the devices' labels, read from rows the
  store holds. No input has a field for a request body, message or answer text, a title, a file
  name, a saved view's list, or a secret. The builder (`audit/events.ts`) adds what every event
  shares, and writes each event as one line, escaping the characters some readers take for a line's
  end.
- **Failures in a transaction of their own.** A failed sign-in or link, and a refusal of an API key
  the server found, are recorded by `recordFailure` once the refusal has spent its rate budget:
  `spendOnFailure` passes it to a recorder once its token is spent, and `addOperations` catches the
  refusals of a known key after authentication, a scope refused at the mount or in the store
  (`authorizeScope`), the authorization policy refusing the call at the mount (`admitCall`), or a
  key revoked or expired since it authenticated, as `ApiError`s that name the key and why beside
  their code, which no answer shows. A key refused partway through a download, once its answer has
  started, is recorded through the operation's `refused`, with no `http_response`, since its client
  was answered 200 or 206 and then cut off. The first failure of a kind in a UTC minute, its kind
  being its action, credential, code, and the status its caller was answered with, inserts an event
  with a count of 1, open until the minute ends; a later one raises that event's count and moves its
  `end_time` on, unless delivery has taken that event, which starts a new one. A failure that cannot
  be recorded is logged at most once a minute, and the answer is unchanged.
- **Every write is covered.** `audit/coverage.test.ts` drives every `POST` declaration of the
  general API, by the browser session, an API key and a registration wherever the policy lets each
  call it, and every `POST` route of the web mount's own, fails on one without a driver, and finds
  exactly the events each driver lists, each an action of the audit log and valid against the pinned
  OCSF class schemas in `audit/fixtures/`, or none, as for the read marks, transcribing, and the
  drafts.

### Delivery

The dispatcher (`audit/dispatcher.ts`) runs in `agention serve` only, one loop per configured sink.
A sink is the small `Sink` interface: it delivers a batch, in sequence order, answering a `Delivery`
(`audit/delivery.ts`): `accepted`, with how many of the batch's first events the destination took
and how many of those it rejected as invalid; `retry`, a failure that may pass; or `paused`, a
destination that refused the delivery for good, with its HTTP status and, when the refused request
held a single event and the refusal can be about it (`aboutTheEvents` in `packages/api`), that
event's sequence. A delivery that throws is a retry.

- **From its cursor.** Each sink's batch is the events after its cursor (`audit/cursors.ts`), at
  most 100 or 1 MiB, stopping before the first coalesced failure still open; the loop wakes when
  that minute ends. The transaction that reads a batch closes each coalesced failure in it, so a
  count is final when it leaves, even once a clock stepped back. A delivered batch moves the cursor
  in a short transaction of its own, so a restart resumes where the sink stopped, and a sink
  receives every event at least once, in order. A sink new to the database starts from the oldest
  retained event; `agention serve` gives each configured sink its cursor before the first prune. A
  cursor removed while the server runs, by `agention audit forget-sink`, stops its sink, saying so
  on stderr, until the next start gives it a new one.
- **Waking.** A transaction that recorded events wakes every loop; a loop with nothing to deliver
  also reads again every 30 seconds, which is how it finds what the command line records.
- **Accepted.** The cursor moves to the last event the destination took, and the next batch starts
  after it, so a sink that took fewer than it was given sends the rest next. Events a destination
  rejected as invalid, in an OTLP partial success, are final: the cursor passes them, and stderr
  says how many.
- **Retrying.** A failed delivery, of the sink or of reading the database, is tried again after a
  backoff that doubles from 1 second to 5 minutes with each failure in a row, jittered down by up to
  half so several servers failing together do not try again together, or after the time the
  destination asked for with `Retry-After`, if that is longer, up to 5 minutes (`retryDelay`). The
  dispatcher keeps each sink's state in memory, and says on stderr, naming the sink by its kind,
  when it starts failing, at the first failure after each 15 minutes while it goes on failing, with
  how far behind it is and its oldest undelivered event, and when it recovers. Every failure is also
  noted in `audit_sinks`, which `listAuditSinks` answers ([Reading the log](#reading-the-log)), so
  Settings and stderr agree: since when the sink's deliveries have been failing, which a failure
  before a restart keeps until the sink next delivers, and the failure's class, its error code, if
  it had one, and the HTTP status, if the destination answered one. The "still failing" line says
  since when from that stored time. The statement that moves the cursor notes when it delivered and
  clears the failure. A delivery still under way after 60 seconds is named on stderr as stalled,
  every 15 minutes while it stays so, without being ended, and again once it completes. Nothing
  waits for a sink: a write only inserts its row.
- **Paused.** A destination that refused a delivery for good ends its sink's loop until the next
  start ([ADR 0021](adrs/0021-audit-otlp-sink-pauses-on-a-refusal.md)): the sink sends nothing more,
  and keeps its cursor and every event after it, which retention keeps too. `audit_sinks` notes the
  refusal as the sink's failure, of class `refused` with the status, dating `failing_since` from the
  refusal itself, so Settings and stderr say since when the sink is paused, and stderr says the sink
  is paused, what to correct (`refusedSinkFix` in `packages/api`, which Settings shows too), and how
  far behind it is, then again every 15 minutes, with its growing backlog. The next start sends the
  batch again, once, and its result overwrites the refusal: a delivery clears it, and a refusal
  pauses the sink again: one delivery per start, never a loop.
- **Skipping a refused event.** When the sink's pause names the event it refused, which the OTLP
  sink's halving reaches however many events are behind it, the dispatcher notes its sequence as
  `refused_seq`, and stderr names it and `agention audit skip-event`. The command (`skipEvent` in
  `audit/cursors.ts`) moves the cursor onto that event in one transaction with the event that
  records the skip, and leaves the refusal in place until the next start, which resumes the sink
  from the event after.
- **A cursor no sink is configured for** stays, so retention waits for it, and is named on stderr at
  start and every 15 minutes. `agention audit forget-sink` removes it, in one transaction with the
  event that records it.

The three sinks (`audit/sinks/`):

- **stdout** writes each event's JSON as a line to standard output, which `agention serve` writes
  nothing else to, and delivers a batch once the write has drained to the stream.
- **file** appends the lines to `audit.jsonl` in `--audit-dir` and `fsync`s it before delivering,
  and `fsync`s the directory whenever a file in it is made or renamed. At the first write of a later
  UTC day it renames the file for the day it held, `audit-YYYY-MM-DD.jsonl`, or with `.1`, `.2` and
  so on when that name is taken, starts a new one, and removes the renamed files beyond
  `--audit-keep-days`, as it does as it opens, keeping every one by default or for 0
  ([Retention](#retention)). Every line is whole: a file left ending partway through a line is ended
  before the next write, and a write that fails is cut back off. A file moved or removed from under
  it, as by logrotate, is let go, and the next write starts a new one. Closing waits for the write
  under way. The directory and files follow the private-file rule, or its variant shared with
  `--audit-group`'s group, which `agention serve` resolves at start through `getent`, run without a
  shell and given 10 seconds, refusing a group its user is not in. `agention serve` opens the sinks
  before the database, so a directory the rule refuses stops it before anything else.
- **otlp** POSTs each batch as OTLP/HTTP JSON to `--audit-otlp`'s URL, the full logs URL, under the
  base URL rule of the transcription provider (`transcription/base-url.ts`), on any port but the
  Fetch standard's bad ports, which fetch never reaches, with the headers
  `AGENTION_AUDIT_OTLP_HEADERS` gives in `OTEL_EXPORTER_OTLP_HEADERS`' format, read at start
  (`audit/serve-options.ts`) and kept in memory only. The request (`audit/sinks/otlp-records.ts`)
  holds one resource, `service.name` `agention` and `service.version`, and one log record per event:
  its time, severity 9 (`INFO`) or 13 (`WARN`) for a failure, `eventName` `ocsf.` and its class in
  snake case, such as `ocsf.api_activity`, the OCSF event as a map `body`, and `ocsf.class_uid`,
  `ocsf.activity_id` and `agention.audit.sequence` as attributes; 64-bit integers are decimal
  strings, as OTLP's JSON writes them. `sortAnswer`, a pure function of the answer, sorts it: a 2xx
  is accepted, and its partial success's `rejectedLogRecords` counted; a 408, 429, 502, 503, or 504,
  a timeout of 10 seconds, a network error, or a status outside 100 to 999, which no HTTP server
  sends, is a retry, with `Retry-After` read on a status; a 413 halves a request of several events,
  sent again at once, and the sink keeps sending at most that many for the rest of its run; a 400 or
  422, a refusal that can be about the events' content, narrows a request of several events: it
  halves it, sent again at once, and sends at most that many only until it has delivered every event
  the refused request held, then full batches again, so a stray refusal shrinks no later batch and
  an event refused for good is isolated; and every other status, a 3xx, a 401, a 404, a 500, and a
  400, 413, or 422 for a single event included, pauses, as OTLP forbids sending it again and the
  sink follows no redirect. A failure's reason is a status or an error's code, never a message, the
  URL, or a header, and closing the sink ends the request under way.

### Retention

Two windows govern what the log keeps: how many days the database keeps events, and how many renamed
daily files the file sink keeps; 0 keeps everything. The database's in effect is
`--audit-retention-days` when given, else the value `audit_settings` saved, else 30;
`auditSettingsInEffect` (`audit/settings.ts`) answers it, and every reader asks it when it acts, the
prune in each batch's transaction and the operations, so a save reaches each without a restart and
none holds a window of its own. The files' keep is `--audit-keep-days` when given, else every file
(`keepInEffect`), fixed at start: no sink proves it holds what older files do, since a sink set up
later starts its cursor at the oldest event the database still keeps, so only the option changes it.
`packages/api`'s `auditRetentionDays` and `auditKeepDays` are the bounds the options and the save
read, and the migration's `CHECK` states.

The sweep removes events older than the retention in effect ([The sweep](#the-sweep)), oldest first,
once every cursor has passed them, in transactions of at most 1,000 deletions, yielding between
them. Each deletion removes the oldest row alone, as the delete trigger checks every row a statement
deletes, and pruning stops at the first row too new to remove, so removal follows the sequence even
where a clock stepped back. A retention of 0 removes nothing. With no cursor, it removes nothing
until the warning below has stood for 5 days, so no event held nowhere else goes without it.

`saveAuditSettings` (`POST /audit/settings`, under `settings:write`, which the policy's
`recentBrowser` entry keeps to a passkey sign-in within the last 10 minutes) saves the database's
window the input gives, left out kept and `null` clearing it, in one transaction. It refuses the
window while the option sets it. It lengthens it freely, 0 counting as the longest, and shortens it
freely while a configured sink has its cursor, so the prune then removes only events every cursor
has passed. Any other shortening needs `confirm_removal`, and without it is refused as
`invalid_input` on that field, the error's `would_remove` counting the events the shorter window
would remove, by the prune's own rule (`removableEvents`), so Settings can name the number as it
asks; with no cursor, a confirmed shortening still removes nothing until the warning below has stood
5 days under it. A save that changes what is saved records `setAuditSettings` with the value before
and after. A window saved shorter outlives the sink it was saved under: once that sink's cursor is
forgotten, events recorded later go once they pass it, delivered nowhere, which the warning below
names.

The warning stands while the prune is within 5 days of removing an event no sink holds: the
retention in effect is not 0, `audit_sinks` holds no cursor at all, since any cursor holds back
every event after it, and the oldest event falls due within 5 days, or already has. Each batch of
the prune, in its transaction, keeps its record (`noteWarning`), before its deletions and again
after any: when it first finds the warning standing under the window in effect, it saves the time
and that window in `audit_settings`, and once the warning stops it clears them; a save that changes
the window in effect, a sink's cursor opened, and a cursor forgotten clear them too, each in its own
transaction (`clearWarningRecord`). So a warning standing again, or under another window, starts
anew, even after the server stops between passes, though a window `serve`'s option changes is
noticed only by the next completed pass. `auditWarning` (`audit/settings.ts`) answers when the
server starts removing events: the later of the oldest event's due time and 5 days after the
warning's record, or after now while there is none for the window in effect, which the operations
read without writing. The prune removes nothing with no cursor until that time has passed, so on an
upgrade to a shorter default, a window shortened by the option, or a shorter one confirmed in
Settings, history past it waits 5 days, warned of from the start. The record is the server's own
housekeeping, recorded in no event, and no browser's dismissal reaches it. The warning covers only
the database's removals: the files keep every file by default, and only an option shortens their
keep.

### Reading the log

Three general operations under `audit:read` (`http/audit-operations.ts`) read the log, and the
policy's `operator` entry admits them: a person through a passkey or an API key, never an agent's
session. Their store reads (`audit/read.ts`, `audit/settings.ts`) confirm the scope inside their
transaction and write nothing, so reading the log is never recorded in it.

- **`listAuditEvents`** (`GET /audit/events`) answers a page, newest first, before `before`, of at
  most `limit`, filtered by one credential, an action and an outcome. The statement is built from
  the filters given, the one that leads choosing its index ([Audit tables](#audit-tables)), named
  with `INDEXED BY`: a credential's, else an action's, else the failures'; successes alone, or no
  filter, walk the primary key. The other filters are tested on the index's rows, so a page's cost
  is bounded by that credential's or action's events, never the whole log. Each event answers its
  columns, whether it is a failure still counting, and its OCSF object parsed. There is no filter by
  time: a reader goes back by paging, each event carrying its time, since an index on time would
  have to map times onto the log's order, which a clock stepped back makes inexact.
- **`listAuditSinks`** (`GET /audit/sinks`) answers each sink this server delivers to, which
  `agention serve` gives the operations as `Services.auditSinks`, and each cursor the database
  keeps, with its state from `audit_sinks`. How far behind a sink is costs nothing to count:
  sequences are taken with none skipped and only events every cursor has passed are removed, so it
  is the latest sequence less the cursor. An answer to a version before 12 leaves out what version
  12 added ([Versions of the APIs](#versions-of-the-apis)).
- **`readAuditSettings`** (`GET /audit/settings`) answers each window in effect with where it comes
  from, `option`, `settings`, or `default`, the oldest event's time, and the warning, its
  `deletes_at`, or null ([Retention](#retention)).

## Serving

### Starting

`agention serve` canonicalizes `--origin`, checks `--name` and reads the voice settings the
environment supplies ([Voice settings in effect](#voice-settings-in-effect)), then reads the
server's name from the database's `instance` row and refuses a `--name` that names another.

Without a stored name it takes `--name`, `Agention` without one, and stores it there once it is
listening, so a start that fails before serving leaves the name unset. Of first starts racing on a
new database, the first to store its name keeps it; a racer with the same name serves too, and one
with another closes its listener and exits refused. After that the name never changes. The name
feeds the index page, the web app manifest, the relying party, new passkeys' user names, and the
audit log's events.

The server listens on `--listen`, an IP address and port. With `--tls-cert` and `--tls-key` it
terminates TLS 1.3 itself; without them it serves plain HTTP, which it refuses on a non-loopback
address unless `--allow-plain-http` is given. Before it listens, it runs the first sweep of uploads
([The sweep](#the-sweep)), once the [audit log's dispatcher](#delivery) has started with the sinks
its options configure, and then the first delivery of test messages due
([Test messages](#test-messages)). A client gets 10 seconds to send its request headers, checked
every second, and an idle keep-alive connection closes after 120 seconds.

### Request deadlines

The listener keeps its own deadlines on request bodies in place of Node's `requestTimeout`, which it
sets to 0 (`apps/server/src/http/deadlines.ts`, whose comments say why, and how a request is
tracked). It checks every request whose body is still arriving once a second.

- **A body that goes quiet.** A request whose body sends nothing for 30 seconds is cut off, an
  upload's included.
- **A body that takes too long.** Every request but an upload is cut off once it is still arriving
  30 seconds after its headers. An upload has no total deadline, so a slow link finishes.
- **Long polls.** A long poll's request is complete once its headers arrive, so no deadline touches
  its wait.

A request cut off before its answer started is answered 408 `invalid_input` with
`Connection: close`, carrying the security headers and the version of the API its path is on,
without which a bridge would take the answer for an older server's
([General API version](#general-api-version)). An upload cut off removes what arrived. A request cut
off after its answer started, or after it finished, has its connection destroyed.

### Stopping

On `SIGINT` or `SIGTERM` the server ends its long polls, answers every request still open with
`Connection: close`, closes idle connections, and exits once the open requests finish. Three seconds
after it starts stopping it closes every connection still open, whatever its state, a TLS handshake
that never finished included. Once the requests are done, push sends under way, the closes of marks
the last requests cleared among them, are aborted, and the mark of each notification they were
sending that no device has accepted yet is cleared, so the thread's next agent message notifies. The
audit log's sinks then have 5 seconds to deliver what is pending; what is still undelivered waits in
the database for the next start. The dispatcher's loops stop, then the delivery of test messages and
the sweep, the database closes, and the sinks close last. A file sink's close waits for its write
under way, so a write a stalled disk holds keeps the process from exiting until the service manager
kills it; the database is closed by then, and since that write's cursor never moved, no event is
lost.

## Agent bridge

`apps/bridge/` is a stdio MCP server on `@modelcontextprotocol/server`, connected straight to the
SDK's stdio transport, so it serves the protocol revisions hosts open with `initialize` and answers
`server/discover` as a method it does not have. Its entry point checks for Node 24 or later before
loading anything else. Without options `agention-mcp` serves; `--version` and `--help` print and
exit. It exits once the host closes its standard input.

Its answer to `initialize` carries instructions that state the usage skill's first rule, to bring
whatever waits on the user to them as an ask and never wait at the terminal for an answer, and tell
the agent to load the skill, so the agent has the rule before the skill loads. Claude Code adds them
to the agent's system prompt. Codex describes the bridge's tools with them and shows only their
first 250 characters until the agent loads the tools, so they stay within that.

[SECURITY.md](../SECURITY.md#the-agent-bridge) states what the bridge holds and sends: its key file,
its tokens and where its requests may go.

`packages/client` makes the bridge's requests: it holds the connections, their time limits, and the
checks on what comes back, and reads and writes the session's key file, while the bridge registers
the session and holds the tools. The client takes the request's credential as one function that
gives the `Authorization` value for a method and URL, which for a session mints a token
(`packages/client/src/session-credential.ts`). A failure of its own is a `ClientError`, which
carries what kind of problem it is, the problem, and the fix, or, for a key file, a `KeyFileError`,
which carries why it cannot be used, and leaves the sentence around them, and any release it names,
to the program.

### Configuration

`AGENTION_URL` is read through `canonicalOrigin`, and `AGENTION_CONNECT`, when set and not empty, as
a host and port: a host name or address, IPv6 in brackets, and a port from 1 to 65535. The bridge
still serves, and every tool answers with what the operator must change, when:

- `AGENTION_URL` is missing or not an HTTPS origin;
- `AGENTION_CONNECT` is not a host and port;
- the home directory is not an absolute path of at most 4,096 bytes;
- `NODE_TLS_REJECT_UNAUTHORIZED` turns certificate checks off.

The session's names come from the first `register` call that gives them, else from `AGENTION_AGENT`
and `AGENTION_SESSION`, a name `register` leaves out falling back to its variable. For a name whose
variable is unset or empty, the bridge reads `AGENTWORKS_AGENT` or `AGENTWORKS_SESSION` instead,
which hosts on Agentworks set; a variable that is set but not a name is an error, never a reason to
read the other. Whichever the bridge uses first fixes the session for the life of the process;
naming another afterwards is `invalid_input`.

### Key file

`packages/client/src/key-file.ts` keeps one key per server, agent and session, selected by the
proposed names, and is the bridge's only state; its comments say how a key is written and replaced
safely between bridges that share it. Every request reads the file, so bridges sharing a session
sign with the key now on disk, and every operation applies the private-file rule. The home directory
must exist: the bridge creates only the directories below it.

Only `register` creates a key, and bridges starting together share the first. Only `register`
replaces one, once the server answers that its registration expired, or that the operator rejected
or revoked it and the agent gives `ask_again`, to say that they told it to. The bridge cannot check
the agent's word, and approving the new request stays the operator's. An expired request may only
have been missed, so asking again needs no word from them. The key is replaced only while the file
still holds the refused one; `register` then reports the registration of whatever key is now on
disk. A registration left behind when another bridge's key is found there was never relayed, and
expires unapproved. Only two replacements interleaving within one round trip can relay a code whose
key was overwritten; if the operator approves it, the session's next `register` shows the key on
disk still pending, and the operator revokes the stray registration.

### Tokens and bodies

`jose` mints a token for each request, signed with the session's key and made for the general API at
the server's origin and for that request alone: its method and its URL without the query, the path
exactly as the bridge sends it ([Agent tokens](#agent-tokens)). `AGENTION_CONNECT` changes where a
connection opens, never the URL, so a token through a tunnel names the origin.

A JSON body is sent whole, as a string, so it declares its length. A file's bytes stream from the
open file with its `Content-Length`, the size the file had when it was opened, so Node never sends
it chunked: a file that grows sends only that much, and one that shrinks while it is read fails the
upload, saying the file changed. A download streams into its file, and an answer that does not state
a length of at most 100 MiB is refused before any of it is written; Node then holds the body to that
length. Non-file answers are capped at 32 MiB (checked both by `Content-Length` when stated and as
bytes arrive) so a misconfigured origin, proxy, or oversized page cannot exhaust bridge memory;
paginated reads (`answerThatFits`) automatically retry with a smaller page size when a multi-item
page exceeds that bound.

### General API version

Every request goes below `/api/` and states the version the bridge speaks in the `Agention-API`
header ([Versions of the APIs](#versions-of-the-apis)). An answer in Agention's JSON that states an
older version, or none, is refused before anything uses it, as a problem only the operator can fix:
they upgrade the server to the bridge's release or pin the plugin to the server's. Every server from
before the general API answers a path under `/api/` that it does not serve with `not_found` and no
`Agention-API`, so the bridge tells such a server by that answer.

Every session calls `register` first, so a bridge meets an older server there. No server from before
the general API serves `/api/registrations` or a session's paths under `/api/`, so the bridge's call
records nothing on it.

A newer server's answers are used: it serves the bridge's version, or refuses it in words of its
own. An answer that is not Agention's JSON, such as a proxy's, keeps its own problem.

When the answer `register` reports states a newer version than the bridge's, whatever the
registration's status, its `message` ends with `bridgeBehind` (`apps/bridge/src/session.ts`).

### Connections

Requests go out through `node:https`, on one keep-alive agent per bridge with the settings of Node's
global agent. The agent opens every connection at the origin's host and port, or at the address in
`AGENTION_CONNECT`, and either way gives TLS the origin's host name as the server name the
certificate is checked against, while each request's `Host` header names the origin too. A
connection that has not opened within 10 seconds, its TLS handshake included, fails as unreachable.
A connection that fails is reported naming `AGENTION_CONNECT` and its address when that is set,
since the tunnel or forward there is the operator's. A request whose call was cancelled before it
started, as when the host closes the bridge's input, is never made.

### Time limits

- **An answer.** A request has 30 seconds to be answered, beyond any wait it asks for.
- **A transfer** has no total deadline: it fails once its bytes, sent or received, stop moving for
  30 seconds, telling the agent the transfer stalled. Once an upload's body is written its answer
  has 30 seconds and the file's size at 64 KiB a second.
- **A whole `message_wait` call,** its credential lookup and every request included, has the same 30
  seconds beyond its `wait_seconds`, so it ends within 55 seconds, under Codex's 60-second tool
  timeout, and answers that the server did not answer in time if it runs out.
- **The host's limit.** A host also limits how long one tool call may take: the Codex plugin sets
  Codex's `tool_timeout_sec` for every tool and the Antigravity plugin Antigravity's
  `timeoutSeconds` ([Generated plugins](#generated-plugins)), and Claude Code's default limit, which
  `MCP_TOOL_TIMEOUT` changes, is long enough, as Grok Build's is.

The answer and transfer limits share one timer per request, which never keeps the process alive, so
a bridge whose host has gone exits even while a call waits.

### Registration and granted names

`register` submits the key to `POST /api/registrations`, which for a key the server knows creates
nothing and reports its state. It answers with that state, keeping its `expires_at` only while the
registration is pending, so an agent never reads it as the credential's; `replaced` when it replaced
the key; and a `message` saying what to do next: the code to relay, to carry on meanwhile with work
that does not need Agention, and the names to pass when the agent calls again. It also answers
`wait_command`, the shell command that waits: while the session is pending, for the operator to
approve it, and once approved, for its messages ([Command line client](#command-line-client)): npx
running `agention-cli` at the bridge's own version, as the session by its proposed names. Once the
server has pruned a key's expired pending registration, the same key is registered afresh and keeps
its code.

The bridge keeps the names the operator granted, with the key they were granted to. A thread tool
that does not know them for the key on disk first makes the request `register` makes, and answers
`unauthenticated` with what the operator still has to do unless the key is approved. Thread requests
go to `/api/s/<agent>/<session>/` under the granted names, and to `/api/t/<id>` for one thread.

### Tools

There are twelve tools, each annotated neither read-only nor destructive and as acting on a closed
world: `register`; the seven thread tools, `thread_create`, `message_send`, `thread_get`,
`thread_list`, `thread_read`, `thread_archive` and `message_wait`; `message_test`, which schedules a
test message to the session itself ([Test messages](#test-messages)); `session_update`, which
reports the session's status; and the two file tools, `file_upload` and `file_get`
([File tools](#file-tools)).

- **Writes.** `thread_create` and `message_send` take a message's detail beside its text, refusing
  detail without text as the server does, its `pull_requests` and `branches`, and its `attachments`,
  each of which may be all a message carries, and the session's `state`, with its `outcome`, and a
  `note`, which report its status with the write, refusing an outcome apart from `stopped` as
  `session_update` does. A session never answers an ask, so `message_send` takes no answers; it
  takes the withdrawals of the session's own open asks, and `settles`, refusing it without text as
  the server does. It takes no `read_through`, since a message sent midway through a task would
  acknowledge the rest of it. `thread_create` takes no `settles`, since a thread's first message
  never settles it.
- **Waiting.** `message_wait` waits for nothing by default and answers at once, which is how an
  agent checks for answers as it works; the waiting itself is for `wait_command`. Without `since`,
  it answers with what the agent has not marked read or archived every time. `register`'s answer,
  once approved, says how answers reach the agent: preferably through `wait_command`, or, where its
  host cannot run that in the background and wake it, or the command fails, by calling
  `message_wait` again and again, telling the operator so and why.
- **Marking unread.** No tool marks a thread unread, which agents have no use for, though the
  general API offers it.
- **Arguments.** The SDK advertises each tool's JSON Schema, generated from the shared schemas, but
  the bridge parses the arguments itself, so input outside a bound is `invalid_input` naming the
  field, as the server would answer it. A tool also refuses a field it does not know, at any depth,
  through `unknownField` in `packages/api`, as `invalid_input` naming it, so a misspelled field
  fails before leaving the bridge (the server enforces the same check across every general API
  version, [ADR 0028](adrs/0028-refuse-unknown-general-api-inputs.md)).
- **Answers.** An answer is the API's JSON as text, followed by the status reminder when one is due,
  and a call the server refuses is an error result holding the API's error JSON. Each is the general
  API's shape as it is: `thread_get` and `thread_read` answer the thread's participants, the
  operator's carrying `snoozed_until` while they have the thread snoozed, which `thread_get`'s
  description says to read as their not answering before then, and each message, a stale refusal's
  missed ones included, carries its `method` and `authority`.
- **The bridge's own problems.** A problem the bridge finds itself, such as its configuration, an
  unreachable server, missing names or a cancelled call, is an error result in plain text, worded
  for the agent: what to do, or, for what only the operator can fix, to tell them at the terminal
  what to change and whether the session must restart. `apps/bridge/src/errors.ts` words those, the
  client's included.
- **Errors of a wait.** `message_wait` gives every error but `invalid_input` no sooner than its
  `wait_seconds` would have ended, counted from the call's start, so an agent that waits again at
  once does not call a server it cannot use in a tight loop.

### Status reminder

The bridge keeps, within its process, when it last sent a status update the server logged, and
reminds an agent that has gone too long without one. `apps/bridge/src/status-reminder.ts` keeps the
count, and its comments say what each call records; `tools.ts` adds the reminder to an answer and
sends the calls that carry a status one at a time.

- **When it reminds.** While the status the bridge last knew is `working`, or it knows none, and its
  last logged update is more than 20 minutes ago, the next successful answer of any tool but
  `register` and `session_update` ends with one more text block after the API's JSON, saying how
  many minutes this bridge has gone without sending a status update and to report what the agent is
  doing with `session_update` and a note. Another comes each further 20 minutes until the bridge
  sends an update the server logs.
- **When it does not.** An idle or stopped status gets none, and no reminder comes on an error
  result.
- **What it shares with the server.** The count restarts on an update the server logs
  ([Session status](#session-status)): one with a note, one whose status differs from the last the
  bridge knew, or its first. A write's answer carries no status, so for a write the bridge applies
  the server's rule to the status it last knew, and the two must agree: a write that reports neither
  a state nor a note restarts the count only when it ends an idle status.
- **Its limits.** The bridge knows only its own updates, since the general API gives a session no
  reading of its status: a bridge started anew counts from its own first answer, one sharing a
  session with another bridge does not see that bridge's updates, and a key revoked and approved
  again keeps the count it had.

### Wait reminder

An answer that leaves the agent something to wait for ends with one more text block, before a status
reminder: `register`'s `wait_command`, that answers reach the agent only while it waits, to
acknowledge with the command what is already handled, and to call `message_wait` where the command
cannot run (`apps/bridge/src/wait-reminder.ts`). It follows a write that carries asks, a status
reported as idle, beside a write or alone, and a `message_wait` that ends with nothing, never twice
in an answer. A write that itself reports `stopped` carries none, nor does an empty `message_wait`
once the session last reported it, and in a row of empty `message_wait`s only the first does. The
bridge cannot see whether the command runs, so it also reminds an agent that has it running.

### File tools

The file tools are in `apps/bridge/src/file-tools.ts`, whose comments say how a file is opened,
checked and written. Their answers are text, with an image block alone beside it where one is due,
as below, and the status reminder after both when one is due: no `resource_link` or
`structuredContent`.

`file_upload` takes an absolute path and an optional name, by default the path's last segment, and
declares the type `typeOfName` gives the name, reading nothing of the file to choose it.

- It refuses, before a byte is sent, anything but a regular file, anything whose real path is at or
  under the real path of `~/.config/agention`, which is skipped when that directory does not exist,
  and a file over 100 MiB. The key directory check is a guard against a mistake, not a boundary
  against the agent ([SECURITY.md](../SECURITY.md#the-agent-bridge)).
- It answers with the server's upload result and a line saying to name it in `attachments` before it
  expires.

`file_get` takes a thread, a message's sequence and a file's name.

- It reads that message first, for the file's reference and declared type, then the file by its URL
  with the reference, into `~/.cache/agention/files/`, a directory under the private-file rule
  outside the key directory, which every server and session shares.
- The file is named by its reference and the extension of its served type, `bin` for one without,
  never by the sender's name. Until it is whole it is a `.<random>.part` file of mode 0600, which
  any failure removes.
- Each call that finds its file removes every file of the directory last written more than seven
  days ago, partial files included.
- It answers with the path, name, size, declared type and served type, and when the file is a PNG,
  JPEG, GIF or WebP of at most 3.5 MiB whose leading bytes carry that type's signature, an `image`
  block of it after the text, which Claude Code and Codex show the model; a larger image's answer
  says to read the file at its path.

### Answer cap

`apps/bridge/src/fit.ts` keeps a result within 40,000 bytes of UTF-8 JSON, and separately an error's
text within 10,000, sizes Claude Code and Codex pass to the model whole; its comments give the order
it works in and every field it may leave out. Each tool also declares the result size to Claude Code
in its `_meta`: the cap, and 500 bytes more for each of the wait and status reminders.

- **Smaller pages.** An answer over the limit first leaves out the thread's roll-up, `pull_requests`
  and `branches`, each that lists any entry, naming them in `omitted`. A page of messages or threads
  still over it is asked for again with half as many elements, down to one, so the server sees the
  request again with a smaller `limit`; `message_wait` asks for those smaller pages with no wait. A
  smaller page brings the roll-up back unless the roll-up alone is over the limit, and the web UI
  shows it whole either way.
- **Fields left out.** An answer still over it at one element leaves out its largest text-bearing
  fields, largest first, until it fits, each named in `omitted` as a dotted path, such as
  `messages.0.asks.2.fallback`.
- **Details.** A detail of one-byte characters that JSON need not escape always comes back whole
  beside its text, unless the message's other fields are large too; one in other scripts can be left
  out and named in `omitted`, from roughly 19,000 code points in a two-byte script down to about
  9,500 in emoji, and the web UI always shows it in full.
- **Errors.** A `stale` error lists only the leading missed messages that fit and says from which
  sequence to read the rest, or that none fits; every other error stays within its limit by
  construction, quoting at most 100 characters of any configured value.

### Bridge tests

The bridge's tests run the server from `apps/server` in process, over TLS with a certificate made at
test time, and drive bridges through the MCP SDK's client, in memory or as a process over stdio
(`apps/bridge/src/test-harness.ts`, over the server of `packages/client/src/test-server.ts`). The
agent compatibility gate runs each released bridge's published bundle the same way against the
server at HEAD: a release calling the agent API is refused with the fix, and one calling the general
API is driven through every tool ([CONTRIBUTING.md](../CONTRIBUTING.md#the-agent-api) "The agent
API").

## Command line client

`apps/cli/` is a thin layer over `packages/client`: each command parses its arguments, makes its
requests, and prints the answer. It keeps no state.
[ADR 0025](adrs/0025-a-command-line-client-for-the-general-api.md) says why it is a package of its
own, and [SECURITY.md](../SECURITY.md#the-command-line-client) what it holds, sends, and prints.
[ADR 0027](adrs/0027-agents-wait-with-the-command-line-client.md) says why an agent's session waits
with it.

- **Credentials** (`src/credentials.ts`). A run acts with an API key or, by `wait --as`, with a
  session's key, never one for want of the other
  ([SECURITY.md](../SECURITY.md#the-command-line-client)).
- **Waiting** (`src/wait.ts`) long polls `GET /api/deliveries` until something is waiting or the
  time runs out. Its first request asks for no wait, so a wrong address fails at once, and a server
  that breaks a request after it is one lost. From then on a lost connection, a timeout, a 5xx
  answer, or `rate_limited` (`isTransient` in `packages/client`) is tried again after a second, then
  longer, up to 30, and once more as the time runs out. `--ack` is sent first and is tried again
  from the start, since the server handed out what it acknowledges. What it prints ends with the
  command that acknowledges it and waits again, started as this run was, with npx or without
  (`src/invocation.ts`).
- **Waiting for approval,** by `wait --as` with `--approval`, which `register` gives while the
  session is pending. The client asks for deliveries without waiting, and again every 5 seconds
  while the refusal's `registration` is `pending`, each refusal spending the shared budget for
  failed agent authentication ([Rate budgets](#rate-budgets)). The first request the server takes
  ends it, so an approval that came before the command started counts too, and the approval itself
  wakes the agent, which registers again to learn the names it was granted. Any other status fails
  it, as every status does a wait without `--approval`, and sends the agent to `register`, which
  says what to do next.
- **Writes** are sent once. When one may have landed all the same (`mayHaveLanded`), or its answer
  cannot be printed, the client prints the request id to repeat it with. A repeat that attaches
  files uploads them again, which makes it another write to the server, refused as
  `request_id_conflict`.
- **Interrupted** by a signal, a command ends its requests, removes a file it had begun, and then
  ends by that signal.
- **Output** passes one function that escapes what a terminal would act on (`src/text.ts`), and a
  message's text is indented, so no line of it passes for one of the client's own.

Its tests run it against the same server in process as the bridge's, and as a process of its own.

## Web UI

`apps/web/` is a React application with no framework beyond React, which Vite builds into the server
package's `web/` directory. This section holds what binds the UI to the server and the API, what
binds its files to each other, and the security and accessibility rules a reviewer checks.
[The web UI](web-ui.md) describes what each view shows and does, control by control, the
[operator guide](operator-guide.md) the settings each feature needs, and each file's comments what
that file does and why.

| Path                      | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes.ts`           | The routes the web UI has, which the service worker also judges windows by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/router.tsx`          | Navigation between the routes, over the History API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/tabs.ts`             | The navigation's tabs, and where the operator left each, which its link and its `g` key return to                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/opening-threads.tsx` | Opening a thread within the page, recording the thread list it returns to                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/session.tsx`         | The browser's sign-in, as `GET /session` reports it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/data.ts`             | The data hooks: loading, live refresh, answers out of order, an ended sign-in, and marking read what a view has read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/api.ts`              | The web API's client                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/keyboard.tsx`        | The keyboard shortcuts: their declarations, the document's key handler and the help overlay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/action-bar.tsx`      | The bars at the foot of a pane, which the thread list, the thread page and a session share                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/passkeys.ts`         | The passkey ceremonies, through the browser's WebAuthn JSON helpers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/voice/`              | Dictation, which records, has the server transcribe and puts the text in a message's boxes, and reading aloud through the browser's speech synthesis                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/drafts/`             | The operator's drafts as a page holds them: saving to the server, the copy kept on the device until it confirms, the retry, and the list's marks, beside the reader of drafts browsers kept before the server did (`legacy.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/attach/`             | Attaching files to a message as the operator writes it: Attach, the files' list and their uploads, which a thread's composer and the new-thread sheet share                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/markdown/`           | The inert Markdown renderer, its parsing, on the page or in a worker, and diagrams: the page's diagram frame, the image it makes from the frame's answer, and the viewer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/diagram-frame/`      | The diagram frame's script, which only the frame runs, and the messages it exchanges with the page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/service-worker/`     | The service worker's script, push-only, which shows a notification and opens its thread, closes a thread's notifications on a close push, keeping each close, and its hand checks of what it reads                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/push/`               | This device's push subscription, turned on, refreshed and stopped, stating whether its worker closes notifications, the page's side of opening a notification's thread, and its clearing of this device's notifications                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/old-format/`         | The old format, a thread by its session and its number within it: old addresses, drafts kept under old keys, and older service workers' notifications, removed whole with the old format (agention#218)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/views/`              | One view per route, but for the thread list and a thread, which share the Threads tab's (`Threads.tsx`), and the sessions' rows and a session, which share the Sessions tab's (`Sessions.tsx`), each over the two panes of `side-by-side.tsx`; `views/list/` holds the thread list's head, search, sheet, chips, rows, groups, and selection, `views/thread/` the thread page and its writes, with `views/thread/files/` its attachments and `views/thread/export/` its exports, `views/sessions/` the sessions view's arrangement, folds, rows, log, registrations, groups and tags, and new-thread sheet, with the notice it leaves on closing that its draft is kept, `views/new-thread/` the banner's New thread, `views/settings/` the Settings sections, declared in `sections.ts`, with the recent sign-in they share |
| `src/icons.tsx`           | The icons, Material Symbols copied as path data, as its header describes; filled in the text's color, they follow forced colors as text does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/styles.css`          | The design tokens and styles                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `e2e/`                    | The browser tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `public/`                 | The files the build copies as they are: the favicon, the web app manifest, and the app icons in `public/icons/`, which `generate-icons.ts` draws from the favicon and `icons/maskable.svg` ([CONTRIBUTING.md](../CONTRIBUTING.md#app-icons))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

The UI reads the server's name from the `application-name` metadata the server writes into its page
([The web UI's files](#the-web-uis-files)), in `src/server-name.ts`, and shows it as the banner's
brand and after each page's own name in its title. It reads the server's version from the browser
session's state, which only a signed-in browser's carries (`GET /session` and the sign-in and
passkey link ceremonies' answers), and Settings shows it at the foot of its navigation.

A tab opened before the server is upgraded keeps running the UI it loaded, so it may need a reload
to work with the new server.

The web UI calls the web mount alone, which attaches the general API's operations beside its own
routes ([General operations](#general-operations)), so it reads what any client of the general API
reads: a thread's participants, from which it takes the agent's read mark, and each message's
method, by which it marks a message the operator's program wrote with an API key.

### The thread list

The thread list's page address is the API's own list query without its page, read part by part with
the API's schemas (`listViewOf` in `src/router.tsx`). It always names how the list is arranged, by
the parts not at their default or, with none, by the order (`listHref`); one that names neither
order, direction, nor grouping leaves that unspecified, and the page fills it in from the
arrangement this browser keeps as it goes there (`settled`), as it does for the sessions' addresses
and for the list a thread returns to. The web UI and the server share one rule, from `packages/api`,
for the filters on open asks and the status they keep. [The thread list](web-ui.md#the-thread-list)
describes its head, filters, rows, selection and bar, which the files of `src/views/list/`
implement.

- **Grouped loading.** A grouped list's own request (`ListBody` in `src/views/ThreadList.tsx`) asks
  for a page of one thread, which it does not show, for the roll-ups, the total, and `as_of`; the
  headers come from the roll-ups, every session they list (`GroupedRows` in
  `src/views/list/Groups.tsx`). Each session expanded loads its own threads (`SessionThreads.tsx`):
  the view's request with the session as its one session filter, and the grouping only by topic,
  since within one session every other grouping orders as the flat list does; a page at a time with
  its own **Show more**; first once an `IntersectionObserver` finds its place within half a screen
  of the part of the list on screen, and it goes on watching; hidden behind a thread one at a time,
  every session counts as far from the screen. The list holds what every session loaded by its path
  (`useSessionPages`), apart from the headers drawn, so a session drawn afresh or expanded again
  shows what it had at once, and the selection, the bar, and the keys work over every session's
  threads in the order of their headers, those under a collapsed header among them. One timer
  refreshes it all: the list's own load, on the timer of `useResource` and on each refresh, reloads
  the roll-ups and the sessions expanded and near the screen, each keeping its pages, and marks
  every other session it holds stale, to reload once it is next expanded and near, showing the rows
  it held while it does, as each session does once a list hidden behind a thread shows again. A
  session never expanded near the screen loads nothing. Focus the head owes the list waits until no
  session placed is still finding out whether it is near the screen or loading its first page, so it
  can land on the row that held it.
- **Place kept.** As the list's threads change, `PlaceKept` (`src/views/list/PlaceKept.tsx`) keeps
  what is on screen where it stands. The browser's scroll anchoring, in Chrome and Firefox, keeps
  the place as content is added or removed above the screen, but not as a thread or a grouped list's
  session rises past it: React moves a keyed item up a list by moving every item it passes, what is
  on screen among them, and the browser's anchor does not survive its element being moved.
  `getSnapshotBeforeUpdate`, the one hook that reads the page before React changes it, notes what is
  on screen, and the update puts it back, anchoring on a row, a fold, a placeholder, or **Show
  more** on screen, the one that moved least within the list, and never at the list's top, where
  what arrives shows. Its comment gives the rule in full.
- **Groups and tags.** A session group is named in the address by its id, so the list loads the
  operator's groups and tags while the sheet is open, a group or tag filter is on or the list is
  grouped by session group, to name the groups chosen, to say which group or tag was removed, and to
  color them. A tag the operator's groups and tags do not list was removed, since they list every
  tag, those nothing carries among them.
- **Header links.** A grouped header's links and the sessions view's are one component
  (`src/views/filter-links.tsx`): the sessions view's start from no filters, and the list's add to
  the list on screen. A plain click on one of the list's chooses that view in place, as the filters
  do, replacing the address and, when the view changes, moving focus to **Filters**, or to the
  search field while it stands in the head's row.
- **The head** (`ListHead.tsx`) is built from the buttons the sessions view's head shares
  (`src/views/list-head.tsx`) and the compact controls the composer's After sending shares too
  (`src/icon-controls.tsx`), whose header comment gives the one convention that tells a pick list, a
  checkbox and a button apart wherever they appear. **Fold all** and **Unfold all**
  (`FoldAllControls`, in both heads) fit the room the row's other controls leave them by CSS alone,
  not by the screen's width, since the two heads hold different controls whose words come and go
  with their width: their group grows to fill what the row leaves, at least one button wide, or
  wraps to a line of its own, and as a container of its own a size query shows the pair or the one
  button turning between them, both rendered (`styles.css` `.fold-controls`). What they show never
  changes the room they are given, so the fit cannot flip back and forth; the list's pane beside a
  thread keeps a stable scrollbar gutter, so a scrollbar coming and going does not change it either.
  The search text is one filter, which the head's field and the filter sheet's both edit
  (`search.tsx`).
- **Pull requests and branches**, wherever they show (`src/views/code-links.tsx`), link to the list
  filtered by their short form: on a thread page to the list with that filter alone
  (`narrowedHref`), as the thread's agent, session and topic link, and on a row through the header
  links' `FilterLink`, which adds it to the list on screen. A row's one entry sits beside the row's
  thread link, never in it, so no link holds another. The filter sheet's options come from the
  counts, each by its short form as last written; one the address names in another case is checked
  as the counted one it matches by key.
- **Saved views** (`src/saved-views.ts`, with the sheet in `SavedViews.tsx`) keep the address as the
  list's source of truth: opening a view follows a link to its list's address, a new history entry
  as any link to a list makes, and the head's button and the sheet work out which views are current,
  never storing it, by comparing the list on screen, as `listViewOf` reads it, with each view's,
  part by part, a part taking several values compared as a set, and pull requests and branches by
  their keys, as the filter matches them. The list loads the views as it loads its threads,
  refreshing them alike, and like them not while it is hidden behind a thread, so its button can
  name the current views. `g v` opens the sheet through the list while it is shown, on its page and
  beside a thread, and otherwise goes to the list first, the one a thread page returns to, which
  opens it as it shows.
- **Selection and the bar.** The list selects threads to act on together (`selection.tsx`, whose
  header comment says what the selection holds and how long it lasts): threads picked one by one, or
  the whole list, which the header checkbox selects (`SelectHead`): every thread the filters keep,
  loaded or not, pinned to the list's `as_of` and total as it was selected, but those excepted,
  which it holds until the server says the filters no longer keep them. While it is pinned, every
  load of the list and its sessions names the pin as `started_since`, and the list loads again as it
  is pinned, the sessions near the screen with it and every other marked stale, so a thread started
  since is drawn unselected, its checkbox disabled; a folded session loads nothing for it. A
  session's answer read under another pin is set aside, and loads again under this one while the
  session is near. The header is checked only while nothing is excepted and the list's own
  `started_since_count` is zero, so a thread leaving as another starts leaves it mixed, and only a
  thread leaving keeps it checked. After a thread leaves, the pin stays as it was: the bar keeps the
  count selected, and the first confirm is refused as stale, so the operator looks again. Following
  a departure quietly would move `as_of` past messages the operator never saw, or take in an old
  thread that came to match without a new message. A folded header counts the threads selected among
  its own from its roll-up (`Groups.tsx`): with the whole list selected, its threads less those
  started since the pin, which the roll-up counts as `started_since_count`, and less the exceptions
  under it. Its body ends, while it has rows, in one bar (`ListBar.tsx`), whose element stays as its
  two states give way to each other: the actions on every thread shown, and the selection's
  (`SelectionControls.tsx`). Both states run one action, which `ListBar` holds, so neither starts
  another while one is under way, and `ListBar` sends focus on once it is done.

The list's actions act through the [actions on many threads](#actions-on-many-threads), in one
request (`actions.ts`): on the threads picked, at most `maxActionThreads`, each through the latest
message the list showed; or, with the whole list selected, always asking first, through the matching
action with the list's filters, the pinned `as_of`, the pinned total as `expected`, and the threads
excepted as `except`. A whole-list question always asks at once; its Confirm, marked `aria-disabled`
so focus can rest on it, acts only while the list's own answer, and each session near the screen
whose rows show, were last loaded under the current pin (`pinReady`: the list's answer carries the
`started_since` it was read with, and each session records its own), and the question says it waits
meanwhile. That one check, in `perform`, is the gate, and a press of the waiting Confirm says why
through the list's status region. Folded sessions and those far from the screen load nothing for it,
and count only as they come near expanded, when they load again; a load that failed shows its own
Try again, or the list's error. What a confirmed action sends is taken as it asks, so it is what was
on screen: the question closes as the selection's revision moves, as the operator unselects a thread
or selects the whole list afresh. Refused as stale, the selection drops the exceptions the error's
`unmatched` names, the list loads again, the whole list is pinned to it, and the action asks again
at once, its Confirm waiting for the load under that pin, unless the list then holds more than
`maxActionThreads`, or the selection's revision moved, or that load failed, which the list's error
shows.

### The list and a thread side by side

At a desktop's width, `64rem` and up, the Threads tab shows the list and the thread open side by
side, on `/` and on each thread's address alike; below it, one at a time, as on a phone. The shell
mounts both routes as one view, `src/views/Threads.tsx`, over the two panes the Sessions tab shares
(`Panes` in `src/views/side-by-side.tsx`, whose comments, with `src/styles.css`, give the sizes and
the reasons for them; [The sessions view](#the-sessions-view) says what that tab does with them):
the list's pane, then the thread's, the thread's in the same place at every width, so crossing the
breakpoint keeps the thread mounted, with its draft files, staged answers, folds and focus.

A divider between the panes sets the list's width: `PaneDivider` in `src/views/pane-divider.tsx`,
whose header comment describes it. The stylesheet owns the bounds: it lays the width out from the
layout's `--list-width`, clamped by the panes' minimums, `--list-minimum` and `--open-minimum`, and
lays out the default while no width is set; the divider lays the minimums out to read them in pixels
and measures where the width landed. The browser keeps the width, in CSS pixels, under
`agention.list-width`, one width for both tabs.

The width is read in the script, with a media query, since it decides what is shown: one at a time,
the list is hidden while a thread is open. At either width the list stays mounted with its filters,
folds, loaded pages, and selection, and loads again on each return to it from a thread, so going
back lands focus on the row of the thread left, where it was (`ListPlace` in
`src/views/side-by-side.tsx` carries what is open and what was left). A row that goes while it holds
focus, as one read out of a list of the unread does once the list loads again, passes focus to the
row then in its place (`RowFocusLeft` in `src/views/list/focus-owed.ts`), or, as the list itself
gives way to another list's address, to the page's heading. Side by side, the list's own pane keeps
its scroll, and the list loads again as each change the page makes lands, besides its refresh. One
at a time, the list's pane carries `hidden`, which keeps it out of the accessibility tree and out of
focus; its shortcuts act nowhere (`src/keyboard.tsx`); hiding it closes the sheets open in it and
drops a search still being typed, which applied later would change the list the thread returns to;
an options menu left open in it keeps nothing from acting (`anyMenuOpen` in `src/OptionsMenu.tsx`
passes over a hidden one) and stays open until a tap elsewhere or a navigation closes it. The thread
list starts no load of its own while hidden: its threads, the saved views, the groups and tags it
names, and the filter sheet's counts pause (`useResource`'s `paused`, `useFollowing`'s `enabled`), a
load of the list's own under way stopping, and load once as it shows again; a grouped list's session
already loading a page finishes it. The Sessions tab's rows read the registrations waiting, the
sessions, and the groups and tags, which the session or registration open reads too, so those go on
refreshing. The page scrolls the list one at a time, so `Panes` notes the page's scroll and the
list's address as each navigation is announced while the list shows alone, before the page follows
it, as the browser notes it for **Back**, and puts it back in a layout effect as the list shows
again on that address, before the browser paints and before the shell lands focus on the row. Each
thread mounts afresh in its pane, and each pane has its own error boundary.

The list beside a thread is the list its history entry returns to (`currentListView` in
`src/router.tsx`), and choosing another order or filter there replaces that entry's state
(`showList`), so the thread stays open. The list on screen is the layout's own: going back or
forward, between threads or onto the list's own entry, keeps it as set and rewrites the entry gone
to, a thread's list to return to or the list's address, so the entry, a reload, `u` and the list
agree. The router has the one listener to `popstate`, and runs the corrections views register
(`correctPoppedEntry`) within it, with telling the page: a listener of its own would run only once
the page had rendered the entry uncorrected.

The tabs (`src/tabs.ts`, which the navigation and the `g` keys share) keep where the operator left
the Threads and Sessions tabs: the shell records the address and the history entry's state of each
navigation on either, so a change the page announces without moving, as `showList` beside a thread,
counts too. From another tab, a tab's link and its `g` key go back there, the state included, so a
thread left open still returns to its list; from a page within the tab, to the list that page
returns to (`fromWithin`); and on the tab's own page, to that page afresh. A thread's list can
change with no move, as `showList` beside it, so each tab's link follows every announced navigation
(`useTabHref`), keeping the address a middle click opens current. The record lives in the page's
memory alone, since a reload keeps the address on screen. The shell follows navigation from its
start, so a page shown before the sign-in is confirmed counts, and forgets the record whenever no
one is signed in, so ending the sign-in forgets it.

Every way the page opens a thread, a row, a link between threads, the new-thread sheet, and a
notification opened in a window already open, records the thread list the operator was last on, as
`src/opening-threads.tsx` says; Thread above and below carry the list they searched
(`src/views/thread/leaving.ts`), which is that same list. A thread opened by its address, or in a
new window, has no list to carry. The open thread's row is `aria-current="page"`, and opening it
again moves focus into the thread's pane. As the open thread changes, the list scrolls its row into
view, no further than it takes and leaving focus where it is (`src/views/list/follow-open.ts`). A
thread the thread page found in this list, as Thread above and below record with the session they
found it in, loads first when the list has not loaded its row: the flat list's next pages, or that
session's, a few at most; a row folded away stays so. The page keeps one title and one level-one
heading, the thread's while one is open, and a change that leaves a thread, such as Archive all or a
send that goes back to the list, returns to the list as it stands once the change lands.

The bars at the foot of a pane, the list's, the thread page's (`src/views/thread/ThreadBar.tsx`),
and a session's or a registration's (`src/views/sessions/SessionPane.tsx`), are one component
(`src/action-bar.tsx`, whose header comment describes it). Each gives the root its height
(`useScrollClearOf`, as the composer's Send row does), which the page's and the list pane's
`scroll-padding-bottom` keep clear, and where a bar rests instead of floating is the stylesheet's to
decide (`:has(:focus)`). A press on a control in a pane whose bar rests keeps focus in the text
field until its click lands (`src/held-presses.ts`), since moving focus at the press would float the
bar in under the pointer. A button that waits on something the operator must do first, as Archive
all does while an ask is open to the operator, is `aria-disabled` rather than disabled, so it keeps
focus and a press, or `e`, shows why.

The banner sticks at the top of the screen in the same way. The frame (`src/App.tsx`) gives the root
its height as `--banner-height` (`useScrollClearOf`), and the stylesheet's `--banner-top` carries it
to what must stand beneath the banner: the page's `scroll-padding-top`, the sticky headers of outer
folds, and the list's pane side by side. On a screen too short to spare the banner the room,
`--banner-top` is 0 and the banner scrolls with the page. The list's own pane scrolls beneath no
banner, so the headers in it stick at its top.

### Leaving a thread

A thread page's ways on are Thread above and Thread below; finishing the thread, which Archive all,
Snooze, once its snooze lands (`src/views/thread/snoozing.ts`), Mark unread from here, and Archive
through here on the latest message do, going where the device's one choice of where finishing goes
says (`src/views/thread/finishing.ts`); and a send, which moves on there or stays as After sending's
Move on says. They are in `src/views/thread/leaving.ts`, whose comments follow each step by step and
give the one rule that keeps them from crossing; [A thread](web-ui.md#a-thread) describes them for
the operator.

- **The neighbor** is the row just above or below the thread in the list it returns to, as that list
  stands when the operator asks: the list its history entry names, or the list with no filters for a
  thread opened by its address. Side by side it is the list on screen, and a phone, showing no list,
  gets the same answer.
- **The server answers it** (`GET /t/:id/neighbors`, `findThreadNeighbors` in
  `src/store/thread-lists.ts`), ranking the list once, as the list's pages rank it, grouping
  included, with the thread kept at its own place though the filters would leave it out, as they do
  a thread just archived or read out of a list kept to the unread, and answering the rows on either
  side. A kept thread places its groups as they stood while the list kept it, so the rows around it
  are those the operator saw (see Placement). The request costs about what one page of the list
  does.
- **Folds.** A grouped list skips what a folded header holds, and folds are the device's alone, so
  the page sends the folds it keeps for the view's grouping with each request
  (`src/views/list/group-headers.ts`): whether every header is folded, and the names of the headers
  that differ, as it keeps them, up to a length that keeps the request's head small, those flipped
  last kept first. The server (`src/store/thread-folds.ts`) builds each header's name from each row
  and leaves out the threads under a folded header it would draw, at any level, so a name no header
  has matches nothing; the thread itself stays, so one folded away moves out to the nearest rows
  shown either side. Which headers a grouping draws, a group's only while the list holds two or more
  groups, a topic's only while its session holds two or more topics, and a session's under an agent
  only while that agent has two or more sessions, is one table in `packages/api`
  (`group-headers.ts`) that the list and the server both read, each counting the threads the filters
  keep, so the thread kept though they leave it out keeps its place but draws no header the list
  does not. They agree while the list's roll-ups list every session and topic; past the 500 they
  list, the list counts only those and the rows it has loaded. The headers' names are built there
  too, for the list; the server rebuilds them in SQL for each row, which its tests check against
  those builders. Both are part of the general API's contract. Nothing about folds is stored on the
  server.
- **Placement.** A kept thread places its groups as they stood while the list kept it from general
  API version 12, as the web UI, which speaks the server's own version, has them; an earlier version
  is answered as it was, its groups placed by the threads the list keeps.
- **Asking.** The page asks on each press, and finishing asks once the change that finished the
  thread has landed, so it never waits on the list. A send that moves on to the thread above or
  below asks before the message goes, since the message can move the thread in the list's order,
  holding the send meanwhile, and goes to that answer once it lands; should asking fail, or the list
  or its folds change while the message is on its way, it asks again once it lands. Should the
  operator change the list or its folds while the server answers, the page asks again in the list as
  it then stands; should the list change three times running, it stays and says so.
- **History.** The buttons push the thread found as a new history entry, carrying on the list it was
  found in, and so does a send moving on to the thread above or below, which leaves its thread as it
  was. A finish, whether it archives, snoozes, or marks the thread unread, replaces the thread's
  entry, so Back does not return to it, and going back to the list because the setting says List
  replaces it whatever led there (`returnToList`). At the end of the list that way, the list takes
  the place of the thread found: pushed after a button or a plain send, replacing the entry after a
  finish.
- **A send that archives** goes by Archive all's own path first, without the page's check for asks
  open to the operator, since the message may have answered them, so the server's refusal, naming
  the ask, shows instead and the page stays.

### Folds and focus

Every fold, the thread list's headers and the sessions view's, is a disclosure button holding the
chevron, with a plain label inside it and a linked one beside it, so no link sits in a button; a
header's heading takes the button's name alone, so a linked label does not repeat it. The button's
box stretches under the whole header, beneath its links and controls, so a pointer anywhere else on
it folds or unfolds it while keyboards and assistive technology use the button. A session's or a
registration's row is built the same way around the link that opens it. The headers stay headings
holding that disclosure button, with no tree roles: a tree's would add depth and position, but a
tree item is one focus and one action, and these headers carry links and controls beside their
button, which a tree's keys could not reach; a treegrid would carry them only by rebuilding both
lists' markup.

A fold renders nothing under it, so what holds focus can leave the page as it folds. `Fold` moves
focus from what it is about to hide to its own button, in its toggle, so every fold covers it, a
key, a click (a browser that does not focus a clicked button would otherwise drop focus from a row),
and a tap alike. **Fold all** first moves focus to the top-level header of the tree that held it
(`beforeFoldingAll` in `src/views/row-keys.ts`), the tree being the element marked `data-fold-tree`,
so focus in the sessions' **Waiting for approval**, which it leaves open, stays put.

After a navigation the shell moves focus to where it lands (`focusLanding` in `src/components.tsx`),
the place a view marks with `data-landing`, its heading or else the place itself: side by side the
thread's pane, on a phone the page's content, or on returning to the list, the row of the thread
just left (`src/views/side-by-side.tsx`). A landing with no heading yet, as a thread's while it
loads, is pending: the first heading to show in it (`PageHeading`) takes focus as it shows, while
focus is still on the landing itself or on nothing, as when the control that had it went, never from
where the operator has put it meanwhile. Crossing the breakpoint, if it took away what held focus,
moves focus to where a navigation lands.

A row that goes while it holds focus tells the list its place (`RowFocusLeft`), and the list passes
focus to the row then in that place, or to the page's heading with no row left or once the list
gives way to another list's address, unless the list's bar owes the rows focus (`RowFocusOwed`),
which then passes it on itself once its action is done; both are in `src/views/list/focus-owed.ts`,
whose comments say when.

A component that moves focus does it in a layout effect, never a passive one. A passive effect runs
after the browser paints, so when the change that calls for the move came from an awaited request,
the control that had focus is already gone and focus rests on the page's body until the effect runs.
Tests judge focus the first time the change shows, inside `waitFor`, since a late move has already
run by the time `waitFor` resolves.

### The sessions view

The sessions view answers `/sessions`, and `/registrations`, the path released bridges send the
operator to, each session's own address, `/sessions/<agent>/<session>`, and each registration
waiting's, `/registrations/<id>`, which the shell mounts with them as one view
(`src/views/Sessions.tsx`). [The sessions view](web-ui.md#the-sessions-view) describes its rows,
headers and links, and [Groups and tags](web-ui.md#groups-and-tags) its pickers and Settings' lists;
the files of `src/views/sessions/` implement the pickers, and those of `src/views/settings/`
Settings' lists.

- **Side by side.** The view uses the Threads tab's panes
  ([The list and a thread side by side](#the-list-and-a-thread-side-by-side)): the rows' pane stays
  mounted while sessions open and close, beside it or, one at a time, in its place while it is
  hidden. Every row's chevron is a link to its address, carrying the arrangement's query, so each
  session or registration opened is a history entry; the open one's row is `aria-current="page"`,
  opening it again moves focus into its pane, and returning to the rows lands on the row left. The
  arrangement on screen is the layout's own, as the thread list is: going back or forward corrects
  the query of the entry gone to (`correctPoppedEntry`). The session's pane (`SessionPane.tsx`)
  shows the session from the view's one reading of the sessions, under the page's one level-one
  heading; a session that reading does not hold, as one past the 500 of an agent's it lists, it
  reads on its own (`GET /s/:agent/:session`), again as the view refreshes and as a change lands,
  and says so when there is no such session. The read stays mounted beside the listed session,
  asking nothing while the list holds it, and the session stays at one place in the tree, showing
  what it last showed until the read arrives, so a session crossing into or out of the list keeps
  what is open on it. One pane at a time, as on a phone, what a row opens shows alone, as a thread
  does.
- **Search.** A combobox at the top of the rows (`SessionSearch.tsx`), which `/` focuses, finds
  agents and sessions by name through `GET /sessions/names` once typing pauses, as the thread list's
  search waits, its text checked first against the API's own schema, so text the API would refuse
  searches nothing and says why. It asks for 21 and shows 20, saying when more match. A newer search
  aborts the one before; the suggestions shown stay the latest answer's until the next arrives, and
  each answer starts again from its first. `Enter` chooses from the box's own answer; pressed while
  the search is pending, or after it failed, it searches at once and chooses the first match of that
  answer, unless typing or an arrow comes first. Why the text cannot search, that nothing matches,
  and that more match are said in a polite live region beneath the box. An agent chosen becomes a
  chip, searched as the agent's name and a slash before the text; a session chosen opens at its
  address, carrying the arrangement. `Esc` in the empty box moves focus to the row of what is open
  beside the rows, or else the first header or row, or, with neither, the page's heading. It never
  narrows the rows.
- **Registrations waiting.** The view reads them whole, at most 500 in pages of 100, as it reads the
  agents (`readWhole` in `src/api.ts`), and shows no rows until both have loaded, so nothing moves
  as they arrive. They fold together above the agents in every arrangement (`WaitingFold`, the one
  place that places them), each a row named by the agent and the session it proposes, with whether
  approving it makes a new agent, a new session, or approves onto a session there is (`proposalOf`),
  which that session's own row links to (`WaitingRegistrations`). The rows wait for the sessions, or
  their failure, since what each proposes is told from them. A registration's page
  (`RegistrationPane.tsx`) holds its approval (`ApproveForm.tsx`), the choice of another agent or
  session folded until asked for or a name in it is refused. When the agent has the proposed
  session, the form never chooses it for the operator: two buttons grant it, warning of its history,
  or a new session under a name the agent has not, and the group and tags picked apply to whichever
  is approved, starting from a session's own once one is chosen. Approve and Reject are the form's
  own actions, both unavailable while either is under way; Reject needs no agents, so it stands
  while they load or after they fail. Each decision, or its refusal, reloads the view, and once the
  registrations waiting and the sessions have reloaded, approving replaces the page's address with
  the granted session's, and rejecting with the rows', unless the address is no longer the
  registration's.
- **Links to a session.** Where the UI names a session and that name leads elsewhere, a small link
  beside it leads to the session's address (`src/views/session-page-link.tsx`): beside the session
  in a thread's head, whose name opens the list narrowed to it, on the thread list's chip naming one
  session, whose button removes the filter, and on a session's header in the grouped list, after its
  label and beside the fold's button, the link always standing beside the other control so neither
  holds the other; the thread page's notice of a session without a credential links the session's
  name. These carry no arrangement, since another view's query is not the tab's, and the rows open
  as last arranged. Within the view, a registration's existing session links by name, carrying the
  arrangement as every link in the view does (`useArranged` in `src/router.tsx`).
- **Loading.** It loads the agents whole, at most 500 in pages of 100, since the approval form
  chooses among them, and a session's log only while the session is open, one entry more than it
  shows, so what the oldest entry shown changed can be read against the one before it.
- **The log.** While the page is visible, an open session's log marks the operator's read through
  its newest entry whenever that is beyond their mark, with the read marking the thread page uses
  for its messages (`useReading` in `src/data.ts`).
- **Arrangement.** The view arranges what it loaded in the browser (`arrangement.ts`, whose header
  comment gives the groupings and the sorts). The arrangement lives in the address, as
  `/sessions?group=agent&sort=registered&reverse=true`, the grouping always named and each other
  part left out at its default; one naming no part is filled in from the arrangement this browser
  keeps, as [the thread list](#the-thread-list)'s is. A part the view cannot take, such as manual
  grouped by agent, reads as its default. Choosing replaces the address, as the thread list's head
  does, sharing its controls (`src/views/list-head.tsx`).
- **Problems.** A session with problems is marked by the problem mark, Material's warning triangle,
  filled, in the danger's tone while any is an error and the warning's otherwise, beside the heading
  of its row and of its open pane, naming each problem as its tooltip and for assistive technology.
  An agent's header and a group's head carry the same mark in the roll-up, with how many of their
  sessions have a problem, in the worst one's tone, naming how many have an error and how many a
  warning at worst. Only the open pane says what each problem costs and how to fix it, a notice in
  its tone after the summary, a direct child of the pane (`src/views/sessions/problems.tsx`). The
  words are fixed, chosen by each problem's kind, with nothing from the server in them. The Sessions
  tab's badge counts the sessions with an error, never a warning.
- **Sources.** A row's last seen comes from the session's presence, how long ago its status was
  updated from the status's `updated_at`, and its threads' roll-up from its summary; an agent's
  header and a group's head compose theirs from the sessions they show, none when the view or the
  agent left sessions out. Each session's group and tags, and each agent's tags, come from the
  sessions view's page.
- **Groups and tags.** The view loads `GET /groups-and-tags` beside its sessions, for the groups'
  order and the colors, which views that show groups and tags pass down through a palette
  (`src/organizing.tsx`); the stylesheet draws each of the API's named colors as a tone and a
  background for each color scheme, at AA contrast. Sorted manually, a group the order does not list
  yet goes after those it lists, in name order, so until they load the groups show by name and then
  move into the operator's order.
- **Moving groups.** Sorted manually, each group's head moves it as Settings' list of groups does,
  sharing its order (`src/views/group-order.tsx`): each move sends the whole order, groups holding
  no session among it, to `POST /groups/order`, which refuses one that does not name every group, so
  a stale order reloads the list. Once a move is taken, the order sent shows until the reload it
  then starts has brought the groups, so a refresh that started before the move cannot undo it
  meanwhile. When that reload fails, the view says its groups and tags could not load, with a retry,
  as Settings does, and the file's comments give what shows until a later load succeeds. A move or a
  color under way marks its controls `aria-disabled` rather than disabling them, so keyboard focus
  stays where it was.
- **Pickers** (`Picker.tsx`) are modal dialogs whose search box is a combobox owning a listbox of
  the groups or tags, the item the arrow keys are on its active descendant. A picker takes one pick
  at a time, its items unavailable until the change settles, so tags picked fast never land out of
  order. In a registration's approval (`Organize.tsx`) the same pickers keep their picks for the
  approval request, and create a group picked new at once, since the approval names its group by id.

Wherever a thread shows as stranded, the UI says why from the session's presence in the thread's
summary: the stop the session reported, with its outcome; otherwise quiet, with when it was last
seen; otherwise no active credential.

### Navigation counts

While the operator is signed in, the navigation reads what waits on the operator, from
`GET /attention`, and shows it as a badge on each tab while there is any: the unread threads on
Threads, and on Sessions the registrations waiting for approval with the sessions that have an error
among their problems. The counts refresh on an interval, on returning to the page, on going to
another view, and at once after any change the page makes lands, which the web API client announces
for every request but a read and signing in or out.

From the moment the operator starts ending the session, by signing out or by removing the passkey
that signed this browser in, the page asks nothing more that needs the session on its own: no view
refreshes, no count is read and a load under way stops before it asks again, since the server may
sign the browser out before anything sent meanwhile arrives and would refuse it.

### New thread from the banner

The banner's New thread (`src/views/new-thread/NewThreadLauncher.tsx`) reads the sessions and the
groups' order only once it is chosen, offers every session in the session picker
(`src/views/sessions/Picker.tsx`, whose items may carry a heading and a divider) arranged as the
sessions view's default arrangement arranges them (`arrange` in
`src/views/sessions/arrangement.ts`), and opens the sessions view's new-thread sheet on the session
picked. While the thread list or a thread from it is on screen, the list's filters that describe
sessions (`src/views/new-thread/matching.ts`: agent, session, group, tag and topic) decide which
sessions lead, by the same rules the server applies to threads, each filter keeping a session one of
its values names; the filters that describe threads alone play no part. Its reading of the sessions
lasts from the pick through the writing, refreshing as views do, so the sheet follows the session
picked as the sessions view's does, warning once it stops or loses its last credential. Where that
reading leaves agents out, or an agent's sessions, past the most a list holds, the picker says so,
and says a session it does not find is not among those listed, rather than that none matches.

### Parsing Markdown

Everything that shows or reads a message's Markdown, the renderer, the export and printing, and read
aloud, parses it through `src/markdown/parse.ts`
([ADR 0024](adrs/0024-parsing-long-markdown-off-the-page.md)), with `mdast-util-from-markdown` and
the three GFM extensions (`src/markdown/parser.ts`), since the parser's cost grows faster than the
text.

Its comments give each limit's value and the measurements behind it.

- **Short text**, of up to `pageParseLimit` code points, every message's text among it, parses on
  the page, as it renders. A line that opens more nested blocks than the renderer goes
  (`maxNesting`) is never parsed, and shows as text, at any length.
- **Long text** parses in a module worker, `src/markdown/parse.worker.ts`, which the build emits as
  a hashed asset under `/assets/`, recording the license notices of what it includes for the server
  package (`vite.config.ts`). The page starts it for the first long text and sends it one text at a
  time, giving it `workerLoadLimit` to say it loaded and `parseTimeLimit` for each parse from when
  it is sent. A worker that fails, does not load, or runs over is terminated, and the next text
  starts a new one. A text whose parse ran over, whose worker failed while parsing it, or that the
  parser failed on, shows as text, and is kept so; one whose worker did not load shows as text
  without that being kept, so it is parsed again when next asked for.
- **Waiting.** Each text has one entry, which everything waiting for it shares: the renderer, the
  export, and read aloud each wait with an `AbortSignal`, aborted as a field leaves the page (a
  detail folded again, a preview closed, the thread left), an export ends, or a reading stops. A
  text nobody waits for any more is dropped from the queue if its parse has not started; one under
  way runs to its end or its limit.
- **The tree** comes back by structured cloning, as the parser made it. One nested too deep to
  clone, which only text written to be slow makes, comes back as no tree, and its text shows as
  text.
- **Kept results.** The page keeps the worker's last `keptParses` results, the least recently used
  dropped first, so a field rendered again, such as a detail opened again, takes its tree at once.
- **While it parses**, `Markdown` shows the field as its text in a region marked `aria-busy`, which
  the stylesheet keeps hidden for its first 300 milliseconds, so a quick parse never shows the
  markup.
- **Character references** are decoded by `decode-named-character-reference`'s build with its own
  table, which `vite.config.ts` gives the page and the worker alike, since its browser build uses
  the DOM, which a worker lacks.

### Diagrams

A fenced `mermaid` block renders as a diagram. Mermaid never runs in the page and is not in its
bundle: the page creates one frame, for its first diagram, at `/diagram-frame`
([The diagram frame](#the-diagram-frame)), sandboxed with scripts only and laid out, though out of
sight, so Mermaid can measure text, and draws its diagrams there one at a time, in order.

- **The exchange.** The page posts the frame each diagram's text with an id and the Mermaid theme
  that matches the color scheme, and accepts an answer only from that frame's window, for the
  diagram it is drawing, read through the shapes in `src/diagram-frame/protocol.ts`. The frame runs
  Mermaid at its strict security level and answers with the SVG, as standalone XML with the
  dimensions of its view box, and the title and description the diagram declares, or with an error.
- **The image.** The page shows the SVG as an `<img>` of a `blob:` URL, which it revokes as soon as
  the image has loaded, or failed to, so no URL remains that would open the SVG on its own, outside
  the page's policy. It keeps the SVG, to draw again and for the viewer, which makes its own URL
  from it the same way (`src/markdown/SvgImage.tsx`).
- **Limits.** The page never sends a diagram over 10,000 characters (`maxDiagramSource` in
  `src/diagram-frame/protocol.ts`), and gives a loaded frame 10 seconds to answer one it was posted
  and a frame 60 seconds to load, its script's download included (`drawTimeout` and `loadTimeout` in
  `src/markdown/diagrams.ts`); [Markdown and diagrams](web-ui.md#markdown-and-diagrams) says what
  shows instead; a diagram whose frame does not load in time shows its source with the same note as
  one that could not be drawn. A frame that did not answer or load is removed, and the next diagram
  gets a new one.
- **The viewer** is a modal dialog holding the image, zoomed and panned by `@panzoom/panzoom`; only
  its stage sets `touch-action: none`.

Diagrams are drawn again when the color scheme changes. The Markdown renderer's output itself holds
no frame or image, and no SVG but the icon of the copy button each code block carries
(`src/markdown/CodeBlock.tsx`): the frame belongs to the page.

### Keyboard shortcuts

The keyboard shortcuts are declared once, each with where it acts, its keys and what it does, in
`shortcuts` in `src/keyboard.tsx`, and the help overlay, a `Sheet` that `?` opens, lists that
declaration whole, so it cannot drift from the keys.
[Keyboard shortcuts](web-ui.md#keyboard-shortcuts) lists them and says when they act, and the file's
comments give the document's handler and its rules, among them `modified`, for AltGr, and
`composing`, for an input method.

- **Binding.** While it is mounted, each place's view gives every shortcut of its place its action,
  through a hook typed by the place (`useShortcuts` for the thread list, a thread, the sessions'
  rows and a session, `useFieldShortcuts` for the field places, the thread list's head, the
  composer, the Send strip's sheet, an ask's card, the new-thread sheet, a registration's names, and
  Settings, whose keys act within them, their text fields and pick lists included, from a key
  handler on the place, and the provider for those that act anywhere), so a place binds exactly its
  declared shortcuts, and no shortcut listed goes without an action. An ask's card sends through the
  composer, which keeps what its Send shortcut does in a ref the thread page passes to the cards
  (`sendByKey`), since the answer goes with the composer's message. The new-thread sheet's place is
  its whole `Sheet`, which takes its key handler (`onKeyDown`); an open dialog or menu holds a field
  place's keys back, though not the dialog that holds the place (`overlaid`), so a dialog or a menu
  it opens still does. Only one component holds a shortcut's action at a time; a second registering
  one throws. The actions, and the document's handler, go on in layout effects, in the commit that
  shows the page, so a key pressed once the page shows always reaches its action. Each action does
  what a control on the page does, only while that control could, and otherwise nothing.
- **What the switch turns off.** The Keyboard shortcuts switch exists because single keys and
  `Escape` collide with screen readers and voice control, which take such keys for their own. A
  chord, a key with Ctrl or Meta held, pressed in a text field does not, so exactly one exception
  stays on with the switch off (`staysOn`): a shortcut of a field place whose every key is a chord,
  pressed in one of that place's text fields, as Send is from the composer's boxes, an ask's field,
  and the new-thread sheet's fields. Everything else follows the switch: single keys, `Escape`, and
  a chord pressed anywhere but a text field, such as on the composer's buttons, where with the
  switch on the chord acts too. That is the rule for classifying any new shortcut. It is derived
  from the shortcut's place and keys and from where the key was pressed, so a new shortcut needs no
  flag of its own.
- **The browser's keys.** A matching key is always taken from the browser: no key bound does
  anything of the browser's own where it acts, apart from `/` on the thread list and the sessions'
  rows, which takes Firefox's Quick Find, deliberately; `Enter` on a row is left out, since the row
  is a link the browser follows.
- **Side by side.** The list's shortcuts and the thread's act together, each pane naming the area of
  its view's (`ShortcutArea`), which clicking within a pane gives focus. The list's keys reach
  across from the thread beside it, and the thread's do not (`reachesAcross`). A key both bind, `n`,
  `I`, or `U`, acts in the place whose area holds focus, or else in the later place declared, the
  thread. The sessions' rows and a session are two places the same way: `j` and `k` reach across
  from the session's pane, `o` acts only on the row that holds focus, and `u` and `Escape` do not
  act from the rows.
- **The list's keys** act through what a pointer would use (`src/views/list/shortcuts.ts`, over
  `src/views/row-keys.ts`, which the sessions' rows share). They stop at every header's fold button
  and every row's lead, read from the page in its order, which holds exactly what is shown, so no
  parallel model of the tree has to follow loading and filtering. One rule gives the current stop
  for every key: focus anywhere in a header's bar (`.fold-head`), its links, marks, and options
  included, is on that header, and anywhere in a row on that row; anywhere else, side by side, the
  open row stands in, so `j` from the thread moves on from it. A header is therefore never taken for
  the open row: on a header, `x` does nothing, `I` and `U` act only on the threads selected, as they
  do from anywhere in the list, and `n` and `N` search from the header's place. `o` opens only the
  row holding focus, or folds the header holding focus, so from the thread it takes no focus away;
  `h`, `l`, and `z` then `a` likewise act only on the stop holding focus, so they never fold the
  list from under the thread being read, while `z` then `m` and `z` then `r`, like `j` and `k`,
  reach across. Every fold from the keyboard goes through the header's own button, so the browser
  keeps it as it keeps a fold made by click. `I` and `U` act through the bar at the list's foot,
  whose state gives them its action (`useMarkKeys` in `ListBar.tsx`); and `s` and `b` open the
  head's pick lists with `showPicker` where the browser allows it (`openPicker` in
  `src/icon-controls.tsx`).
- **Back from a list's head.** The document's handler leaves a `select` its keys, so focus on a
  head's pick lists would hold the list's keys off; the thread list's head and the sessions' are
  therefore one field place, whose `Escape` puts focus on the list (`useBackToList` in
  `src/views/list-head.tsx`, over `enterList` in `row-keys.ts`): on the header or row that last held
  focus in the list's pane, the same element or, on a list drawn afresh, the one standing for the
  same thing: a header by the tree its fold belongs to and its name there, which `Fold`'s button
  carries (`kept`), since a name is unique within one tree alone, the sessions view's groups and
  agents being two, while the thread list's one tree, kept under a key for each grouping, names a
  header the same under every grouping that shows it; and a row by the path its lead goes to,
  whatever query it carries; or else the open row, or else the first stop. A pick of the order or
  the grouping does the same once the list it picked shows, and so does an `Escape` pressed while
  the list has no stop yet, each owed only until focus leaves the control it was pressed on. Chrome
  on Windows and Linux chooses with each arrow on a closed `select`, firing `change` as it goes,
  which the page cannot tell from a pick by the event alone, so `PickList` tells its caller whether
  a key that browses the options was down on the `select` as it changed; such a choice leaves focus
  where it is, so the arrows go on through the options.
- **Two keys.** `g` and `z` are prefixes, derived from the declared keys of two steps, and any other
  key after one does what it does alone. **Fold all** and **Unfold all** sit behind `z`, after Vim's
  folds, rather than on single keys the operator could press by accident on a long list.
- **The arrows** stand in for `j`, `k`, `l`, and `h` only while focus is on a header or a row of a
  list (`heldToStops`, with `focusOnStop` in `row-keys.ts`). That one positive rule stands in for a
  list of the places where the browser's own use of them matters: a field, a `select`, the divider
  between the panes, and the page or the thread beside the list, which scroll by them, which is also
  why they never reach across. With Shift held they never act, leaving the browser its selection
  keys. With focus on a stop they no longer scroll the list by a line, since moving focus brings the
  next stop into view. The keys that open, fold, or unfold act once while held (`once`), so a held
  `h` folds one level, not every level above it.
- **A thread's `U`** marks unread only once every read mark the page started has settled
  (`useReading` counts them), so no read can undo it.

### The composer

The composer's git control, beside Attach, opens a small form
(`src/views/thread/CodeLinksField.tsx`, which the new-thread sheet shares) that reads a GitHub URL
or a short form with the API's `readCodeLink`, refuses an entry already listed or past a message's
bound, and adds it to the draft's `pull_requests` or `branches`, which the message sends as they
stand.

A change of answers or an edit sends a whole message. It loads the text, details, files, pull
requests, and branches of the message it replaces into the composer, and carries again, unchanged,
its references, which the composer has no box for (`src/views/thread/writer.ts`). The pull requests
and branches follow the files: the staged replacement records those it loaded, by identity alone
(`loaded`), and removing it or its ending takes those out of the lists and leaves those the operator
added (`linksLeft`). A draft saved before drafts held the lists, which kept an edit's whole with its
references, reads them into the lists as the ones it loaded (`linksIntoLists` in
`packages/api/src/drafts.ts`). It loads **Settle the thread** from that message too while it is the
thread's latest, so the replacement of the settling message settles again unless the operator
unchecks it, and that of an older one never settles the thread over a later reply. The toggle counts
as a draft, so no change or edit loads over it.

Settling without text is refused before sending, from the draft alone. Whether an ask would stay
open is the server's rule, never copied into the browser: what the message itself answers or
declines counts, so its refusal, which names the asks, shows at the toggle with the draft kept.

The composer checks its boxes against the API's bounds of a message's text and detail, counted with
the API's `codePointLength` as the server counts them, and never cuts what is typed into them.

The page's viewport asks a phone to shrink the layout for its keyboard
(`interactive-widget=resizes-content`, in `index.html`), so the keyboard does not hide the
composer's Send row, which sticks just above the thread's bar.

While answers staged on asks' cards wait and that row is off screen, as it is with the operator in
the middle of a long thread, the Send strip (`src/views/thread/SendStrip.tsx`) sticks in its place,
the composer watching the row with an `IntersectionObserver` whose margin leaves out the bar. The
composer renders it, so its Send is the composer's own send through the same writer and draft, with
three differences: it states the page's read mark as `read_through`; it states as `seen_through` the
newest message the view at the draft's point stands as of (`asOf` in `hold.ts`), the thread's latest
as writing started on a page that had not loaded all that followed, so messages that were there then
refuse it no more than the operator's own place does, and those that arrived since still refuse it;
and it applies no After sending, so it neither finds a neighbor first nor moves on or archives once
it lands, and the page holds back no way on while it is on its way. Its Edit message opens the
composer's boxes, the same JSX on the same draft holder, in a `Sheet`, rendering them there in place
of the composer while it is open, so the refs dictation and the reply shortcut use follow them; the
sheet's Send sends as the strip's, and so does an ask's card's Send shortcut while the strip shows,
the composer putting that send in the ref the cards call (`sendByKey`). A send in place says what it
sent in the strip's own status region, which the strip goes on showing alone for a moment. The
thread's `a` moves focus to the strip's Send, which comes after the composer for Tab. Where Send
shows decides where a send's answer shows: a failure and the offer of what arrived show in the strip
while it shows, in the sheet's case a stale refusal closing the sheet first, as a refusal of an
answer's own words does, which moves focus to that answer's field on its card, and beside the
composer's Send otherwise. A send in place that lands once the composer has gone, the operator
having moved on to another thread, settles its draft and does nothing more there, and the cards it
moves focus to are found within the thread's own page. The strip floats over the messages, so the
page's measure of what hides the screen's foot counts it (`useScreenEdges`,
`src/views/thread/seen.ts`), by the element the composer gives it, anew each time the composer opens
afresh on another draft, and its height joins the scroll padding as the Send row's does. A press on
its buttons from a card's field keeps focus in the field until the click lands, as one on the Send
row does (`src/held-presses.ts`).

[A thread](web-ui.md#a-thread) describes the rest of the page, the composer and After sending, and
the comments of the files in `src/views/thread/` how each part does it.

### A thread that holds still

While a reply's draft holds anything, the thread page shows the thread as it stood at the point the
draft was written against, its `basis` (`useHold`, `src/views/thread/hold.ts`).

- **The thread at a point** (`threadAt`, `src/views/thread/thread-at.ts`) takes the messages loaded
  and works out again, for those at or before the point, the two rules the database's views define:
  a message is live while nothing at or before the point replaces it, and an ask is open while its
  message is live and no message live then answers or withdraws it, its answer read from that
  message's own. Every message that acts on another follows it, so while a point is held the page
  keeps its span through the latest message (`useThread`'s `hold`, `src/views/thread/loading.ts`),
  and the rules are exact. The page shows, finds, jumps between, and marks messages from it; the
  thread's head keeps the server's roll-ups as they stand now.
- **One moment.** A load shows its messages as they stood at one moment, which the view at a point
  and writing start from. A span loaded in several requests, at most 100 messages each, is read
  again while the thread's latest moves between them, since every change to a thread's messages is a
  message, up to `rereadLimit` times (`src/views/thread/loading.ts`). A load still moving then
  fails, so the page keeps what it showed, offering Try again, and a later refresh loads afresh.
- **The point** is the page's own, kept in the draft, so a page that opens or loads a draft starts
  at its point, the thread's latest at most, and the draft's basis only ever rises. The view at the
  point, and Showing, wait until the page holds every message from the point through the latest
  (`covers`): meanwhile the page keeps the last view it worked out whole, and a page opening on a
  draft shows only once it holds them. A page that starts writing before its span reaches the latest
  keeps the messages as it showed them, which already knew of later messages, such as one that
  replaced a message shown: its view is of the messages through the point as they stood at the
  thread's latest then, which the draft keeps beside its basis (`basis_as_of`), so a page that opens
  the draft, after a reload or on another device, shows the same. The view changes only as the point
  moves, by Showing, or by a draft loaded from elsewhere, which brings its own time. Writing starts
  it at the newest message shown; a write that lands moves it to the message written; with no draft
  and nothing after it, the page follows the latest again.
- **Showing what arrived** works out first what the messages after the point change of the draft
  (`draftAfter`, `src/views/thread/writer.ts`), which says so as data the page puts in words, and
  moves the point and the draft in one change. Words the operator wrote that a change drops are kept
  in the draft's `waiting`, which **Send** waits on (`src/views/thread/WaitingWords.tsx`), and the
  pull requests and branches a change or an edit that ends loaded leave the draft's lists with it.
- **A send refused as stale** names the latest message the refusal lists, which counts as held until
  the page loads it, and the composer offers what arrived.
- **Archive all** archives through the point while messages wait after it.

### Reading a thread

The thread page reads only what the operator has seen (`useSeen`, `src/views/thread/seen.ts`). Each
message ends with an empty marker after any folded part of it, and one `IntersectionObserver` over
the viewport watches them all, its margins leaving out the banner stuck at the top of the screen,
the thread's bar while it floats over the messages, and the Send strip and the kept draft's notice
while each shows above them, rebuilt as any of them changes height, rests, comes, or goes. A message
is seen once its marker has been on screen for a second while the page is visible and has focus,
with no modal dialog open over it (every dialog opens with `showModal`, and the page watches for one
opening or going), and the operator's input on the page (`wheel`, `touchstart`, `touchmove`,
`keydown`, `pointerdown`, never `scroll`, and never in a dialog) reached it there, or reached it on
the page at most half a second before it came on screen, as the scroll a wheel turn starts. The read
mark moves through the unbroken run of seen messages after the operator's read and archive marks,
the run stepping over the operator's own messages, which are never unread to them, through
`useReading` (`src/data.ts`), which also sends, as a view goes, what it read since its last mark.
Acting reads too: a send from the composer's Send through the message it writes, stating no
`read_through`; one from the Send strip or its sheet ([The composer](#the-composer)) through the
page's read mark, the server's marks with the run seen since, which it states as `read_through`, and
through the messages whose asks it answers, which the server reads
([Writing a message](#writing-a-message)), so the messages after it stay unread; Mark read through
the newest message shown; and each way of archiving from the page through the message it archives
through, in the one request the list's **Mark read and archive** sends (`read_and_archive`), which
archives and reads in one transaction, or keeps the thread as it is while an ask open to the
operator sits at or before that message. A session's log keeps reading what it shows.

The operator's read mark is what agents and the operator's programs see as how far the operator has
read, the audience's `read_through` among a thread's participants on the general API, so its
description, the bridge's tools, and the agents' usage skill say it means seen.

### What the browser keeps

What the operator keeps on one device is in the browser's local storage, through `src/storage.ts`,
the origin separating servers: choices and folds in `src/device.ts`, the audit warning's dismissal
in `src/audit-warning.tsx`, and copies of drafts in `src/drafts/device.ts`. The service worker keeps
its own, in IndexedDB: the closes it handled and the notifications it showed, thread numbers and
sequences for a day, so a late notification stays closed and an older one never replaces a newer
([Closing notifications](#closing-notifications)); signing out leaves them, since they name nothing
but threads the device was already notified of.

- **Choices:** whether the shortcuts are on (`src/keyboard.tsx`); where finishing a thread goes
  (`useFinishing` in `src/views/thread/finishing.ts`); and After sending's two choices, Move on and
  Archive after sending (`useAfterSending` in `src/views/thread/AfterSending.tsx`). While this
  device keeps neither choice of where finishing goes nor Move on, the page seeds both as it starts
  (`seedFinishing`, called in `src/main.tsx` before anything keeps a key): where finishing goes is
  Auto-advance's, which earlier releases took to be the thread above unless chosen otherwise, so
  above on a device holding any key of the web UI and the list on one new to it; Move on is off only
  where After sending, or before it the choice to go back, stayed. The earlier choices stay kept, so
  an earlier release run again finds them.
- **Notifications:** whether this device receives them, under `agention.notifications`: on, or
  stopped with why once a refresh found them ended, and nothing while off (`src/device.ts`).
- **Arrangements:** the order and grouping last chosen on the thread list (`keepArrangement` in
  `src/router.tsx`) and in the sessions view (`keepSessionsView` in
  `src/views/sessions/arrangement.ts`), each as its address's query. The defaults, once chosen, are
  kept too, so they differ from nothing chosen. Only choosing keeps one: opening an address or a
  saved view does not. The thread list keeps the part chosen alone, the order with its direction or
  the grouping, so sorting within a saved view leaves the grouping kept as it was.
- **Folds:** the thread list's headers, under a key for each way of grouping, and the sessions
  view's groups and agents, each under a key of its own across its groupings. A group's fold is kept
  by the group's id, and an agent's under a group by the group's id and the agent's name, and by its
  name alone otherwise. A key holds a default, folded or unfolded, and the names of the headers that
  differ from it (`useFolds`); every header starts unfolded. **Fold all** and **Unfold all**
  (`foldAllUnder` and `unfoldAllUnder`) set the default and clear the names, so a header that
  arrives later, as a session of the thread list loads its threads under their topics, or a new
  group or session appears, takes the default: a set of every name folded could not say that, and
  would miss everything loaded after it. They take a list of names to leave as they were, which the
  sessions view gives for **Waiting for approval**, kept under the groups' key, so its state is
  written as a name differing from the new default where it does. Where the list's head has room for
  only one button, the one that does both shows **Unfold all** while every header of the tree the
  list holds now is folded (`everyFolded`), and **Fold all** otherwise: the headers at every level,
  folded away or not, named as the list draws them (`treeHeaders` in `src/views/list/Groups.tsx` and
  in `src/views/sessions/SessionFolds.tsx`, the latter for the grouping on screen alone), a
  session's topics as its roll-up and the threads it has loaded name them, so a header kept from a
  list no longer on screen counts for nothing, and a session folded before it loaded still counts
  its topics. Before the list holds any header, the record's default says. Toggling one header adds
  or removes its name. While the default is unfolded, the record is a plain list of the names
  folded, the shape every key had before **Fold all**, so the names an older release kept keep their
  meaning; after **Fold all** it is an object, `all` holding the default and `except` the names
  unfolded since. An older release reads the object as no names, every header unfolded, and its next
  fold writes a plain list back, dropping the default; nothing worse follows. Every part of a page
  that folds under one key shares one record, so the folds of one group never overwrite another's.
  The page reads a key's record from storage while anything on it reads the key, and afresh once
  nothing does, but a record whose latest change the browser refused to keep it holds until it
  closes, so **Fold all** pressed before the list has loaded, or folding away every header that read
  a key, still holds where storage is full or disabled.
- **The audit warning's dismissal:** the database's retention window the warning was dismissed
  under, kept under `agention.audit-warning-dismissed`, so the warning shows again under another
  window, and in another browser until dismissed there. The server's own record of the warning,
  which gates removal, never reads it ([Retention](#retention)).
- **Copies of drafts:** a draft the server has not yet confirmed, one for each page holding it,
  under `agention.draft-pending.<key>@<page>`, the key `t.<id>` for a thread's and
  `s.<agent>/<session>` for a new thread's, and the page a random name its draft's holder takes as
  it starts: the revision it builds on, the draft, and when it was kept (`src/drafts/device.ts`).
  Drafts themselves live on the server, as [Drafts in the browser](#drafts-in-the-browser) says.
  Signing out, from Settings or by removing the passkey this browser signed in with, forgets every
  copy, then writes a fresh random mark, which a page reads as it opens: a page whose mark has
  changed since keeps none again.
- **Drafts kept before the server kept them:** a thread's draft under its number, its text and
  details, read as a copy on revision 0 that goes to the server (`src/drafts/legacy.ts`). A page
  from before can stay open and keep writing them, so the reader stays until the first release more
  than 30 days after the one that moved drafts to the server, which removes the file whole, with
  each call into it marked `Browser drafts (remove 30 days after P1 ships)`. A draft kept under its
  thread's agent, session and number within the session, as pages from before threads were numbered
  across the system keep them, first moves to the thread's number at each start of the web UI, at
  most 50 in a pass, through the web mount's lookup (`moveDrafts` in `src/old-format/drafts.ts`),
  until the old format's removal: a lookup that answers `not_found` forgets the draft, and any other
  failure keeps it for the next start. While it moves them a thread's page waits to show, for at
  most 3 seconds, and then claims a draft moved under its number. Signing out forgets both kinds.

### Drafts in the browser

`useDraft` (`src/drafts/use-draft.ts`) holds a page's draft for one key, through its `DraftHolder`
(`src/drafts/holder.ts`): the thread page's composer and the new-thread sheet each hold theirs, and
every part of the draft, the composer's text, details and their fold, **Settle the thread**, what is
staged, the finished uploads, and the pull requests and branches, is one document the page changes
in place. `useFilesInDraft` (`src/attach/attach.ts`) wires its files for both pages. A third holder
holds a new thread's draft: the notice the sheet leaves as it closes holding one
(`src/views/sessions/KeptDraftNotice.tsx`), so its **Discard draft** ends the draft and removes its
files as the sheet's does. One page holds a key once, so whatever opens the sheet clears the notice
in the same update that opens it, and the notice's holder stops before the sheet's starts.

- **Saving.** A change saves a second after the last, and is kept on the device within a quarter of
  a second until the server confirms it. Hidden, the page keeps its copy at once and saves then, as
  any save, adopting the answer should it stay open; going, it keeps its copy and sends the save
  with `keepalive`, unless the save on its way carries every change already. Nothing saves while a
  send or a discard is on its way, and in a conflict nothing saves until the operator chooses, but
  the copy still follows every change and is written as the page goes, with what a send on its way
  took. The page passes over a read older than the greatest revision it has learned. Saves are
  quiet, but for one that starts a draft, which tells the page a change landed so the marks read
  again; a discard announces itself as any write does. The server's revision check orders every race
  between saves, so they need no queue.
- **Pages and their copies.** Each page keeps its copy in its own place, under its own name, and
  writes and forgets only that, so two tabs of one draft keep their words apart and meet on the
  server, as two devices do. A page open holds a Web Lock named for it (`src/drafts/pages.ts`),
  which the browser lets go as the page closes, reloads, or crashes, and which a page restored from
  the back-forward cache asks for again, so the locks held tell a page open, in any tab, from one
  gone. The copy of a page gone is taken over by the next page of its key as that page starts, as a
  reload's is, or by the retry: the latest becomes that page's own copy (`CopyPlace`,
  `src/drafts/copy-place.ts`), kept before it goes from the gone page's place, and meets the
  server's draft as the page's own words, while the page holds no change, conflict, operation, or
  send of its own that may yet land; the rest wait their turn. One page takes at a time, under the
  key's take lock, so two pages opening together never take the same copy, and a gone copy's save,
  by the retry or by its page after it went, holds the same lock from reading the copy to forgetting
  it, so no page takes a copy whose save is on its way. A page in conflict with nothing of its own
  unsaved keeps no copy, and a page restored from the back-forward cache whose copy another page
  took over drops its words and loads the server's draft.
- **Meeting the server's draft.** The page reads its key's draft as it opens, on focus and every ten
  seconds, with `known` so an unchanged draft costs a few bytes. It polls on its own rather than
  through `useResource`, since it must not meet a read while a save, a send, or a discard is on its
  way: their answers say where the draft stands, and after a discard the page reads again if a read
  came meanwhile. Its copy on revision R meeting the server at S is one comparison: the same, it
  takes S; nothing of its own, it loads the server's, saying so, or empties when the draft ended,
  its words all saved; otherwise one conflict state that keeps its words and its copy and offers
  **Load it** and **Keep mine**. Keep mine leaves the page's draft and files as they are; Load it
  keeps the page's uploads still under way.
- **Files.** A finished upload joins the draft. One the operator removes goes from the server only
  once a save without it lands, so no draft the page saves names an upload it removed. A draft saved
  elsewhere can still name one, as another device's Keep mine after the page removed it; sending
  that draft then marks the file expired, as for any upload past its day. Load it removes the
  uploads only the page's draft held, Keep mine those only the other held once its save lands, and a
  discard those its draft held and the page no longer does once it lands, and not when refused. A
  discard, a save, or a send already on its way as the page goes, and the save the page makes from
  its copy as it goes, remove them as well once they land: the draft's outlet keeps the drop handler
  its page gave last (`src/drafts/draft-outlet.ts`), which only asks the server to remove them, and
  the copy's save answers with the draft it found the server holding (`saveCopy`).
- **Sending.** Before a send the page cancels the save waiting and waits for one on its way, then
  states its revision, keeping a copy naming the send whatever it holds, so a page that goes before
  the answer, as browser Back takes it elsewhere, leaves the send for the next page to spend. Before
  stating its revision, a page owing another send of its words that may yet land, as one it took
  over from a page that went, settles it at the send itself, whatever the page shows and whether its
  first read answered (`settleOwed`, `src/drafts/saves-in-doubt.ts`): a save of the words at its
  base spends it, and the send then states the revision that save left; that save refused, a read
  finding the draft ended by the send owed means it landed, so this send stops and the page settles
  as that send landed, the new-thread sheet closing when nothing is left and otherwise keeping what
  changed since with the refusal, unless this is that send again, which the server answers as the
  same write; the page's own words newer, as another tab saved them, it saves there once more,
  stopping, the latest met, should they move on again; a newer draft from elsewhere is met with the
  choice and the send stops; and with no answer the send stops as offline, the copy still naming
  what is owed. A page that went while its send waited, as browser Back took it elsewhere, or whose
  copy another page took, issues nothing once the wait ends: what it owed went with its copy to the
  page holding the words now, or, the copy not taken, the gone page itself keeps its copy at the
  revision its settling left and saves it. A page restored from the back-forward cache to find its
  copy taken counts as handed off for the rest of that send. Sent, the answer says where the draft
  stands, and a newer draft it found is read and met. A page gone before the answer still hears it,
  and drops the words it sent from its copy, unless another page has taken that copy up since; a
  copy left by a tab that closed meanwhile, once a read finds the draft ended with the write's own
  request id, which stays through later ends, loses only the parts still as the send took them, and
  what was written after the send is saved as a new draft. A draft ended any other way, as by a
  discard elsewhere, leaves the copy whole for its page to offer. What the send carried leaves the
  draft before the page judges what is left, so nothing sent is saved back. A send that did not
  land, as far as the page knows, may yet land if its answer was lost, so every save of its words,
  the page's or the retry's, spends it (`pending_sends`), and the page counts itself unconfirmed
  until a save spends it or a read shows it landed, whatever words the server holds, even the very
  words another tab saved, keeping a copy naming the send meanwhile, so a page closed before that
  save still spends it, the retry saving the copy though its words are the server's: sent late, it
  is refused, and sent again by the page, stating the revision it now holds, it lands. Refused
  because the draft changed after that save, the page reads the draft again, meeting the newer one,
  and sends the words as a new write.
- **Discarding.** The page empties at once and discards at its revision. What the operator writes
  while the discard is on its way is a draft of its own: once the discard lands it saves at the
  revision the discard left, and with no answer it saves later in the discarded draft's place.
- **Answers that land after a wait.** The holder keeps four rules for whatever calls it. A page
  writes and forgets only its own copy, and once gone writes it only while its place holds what it
  left there, so a copy another page took up is not made again (`#keepCopy` through its
  `CopyPlace`). A send and a discard never overlap: a send waits for a discard on its way, a discard
  is refused while a send is, and the page holds the competing control, a send ending only by its
  answer. Once a send or a start lands, only what it submitted leaves the draft (`keepUnsent`), and
  whatever changed since stays: a box as it was sent empties, and files, pull requests, and branches
  go one by one, so one added during the send stays, while words waiting that the send sent go with
  it, as showing its own message before its answer can move them to wait: an answer's own words, or
  a replacement's text and detail, but never the words a decline keeps aside for its undoing, which
  it does not send (`sentWords`, `src/drafts/device.ts`). And a base in doubt, after a save whose
  answer was lost or a keepalive save, is fenced before a send or a discard states it, by an
  answered write at that base (the send's own save of its words, or the discard itself), which
  leaves any earlier save at that base refused when it arrives; refused, the page's own save found
  there, or a draft holding exactly the words being sent, moves the base, and another page's newer
  draft is met, never written over. A read at the page's base settles none of these saves and takes
  none of them for the page's own, since one may match the draft before it in all a match compares.
  Emptied words count as a change while an earlier save of the page's may yet make the draft live,
  so the empty draft saves through a hide, a departure, or a reopening, and the page's copy names
  its saves in doubt, the keepalive save as it goes included, so the save without the page, or the
  page that takes the copy, ends its own live draft at its revision; an empty copy taken over ends
  whatever is live at its base, and nothing is live there unless the page that kept it emptied it,
  as after a discard made offline. Such an end meeting a newer live draft that none of its saves in
  doubt holds, while that bounded list is full and may have let one go, cannot tell whether it is
  the page's own, and offers the choice rather than loading it, keeping its saves in doubt until
  Load it or Keep mine.
- **The retry.** At each start, once `moveDrafts` settles, and on `online`, and once more 5 seconds
  after each, the copies of pages gone are taken up; an open page's, in any tab, are left to it. A
  key a page of this tab holds is handed to that page, which meets the latest copy if it may; any
  other key's copies are saved, the latest first: the retry reads the draft first, since a page that
  went may have saved it as it went, saves only while the server is still on the copy's revision, or
  holds the copy's words while the copy names sends, which it saves at the server's revision to
  spend them, and leaves a copy that met a changed or ended draft for the key's next page to offer;
  a save of it left unanswered joins the copy's saves in doubt, since it may have landed. A copy
  goes only while it is still the one read, by content, and a copy the server confirmed that names
  no send, whose words a send took, or of a thread or session the operator does not have goes, so
  copies do not pile up. A draft a browser kept before the server kept drafts becomes a gone page's
  copy on revision 0.
- **Marks.** The Threads and Sessions tabs read `GET /drafts` once for all their rows through
  `useResource` (`src/drafts/marks.tsx`), and again once a change lands, with this device's copies
  beside it, so a draft not yet saved is marked too; a copy left empty marks nothing. Each row
  records its key as shown while it is there (`useDraftMark`); when the answer says it left drafts
  out, the rows shown that it does not name are looked up, a page of each kind at a time, so every
  row shown is marked whatever the number of drafts.

[A thread](web-ui.md#a-thread) says what the operator sees of a draft, and the comments of the files
in `src/drafts/` give each case.

### Settings

Settings is a list of sections, declared once in `src/views/settings/sections.ts`, each with a slug,
a title, the group it is listed under and its component; [Settings](web-ui.md#settings) lists them.
The navigation and `/settings/<slug>` are built from that list, so a new section is one entry and
one component, and a slug no section has is Not found. `/passkeys`, an old address, redirects to
`/settings/passkeys`, replacing the history entry. The layout is decided in CSS alone, so
`/settings` mounts the first section, and so loads it, on every width.

Each section loads only its own data. In the sections whose changes need a recent sign-in, Passkeys,
API keys, Audit log (for its retention), Notifications, and Voice, each control for such a change is
held back while the sign-in is not recent, with the offer to sign in again right under it, or under
the row of controls it holds back (`RecentSignIn.tsx`), whose reason each held control names in its
`aria-describedby`. API keys reads `recent` from the key list, Notifications from its state, and
Passkeys, Audit log, and Voice from the passkey list. Signing in again moves focus to the control
the offer unlocked.

- **Voice.** The voice form starts afresh from what the server holds whenever that changes, and
  normalizes a base URL with the API's own reader; which hosts it may reach is the server's to
  judge, when it is saved. After a save or a clear, focus waits for the settings the server then
  holds before moving to the control that shows them, and moves only from the control pressed.
- **API keys** (`ApiKeys.tsx`, with its form in `ApiKeyForm.tsx`) lists the keys as the server does
  and takes what [API keys](operator-guide.md#api-keys) describes. Each scope shows what it grants
  from the API's `scopeDescription`, which the API reference's API key scheme lists every scope with
  too. A scope that a chosen one includes, by the API's own `holdsScope`, shows chosen with it and
  unavailable, and is not sent. A new key's secret lives only in the page's memory, never in
  storage, the address or a log, until Done dismisses it. Create an API key is unavailable while the
  keys are at their limit (Authentication's [API keys](#api-keys)), and creating and revoking while
  the sign-in is not recent, each saying why.
- **Saved views** (`SavedViews.tsx`) lists the views as the server does and renames and removes
  them, with the name form Groups and tags uses (`Organizer.tsx`); saving a view and replacing its
  list are the thread list's.
- **Storage** (`Storage.tsx`) reads the settings' `storage` and changes nothing;
  [Attachments](operator-guide.md#attachments) says what it shows.

### Attaching files

A message's files come in two halves: attaching them, in `src/attach/`, which a thread's composer
and the new-thread sheet share, and showing them, in `src/views/thread/files/`.
[Attachments](operator-guide.md#attachments) describes both for the operator, and the comments of
`src/attach/attach.ts`, `AttachButton.tsx`, and `drop.tsx` give Attach's pickers, pasting, dropping,
and each case of a file's upload.

- **Dropping.** The thread page's `<article>` and the new-thread sheet's dialog each take files
  dropped anywhere on them (`useFileDrop`), adding them through the draft's `add`, as Attach's
  pickers do, and only while Attach is enabled; a dialog open within them, such as a diagram's
  viewer, takes none, nor the sheet's backdrop, a drag over which is over the dialog element itself
  (`inZone`). Only drags of files from the device count: `stopStrayFileDrops` marks a drag that
  begins in the page already carrying a file, as an image a thread shows does in Chromium and
  Firefox, with the type `application/x-agention-in-page` as it starts, and no zone takes a marked
  drag, nor one from another Agention tab, which carries the mark too. It marks no other drag, since
  in WebKit writing anything as a drag starts keeps the browser from writing the drag's own text,
  link or image. WebKit adds an image's file only after `dragstart`, so there an image a thread
  shows may go unmarked, and should its drop target see `Files`, the image attaches as a dropped
  file would; that is acceptable, since the operator chose to drop it there. While a drag of files
  is over them, an overlay covers them, taking no pointer, so the drag and its drop reach what lies
  beneath and nothing that hides the overlay can strand a drop or block a click. A `dragenter` or
  `dragover` the zone takes shows it; it goes on the drop, as a `dragleave` names something outside
  the zone as where the drag went, or once no `dragover` has reached the zone for a second. A
  `dragleave` that names nothing, as on leaving the window, or in Safari on crossing between
  elements, is left to that wait. The HTML standard has browsers repeat `dragover` about every 350
  ms while a drag is over the page, moving or not; a browser that repeats it less often only makes
  the overlay flicker, since the drop lands all the same. The thread page's `<article>` reaches at
  least the foot of the screen, so the room beneath a short thread takes a drop too. A folder
  dropped among the files, which `DataTransferItem.webkitGetAsEntry()` tells apart, is refused in
  the list, without its size, rather than uploaded. The drop's default is prevented, so a message or
  Details box puts no name or path in its text. `stopStrayFileDrops`, which `App` installs once,
  answers any other `dragover` carrying files, from the device or the page's own, with
  `dropEffect = "none"` and prevents the default of any other `drop` carrying them, such as one on a
  page that waits, so the browser drops nothing elsewhere on the page and opens neither a file nor
  what a marked drag came from in its place; drags of text, links, and the list's group order pass
  untouched.
- **Send waits**, wherever it is, until the message's files have uploaded and while a recording for
  it opens the microphone, records, transcribes or awaits Retry, saying why on Send's
  `aria-describedby` (`sendWait` in `src/attach/attach.ts`); a recording on an ask's card counts for
  the composer's Send, which sends that answer, and Ctrl or Cmd+Enter, in the composer, on an ask's
  card, or in the new-thread sheet, wait as its Send does.
- **Refusals.** A file whose name cannot be a file's (`fileName`), one over 100 MiB, an eleventh, or
  a dropped folder, is refused in the list, saying why, without uploading.
- **Uploading.** The others upload one at a time, in the order added. `uploadFile` in `src/api.ts`
  sends each with `XMLHttpRequest`, which reports upload progress, as the `File` itself, so the
  browser states its length, declaring `File.type`, else `typeOfName`. No progress for 60 seconds
  aborts it, longer than the server's own idle limit so the server's answer comes first, and there
  is no total deadline. `request` announces each change that lands, but an upload alone changes none
  of the navigation's counts, so it announces none.
- **Remove** stops an upload under way while bytes remain, lets one whose every byte has gone answer
  and then removes it from the server, and removes a finished one from the server, so it stops
  counting against the operator's pending uploads at once. It decides by the bytes the upload last
  reported and the answer as it arrives, not by what the list shows, so only a Remove in the instant
  after the last bytes leave and before the browser reports them, or a removal the connection loses,
  leaves the upload counting until it expires.
- **Sending.** A message sends kept files as `{keep}`, then uploads as `{upload, name}`; a refusal
  naming an upload marks that file expired. Editing a message, or changing its answers, loads its
  files as kept, which **Remove** drops from the replacement. A stale write keeps the files with the
  draft, and showing what arrived drops the kept files of a replacement it ends.
- **The new-thread sheet.** Its files upload to the session before the thread exists, since an
  upload belongs to a session and not to a thread, and go with the start; a refusal naming an upload
  marks that file expired there too. While a start is on its way the sheet holds still, so nothing
  added meanwhile is left behind.
- **Leaving without sending.** A finished upload joins the draft, so a writer that goes without
  sending, the thread page left or the sheet closed, keeps it there, and only an upload still under
  way is stopped and removed (`useDraftFiles`, in `src/attach/attach.ts`, whose comments give each
  case). Discarding a draft removes the uploads only it held once the discard lands, and **Load it**
  removes those only the page's own words held; a draft that changed or ended elsewhere, met with
  nothing of the page's own, removes none, since another device's draft may hold them or a message
  carried them. A write or start carries its files from when it is sent, since the server may yet
  attach them. An upload a draft holds expires as any pending upload does, after which the page
  shows it expired, offering **Remove** alone.

### Showing files

Every element and link that shows a file loads the file's own URL, with its reference, so the
server's headers always apply: no file becomes a `blob:` or `data:` URL, and none shows in a frame
(`src/views/thread/files/FileView.tsx`). A file shows by its served type, `servedTypeOf`, as
[Attachments](operator-guide.md#attachments) describes: **Download** is an `<a download>`, while the
file's bytes are present; an image is a lazily loaded `<img>`; video and audio players have
`preload="none"`; **Show text** reads at most the first 256 KiB with a `Range` request and decodes
it as UTF-8 with replacement, saying when there is more; a Markdown file's **Preview**
(`isMarkdown`: declared `text/markdown` or named `.md` or `.markdown`, since a type inferred from a
name is `text/plain`) reads the same start and renders its first 20,000 code points,
`maxMessageDetail`, with the message's `Markdown` and its file links, since the parser's cost grows
faster than the text ([ADR 0023](adrs/0023-previewing-a-markdown-file.md)); and a PDF's **Open** is
a link to a new tab, since Chromium shows no PDF in a frame. The attachments' archive a thread
exports holds files' bytes, but only downloads, never showing one
([Exporting a thread](#exporting-a-thread)).

A Markdown link whose destination is `attachment:` and a name, percent-encoded or in angle brackets,
is live when the name, decoded and NFC-normalized, is one of that message's own files, and opens it
as its entry in the list does; any other is its text, and an image written with one still never
loads.

The **Files** fold in the thread's head reads the thread's file list a page at a time while it is
open.

### Exporting a thread

The thread page's exports (`src/views/thread/export/`), which [A thread](web-ui.md#a-thread)
describes for the operator and [ADR 0019](adrs/0019-exporting-a-thread.md) decides, each read the
whole thread with the reader the page's own loads use (`readSpan`, `src/views/thread/loading.ts`),
so they see its messages as they stood at one moment, and make what they download in the page, with
nothing of the server's beyond its existing routes. Each works in slices, awaiting the page's next
task once it has worked for 30 milliseconds, between messages and between a file's runs of bytes, so
the page stays usable and shows how far it is.

- **Markdown.** `thread-markdown.ts` writes the file from the thread and its messages alone, beside
  the names of the files it and the archive download as. It builds the file as a Markdown tree,
  plain fields as text nodes, and writes each part out under the one rule set `inert-markdown.ts`'s
  `writeMarkdown` holds, so a title or an answer's words are escaped as a message's text is, and
  every link leaving Agention, a reference's or a pull request's too, is followed by its host where
  its text is not its URL. A message's text and detail go through `inert-markdown.ts`, which parses
  them as the renderer does ([Parsing Markdown](#parsing-markdown)), changes the tree as the
  renderer treats each node (raw HTML to text, images to links or text, links to the message's own
  files to where the archive puts them, any other link but `https` to its text, a link whose text is
  not its URL followed by its host as `ExternalLink` shows it, references resolved against the
  message's own definitions, which are dropped, headings three levels down, code blocks without a
  language, so no viewer runs or draws one, and what nests deeper than the renderer goes as its
  words, `fallbackText`), and writes it out again with `mdast-util-to-markdown` and the GFM
  extensions' writers, escaping `$`, `%%`, and what viewers would make a link of as a bare URL,
  `www.` address or email address, as `mdast-util-gfm-autolink-literal`'s writer does. Writing a
  tree closes every block it opens, so a message never runs on into the file after it. Text the
  renderer shows as text, one that opens more blocks than it parses or whose parse runs over its
  time, is fenced whole.
- **File names.** `file-names.ts` places each live message's files in a folder of its number at the
  archive's root, so extracting the archive into a folder named after it, as Windows' Extract All
  does by default, puts them where the Markdown links: `attachments-<n>/<seq>/<name>`. Each name is
  made safe on Windows, its refused and control characters replaced, its trailing dots and spaces
  removed, a reserved device name prefixed, COM0 to COM9, LPT0 to LPT9 and their superscript forms
  among them, its stem shortened to fit 255 UTF-16 code units, and a name meeting an earlier one of
  the message's regardless of case numbered; the archive and the link use the same name, the link's
  text the file's own.
- **The archive.** `zip.ts` writes a ZIP archive with every file stored, under UTF-8 names, marked
  as made on Unix so Info-ZIP's `unzip` reads the names as UTF-8 too, without ZIP64, so it refuses
  more than 65,534 files, since 65,535 marks a ZIP64 archive, or 4 GiB, which the page checks from
  the files' names and sizes before it reads any. Each file is read through its own URL (`readFile`,
  `src/api.ts`), which gives up after a minute with no bytes, into a `Blob` about a megabyte at a
  time, or a larger run where the response hands one over, so the page itself holds little of a file
  at once; where a `Blob`'s bytes live is the browser's choice, Chromium's, in the operator's
  browsers, outside the page's memory, while Firefox may keep one built in the page in its process;
  its CRC-32 is then taken from the `Blob`'s stream. The archive is a `Blob` of its headers and
  those files' `Blob`s, never copied.
- **Downloads.** Both download as a `blob:` URL of what the page made, typed `text/markdown` or
  `application/zip`, through a link with the `download` attribute, so nothing navigates to it; only
  the page's script holds the URL, revoked a minute later. Opened by hand, the Markdown would show
  as plain text and the archive would download.
- **Printing.** Printing renders a copy of the thread's live messages, read-only and in full, hidden
  on screen, adding one message a task, its diagrams drawn in Mermaid's light theme
  (`LightDiagrams`, `src/markdown/Diagram.tsx`), and opens the print dialog once its diagrams are
  drawn and its long text parsed, nothing in it left `aria-busy`, or 20 seconds pass. The copy stays
  until the next print or until the page goes, since Android's Chrome may report the dialog closed
  before it has printed; a print the export did not start drops it at `beforeprint`, so the
  browser's own print prints the page, and ends a print still being prepared, from the press through
  reading the thread and building the copy, without opening the dialog. The print stylesheet, at the
  end of `src/styles.css`, leaves the page's controls and chrome off paper and, while the copy is
  there, prints it under the thread's head in place of the page's messages. The dark scheme's colors
  apply on screen alone.

### Dictation

Dictation (`src/voice/Dictation.tsx`) shows in the composer, the new-thread sheet and an ask's card,
and in Settings' Try it, while the settings the page read when it opened say voice is on and the
browser has a `MediaRecorder` for `audio/webm;codecs=opus`, `audio/mp4` or `audio/ogg;codecs=opus`,
tried in that order. [A thread](web-ui.md#a-thread) describes it for the operator, and the file's
comments its controls and where focus goes, and its callers' what each shows of them.

- **Recording.** It records at 32 kbit/s with a one-second timeslice, so it can count the data, and
  stops at five minutes by the clock or 1.9 MiB of data, which keeps a recording within the API's
  body cap.
- **Sending.** A recording under the API's 1,000 bytes is not sent, and reads as nothing heard. The
  upload declares the type the recorder was asked for and waits up to two minutes.
- **The draft.** A recording counts from the moment the microphone is asked for until it is done
  with, refused or failed: one opening, recording, or awaiting a transcription or a retry, in the
  composer or on an ask's card, holds the composer's draft open, so its stale-write check counts
  from when the recording started.
- **The text.** `useDictationInto` puts the text in at the caret of the caller's box that last had
  focus, unless the draft was discarded meanwhile: the thread page counts the drafts its composer
  ends, which the composer's and the cards' dictation check a transcript against. Dictate waits
  while a message is on its way, since the draft a recording would be for may be the one sent.

### Read aloud

Read aloud (`src/voice/speech.ts`) speaks one message at a time through `speechSynthesis`, as
[A thread](web-ui.md#a-thread) describes. Its comments say how a message becomes the sentences it
speaks: its text and detail block by block, as the Markdown renderer parses them, naming code blocks
and diagrams instead of reading them, then its asks and answers. It speaks at once when their parses
are at hand, as a short text's always is, and otherwise once they are parsed, offering **Stop**
meanwhile. An utterance that fails other than by being cut off says once, under the message, that
the device could not read it, until anything is read or stopped.

### Browser tests

The browser tests, in `e2e/`, start the built server, serving its built web UI over TLS, and drive
it in Chromium with virtual passkey authenticators and Chromium's fake microphone.
[CONTRIBUTING.md](../CONTRIBUTING.md#working-on-one-component) "Working on one component" says how
they reach the server. Each `*.spec.ts` opens with a comment that says what it checks.

## Generated plugins

`apps/agent-plugin/plugin.json` and `apps/agent-plugin/skills/` are the only plugin sources.
`scripts/generate-plugins.sh` renders them into `out/claude-plugin/`, `out/codex-plugin/`,
`out/antigravity-plugin/`, `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json`.
Grok Build installs the Claude Code plugin as it is, reading its manifest, `.mcp.json` and skills.
Antigravity has no catalog of a repository's, so it installs its plugin from a checkout. The outputs
are committed, and CI fails if they drift from their sources. Installing the plugins from the
repository's marketplace is in daily use on Claude Code; on Codex, the live tests' basic
plugin-integration prompts exercise it. Grok Build and Antigravity have passed the operator's smoke
test on their own machine.

Each plugin carries the usage skill and declares one MCP server, the bridge, in `.mcp.json` at the
plugin root, or, for Antigravity, `mcp_config.json`. The definition names the bridge's package, and
the generator pins it to the plugin's version: `npx -y @wayfarerlabs/agention-mcp@<version>`. Claude
Code passes the server its whole environment. Codex passes a server only a few common variables,
such as `HOME` and `PATH`, and those the server lists, so the Codex declaration lists the bridge's
configuration variables: `AGENTION_AGENT`, `AGENTION_CONNECT`, `AGENTION_SESSION`, `AGENTION_URL`,
`AGENTWORKS_AGENT`, `AGENTWORKS_SESSION` and `NODE_EXTRA_CA_CERTS`. The definition's
`toolTimeoutSeconds`, 600, becomes the Codex declaration's `tool_timeout_sec`, since Codex ends a
tool call after 60 seconds by default and a file's transfer can take longer; Claude Code's plugin
format has no such setting. Antigravity reads a plugin's MCP servers from `mcp_config.json` at its
root rather than `.mcp.json`, where the same 600 becomes the server's `timeoutSeconds`, above its
default of 180 seconds; it finds a plugin's skills in its `skills` directory, so its manifest names
none, which would add that directory a second time.

The generator owns those output paths and replaces them wholesale, never writing through a symlink.
For development it also renders plugins that run the bridge from a packed tarball instead, into a
new directory that it creates, so they cannot overwrite the committed plugins or anything else.

## Versions

One version covers the server, the bridge, the command line client, and the plugins. A release sets
it, in the same pull request, in the root and published `package.json` files, the lockfile, the
plugin definition and every generated manifest, the bridge's package spec in every generated MCP
declaration, and the operator guide's pinned commands, so the generated outputs stay current without
regeneration. A `v*` tag runs `.github/workflows/release.yml`, which publishes every package through
npm's trusted publishing, as [CONTRIBUTING.md](../CONTRIBUTING.md#releasing) describes.

The server reports the version in its own `package.json`, which its bundle embeds
([Source and packages](#source-and-packages)): `agention version` prints it, each audit event names
it as its product's, and a signed-in browser's session state carries it, which Settings shows
([Web UI](#web-ui)). No unauthenticated answer carries it. Run from source between releases, the
server reports the last release's version.

The general API has a version of its own, which a release bumps only when it changes the API's
contract, as [Versions of the APIs](#versions-of-the-apis) describes. The sessions view marks a live
session whose bridge's version is behind the server's, or one the server refuses, and a bridge's
`register` answer asks the agent to have the operator update it when it is behind, so each side
tells the operator when a bridge needs updating
([Presence, quiet and stranded](#presence-quiet-and-stranded),
[General API version](#general-api-version)).
