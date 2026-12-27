# Live testing

What a live test of Agention drives, what it checks the product against, the failures it hunts, and
the rails that keep a run off real homes and real sessions. A tester applies it on top of the shared
tester method (the `integration-testing` skill's `tester-method.md`), whose inputs, method, safety
rails and report format all apply. The test beds the operator has authorized, and their bounds, are
in the [development context](development-context.md) under "Testing".

Intended behavior comes from `README.md`, `docs/operator-guide.md`, `docs/web-ui.md`,
`docs/operator-api.md`, `SECURITY.md`, `docs/architecture.md`, the ADRs in `docs/adrs/` and the
commands' own help. Where they disagree with each other or with what the product does, the
disagreement is the finding.

## Surfaces

- **CLI**, run from the packed server package, never the source tree: installed from a tarball
  `npm pack` wrote for the head under test, such as those `scripts/check.sh --packages DIR` keeps.
  `agention serve`, including its plain-HTTP guard and `--api-docs`; `agention passkey-link`;
  `agention backup`, taken while agents and the operator write and while the server is stopped, the
  copy's mode and its refusals of an existing file and of a directory others can read, a database it
  leaves unmigrated, and a restore from the copy by the operator guide's steps, after which the
  server serves the threads the copy holds and nothing written after it; `agention version`;
  `agention --help` (`docs/operator-guide.md` "Commands" and "Backing up"); and the voice
  environment variables, each value that breaks its rules, and a key without a base URL, refusing
  the start by naming the variable and never printing the value (`docs/operator-guide.md` "Voice
  from the environment").
- **Command line client**, `agention-cli`, installed alone from its packed tarball in a directory of
  its own, with an API key in a private file: every command its `--help` lists, in text and JSON
  (`docs/operator-api.md` "The command line client"); `wait` blocking until an agent writes,
  printing the same message again until `ack` or `wait --ack` names it, whatever the operator reads
  in the web UI meanwhile, and going on across a server restart; an answer shown in the web UI as
  written by program; a write cut off, by Ctrl-C or a lost connection, printing the request id that
  repeats it; `--attach` refusing a session's key and the client's own; `download` never replacing a
  file; hostile text from an agent in a real terminal (`SECURITY.md` "The command line client"); and
  no key in any output, with one set in the wrong variable too.
- **Audit log**, on the packed server: `agention serve --audit-stdout --audit-dir DIR` on a loopback
  instance, an API key's writes appearing on standard output and in `DIR/audit.jsonl`, each with the
  key's id and name, the file read by a collector tailing it (Vector, Grafana Alloy or `tail -F`),
  and every line a valid OCSF 1.9.0 event (`docs/operator-guide.md` "Audit log"); standard output
  holding nothing but those lines; the directory and file modes, and with `--audit-group` a
  collector running as its own user reading the files through the operator guide's recipe and
  writing none; a sink made to fail, such as a directory made unwritable, named on standard error,
  then recovering with nothing lost; a failed sign-in counted into one event, delivered once its
  minute ends; a restart without a sink's option naming its cursor, and `agention audit forget-sink`
  removing it, on a running server too, which stops that sink; the file rotated away by logrotate,
  and the next event starting a new one; a stdout reader that stops reading named as stalled;
  retention keeping what a sink has not received; with and without `--trusted-proxy`, events
  recording the address `docs/operator-guide.md` "Client addresses behind a proxy" says, never one
  the client put in `X-Forwarded-For` itself; a restore from a backup reusing sequences under new
  ids (`docs/operator-guide.md` "Backing up"); and reading the log: Settings' Audit log showing each
  sink's lag and, while the directory is unwritable, its failure and code, narrowed to a key by Only
  this credential, and the key's Recent activity, at a phone's width too; and `curl` with a key
  holding `audit:read` reading `GET /api/audit/events` and `GET /api/audit/sinks`, a key without it
  refused as `insufficient_scope` naming `audit:read`, and the log's latest sequence unchanged by
  every read (`docs/operator-guide.md` "Reading it in Agention"; `docs/operator-api.md` "The audit
  log").
- **Audit log over OTLP**, on the packed server:
  `agention serve --audit-otlp http://127.0.0.1:4318/v1/logs` with a local OpenTelemetry Collector
  whose `otlp` receiver listens there and whose `debug` exporter, at `verbosity: detailed`, prints
  each record, and `AGENTION_AUDIT_OTLP_HEADERS` set from an environment file; an API key's writes
  arriving as one log record each, the event its map body with the key's id and name, `eventName`
  and the promoted attributes as the operator guide's "Sending over OTLP" lists them, and the token
  the Collector's receiver requires, through its `bearertokenauth` extension, accepted; with the
  Collector stopped, the sink named on standard error as failing, with how far behind it is, and
  Settings' Audit log showing its lag, then, once the Collector starts again, every event arriving,
  none lost and none out of order by `agention.audit.sequence`; a Collector answering a refusal for
  good, such as its `bearertokenauth` refusing a wrong token with `401`, pausing the sink after one
  request, named on standard error with what to correct and again 15 minutes later, Settings showing
  it as Paused with the status, and a restart with the token corrected resuming it with nothing
  lost; a Collector refusing one event for good, such as one whose request size limit an event
  exceeds alone, which it answers with `400`, the sink halving a batch that holds it until that
  event goes out alone and pausing with its sequence and `agention audit skip-event` named, the
  command moving past it and recording its own event, a second run changing nothing, and the next
  start resuming from the event after, while a restart before the skip halves its way back to the
  same event and names it again; a URL the rule refuses, and a malformed header, refusing the start
  by naming the option or the variable and never printing the value; and neither the URL nor a
  header in any stderr line, Settings, or `GET /api/audit/sinks` (`docs/operator-guide.md` "Sending
  over OTLP").
- **Audit retention**, on the packed server, on a disposable loopback instance with temporary state,
  never one where the operator has enrolled a passkey: started with no sink and
  `--audit-retention-days 3`, the warning above every view at once, naming a date about 5 days after
  that start rather than 3, at a phone's width too, and Settings' Audit log showing the window as
  set by the option, read-only; Dismiss hiding it in that browser while another browser still shows
  it; started again without the option, Settings saving a longer window after a recent sign-in,
  recording `setAuditSettings` with its value, and asking before saving one of 3 days, naming how
  many events it would remove, Cancel saving nothing and focus returning to Save, Shorten retention
  saving it and the warning naming a date 5 days after the save, the files' keep shown read-only;
  started again with `--audit-stdout`, Settings saving a shorter window and the warning gone; and
  `curl` with a key holding `audit:read` reading `GET /api/audit/settings` and refused saving it
  (`docs/operator-guide.md` "Retention"; `docs/operator-api.md` "The audit log").
- **HTTP API** through the real listener: a session's signed requests on the general API (key-signed
  tokens) and the web mount (passkey session and CSRF). The token cases: no token, a signature by
  another key than the one it names, an unknown key, another audience (refused naming the general
  API's), an expiry past or more than 300 seconds ahead, an algorithm other than EdDSA, and a
  pending, expired, rejected or revoked registration, each `unauthenticated`, and a revocation
  ending a long poll (`docs/architecture.md` "Authentication"; the in-process tests in
  `apps/server/src/http/agent-sessions.test.ts`). Each credential on the other mount, a `Host` other
  than the origin's host, an oversized body (413), and a body without a declared length (411)
  (`docs/architecture.md` "HTTP API"). The agent API's place, `/api/agent` and every path under it,
  refusing every method as `unsupported_version` with the answer to update the plugin, stating
  `Agention-Agent-API: 10`, before the body checks, and recording nothing but, for a token an
  approved key signed as those bridges did, the version it states on its session, 1 with none, with
  no last seen, audit event or failure, and nothing for an unknown key, a bad signature or another
  audience, nor past the key's budget for refused calls, the answer the same throughout; a stopped
  session whose refused bridge calls again marked once more. The settings and transcription
  operations reaching the browser session alone, each unknown to a session; every voice change
  refused without a recent sign-in; a base URL the rule refuses in any spelling of a refused
  address; a changed base URL clearing the key; no answer or log carrying a key or a provider's
  body; and each provider failure, against a local stub provider (`docs/architecture.md` "Voice").
  The general API (`/api/`) with keys created in Settings, driven with `curl` from the served
  documentation alone: a key of each scope reading and writing what its scope grants, a write or an
  approval refused to a read key as `insufficient_scope`, status 403, naming the scope in its body
  and its `WWW-Authenticate` challenge, the same with `Agention-API: 10`, a session's own status,
  thread list and wait refused to a key as `insufficient_scope` with no scope, a cookie on the
  general API and a key on the web mount refused, a mistyped, revoked or expired key refused with
  one and the same answer, the key, passkey, settings, transcription and notification operations
  answered `insufficient_scope` to a key holding every scope a key may, a thread out of reach still
  `not_found`, a key created with any other scope refused, a request without `Agention-API`, or with
  a version above or below those served, refused as `unsupported_version` and every answer stating
  `Agention-API`, `/api/operator` and every path under it refused as `unsupported_version` naming
  the general API, and the API key budget; a session's signed requests on the general API, a token
  refused on another method or path and one made for the server's origin alone refused, a message
  each method wrote answering its `method`, and the web UI marking a key's message as the
  operator's, by program; the operator's wait across sessions, on the web mount and with a key
  stating `Agention-API: 13`, answering at once, woken by a message in another session, never woken
  twice for one message when its `since` is passed back, continuing a full page, and ending at once
  with its refusal when its key is revoked or expires and when the browser session holding it on the
  web mount signs out or loses its passkey; `GET /api/wait` refused to a key stating the current
  version, naming deliveries; a key's and a session's deliveries, answering the same messages again
  until acknowledged, after the client and then the server restart and whatever the operator reads
  or archives meanwhile, woken by a new message, draining a backlog longer than one answer, and,
  acknowledged by one key, still answered to another, the operator's read mark unmoved; and
  `--api-docs`: the page at `/docs/api/` and `/docs/api/openapi.json` without sign-in, `/docs/api`
  leading to the page, the page running no script, the document equal to `docs/api/openapi.json` at
  the head, and without the flag every path under `/docs/api` the JSON `not_found`
  (`docs/architecture.md` "HTTP API", "API documentation" and "Authentication";
  `docs/operator-api.md`). The general API's `saved-views` operations with a key of each scope:
  `saved-views:read` listing the views, `saved-views:write` saving, renaming, replacing and removing
  them, a name another view has refused as `conflict`, a list the thread list refuses as
  `invalid_input` naming the part, and each refused as `insufficient_scope` to a key without its
  scope; a tag renamed with `sessions:write` renaming it in the views naming it
  (`docs/architecture.md` "Saved views"); and a `saved-views:write` key's replace of Blocking asks,
  which notifies, with a list that has search on ending its notifying, which Settings' Notify switch
  then shows off, a replace with a list that has none keeping it, and its removal of a notifying
  view ending it, the listed views carrying no sign of which notify (`docs/architecture.md`
  "Notifications"). The file routes on every mount, the general API with a key of each threads scope
  among them: an upload's answer, each of its refusals by its code and status (chunked, over 100
  MiB, the pending limits by count and bytes, `storage_full` with the disk filled, a length that
  does not match), a message naming another writer's, another session's, an expired or an attached
  upload refused alike, `keep` on a replacement; a file read with each single range, several ranges
  answered whole, a range outside the file answered 416 with `Content-Range`, `HEAD`, and a `file`
  reference that is not the file's, and another session's thread, `not_found`; on the general API,
  an upload or its removal refused to a key without `threads:write` and a list or read refused to
  one without `threads:read`, as `insufficient_scope`, removing an attached file refused, and the
  file still reading, and a revoked key's transfer stopped within a chunk; and the listener's
  deadlines, an idle body cut at 30 seconds with a 408 carrying the security headers and, on the
  general API, the version, a request body cut at 30 seconds whole, and an upload trickling past
  that finishing (`docs/architecture.md` "HTTP API" and "Serving").
- **Agent bridge**, started the way the plugin declares it: for the head under test, the plugins
  rendered against its packed bridge (`CONTRIBUTING.md` "Generated plugins"), whose entry is
  `npx -y --package=<tarball> agention-mcp`; the published bridge from npm only when the charter
  names a release. `register` through every registration state (pending, approved, rejected,
  expired, revoked), each of the thread tools: `thread_create`, `message_send`, `thread_get`,
  `thread_list`, `thread_read`, `thread_archive` and `message_wait`, and `session_update` through a
  session's life: working once registered, idle, stopped with each outcome, working again on
  resuming, a goal changed without a percent, and a note alone; a state and note beside
  `thread_create` and `message_send`, an idle session's write without one marking it working, a
  stopped session's message without one refused and then taken with one, an ask of each type,
  decision, review, merge, and action, reading back with it, and one given none reading as a
  decision, and reads and waits changing nothing; and the status reminder a host's model sees once
  the status goes unreported past its threshold, a write that ended an idle status included
  (`docs/architecture.md` "Agent bridge" and "Store"). `file_upload` with a file, an empty one, one
  at 100 MiB, and each refusal: a relative path, a directory, a FIFO, which must not hang, a file
  over 100 MiB, and a key file named directly and through a symlink; `file_get` of each served type,
  its file's name and mode, and its image block; attachments on `thread_create` and `message_send`,
  and a replacement keeping a file. The bridge at the head against a server of an earlier release,
  which it refuses with what the operator upgrades, and a bridge an earlier release published
  against the server at the head, which it serves at or above the oldest version and otherwise
  refuses with the answer to update the plugin, a bridge from before the general API refused on its
  first call with that answer and nothing recorded but, once its key is approved, its version, where
  the charter names those releases; the agent compatibility gate covers the latter on every change
  (`CONTRIBUTING.md` "The agent API"). The bridge at the head against a server whose general API
  version is newer, its `register` message at every status asking the agent to have the operator
  update the plugin and restart the session, with no other field changed. Threads named by their
  numbers across the system on every surface: another session's number answering as a number never
  given, an old web address and an older service worker's notification opening their threads, and
  the operator's search for `#123`. `message_test` from an agent on Claude Code: a test message
  scheduled ahead, the agent carrying on, and the message reaching it through its waiter within a
  minute of its due time, marked as a test; a test thread named again and a thread that is not one
  refused; one due while the server is stopped delivered as it starts; and the operator's web UI,
  API keys, counts, sessions view and notifications showing none of it (`docs/architecture.md` "Test
  messages").
- **An agent's background wait** on Claude Code: the agent registers, asks, and runs `wait_command`
  in the background; the operator answers in the web UI; the command ends within seconds, waking the
  agent, which acts on the answer and only then runs the command it printed, the web UI then showing
  how far the agent has read; and a message left unhandled when the session is killed reaching it
  once it resumes. In a shell of its own: ending as the session's registration is revoked, refusing
  a session with no key, and an API key set as well playing no part. Before that, the agent runs the
  `wait_command` it gets while pending, and the operator's approval wakes it with nothing else to
  do, whether it comes after the command starts or before (`docs/operator-guide.md` "Agents waiting
  for your messages"). For a client not yet published, the session runs in a project with its
  tarball installed (`CONTRIBUTING.md` "Generated plugins"). A session its operator rejected or
  revoked sends a new request only once they tell the agent to ask again.
- **Generated plugins** on Claude Code and Codex, and the usage skill as an agent actually follows
  it. Codex runs only basic plugin-integration prompts, an operator bound. Grok Build and
  Antigravity run on the operator's machine, signed in to them, by the steps below.
- **Grok Build and Antigravity**, each installed as `docs/operator-guide.md` "Installing the
  plugins" says, with `AGENTION_URL` set in the shell that starts the host: a new session asked to
  register with Agention, its code relayed and approved in the web UI; `register` answering with the
  names given in `AGENTION_AGENT` and `AGENTION_SESSION`, which shows the host passed the bridge its
  environment; the agent starting a thread with an ask, and reading the operator's answer; the
  session's status shown in the sessions view; and a file of a few megabytes attached, which shows
  the host's limit on one tool call is long enough. On Grok Build, `grok plugin details agention`
  first, showing the copy Grok Build installed at the expected bridge version is the one it loads,
  since it also loads the plugins Claude Code installed, which would pass these checks without its
  own install. On Antigravity, the usage skill listed once, and a session asked for something with
  no mention of Agention asking through it unprompted.
- **The web UI's files**, served by the packed server: each script and style sheet sent as Brotli to
  a browser that accepts it and as it is to a client that does not, kept across a second load with
  nothing sent again, the page and every other file of the build `no-store`, and a name an upgrade
  removed, which a page loaded before it still asks for, answered `not_found`, status 404, uncached
  (`docs/architecture.md` "The web UI's files").
- **Notifications** on the operator's devices, with the packed server published over HTTPS: turning
  them on in Settings on Android Chrome, installed and not, and on Windows in Edge and in Chrome; on
  the phone, with a sign-in older than 10 minutes, the switch held back with its **Sign in again**
  directly under it, and signing in there leaving the switch ready for the next tap; an agent's
  blocking ask arriving on the phone with Agention closed and its screen off for a while, showing
  the thread's title and "Blocking ask" and no message text, and opening the thread from it; a
  second agent message before reading sending nothing, and one after reading or archiving the thread
  notifying again; a notification closing on the phone, with Agention open there, once its thread is
  read on the desktop, archived, or settled by its agent, and staying while its thread is still
  unread and not Settled; closing elsewhere, with Agention closed on the phone and its web UI loaded
  there since the upgrade: the phone's notification closing within seconds once its thread is read
  on the desktop in Chrome, archived, settled by its agent, or left kept by no notifying view by its
  agent withdrawing the blocking ask that notified, a new blocking ask then notifying again, with no
  sound on any close, and the browser's own quiet notice, at most, where it was the last
  notification; a phone whose web UI has not loaded since the upgrade showing nothing new; the same
  on Edge on Windows and on Chrome on Windows; a notification opened with a web UI window open
  focusing it on the thread, and with the API's documentation open beside it, choosing the web UI
  window; the device list's last-sent time; removing the phone from the desktop and the phone's
  Settings then saying Stopped; signing the phone out ending its notifications; a view with search
  on refusing Notify, saying why; and the server's log naming each device by id and push service
  host, never an endpoint's path (`docs/operator-guide.md` "Notifications"). Apple browsers are
  untested (no Apple device). Where Windows' own push client refuses Edge a channel,
  `edge://push-internals` names the failure. The tester checks the routes and the server's outbound
  limits on a loopback instance: an endpoint of an unknown host, a port, user information, or plain
  HTTP refused when registered, and a send following no redirect; real delivery is the operator's
  acceptance.
- **Snooze** on the operator's devices and the packed server: a blocking ask opened from its
  notification on the phone and snoozed for a few minutes with **Pick a date and time**, each preset
  showing its date and time on the phone's clock; the thread leaving the list, the **Blocking asks**
  view, the Threads tab's count, and the sessions view's thread and blocked counts; its notification
  closing on every device whose web UI loaded since the upgrade; the **Snoozed** filter listing it
  with its wake time and **Unsnooze**, and its page saying **Snoozed until**, its ask still
  answerable; at the wake time, within a minute, the thread back in the list and its notification
  showing again on the phone, though the phone closed one of the same message when the snooze began,
  read or not; one woken with no notifying view keeping it sending nothing; an agent's message
  ending a snooze at once, notifying as any does; the operator's own reply ending it with no
  notification; **Unsnooze** sending nothing; a snooze due while the server was stopped waking
  within a minute of its start; an agent on Claude Code reading `snoozed_until` in `thread_get`
  while the snooze holds and not after; and an API key's and an agent's snooze refused as
  `insufficient_scope` (`docs/operator-guide.md` "Snoozing a thread"). A phone whose web UI has not
  loaded since the upgrade may not show the wake's notification of a thread it closed at the same
  message within the day; that is the documented limit, not a finding.
- **Web UI** in a real browser with a virtual WebAuthn authenticator: passkey link and sign-in; the
  operator's passkeys (adding one on this device, renaming, removing, the recent sign-in both need,
  the last passkey kept, and removal ending the browser sessions it signed in); the thread list's
  filters with their counts, the session group and tag filters among them, with a removed group's
  and an unused tag's chips, its head's one row of icon controls, each marked while set, fitting a
  phone's width, how many threads the filters keep at the right of the row above the first thread,
  `f` opening Filters, and `s` and `b` the order's and the grouping's pickers, in each browser, its
  search, from the head's search field or the sheet's box, one in both, its chip clearing it,
  reaching what live messages say and not what a replaced one said, its sorts and the checkbox
  reversing each, named for the reversed order on and off, its box filled while reversed, and
  grouping with roll-ups, by session group, by session, by topic and by agent, each header's label
  and marks adding their filters to the list and its bar folding but on a link; selecting threads in
  the list: a row's checkbox with a mouse and a row held down then tapped by touch, `x`, `I` and `U`
  on the current row and on what is selected, the header checkbox selecting the whole list, rows
  under a folded header and not yet loaded among them, its mixed state, a folded header's count of
  the threads selected under it, unselecting one thread of the whole list, and the checkbox
  unavailable past 500, the selection's actions on both, the bar at the list's foot, one bar in both
  states: with nothing selected its caption of how many are shown and of what the last action did,
  Archive all read and Mark all read in fixed places, each dimmed in place while it cannot act, and
  focus going to Select all once the button pressed has nothing more to do; with a selection Clear,
  Read, Unread, Archive, and Decline on one row at 320 pixels across, Decline dimmed with no open
  ask selected; clearing the last row and a row focused with `j`, on a phone and beside a thread,
  and resting at the end of the list while its search field has focus; the decline question with its
  counts and Cancel, Escape, and Clear, the selection kept through a refresh, and threads arriving
  since the list loaded left as they were, beside a thread and on a phone; beside a thread, the
  list's pane and its bar within the screen before the page scrolls; the thread page's bar, Threads,
  Above, Below, and Archive all on one row at 320 pixels across, as the only such controls on the
  page, Archive all dimmed while an ask is open to you and saying why when pressed or on `e`, the
  Send row above the bar while the composer is on screen, the Send strip in its place while an
  answer waits and the composer is off screen, on one row at 320 pixels across and in both themes,
  the bar resting under the composer while a box on the page has focus and on a screen under 30rem
  tall, the strip then at the foot of the screen, and a message focused from the keyboard clear of
  them; the thread page's numbered asks answered several at once, a message's details, replacements,
  mark unread from a message, by its option and with `U`, archive through a message, with the
  divider after what it archived once unfolded, and through the latest, archive all, and mark unread
  each finishing the thread where Settings' **When you finish a thread, go to** says, the list, the
  thread that was above it or the one below, its arrow and name saying so, and a browser holding any
  choice or fold an earlier release kept, with Auto-advance and After sending chosen or not,
  carrying them over, the thread above where Auto-advance was never chosen, and one holding nothing
  starting at the list; Thread above and Thread below, with `[` and `]`, through the list the thread
  returns to, alike beside the list and on a phone, from the list, by its address and after a
  reload, following the thread when its own answers and replies move it in the list, a thread read
  out of or archived from a list, grouped or not, its group staying where it stood, a grouped list's
  folded groups skipped at each grouping and level, No group among them, a thread inside a folded
  group moving out to the nearest shown, the folds unchanged, the list beside the thread scrolling
  the open row into view and loading it first, focus staying on the thread, a held key acting once,
  Send held while the page moves, and back to the list, which says so, at its end; Send and what
  answers it kept on a short screen while writing, After sending's Move on, its arrow the way
  finishing goes, on to the list or the thread above or below as it stood before the message moved
  it, and off staying, each alone and with Archive after sending on, archiving first, refused while
  an ask stays open, the two on one line with Send, Attach, and Dictate on a phone, and a pick
  list's caret and a checkbox's box telling them from buttons, in the lists' heads too; the compact
  sizes with a mouse and the full ones by touch, a touchscreen laptop among them; the Threads tab
  side by side at a desktop's width, filling it, the list kept as chosen beside each thread opened,
  the open thread's row marked, Back from thread to thread, focus back on the row left, and one at a
  time below that width; stranded's reasons, in the warning's color in both tabs; the sessions view,
  its group and agent folds and session rows with what each session reports, when it was last seen
  and whether it is quiet, how old its status is, its open asks in the thread list's words and its
  threads' roll-up, the links from a row, an agent and a group, their names and every chip standing
  for threads among them, to the thread list filtered to them, folding nothing, and from a row's and
  an agent's stranded flag to their stranded threads, a row opening its session and reading its log,
  the tint on unread updates fading once they are read, while the bar at their start stays, a
  session whose bridge speaks an older general API version than the server's marked with a warning
  on its row and its agent's header, and one whose bridge the server refuses, too old (a plugin from
  before the general API among them) or too new, marked with an error there and counted on the
  Sessions tab, each said in full only once the session is open, while it runs and holds a
  credential, and none of it once it has stopped, is revoked or registers with a bridge the server
  speaks, the general API's sessions read saying the same in `bridge_version` and `problems` and its
  attention counts in `refused_bridges` and `failing_sessions`, a refused call's answer unchanged
  and its last seen unmoved, the Sessions tab's count of registrations waiting falling as they are
  approved or rejected, their rows atop the agents while any do, the Threads tab's count of unread
  threads falling as they are read or archived, and the folds kept, on a phone's width too; the
  operator's session groups and tags: a session's group and an agent's and a session's tags picked
  from their options, each pick applied at once, by pointer and by the keys, the pickers beside the
  menu on a wide screen and as a sheet on a phone, the chips that show them in their colors in both
  color schemes, and Settings' groups and tags, with create, rename, its refusal of a name another
  group or tag has, recolor, removal, asked first, and the groups' order by their buttons and by
  dragging, followed by the sessions view; saved views: the list's **Saved views** first in its
  head, named with the views current, its sheet from the bottom on a phone and as a panel side by
  side, a view saved, opened in another browser to the same list, its link, Back and a reload
  behaving as the address's, current with its filters chosen in another order, replaced only once
  asked, and `g v` opening the sheet from a thread, from Sessions and from Settings, on a phone and
  side by side; Settings' saved views, with rename, its refusal of a name another view has, and
  removal, asked first; and a view naming a renamed tag still keeping its threads, and one naming a
  removed group or tag showing the chip as removed with the list kept narrow; the sessions view's
  arrangement, grouped by group, by agent and by session, sorted alphabetically, by registration
  time and manually, each way, no group last, its groups moved in the manual order by their buttons
  and by dragging, and the arrangement kept in the address through a reload, Back and a shared link;
  a thread the operator starts there, with the warning for a session not there to see it, and the
  agent's reply in it; registration approval, with a group and tags picked, rejection, and
  revocation of its credential from a session's options; diagrams, drawn in light and dark, with
  their Source toggle, their fallback, and the viewer's gestures, buttons and keys, on a phone's
  width too; Settings in sections, listed beside the open one on a wide screen and listed first on a
  phone with each section's way back, with `/passkeys` leading to Passkeys; API keys: one created
  with each expiry choice, the no-expiry warning and the list's flag, a scope that a chosen one
  includes shown chosen with it, the secret shown once with Copy and gone once dismissed, nowhere in
  storage or the address, the list's last use, Revoke asked first, creating and revoking held back
  without a recent sign-in, and Create held back at 20 live keys, at a phone's width too; and voice
  set up, with the write-only key shown masked but for its last four characters, what the
  environment supplies shown read-only, Turn off and Try it; dictation through Chromium's fake
  microphone and a stub provider, its text at the caret with nothing sent, the microphone and what
  it says beside Send on a short screen, its failures keeping the recording for a retry, and a
  recording stopped when the page is hidden, alike in the composer, an ask's own-words field and the
  new-thread sheet; and Read aloud and Stop, in WebKit too where it installs; a message's copy
  button, with its details folded and open, and a code block's, from the keyboard and beside a long
  line; attachments: **Attach**, its menu on a touch device (each item's picker, Escape and a tap
  elsewhere), a pasted image and a paste carrying text, progress, **Remove**, **Retry** and **Upload
  again**, **Send** waiting on uploads, a message of files alone, an edit keeping and removing
  files, a new thread started with files and its sheet cancelled with uploads, each kind of file
  shown in place, **Show image** and **Show text**, a Markdown file's **Preview**, a PDF's tab,
  **Download**, an `attachment:` link, a missing file, the thread's **Files** fold, and **Storage**,
  on a phone's width too; files dragged from the device's file manager and dropped on a thread side
  by side and one at a time, beneath a short thread's bar, and on the new-thread sheet, a folder
  dropped among them refused, a file dropped on the list beside the thread, on the sheet's backdrop,
  or on a diagram's viewer open on the thread opening and attaching nothing, a drag given up with
  Escape, leaving the window, or flicked quickly across the page's edge, or off an open menu,
  uncovering the page, files held still over a thread and over the sheet for about 3 seconds and
  then dropped without moving attaching, the outline at most flickering meanwhile, and an image a
  thread shows dragged within the page covering nothing and attaching nothing (in Chromium and
  Firefox), and in Safari, selected text and a link dragged within or out of the page still carrying
  their text and URL; and pull requests and branches: a message's one entry and its fold, the
  thread's fold, a row's one entry, beside its checkbox too, and its mark counting several, each
  entry leading to the thread list filtered by it, alone from a message or the thread's fold and
  added to the list on screen from a row, but selecting the row in its place when held by touch, and
  when tapped while a touch selection is under way, the forge link beside a message's or the fold's
  entry opening the forge's page in a new tab, the filter sheet's **Pull request** and **Branch**
  with their counts, chips, and the address, and the git control in the composer and the New Thread
  sheet, adding a pasted URL or a short form, saying why it refuses one, and **Remove**, to a reply
  or a new thread naming a pull request alone, on a phone's width too; and exporting a thread from
  **Thread options**: **Export as Markdown**, **Download attachments** extracted beside it, the
  Markdown's links opening the files, and **Print or save as PDF**, with every live message's
  details open and none of the page's controls (`docs/web-ui.md` "Exporting and printing"); and
  settled threads: the composer's **Settle the thread**, refused before sending without text and by
  the server with an ask open, shown at the toggle with the draft kept, and loaded by an edit or a
  change of answers of a settling message; the message's **Settled the thread**; the thread's head
  showing the **Settled** flag, who settled it, and when; a row's **Settled** flag and words naming
  who settled it at 320 pixels across, in both themes; a session's, an agent's, and a group's counts
  of Settled threads opening them; the filter sheet's **Settled** segment with its counts and chips;
  and a reply from either party ending Settled; and ask types: each of the four by its icon alone
  before the question on the thread's row, and by icon and word on the ask's card and in the filter
  sheet's **Type**, its counts and chips, and a saved view keeping the filter; and drafts: a reply
  with an answer picked, notes, details, **Settle the thread** and a file, written in one browser
  and finished in another, which then shows it ended; **Saving draft**, **Draft saved** and **Not
  saved yet** offline and back online; two tabs of one thread, the older offering **Load it** and
  **Keep mine** and keeping its words until chosen; a new thread's draft kept by **Close** and its
  session row's pencil, and the notice **Close** leaves, its **Discard draft** dropping the draft
  and the pencil at once, then saying so alone for a few seconds and going, focus back on the row's
  options, staying while focused or hovered before that, and clear of the foot bars on a phone;
  **Discard draft** removing the draft's files; the list's pencil and the filter sheet's **Draft**
  segment, **Only** finding an archived thread with **Archived** shown and unavailable; drafts a
  browser kept before the server kept them moved from two browsers; and the copies left unsaved gone
  after signing out; and holding and reading: a thread holding still while a reply is written, the
  agent's new messages behind **Show 1 new message**, a draft opened on another device holding what
  arrived since it was written, showing them with nothing to change and with an answered or revised
  ask, **Show them** and **Keep writing**, the words that wait placed by **Ask**, **Message**, and
  **Discard**, **Send** waiting on them, a send refused for messages waiting and the offer in its
  place, and **Archive all** through the point; opening a thread and leaving it, a jump to a
  message's address, and messages arriving or shown reading nothing until the operator acts with
  them on screen, a wheel, a drag, a tap and typing each reading what is on screen after about a
  second, a message a scroll never reaches staying unread, a fling past messages reading none, an
  answer sent from the Send strip or its **Edit message** sheet in the middle of a long thread
  reading the asking message, leaving the messages after it that were never on screen unread, and
  staying put whatever After sending says, while a reply from the composer at the foot reads the
  whole thread and follows After sending, and **Mark read** and `I` on the thread; `Esc` on each
  control of the thread list's and the Sessions tab's heads and a pick of an order or a grouping
  there putting focus back on the list, and the arrows on a closed pick list, choosing as they go or
  opening its picker, never taking focus from it, in each browser; the Threads and Sessions tabs,
  and `g` then `t` or `s`, returning from another tab to the list or the sessions as left, with what
  was open there, from a thread or a session to the list it was opened from, a thread started from
  **New thread** or opened from a notification, on the Threads tab and from Sessions or Settings,
  keeping the list, and forgetting it all on signing out, on a phone and side by side; **Fold all**
  and **Unfold all** at the end of the thread list's and the Sessions tab's heads, side by side on a
  desktop, as one button turning as headers fold and unfold where the row has room for one, as on a
  phone, and beneath the row where it has none, never flickering between them as a window is
  resized; and the header checkbox by touch with nothing selected, labelled with the count at the
  end of the chips' row (`docs/operator-guide.md` "Signing in", "Adding it to a phone or a desktop",
  "Voice", "Attachments" and "Approving agents"; `docs/web-ui.md`). Real-phone passkeys, the web UI
  added to a phone's home screen and opening standalone, Send and the Send strip above a phone's
  keyboard while writing, dictation with a real provider, diagrams and their viewer in iOS Safari,
  what each item of Attach's menu opens on a real phone, holding a row down to select it in Android
  Chrome, After sending's Move on told at a glance from the thread bar's arrow buttons just below
  it, and a photo from the phone read by an agent, with an image, a PDF, a video and a text file an
  agent attached opened in Android Chrome and Windows Edge or Chrome, reading on a real phone, by a
  fling, a drag, a tap and with the keyboard up, and the new-thread sheet staying open through two
  back gestures in Android Chrome while a recording holds it, and leaving on the second while a
  start is on its way, which no emulation shows, are the operator's acceptance, not the tester's.
- **The Sessions tab side by side**, in the same browser: at a desktop's width, a row opening its
  session beside the rows at its own address, the open session's row marked, Back from session to
  session and onto the rows, focus back on the row left, and the arrangement kept through it; below
  that width, each row opening its session or registration on a page of its own, with no sideways
  scroll at 390 and 320 pixels; the registrations waiting, a row each above the agents in every
  arrangement, marked as a new agent, a new session or an existing session, whose own row links to
  the request; a registration's page with its code, what it proposes and its times, its group and
  tags, Approve going on to the session granted and Reject back to the rows, the choice of another
  agent or session folded until asked for, and a button each for the session there is and a new one
  when the proposed session exists; a form half filled keeping what it holds, and focus, across that
  width; and **Find an agent or session**, from `/`, with a screen reader announcing each
  suggestion's kind, an agent chosen as a chip and taken out by `Backspace`, and a session past the
  500 its agent's rows list opening with its credential and Revoke, beside the rows and on a phone's
  page (`docs/web-ui.md` "The sessions view").

## Layers to cross-check

Compare what a surface reports with:

- the database, opened read-only beside the running server: what each thread's messages derive (live
  messages, open asks, status, topic) against the log, each session's latest entry in its log, and
  whether it was inferred, against the status `session_update` answered and the sessions view shows,
  with its age and its note, registration rows and states, browser sessions, used challenges, API
  keys holding only their secret's hash, each message's position, files, their chunks and the
  attachments naming them, pending uploads against the limits, and the database's vacuum mode and
  free pages after a sweep (`docs/architecture.md` "Database");
- files and permissions: the data directory and database stay private whatever the umask, and the
  bridge's key directories under `~/.config/agention/<server>/<agent>/<session>/` are `0700` with a
  `0600` `key.pem`, where `<server>` is the origin's host, with its port when not 443, and the
  fetched files in `~/.cache/agention/files/`, `0700` with `0600` files and no partial file left
  behind (`SECURITY.md` "Private files" and "The agent bridge");
- processes and sockets: the listener's address and TLS, bridge processes the hosts start and stop,
  and the shutdown `docs/operator-guide.md` "Running the server" and `docs/architecture.md`
  "Serving" describe, with long polls open;
- the other side: what an agent wrote must appear in the web UI, and what the operator answered must
  reach the agent through the bridge;
- host state: the plugin's files and MCP entry as each host loaded them, and the environment each
  host really passes the bridge (`docs/architecture.md` "Generated plugins");
- logs: host MCP logs, bridge stderr, and `agention serve` output hold no token, key bytes, link
  token, API key, transcription key, recording or transcript;
- the provider's side: what the stub provider received (the recording, the model, the prompt, the
  key) against the settings in effect, and nothing sent to it after its base URL changed.

## Agention's hunts

On top of the method's failure classes, look for:

- **False success**: `register` reporting approval while calls fail, a tool reporting a write the
  thread's log lacks, a passkey ceremony that "succeeds" without a session.
- **Divergence**: the code the bridge relays against the code the sessions view shows, signals,
  roll-ups and a row's unread and total counts in a view against the thread's messages, a stopped
  session whose threads holding an unread message of the operator's are not stranded, or stay
  stranded once it reports working, a session's unread updates against its log and the operator's
  mark, a session's open asks and whether they block against its threads' asks and their Blocked on
  you marks, the thread page's archived divider against the operator's archive mark, the Threads
  tab's count against the list's total with Unread the only filter on, the Sessions tab's count
  against the registrations waiting for approval, a filter value's count against the list that value
  produces, a group's roll-up against the threads it holds and the list its link opens, a stranded
  count in the sessions view against the list its link opens, a tag on an agent against the threads
  of each of its sessions, an archived thread that another party's later message failed to bring
  back to the list, and one the caller's own message brought back.
- **Residue**: a refused key still on disk after the `register` that replaced it, temporary key
  files beside `key.pem`, an expired pending registration that survives the next write to the
  registrations table, browser sessions that outlive a passkey link or the passkey that signed them
  in, a wait that outlives the key or the browser session holding it, a key's secret left on the
  page once dismissed.
- **Non-idempotency**: a retried request id (same content replays, different content conflicts), a
  repeated `register` that creates anything, a reissued link that leaves earlier ones usable, a
  restart over the same data directory.
- **Concurrency**: a write from the bridge racing one from the web UI, where the loser gets `stale`
  with the missed messages and a losing UI keeps its draft and offers what arrived; bridges for one
  session starting together, which share the first key written; two devices saving one draft, where
  neither overwrites the other unasked; a draft sent on one device while another types, whose words
  never come back once sent; a save sent as a tab closes landing after the next page's retry, or
  before it.
- **Drafts across devices**: a draft that reaches an API key, an agent, the audit log, or another
  operator's list, beyond whether it exists; a sent or discarded draft that reappears on any device;
  an upload a draft holds removed while the draft still names it, or left after the draft that held
  it was discarded, including when the sheet, the notice, or the thread goes before the discard's
  answer; a draft over 1 MiB or a keepalive save over 64 KiB lost rather than kept on the device; a
  page left open from before drafts moved to the server writing under its old key; and one device
  showing what arrived moving what another shows, or a page's point going past a message it never
  showed.
- **Reading**: a message counted read that was never on screen, or on screen without the operator's
  input, as on opening, after a jump the page makes, or behind the thread's bar; a message counted
  read past one still unread; and a held message read before it was shown.
- **Isolation**: one session's threads, positions, or wake-ups reachable with another session's key,
  probed with keys from different homes, since sessions under one home are not isolated by design
  (`SECURITY.md` "The agent bridge"); the operator's groups and tags, or a thread's group, reachable
  from a session's signed requests or the bridge, or an agent's search finding what a message says
  rather than its title; message text rendered live. The Markdown inputs: a message whose text or
  details hold a code block, a table, a task list, a numbered list starting at a five-digit number,
  strikethrough, an `https` link, an `http` link, a raw `<b>` tag, an image and a `mermaid` block,
  in a thread whose title holds Markdown syntax. The first six render as formatting with a working
  link and the list's numbers inside the message, the `http` link is plain text, the tag shows
  literally, the image shows as a link and the browser never requests it, the `mermaid` block shows
  as a diagram image drawn in the sandboxed frame, the title shows its syntax literally, and the
  agent reads the message back unchanged (`SECURITY.md` "Security model"; `docs/web-ui.md` "Markdown
  and diagrams"). Diagrams are drawn in isolation: a hostile `mermaid` source, with script, event
  handlers, links, `click` directives and directives that try to lower the security level, runs
  nothing in the page, requests nothing beyond the server, and leaves the frame where it was; a
  diagram image's `blob:` URL, once the image shows, no longer opens on its own; and
  `/diagram-frame` opened on its own does nothing.
- **Attachments**: files that try to act as the app (`SECURITY.md` "Attachments"). HTML, HTML
  declared as each allowlisted type, an SVG with script and an external image, and bytes mislabeled
  as an image, a PDF or a video, each shown in the page and opened on its own, run nothing and
  request nothing beyond the server, an SVG drawing only as an image and downloading when opened,
  and every file response carrying its headers. Ranges as a video seeks, and the fetches a seek
  makes. A refusal mid-body, a pending limit or `storage_full`, of an upload from the phone over
  mobile data and from the bridge through Tailscale Serve, arriving named rather than as a reset
  connection, and a 100 MiB body through Tailscale Serve. The image block on Claude Code and Codex:
  photos of 0.5, 2 and 3.5 MiB through `file_get`, and a broken block, bytes that are not the image
  their type says, to learn whether a host fails the whole call or only shows an error. A 100 MiB
  upload over a throttled link in each host, against Codex's `tool_timeout_sec` and Claude Code's
  default. PDFs in Windows Edge's viewer and Android Chrome's, on the operator's devices. Residue:
  an upload cut off, or the server killed during one, leaving no file or chunks after the next
  sweep; a `file_get` that fails leaving no partial file.
- **Audit gaps**: a write, sign-in or credential change without its event, or an event without its
  change; an event naming another credential than the one that made the write; a message's or an
  answer's text, a title, a file name, a push subscription's endpoint or keys, or any secret in a
  line or a stderr message; an event delivered out of order, or lost across a restart, a failing
  sink or a paused one, but the one `agention audit skip-event` moved a sink past; the OTLP sink's
  URL or headers anywhere but its requests.
- **Environment masking**: the session name variables, `AGENTION_` and `AGENTWORKS_`, present,
  absent, empty or mixed, a different umask, clock skew between bridge and server,
  `NODE_TLS_REJECT_UNAUTHORIZED=0` in the bridge's environment.
- **User hostility**: errors that do not say how to recover (an expired registration, a wrong
  origin, a skewed clock), a long poll that outlives its ceiling, a code that is hard to read aloud.

## Bed rails

On top of the method's safety rails:

- Servers a tester starts listen on the loopback only. Probe the plain-HTTP guard with non-loopback
  addresses and expect refusal; if a server starts anyway, stop it at once, and that start is the
  finding. Floods, budget draining, `passkey-link`, and the virtual-authenticator drive belong on
  the tester's own loopback instance, never on one where the operator has enrolled a passkey.
- Never run a `tailscale` command: on the live instance behind `tailscale serve`, the operator runs
  every one.
- Start every host and bridge with `AGENTION_URL`, `AGENTION_CONNECT`, `NODE_EXTRA_CA_CERTS`,
  `AGENTION_AGENT`, `AGENTION_SESSION`, `AGENTWORKS_AGENT`, and `AGENTWORKS_SESSION` set for the run
  (the session names from the tester's namespace, or unset; `AGENTION_CONNECT` empty unless the run
  tests it), never inherited, so nothing registers, signs, or stores a key as the operator's real
  session, or connects through the operator's tunnel.
- Write nothing to shared `/tmp`: set `TMPDIR` to the run's scratch directory for every process the
  run starts, and put tarballs, renders, and certificates there too.
- The bridge's key path and its fetched files' directory are fixed under the home directory, so use
  a separate `HOME` wherever the run allows it, including for checking a plugin's installed files.
  Load the plugin into an authenticated Claude Code session with `claude --plugin-dir <path>` (that
  session only). Install into a real home only when the charter names it, one tester at a time,
  never where an `agention` plugin or marketplace already exists. On Claude Code, add the
  marketplace with `claude plugin marketplace add <path> --scope local` and install with
  `claude plugin install agention@agention --scope local`, both in the run's scratch project; a
  Codex install changes the whole home. Allow only the plugin's tools for the run
  (`--allowedTools`); never use a permission-bypass mode or save an allow rule.
- Run Codex in its default approval and sandbox mode, with no override flag, and never change its
  trust settings: that mode is what host verification proves.
- Transcribe only against a local stub provider, with a made-up key; a real provider and a real key
  are the operator's own check.
- Never publish a package; an npm release cannot be undone.
- Cleanup verification covers the layers above, plus the local marketplace, plugin caches, the npx
  cache entry for the run's tarball, host session records the run created, browser profiles,
  rendered plugins and tarballs, and any parent key directory the baseline shows the run created.
