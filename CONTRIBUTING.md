# Contributing

Contributions of every size are welcome, from typo fixes to features. For anything beyond a small
fix, please open an issue or discussion first so the approach can be agreed before you invest in it.

Agention holds a high bar for design, code and documentation. This guide explains what a change
needs before it can merge.

## Prerequisites

- **Node.js** at the exact version in [`.node-version`](.node-version), with the npm it bundles.
  Version managers such as mise and asdf can read `.node-version` once their idiomatic (legacy)
  version file support is enabled for Node.
- **Git** and **Bash**.

Install the locked npm dependencies once, and again whenever `package-lock.json` changes:

```bash
npm ci --ignore-scripts
```

`.npmrc` also disables lifecycle scripts for every npm command, so no dependency's install script
ever runs. `scripts/check.sh` runs `npm ci` itself as its first gate.

The browser gate needs Chromium's headless shell, at the version the lockfile pins. Install it once
after installing the dependencies, and again when the `@playwright/test` version changes:

```bash
npx playwright install --only-shell chromium
```

On Linux, `npx playwright install --with-deps --only-shell chromium` also installs the system
libraries it needs, as CI does.

## Repository structure

Every component is an npm workspace, listed in the root `package.json`, and one root
`package-lock.json` locks them all. The root `package.json` also holds the repository's own tools:
TypeScript, Vitest, esbuild, Prettier, markdownlint-cli2 and cspell.

| Workspace                | Package                                          | What it is                                            |
| ------------------------ | ------------------------------------------------ | ----------------------------------------------------- |
| `packages/api`           | `@wayfarerlabs/agention-api` (private)           | The API contract: request and response schemas        |
| `packages/build`         | `@wayfarerlabs/agention-build` (private)         | The bundle build the published packages use           |
| `packages/private-files` | `@wayfarerlabs/agention-private-files` (private) | The private-file rule the server and the bridge share |
| `apps/server`            | `@wayfarerlabs/agention`                         | The server and the `agention` operator CLI            |
| `apps/bridge`            | `@wayfarerlabs/agention-mcp`                     | The agent bridge, the `agention-mcp` command          |
| `apps/web`               | `@wayfarerlabs/agention-web` (private)           | The React web UI, built with Vite                     |
| `apps/agent-plugin`      | `@wayfarerlabs/agention-agent-plugin` (private)  | The canonical plugin definition and its generator     |

`@wayfarerlabs/agention-api` has no build step: its `exports` point at its TypeScript source, so a
workspace that imports it type-checks against the contract itself, and a change to the contract
fails the type check of every side it breaks.

A workspace that imports another declares it in its `package.json` with the range `*`. The published
packages declare it under `devDependencies`, like everything else their bundles include (see
[Dependencies](#dependencies)).

### TypeScript

Node runs the TypeScript sources directly by stripping their types, in development and for the
plugin generator; Vitest compiles them for the tests. Each workspace's `tsconfig.json` extends
[`tsconfig.base.json`](tsconfig.base.json), which keeps every source runnable under Node:

- only erasable syntax (`erasableSyntaxOnly`): no enums, namespaces or parameter properties;
- type-only imports and exports marked with `type` (`verbatimModuleSyntax`);
- relative imports name the `.ts` file they import, such as `./cli.ts`.

The base configuration is strict, including `noUncheckedIndexedAccess` and
`exactOptionalPropertyTypes`. The web UI overrides only what a browser bundle needs.

## Building

The server and the bridge each build into a single-file esbuild bundle, which is what their npm
packages contain, through `packages/build`. The server's build first builds the web UI, with Vite
and then, through `packages/build`, the diagram frame's script and the service worker's, and copies
it into `apps/server/web/`, which the server package ships and serves. Beside each bundle the build
writes `THIRD-PARTY-NOTICES.txt`, the license of every npm package the bundle includes and, for the
server, of every package in the web UI's build and of the Material Symbols its icons copy. Each
bundle also includes its package's `package.json`, so it reports the version it was built at:

```bash
npm run -w apps/server build      # apps/web/dist/, apps/server/web/, apps/server/dist/agention.js
node apps/server/dist/agention.js version

npm run -w apps/bridge build      # apps/bridge/dist/agention-mcp.js
node apps/bridge/dist/agention-mcp.js --version

npm run -w apps/web build         # apps/web/dist/ alone
```

During development you can run a command from source instead, for example
`node apps/server/src/main.ts version`. Run from source, the server serves the web UI in
`apps/server/web/` if a build put one there, and a placeholder page otherwise.

## Checks

`scripts/check.sh` runs every gate CI requires, in CI's order. CI runs the same script, so a local
pass means CI will pass the same checks.

```bash
scripts/check.sh                  # everything CI runs
scripts/check.sh --fast           # skips the agent compatibility gate, the builds and the browser gate
scripts/check.sh --packages DIR   # only the install and the build, keeping the checked tarballs in DIR
```

| Gate                 | What it guards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependency integrity | A clean install matching the lockfile's checksums, and npm registry signatures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Format and lint      | Formatting, Markdown structure and spelling (`scripts/lint-files.sh`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Types                | `tsc --noEmit` in every workspace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Tests                | The Vitest suite of every workspace, the committed OpenAPI document matching the code's among them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Vulnerabilities      | Known advisories of high severity or above in npm dependencies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Plugin drift         | Committed plugin outputs match their sources                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| SDD records          | A completed plan checkbox in `docs/sdd/` never changes once merged, and a locked SDD changes only its `locked.md` (`scripts/check-sdd.sh`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Agent compatibility  | Every released bridge, installed from npm with its signatures and provenance checked, is refused with the fix if it calls the agent API, recording only its version once its key is approved, or drives every tool it has against the server at HEAD if it calls the general API (`scripts/check-agent-compatibility.sh`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Build                | Both bundles, the server's with the web UI; each package, installed from its tarball, runs and prints its version, and the server serves its web UI and begins a passkey sign-in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Browser              | The web UI, served by the built server over TLS, in Chromium with virtual passkey authenticators: the server's name, the web app manifest as Chromium reads it and its icons, passkey link and sign-in, a second passkey, approval and the Sessions tab's count of registrations waiting, answers, a message's detail, a write messages overtook offering them, a draft kept across the Sessions tab and a reload until discarded, Send kept on a short phone's screen, After sending archiving a thread and going on, its controls on one line at 320 pixels, and the way back under the composer, Markdown, hostile text, unread marks and the Threads tab's count of unread threads, a tap with a message on screen reading it, archiving and the divider after what was archived once unfolded, at a phone's width too, the list's filters, their counts, how many threads they keep at the right of the row above the first thread, its search box, one search with the sheet's, fitting beside a thread and at a phone's width, its order, the order's direction and grouping, a grouped header folding by a click on its bar and its label adding its session to the filters, moving through the list, opening a thread and returning from the keyboard, the threads above and below and where archiving goes, alike beside the list and at a phone's width, from the list or a link, and back to the list at its end, New thread in the banner picking a session, those the list's filters keep first, and starting a thread on it, at 320 pixels too, and the sessions view, at a phone's width too, with a session's status and log, a row opening its session beside the rows by a click on its title at a desktop's width, each session at its own address, Back between them, and each on a page of its own at a phone's width, its search, from `/`, narrowing to an agent chosen as a chip and opening the session chosen,the registrations waiting in rows above the agents, each with a page of its own, and its form going on as it is across that width, its folds by group, a group created and tags picked in their pickers, beside the menu on a wide screen and as a sheet on a phone, a group's and a tag's links to their threads and the links to stranded threads, a thread started there with a file and stranded's reason; the divider beside the list, dragged with the mouse and a finger and moved by its keys to a width kept across a reload and for the sessions' rows, a click alone keeping nothing, within both panes' minimums as the window narrows and after a reload, moved to its narrowest and widest by `Home` and `End`, returned to the default by `Enter` and a double-click, its keyboard focus showing in forced colors, and absent at a phone's width; saved views, a list saved from the list's head and opened in another browser, current with its filters in another order, replaced only once asked, opened with `g v` from a thread beside the list and on a phone, where saving and replacing fit too, kept narrow once a group or tag it names is removed, and renamed and removed in Settings; folding, the thread list grouped by Group and the Sessions tab folded whole from a thread or a row, moved through by letter and by arrow, opened a level at a time down to a thread or a session and folded back up, by key and by pointer, a header arriving after Fold all folded, `x`, `I`, and `U` changing nothing on a header, and the arrows scrolling the thread beside the list; notifications, a device turned on and off in Settings, stopped once removed from another browser, a push delivered to the service worker and what it shows, and a click opening its thread in a web UI window rather than the API's documentation, a new window with no web UI open, and sign-in first when signed out, the Notify switch with a refused filter's reason, Replace's and Remove's questions for a view that notifies, and the page closing the notifications of threads read or settled while it is open, keeping an unread thread's; settled threads, a Settled thread's row and head naming who settled it down to 320 pixels, the row's and the head's Settled flag at a phone's width and a desktop's, at contrast in both themes, and a session's and an agent's counts of them opening them, and clearing them by the Settled filter, select all, and read and archive beside a thread; sessions whose bridge is behind the server, served, or too old or too new for it, refused on a call, each marked in its problem's tone on its row and counted on its agent's header, said in full only open beside the rows, and its errors alone counted on the Sessions tab, and none of it once each calls at the server's version; diagrams drawn in their sandboxed frame against hostile sources, falling back to their source, and in the viewer at a phone's width; Settings in sections, at a desktop's width and a phone's, with the groups ordered by their buttons and by dragging, with voice set up and tried, dictation through Chromium's fake microphone and a stub transcription provider, at a phone's width too, reading a message aloud, storage shown, and an API key created, its secret shown once and copied, used on the general API within its scope and refused once revoked, at a phone's width too; the audit log in Settings (`apps/web/e2e/audit-log.spec.ts`), its sink shown as configured, a key's writes found by narrowing to the key and in its Recent activity, and an event opened at a phone's width;and attachments: a file attached and an image pasted, Attach's menu on a touch device at a phone's width, each item its own picker, arriving with the message and in the thread's files, images, video, audio and text shown in place, a PDF opening in a tab, a missing file marked, every file downloading under its name, and HTML and script bytes declared as each served type running nothing in the page or opened on their own, a file left unsent kept with the draft as the page is left; drafts on the server: a reply with an answer, notes, and a file finished in another browser, two pages of one draft offering the newer, words written offline saved once back online, the Draft filter finding an archived thread, drafts a browser kept before the server did moved from two browsers, a new thread's draft found on another browser, and a copy not yet saved forgotten at sign-out; a thread holding still while the operator writes, messages that arrive waiting until shown, and an ask revised meanwhile keeping the operator's notes to move to the new ask; reading as seen, opening a thread and a jump the page makes reading nothing, a scroll that never brings a new message on screen leaving it unread, scrolling to it and pausing reading it, and Mark read on the thread; and Send and the Send row's checkbox taking the first press while typing, with the thread's bar resting |

Read [`scripts/check.sh`](scripts/check.sh) for the exact commands; it is the single definition of
the gates.

The install, signature, vulnerability and agent compatibility checks need network access. The agent
compatibility gate also needs the repository's release tags, which a clone may lack; fetch them with
`git fetch --tags`. A local Node version that differs from `.node-version` produces a warning, not a
failure, since CI checks on the pinned version, and on the oldest supported Node as well.

### Formatting and spelling

Format and lint every file you change:

```bash
scripts/lint-files.sh --fix
```

`--fix` applies Prettier and the markdownlint fixes it can, then re-checks. cspell cannot fix
anything: correct the spelling, or add a genuine word to `.cspell.json`.

### Working on one component

Each workspace has its own scripts for work on it alone:

```bash
npm run -w apps/server test        # Vitest, for any workspace
npm run -w apps/server typecheck   # tsc --noEmit, for any workspace
npm run -w apps/web test:browser   # the browser tests, against the server's last build
```

The server's and the bridge's tests each run in a `TMPDIR` of their own, and the run fails if they
leave anything in it (`apps/server/src/test-tmpdir.ts`). A server test takes a temporary directory
from `testDirectory` (`apps/server/src/test-directory.ts`), which removes it once the test finishes,
pass or fail, and a test that makes a store or server fixture closes it in `afterEach`, as a bridge
test closes its `BridgeHarness`. A run that is killed, or a watch session until it exits, leaves its
`agention-tests-*` directory in the outer `TMPDIR`.

A store or server fixture's database is a copy of one that each test file's process migrates once
(`apps/server/src/database/test-database.ts`), so a test pays for no migrations of its own. A test
whose subject is opening or migrating a database calls `Database.open` on a new file itself.

The web UI talks only to the server that serves it, and passkeys need that server's HTTPS origin, so
try UI changes by building the server package and running it as the
[operator guide](docs/operator-guide.md#running-the-server) describes.

The browser tests start the built server themselves, serving its built web UI over TLS at
`https://agention.test:<port>`, and drive it in Chromium with CDP virtual authenticators. Passkeys
need a domain name and a secure context, so Chromium resolves `agention.test` to the loopback
address with `--host-resolver-rules` and trusts the certificate made for that name at run time by
its public key with `--ignore-certificate-errors-spki-list`. That makes the page a real secure
context rather than one that bypasses a certificate error.

### Generated plugins

The Claude Code, Codex and Antigravity plugins under `out/` and the catalogs in `.claude-plugin/`
and `.agents/plugins/` are generated from `apps/agent-plugin/plugin.json` and
`apps/agent-plugin/skills/` by `apps/agent-plugin/gen/`, which Node runs directly. Never edit the
outputs by hand. After changing the sources or the generator, regenerate and commit the outputs in
the same change:

```bash
scripts/generate-plugins.sh
```

To try an unreleased bridge on a host, pack it and render the plugins against the tarball, each time
into a new directory of your own:

```bash
dev="${XDG_CACHE_HOME:-$HOME/.cache}/agention-dev"
mkdir -p "$dev"
render="$(mktemp -d "$dev/XXXXXX")"
npm run -w apps/bridge build
tarball="$(npm pack --silent -w apps/bridge --pack-destination "$render")"
scripts/generate-plugins.sh --bridge-package "$render/$tarball" --out "$render/plugins"
```

The plugins it writes run the bridge with `npx -y --package=<tarball> agention-mcp`, and differ from
the committed plugins in nothing else. Depending on the npm version, npx can keep running a bridge
it installed earlier from the same tarball path, so each render packs into a new directory; the
generator also refuses an `--out` that already exists.

`$render/plugins` is laid out like the repository, with each host's catalog: add it to Claude Code
or Codex as a local plugin marketplace and install `agention` from it. Grok Build and Antigravity,
not yet tried this way, install a plugin's directory itself:
`grok plugin install "$render/plugins/out/claude-plugin" --trust` and
`agy plugin install "$render/plugins/out/antigravity-plugin"`, after uninstalling any release of the
plugin there, since both go by the name `agention`. When you are done, uninstall the plugin and
remove the marketplace from the host, then delete the directory.

The committed plugins run `npx -y @wayfarerlabs/agention-mcp@<version>`. A host started inside a
checkout of this repository runs that command in the checkout, where npx finds the workspace package
of the same name and version and runs it instead of the published one. Until the bridge is built and
linked there, it fails with `agention-mcp: not found`. To use an installed plugin while working
here, either start the host in a checkout of a commit that predates the bridge workspace, or build
and link the bridge:

```bash
npm ci
npm run -w apps/bridge build
npm rebuild -w apps/bridge
```

npm links a workspace's command only when its target exists, so the rebuild is what links it. The
host then runs this checkout's build, with the session's Agention key, until you rebuild and the
host restarts the bridge, so build only code you trust.

### Generated API document

`docs/api/openapi.json`, the OpenAPI document of the general API, is generated from the server's
operation declarations and the `packages/api` schemas they use, by
`apps/server/generate-api-docs.ts`, which Node runs directly. Never edit it by hand. After changing
an operation or a schema one uses, regenerate it and commit it in the same change, so the contract's
change is reviewed as a diff:

```bash
scripts/generate-api-docs.sh
```

A test in the server's suite, `apps/server/src/http/api-docs.test.ts`, fails while the committed
document differs from what generation would write, so the Tests gate catches a stale one.
`agention serve --api-docs` serves the document, and a page rendered from it, as
[the general API's guide](docs/operator-api.md#reference) describes.

### README screenshots

The screenshots in `docs/images/`, which the README and the server package's page show, are taken by
`apps/web/e2e/readme-screenshots.ts`, of a server it starts and fills with demonstration threads.
When a view they show changes, build the server, retake them and commit them with the change:

```bash
npm run -w apps/server build
scripts/generate-screenshots.sh
```

No gate retakes or compares them: whether a picture still shows the product is a review question.

### App icons

The app icons the web app manifest names, in `apps/web/public/icons/`, are drawn by
`apps/web/generate-icons.ts` in the browser tests' Chromium shell, from
`apps/web/public/favicon.svg` and `apps/web/icons/maskable.svg`, the version a phone's launcher cuts
its own shape from. When either source changes, redraw them and commit them with the change:

```bash
scripts/generate-icons.sh
```

Drawing them again from the same sources, in the Chromium shell the pinned Playwright installs,
writes the same files. No gate redraws or compares them, as for the screenshots.

### The general API

The general API's version is `generalApi` in `packages/api/src/general-api.ts`, which every request
states and every answer carries in `Agention-API`; `oldest` is the oldest version the server still
serves. A released version never changes: the first change to the general API's contract after a
release, a new operation, a new field, or a change in what a field or value means, bumps `version`
by one, and later changes before the next release join that version in place
([ADR 0013](docs/adrs/0013-general-api-versions-change-only-between-releases.md)), since the
operator's programs and agents' bridges alike run whatever they were written against, and agents run
whatever bridge their plugin pins; [ADR 0005](docs/adrs/0005-operator-api-meaning-before-1-0.md)'s
change of meaning in place does not apply to it. `oldest` moves only by a maintainer's decision, and
a field added while an older version is still served is left out of an answer to a request stating
that version, which the operation answering it declares as its `olderAnswer`
(`apps/server/src/http/operations.ts`), naming the version that added the field. Rows added rather
than fields, as test threads are, the store leaves out instead, keyed on the version
`generalApiAddedIn` (`packages/api/src/general-api.ts`) names. A change to who may call an operation
is not a change to the contract: it is a change to the authorization policy
(`apps/server/src/policy.ts`), which no operation's declaration or the OpenAPI document carries.

### The agent API

The bridge calls the general API, and the agent API it called before is no longer served. Every
request to `/api/agent` or a path under it, of any method, is refused before the server reads its
body, and before the body checks, with `unsupported_version` and the fix: update the Agention plugin
and restart the session (`apps/server/src/http/agent-api-retired.ts`), stating
`Agention-Agent-API: 10` so those bridges relay it, as
[the architecture's HTTP API](docs/architecture.md#http-api) explains. Before refusing, it checks a
token those bridges made against an approved registration's key and, if it holds, records on its
session the agent API version the request states, so the sessions view marks that bridge too old; it
records nothing else, and the answer is the same either way.

The agent compatibility gate holds the rule for every released bridge. For each `v*` tag reachable
from HEAD and not on HEAD itself, `scripts/check-agent-compatibility.sh` installs that release's
bridge from npm by its exact version into a scratch directory, with the seven-day wait off (see
[Dependencies](#dependencies)), and checks its registry signatures and provenance with
`npm audit signatures`. The bridge's suite, `apps/bridge/src/released-bridges.compat.ts`, then
starts each installed bundle as an agent host would, over standard input and output, against the
server at HEAD, whose other session's threads come first so a thread's number differs from its
number within the session, and decides each release by where its first request goes. A release
calling the agent API, as every bridge released before the bridge moved to the general API does,
must be refused on `register` and on a second tool with `unsupported_version`, which it relays only
when the server states the agent API header it expects, and nothing recorded: no registration, audit
event, failure, session seen or version. Its key then approved, as a current bridge would have it,
its next call is refused alike and records on its session the agent API version it states and
nothing else, which the sessions read shows as too old. A release calling the general API is driven
through register, approval and every tool, with the fields it sends: asks and answers, a withdrawal,
a replacement, a stale write, a later message's ask, topic, detail and references, a reference to
another thread, the list's filters and waits. It also reads messages carrying files, the operator's,
which wakes its wait, and one of its own it replaces without keeping the file, with the messages'
`attachments` and the thread's file totals passing through, drives `file_get` and `file_upload`,
names pull requests and branches, replaces them and lists its threads by them, and reads the summary
of a thread naming one pull request, which the operator settles, from a thread read, a list, and a
wait, with its `links` and `settled_by`, and the settling message's `settles`; it settles a thread
of its own, which the operator's reply ends. A release with `message_test` schedules a test message,
which reaches its wait marked as a test; a release from before test messages never sees the test
thread its session's current bridge starts, in its wait, its list or a read. Any refusal of valid
input fails it, and so does any answer the release cannot read. A tag whose version npm does not
have yet, as for a minute after a release, fails it too, named with npm's own error, and so does a
clone without tags. A new tool or field joins the suite. `scripts/check.sh --fast` skips the gate,
which needs the network.

## Dependencies

- Pin every dependency exactly. npm packages are pinned by exact versions in the workspaces'
  `package.json` files and by the single root `package-lock.json`; there are no separate version
  files. GitHub Actions are pinned by full commit SHA with the version in a comment.
- No dependency may need an install script, since lifecycle scripts never run. That rules out native
  addons; tools with native binaries, such as esbuild and TypeScript, ship them as optional platform
  packages that work without one.
- The server and bridge packages are bundles that declare no dependencies, so installing them
  resolves nothing beyond what the lockfile built. They list everything their bundles include, other
  workspaces too, under `devDependencies`; the build gate fails a published package that declares
  `dependencies`, `optionalDependencies`, `peerDependencies` or bundled dependencies.
- Each published package ships a copy of the repository's `LICENSE`, its own `README.md`, which npm
  shows as the package's page, and, beside its bundle, the license notices of the npm packages the
  bundle includes. The build gate checks all three are in the tarball and that the `LICENSE` copy
  matches.
- A package a bundle includes may have inlined other npm packages in its own build, as the MCP SDK
  builds in its JSON Schema validator. The build's notice check names each one whose license notice
  it cannot find; pin each it names under the bundling package's `devDependencies` at the inlined
  version, so its license notice ships and the vulnerability check covers it, and pin no others.
  Those pins move only with the package that carries them inlined, so `.github/dependabot.yml`
  ignores them, and upgrading that package means updating them in the same change.
- The server's tests validate the audit log's events against OCSF's JSON Schemas with `ajv`, pinned
  under the server's `devDependencies` at 8.20.0, the newest release past the seven-day wait when it
  was added (2026-11-26), with a verified registry signature and no provenance attestation. The
  bridge's own `ajv` pin, at the version the MCP SDK carries inlined, stays where it is, so the tree
  holds a copy of each. Dependabot's ignore for the bridge's pin also covers the server's, so a
  deliberate update moves the server's by hand, under the same wait. Only the tests run it, on the
  schemas in their fixtures, so the residual `fast-uri` advisories below reach nothing through it
  either.
- The server's tests decrypt what the server sends as Web Push with `http_ece`, Martin Thomson's
  implementation of the encrypted content coding (RFC 8188) and Web Push's keying (RFC 8291), an
  implementation independent of ours that derives its keys through its own HMAC rather than Node's
  HKDF. It is pinned under the server's `devDependencies` at 1.2.1, the newest release and well past
  the seven-day wait when it was added (2026-11-27), MIT-licensed, with no dependencies of its own,
  a verified registry signature, no provenance attestation, and no known advisories. Only the tests
  import it, so the server's bundle never includes it.
- Every package a bundle includes ships with its license text, and the build fails for one whose
  notice would carry none. When a package's own files do not give the build what its notice needs,
  `suppliedNotices` in `packages/build/src/supplied-notices.ts` holds that text for its version,
  quoted from the package: license terms that live only in its README, or in a license file the Vite
  build does not read, such as `MIT-License.txt`. A package under the Eclipse Public License always
  needs an entry, since it must keep the copyright notices in its code, which minification strips,
  and come with a statement of where its source code is available; the build fails for one whose
  license field or license file names the EPL and that has none, and the diagram frame's script
  carries that text too. Adding or upgrading such a package means writing its entry for the new
  version; a test fails while an entry names a version that is not installed or quotes text its
  package's files do not contain.
- When adding or upgrading, choose the newest stable release that is at least seven days old, check
  its advisories and provenance, and change the manifest and lockfile together. The wait gives a
  broken or compromised release time to be caught. `.npmrc` sets npm's `min-release-age` to 7, so an
  install resolves only releases at least seven days old across the whole tree, and Dependabot waits
  as long before proposing one. Apply the same wait by hand to Node.js and the GitHub Actions.
  `.node-version` follows Node.js's current LTS line, 26, which builds, checks and publishes the
  packages. CI also runs the fast checks on the oldest line the published packages support, 24
  (their `engines`), at the exact version in `.github/workflows/ci.yml`. `@types/node` follows that
  oldest line, so the types refuse an API newer than it, and Dependabot ignores its major updates.
- The agent compatibility gate ([The agent API](#the-agent-api)) installs Agention's own released
  bridges with the wait turned off, since it checks a release as soon as it is published; that one
  install is the only exception. The bridge is a bundle that declares no dependencies, so nothing
  else resolves.
- A security fix may skip the wait. When a published advisory affects a pinned or locked version and
  no fixed release in the release line in use is seven days old, take the first fixed release and
  only the new releases it requires, pinned exactly, and add each npm package among them to
  `min-release-age-exclude` in `.npmrc`. Record the advisory and the releases in this list, and
  remove the record and the exclusions at the first deliberate update after the releases turn seven
  days old.
- `cross-spawn` is locked at 7.1.1, published 2026-11-28, ahead of the seven-day wait, for
  `GHSA-ghv9-86vm-4v8m` (critical), first fixed in 7.1.0, and `GHSA-w3gc-668g-rf8f` (high), which
  7.1.0 left open and 7.1.1 fixes. `.npmrc` excludes `cross-spawn` from the wait. It comes from
  `@modelcontextprotocol/client`, whose `^7.0.5` range already admits 7.1.1, so only the lockfile
  moved. Only the bridge's tests run it, and both advisories affect Windows alone. 7.1.1 has a
  verified registry signature and no provenance attestation. Remove this entry and the exclusion at
  the first deliberate update on or after 2026-12-06.
- An `overrides` entry in the root `package.json` replaces a vulnerable transitive dependency that
  its parent pins exactly, with the parent named so the override reaches nothing else, at the
  release closest to the parent's pin that fixes the advisory. Remove it once the parent depends on
  a fixed version: an override left behind keeps forcing that version on later releases of the
  parent, which may need another.
- The web UI's icons are Material Symbols path data copied into `apps/web/src/icons.tsx`, whose
  header says how to add one. The npm packages of Material Symbols SVGs, `@material-symbols/svg-*`,
  carry only the 48-pixel optical size, whose strokes are thinner, so the icons come from Google's
  repository instead. It tags no release carrying Material Symbols, so the pin is a commit of its
  default branch, that of 2026-10-23, which `apps/server/build.ts` records. Dependabot does not see
  the icons: moving them to a newer commit, one at least seven days old, updates every icon, the
  commit and its date, and the license copy together.
- A dependency that shapes the architecture or the supply chain (a framework, an authentication or
  storage library) gets an ADR recording the choice and its alternatives.
- Dependabot proposes weekly updates. Review them like any other change.
- Advisories below the vulnerability gate's threshold that remain, and why:
  - `fast-uri` (`GHSA-w74x-v6f9-j3xg` and `GHSA-wjr9-j795-jxcr`, moderate; `GHSA-xhq7-xmqj-769h` and
    `GHSA-333x-w4r6-6crp`, low), in the copy inlined in `@modelcontextprotocol/server`, which the
    bridge bundles. The bridge registers no output schemas and uses no elicitation, so nothing
    reaches the affected code. It moves with that package, once a release carries a fixed
    `fast-uri`.
  - `katex` (`GHSA-238p-pmpm-9mq7`, low), reached through markdownlint-cli2, which only reads this
    repository's own Markdown. Every fixed release is outside micromark-extension-math's `^0.16.0`
    range, so it stays until markdownlint takes the fix.

## Commits and pull requests

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/). release-please
reads them to choose the next version and write `CHANGELOG.md`, so the type matters: `feat` and
`fix` appear in the changelog, and a `BREAKING CHANGE:` footer marks a breaking change. Keep each
footer to one paragraph.

Pull requests merge with a merge commit, whose message GitHub fills with the pull request's title.
release-please reads every Conventional Commits line in a commit's message as a change, so a pull
request's title is plain words, such as "Rework the skill around the bridge", never a commit type
such as `fix(plugin):`, which would list its change a second time; the commits carry the types.

Agention is pre-1.0. Releases start at 0.1.0; until 1.0.0, `feat` and breaking changes bump the
minor version and `fix` bumps the patch version, so no change bumps the major version on its own. A
maintainer cuts 1.0.0 deliberately, with a `Release-As: 1.0.0` footer on a commit to `main`.

One version covers the server, the bridge and the plugins. The release pull request writes it
everywhere it appears (the root and published `package.json` files, the lockfile, the plugin
definition and generated plugins, including the bridge's package spec, and the operator guide's
pinned commands), so never change a version by hand. In `docs/operator-guide.md` it rewrites the
first version on each line between a `x-release-please-start-version` comment and the next
`x-release-please-end`, so a pinned example goes in a code block or a link definition inside such a
pair, one version to a line, and never in wrapped prose, which a longer version would rewrap.

A pull request should:

- do one thing, explained in its description;
- pass `scripts/check.sh`;
- include tests for changed behavior, written against behavior at a boundary rather than the shape
  of the implementation;
- update the documentation that the change makes stale, in the same pull request;
- add or supersede an ADR when it makes or changes a significant decision.

## Releasing

Maintainers release from `main`, and only CI publishes:

1. Changes land on `main` with Conventional Commit messages, and release-please keeps a release pull
   request open that sets the next version everywhere it appears and writes its changelog entry.
2. Merging the release pull request tags its commit `vX.Y.Z` and publishes the GitHub release. That
   merge is a release's human approval; CI publishes with no further step.
3. The tag starts [`release.yml`](.github/workflows/release.yml). Its build job refuses a tag that
   is not the version of both packages and of the plugin definition, runs
   `scripts/check.sh --packages DIR`, and uploads the tarballs it checked and kept in `DIR` as the
   run's artifact. Its publish job, the only one that can publish, runs no repository code: it
   publishes those tarballs, `@wayfarerlabs/agention-mcp` first and then `@wayfarerlabs/agention`,
   through npm's trusted publishing, with provenance and no token. A version already on npm is
   skipped, so a run that failed part way finishes with **Re-run failed jobs**, which reuses the
   build's artifact while the repository keeps it, 90 days by default. **Re-run all jobs** would
   upload the artifact again, which collides with the one the first build uploaded.
4. The committed plugins already pin the new bridge, since the release pull request updated them
   with everything else. Until the release workflow has published it, a plugin installed from `main`
   names a bridge version npm does not have yet, so fix a failed release promptly.

### Checking a release

Run these outside a checkout of this repository, where the last would run the workspace's bridge
instead of the published one.

```bash
npm view @wayfarerlabs/agention@X.Y.Z dist.attestations.provenance.predicateType
npm view @wayfarerlabs/agention-mcp@X.Y.Z dist.attestations.provenance.predicateType
npx -y @wayfarerlabs/agention-mcp@X.Y.Z --version
```

Each package's provenance names `https://slsa.dev/provenance/v1`, and its version's page on
npmjs.com shows the provenance, with the commit and the workflow run that built it. The bridge
prints `agention-mcp X.Y.Z`.

### One-time setup

The repository's owner sets these up once, before the first release:

1. **Private vulnerability reporting.** Enable it in the repository's security settings. It is the
   channel [SECURITY.md](SECURITY.md) names, and a new public repository starts with it off.
2. **Branch protection on `main`.** Apply the branch protection Wayfarer uses across its
   repositories, or confirm it is applied: `main` takes changes only through reviewed pull requests,
   with the `ci-success` check required.
3. **The release-please GitHub App.** Create a GitHub App owned by the `WayfarerLabs` organization,
   with its webhook inactive and the repository permissions Contents and Pull requests set to read
   and write, and install it on the `agention` repository alone. Create an environment named
   `release-please` that only the `main` branch may deploy from, and set its secret
   `RELEASE_APP_PRIVATE_KEY` to a private key generated for the App. In the repository's Actions
   settings, set the variable `RELEASE_APP_CLIENT_ID` to the App's client ID; it can stay a
   repository variable, since the job's `if` reads it before any environment applies, and until it
   is set the release-please workflow is skipped. release-please opens its pull request and tags
   releases with the App's token, so CI runs on the pull request and the tag starts the release
   workflow. Then run the Release Please workflow from the Actions tab, or push to `main`, to open
   the first release pull request.
4. **The `v*` tag ruleset.** Add a repository ruleset for tags matching `v*` that restricts their
   creation, update and deletion, with the release-please App as its only bypass actor.
5. **The `npm` environment.** Create an environment named `npm` in the repository, and limit its
   deployment branches and tags to the tag pattern `v*`, with no branch.
6. **Each package's trusted publisher.** npm sets up a trusted publisher only on a package that
   exists, so each package starts as a [placeholder](#the-placeholder). Then add the package's
   trusted publisher on npmjs.com, under its Settings → Trusted publishing: GitHub Actions,
   organization `WayfarerLabs`, repository `agention`, workflow filename `release.yml`, environment
   `npm`, and `npm publish` allowed beside the `npm stage publish` npm always allows. A trusted
   publisher that has not published within two days of being added expires, so add each one within
   the two days before the release that first publishes its package.
7. **No tokens.** Once that release is out and checked, set each package's Settings → Publishing
   access to "Require two-factor authentication and disallow tokens". Trusted publishing uses no
   token, so it goes on working.

Together these let only a merged release pull request publish: only the App may create `v*` tags,
its key is usable only from `main`, which changes only through reviewed pull requests with the
required check, and only `v*` tags may use the `npm` environment that each trusted publisher names.
The repository must stay public: npm attaches provenance only to a package published from a public
repository, and the release workflow's explicit `--provenance` fails a release otherwise.

A package added later starts the same way: publish and deprecate its placeholder, add it beside the
others to the package checks in `scripts/check.sh`, to `release.yml` and to
`release-please-config.json`, add its trusted publisher within the two days before the release that
first publishes it, and disallow tokens once that release is out.

### The placeholder

A package's placeholder is version `0.0.0-placeholder`, never `0.0.0`, which the committed plugins
pin before the first release. It holds only a `package.json`. Signed in to npm (`npm login`) as a
member of the `@wayfarerlabs` organization who may publish, run this once for each package, with
`name` set to the package's name:

```bash
name=@wayfarerlabs/agention   # then @wayfarerlabs/agention-mcp
dir="$(mktemp -d)"
cat >"$dir/package.json" <<EOF
{
  "name": "$name",
  "version": "0.0.0-placeholder",
  "description": "Reserves this name for Agention, whose releases start at 0.1.0.",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/WayfarerLabs/agention.git"
  }
}
EOF
npm publish "$dir" --tag placeholder --access public --dry-run
npm publish "$dir" --tag placeholder --access public
npm deprecate "$name@0.0.0-placeholder" "This version only reserves the name. Install 0.1.0 or later."
npm view "$name" dist-tags
rm -r "$dir"
```

The dry run shows what will be published. npm publishes a prerelease version only under a tag named
with `--tag`. A new package's first version takes `latest` as well, so until 0.1.0 is published,
`latest` names the deprecated placeholder, which installs no command; 0.1.0 then takes `latest`, as
every release does.

## Architecture decision records

Significant decisions are recorded as ADRs in [`docs/adrs/`](docs/adrs/), in the format of
[ADR 0000](docs/adrs/0000-record-architecture-decisions.md). Number them sequentially; `.adr-dir`
lets [adr-tools](https://github.com/npryce/adr-tools) find the directory. An accepted ADR is a
historical record: change a decision by writing a new ADR that supersedes it, and mark the old one
as superseded. The one exception is ADR 0001, which records the v1 architecture as a whole: until v1
is released it is edited in place to state each decision as it stands.

## Design documents

A significant effort is designed before it is built, in a spec-driven development (SDD) directory,
`docs/sdd/<YYYY>-<MM>-<DD>-<slug>/`: its requirements, architecture, plan and low-level designs, and
the maintainer's rulings that shaped them. Its decisions move into the ADRs and the permanent docs
before it locks, so nothing under `docs/sdd/` is needed to understand or work with the current
system. The SDD records gate in [Checks](#checks) keeps each record as it merged, until a locked SDD
is removed down to its `locked.md`.

## Security

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.
