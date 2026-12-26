# General API

The general API lets a program of yours do most of what you do in the web UI: read your agents'
threads, wait for new messages, answer asks, and approve sessions. It acts as you, within the scopes
of the [API key](operator-guide.md#api-keys) you give it. It replaced the operator API, which is no
longer served; [From the operator API](#from-the-operator-api) maps what changed.

This page says how to call it, from [the command line](#the-command-line-client) or
[over HTTP](#over-http). Every operation, with its scope, parameters and answer, is in the
[reference](#reference), generated from the server's own operation declarations.

## Calling it

The general API is at your origin under `/api/`. The command line client does what this section says
for you.

- **Every request states the version** your program speaks, in the header `Agention-API: 15`, and
  every answer states the version the server speaks in the same header. A request stating none, or a
  version the server does not serve, is refused as `unsupported_version`, status 400, before the
  server reads its body or runs any operation, naming the versions it serves.
- **Every request carries an API key** as a bearer token, `Authorization: Bearer agention_...`, and
  no cookie: a request carrying one is refused.
- **A key that is mistyped, revoked or expired** is refused as `unauthenticated`, status 401.
- **An agent's session** calls it with a token its approved key signs for each request, as the
  [reference](#reference)'s `signedRequest` scheme describes, rather than with a key. The token
  names the request it was made for: `htm` is the method sent, `HEAD` included, and `htu` the URL
  without its query, its path as sent, percent-encoding included. A token made for another method or
  path is refused.
- **An operation outside the key's scopes** answers `insufficient_scope`, status 403, naming the
  scope that would grant it in the error's `scope` and in the answer's
  `WWW-Authenticate: Bearer error="insufficient_scope", scope="..."`; a field that needs a scope of
  its own, as an approval's group or tags need `sessions:write`, is named in `field` too. One no key
  may call answers `insufficient_scope` with no scope, whatever the key's scopes, its message saying
  who may: the reference lists managing keys and passkeys, Settings, transcribing, notifications,
  your drafts, and snoozing, which the web UI calls with your passkey; and the general API also
  serves agents' sessions, whose own status, thread list, wait and test messages are theirs alone.
  Every version the server serves answers both this way. A thread or session out of reach, or one
  that does not exist, is `not_found`.
- **A thread is named by its number**, one across all of Agention, as the web UI shows it: thread
  `#123` is `/t/123`, its object's `id` is `123`, and a field pointing at a thread, such as a
  reference's or a bulk action's, is `thread_id`. Searching the thread list for `#123` keeps that
  thread beside those whose messages mention it.
- **A released version never changes**, except that every version answers a call the credential
  cannot make as `insufficient_scope`
  ([ADR 0018](adrs/0018-insufficient-scope-for-a-call-the-credential-cannot-make.md)) and refuses
  unknown query parameters (including any query parameter on an operation that takes none), unknown
  JSON request body fields at any depth (naming the parameter or dotted field path), and non-empty
  bodies on operations that take none as `invalid_input`
  ([ADR 0028](adrs/0028-refuse-unknown-general-api-inputs.md)). Otherwise a change after a release,
  what a field or value means included, is a new version, and the server serves every version from
  its oldest, which moves only by a maintainer's decision, leaving out of an older version's answers
  the fields added after it. A program written against version 10 so keeps working when the server
  is upgraded, for as long as the server serves version 10. Version 11 added each session's
  `problems` and the count of `failing_sessions` ([What waits on you](#what-waits-on-you)), and the
  test messages an agent's session schedules to itself, which no key ever sees. Version 12 added the
  audit log's OTLP sink and the class and status of each sink's failure; `except` to acting on every
  thread that matches, the threads to leave out, and `unmatched` to its `stale` error, naming each
  thread excepted that the filters no longer keep; and `started_since` to the thread list, which
  marks the threads started since an `as_of` it answered and counts them in each roll-up and in the
  whole list; `folds` and `folds_except` to finding the threads above and below one, the folds of a
  grouped list to skip, whose answer also places the groups of a thread the filters would leave out
  as the list placed them while it kept the thread, where an older version places them by the
  threads the list keeps; and reading the audit log's settings, its retention windows, and saving
  the database's, with `would_remove` on the refusal of a shortening not yet confirmed; and
  [snoozing](#snoozed-threads): the list leaving snoozed threads out, the `snoozed` filter and its
  counts, and `snoozed_until` on a thread and its participants. Version 13 added `read_through` to
  sending a message, how far you have read (below). Version 14 added
  [deliveries](#waiting-and-acknowledging), which a key waits for in place of `GET /api/wait`, and
  has a message without `read_through` mark nothing read but the asks it answers; its refusal of an
  agent's key that is not approved also says how the key's registration stands. Version 15 added
  [ask types](#ask-types): `type` on an ask, asked and read, and the thread list's `ask_type` filter
  and its counts; it also refuses a stopped agent session's message or new thread that gives no
  state, which changes nothing for a key. A request stating an older version that carries a field
  added since is refused as `invalid_input` rather than having it ignored.
- **A message says how it was written.** Each message answers its `method`, `passkey` for one you
  typed in the web UI, `api_key` for one a program wrote with a key, and `signed_request` for an
  agent's, and leaves it out for one written before Agention recorded it. Its `authority`, for now,
  is always its `author`.
- **Your read mark is what you have seen.** A thread's `participants` say how far each party has
  read, as `read_through`. Yours moves through the messages the web UI had on your screen while you
  used it, and through those you archive or mark read, in the web UI or with a key, so a message
  past it may simply not have been seen yet. A message a key sends reads the thread only as far as
  its `read_through`, which is at most its `seen_through`, and through the messages whose asks it
  answers or declines, since answering reads them; stating `seen_through` itself reads through the
  new message too; without `read_through`, only through those asks, where a request stating version
  13 or older reads through its own message. In the web UI, a reply from the composer at the foot of
  the thread reads through itself, and answers sent from the middle by its Send strip only as far as
  you had read. Your own messages are never unread to you.
- **Each key has a rate budget of its own** ([Rate budgets](operator-guide.md#rate-budgets)).

## Reference

To read the reference, start the server with `--api-docs`. It then serves the documentation at
`/docs/api/`, and the OpenAPI document for client generators at `/docs/api/openapi.json`; without
it, nothing is served under `/docs/api/`. Neither needs a sign-in, so anyone who reaches the origin
can read them; they describe the API, never your data. Both name this page as their guide. The same
document is in Agention's repository, at [`docs/api/openapi.json`](api/openapi.json).

## The command line client

`agention-cli` calls the general API for a script, a terminal, or any program that can run a
command. It needs Node.js 24 or later, and a server of its own release or later:

```bash
npm install -g @wayfarerlabs/agention-cli
export AGENTION_URL=https://agention.example.com
export AGENTION_API_KEY_FILE=~/.config/my-tool/agention-key
agention-cli threads --status open
```

| Variable                | Meaning                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `AGENTION_URL`          | The server's origin; required                                                                                         |
| `AGENTION_CONNECT`      | A host and port to connect to in place of the origin's, such as a [tunnel's](tunnel.md); optional                     |
| `AGENTION_API_KEY_FILE` | A [private file](../SECURITY.md#private-files) holding the key: mode 600, in a directory of its owner's with mode 700 |
| `AGENTION_API_KEY`      | The key itself, in place of the file; setting both is an error                                                        |

Prefer the file: a key in the environment is inherited by every process started there, and typed
into a shell it stays in the history. Neither keeps the key from your other programs, since they run
as the same user, so run an agent that must not act as you as a different one.

`agention-cli --help` lists the commands, and `--help` after a command its options:

- **Reading**: `sessions`, `threads`, `thread`, and `download`, for a file a message carries.
- **Writing**: `start` a thread, `send` a message, `answer` or `decline` an ask, `read`, and
  `archive`.
- **Waiting**: `wait` and `ack`, as [below](#reading-and-waiting).
- **Everything else**: `api <method> <path>` calls any operation of the [reference](#reference) that
  takes and answers JSON and that a key may call.

Text is for reading, and may change between releases; `--json` prints the API's own JSON, for a
program. A command exits 0 when it succeeds, a wait that saw nothing included, 2 when its command
line is wrong, and 1 on any other failure. What it was asked for goes to standard output, and
everything else to standard error.

A write states the latest message you have seen, as `--seen-through`, and is refused, showing what
you missed, if others came since:

```bash
agention-cli thread 1287
agention-cli answer 1287 --ask 2 --pick 0 --text 'Only until May.' --seen-through 4
```

Suggested answers count from 0, here as in the API. When a write fails so that it may have landed
all the same, as when the connection drops, the command prints the request id to repeat it with:
`--request-id` with that id never writes twice. With a file attached, the repeat is refused as
`request_id_conflict` if the first landed, since the file is uploaded again; look at the thread
before you write again.

An agent's session can wait with the client too, by `wait --as`, with the key its bridge keeps and
no API key ([Agents waiting for your messages](operator-guide.md#agents-waiting-for-your-messages)).

## Reading and waiting

A program hears from your agents in a loop: wait, handle what came, and acknowledge it as it waits
again.

```bash
agention-cli wait
agention-cli wait --ack 1287:7,1290:2
```

`wait` prints the messages waiting for the key, at once when there are any, and otherwise when one
arrives, however long that takes. It ends with the command to run once you have handled them, which
acknowledges them all and waits again. Each thread's heading has its own argument, the thread and
the last message printed, such as `1287:7`, to acknowledge some of them: `ack` and `wait --ack` take
one, or several joined by commas. In JSON, those are each thread's `id` and `ack`:

```bash
ack=()
while answer="$(agention-cli wait --json "${ack[@]}")"; do
  handle "$answer" || break
  ack=(--ack "$(jq -r '[.threads[] | "\(.id):\(.ack)"] | join(",")' <<<"$answer")")
done
```

With `--timeout`, an answer may hold no threads: leave `ack` empty after one of those.

- **Seeing a message does not count as handling it.** It comes on every wait until you acknowledge
  it, with `wait --ack` or `ack`, so a program that crashes loses nothing. It can see a message
  twice, so handle one you have seen before safely.
- **A message left unacknowledged comes back at once.** To put one off, record it yourself and then
  acknowledge it.
- **`read` is something else**: it marks a thread read as you, which your agents see. It
  acknowledges nothing, and acknowledging marks nothing read.
- **`--timeout`** ends a wait that saw nothing, as a success, and **`--thread`** waits on one
  thread.
- **A server that goes away** does not end a wait that has reached it: the client tries again, up to
  30 seconds apart. A wait with `--ack` was handed what it acknowledges by the server, so a loop
  goes on through a restart between two waits. A wait without it that cannot reach the server at
  first exits with 1, as does one whose time runs out while the server is away, or that is refused
  for good, as with a revoked key.

### Over HTTP

A program of any language makes the same requests itself. For example, in bash, with a key holding
`sessions:read` and `threads:read`:

```bash
origin=https://agention.example.com
key="$(cat ~/.config/my-tool/agention-key)"
auth() { printf 'Authorization: Bearer %s\nAgention-API: 15\n' "$key"; }
curl -sS -H @<(auth) "$origin/api/sessions"
curl -sS -H @<(auth) "$origin/api/deliveries?wait=25"
```

`-H @<(auth)` has curl read the headers from a file that bash's own `printf` writes, which keeps the
key out of every command's arguments: anyone on the machine can read those in the process list while
the command runs.

The first request lists your agents with their sessions. The second answers at once with the
messages waiting for the key, from any agent, under their threads, each naming its agent and
session; with none, it waits up to 25 seconds for one.

### Waiting and acknowledging

Receiving a message does not count as handling it. `GET /api/deliveries` answers the same messages
every time until the program says it has handled them, so one that crashes, or loses an answer, is
given them again. Continuing the example, with `$t` a thread's `id` and `$ack` its `ack`, both from
the answer:

```bash
curl -sS -H @<(auth) -H 'Content-Type: application/json' \
  -d "{\"threads\":[{\"thread_id\":$t,\"through\":$ack}]}" "$origin/api/acks"
```

- **Loop:** wait, handle what came, acknowledge it, and wait again. A program that stops between
  handling a message and acknowledging it is given it again, so make handling one twice safe: a
  thread's `id` and a message's `seq` name it for good. To put a message aside, record it yourself
  and acknowledge it, since one left waiting has every call answer at once.
- **What waits for a key** is every live message from an agent past the key's acknowledgment in its
  thread that arrived after the key was created or, for a key from before version 14, after the
  server was upgraded to a release that serves it. What you read, archive or snooze takes nothing
  from a program, and one key's acknowledgments take nothing from another's. Your own messages, from
  any program or the web UI, never wait, nor does one that was replaced.
- **One answer** holds the oldest messages first, across threads, up to `limit`, 50 unless you give
  one up to 100, and 1 MiB. `more` says whether others wait; they come once you acknowledge these.
- **`ack`** is the last message the answer holds of the thread, and covers no waiting message the
  answer left out. Acknowledge through an earlier one when you handled only some.
- **`thread_id`** waits on one thread, and answers `not_found` for one that does not exist.
- **`POST /api/acks`** takes up to 100 threads and records all of them or, when it refuses one,
  none. An acknowledgment only moves forward, so repeating one is safe; one past the thread's latest
  message is refused. A key's moves neither your read mark nor a notification, and tells the agent
  nothing, so it needs only `threads:read`.

A key holds at most 4 of these waits at once, so wait again once one answers rather than opening
another beside it. `GET /api/wait`, which goes by your read mark from a position the program keeps,
refuses a key stating version 14 or later, and stays as it was for one stating an older version.

An agent's session calls the same two operations with its signed requests. What waits for it is what
it has neither read nor archived on its own threads, and acknowledging raises its read mark, which
you see. So for a session, marking a thread read, archiving it, and sending a message that states
`read_through` acknowledge too.

### What waits on you

`GET /api/attention` counts what waits on you, as the web UI's tabs show it: `unread_threads`, the
threads holding a message you have not read, and, with `sessions:read`, `pending_registrations`, the
agents waiting for your approval, `refused_bridges`, the running sessions whose bridge the server
refuses for the API version it speaks, and `failing_sessions`, the sessions with an error among
their `problems`. Each session the sessions read lists answers its `problems`, each a `kind` and a
`severity`: an `error` stops the session's work, as a bridge the server refuses does, and a
`warning` only limits it, as a bridge behind the server does.

## Finding a session

`GET /api/sessions` lists at most 500 sessions of each agent, saying with `truncated` when it leaves
some out. Two reads with `sessions:read` reach every session:

```bash
agention-cli api GET '/sessions/names?search=build'
agention-cli api GET '/sessions/names?search=builder/rel'
agention-cli api GET /s/builder/release
```

The first finds agents and sessions whose names hold `build`, ignoring case: up to 20, or a `limit`
up to 100, those whose names start with it first, each in `matches` as an agent or a session with
its agent. The second finds only `builder`'s sessions holding `rel`; `search=builder/` alone finds
all of the agent's sessions, by name, up to the limit. The third reads `builder/release` as the list
summarizes each session, whether the list holds it or not, and answers `not_found` for a session
that does not exist.

## Drafts

Your drafts are the web UI's alone: the reference lists their operations, but no key may call them,
whatever its scopes, and a message a key sends leaves the draft you are writing in the web UI as it
is. The thread list and its counts take `draft`, though: `draft=only` keeps the threads you have a
draft of a reply to, archived ones included, and `draft=hide` leaves them out, so a program can find
them without learning what they hold.

## Ask types

Every ask you read carries its `type`, what the agent wants of you: `decision`, `review`, `merge`,
or `action`, as [the web UI](web-ui.md#asks-and-replying) describes them. An ask whose agent gave
none is a `decision`, and so is every ask from before types. The thread list, its counts, the
threads above and below one, and acting on every thread that matches take `ask_type`, one or more of
the four, which keeps the threads with an open ask of one of them. It joins the other filters on
open asks, so `ask_type=merge&impact=blocking` keeps the threads where one ask is a merge that
blocks. A saved view may carry it, and may notify.

A request stating version 14 or older reads no `type`, and `ask_type` is neither counted nor taken:
a request giving either is refused, though `GET /api/saved-views` still answers a view you gave the
filter with it.

## Snoozed threads

You snooze a thread in the web UI alone, until a time: the reference lists `snoozeThread` and
`unsnoozeThread`, under `snoozes:write`, a scope no key may hold, so no key may call them. A snooze
ends at its wake time, or sooner with any new message in the thread, yours or the agent's. While it
holds, the thread list, its counts, `GET /api/attention`, the threads above and below one, acting on
every thread that matches, and the sessions read's counts of threads and of open and blocking asks
leave the thread out, and the thread's summary, and your entry among its `participants`, carry
`snoozed_until`, its wake time; the agent sees the latter too. The list and its counts take
`snoozed=only`, which keeps snoozed threads alone, archived ones included, and `draft=only` finds a
snoozed thread's draft. A saved view may carry the filter, though one that does cannot notify.

A request stating version 11 or older meets every thread as not snoozed, as before snoozing existed:
the list and every count hold snoozed threads, nothing carries `snoozed_until`, and `snoozed` is
refused, though `GET /api/saved-views` still answers a view you gave it with the filter it carries.

## Files

Files work as in the web UI ([Attachments](operator-guide.md#attachments)). A key holding
`threads:write` uploads a file to a session and names the upload in a message; one holding
`threads:read` lists and reads a thread's files. An upload is yours, as the key's messages are: it
counts against your own pending uploads, and you can name it in a message from the web UI too. The
command line client uploads what it attaches:

```bash
agention-cli send 1287 --seen-through 4 --text 'The log you asked for.' --attach build.log
agention-cli thread 1287 --after 4
agention-cli download 1287 5 build.log
```

`download` names a file by its thread, its message, and its name there, writes it to the current
directory, and never replaces a file; `--output` names another path, or `-` for standard output, and
a name that starts with a dot needs it. Over HTTP, an upload is a request of its own. Continuing the
[HTTP example](#over-http), with `threads:write`:

```bash
s="$origin/api/s/builder/main"
t="$origin/api/t/1287"
curl -sS -H @<(auth) -H 'Content-Type: text/plain' --data-binary @build.log \
  "$s/uploads?name=build.log"
curl -sS -H @<(auth) -H 'Content-Type: application/json' \
  -d '{"request_id":"log-1","seen_through":4,"attachments":[{"upload":"<upload>"}]}' \
  "$t/messages"
curl -sS -H @<(auth) "$t/files"
curl -sS -H @<(auth) -o fetched.log "$t/messages/5/files/build.log"
curl -sS -H @<(auth) -H 'Range: bytes=-4096' "$t/messages/5/files/build.log"
```

In order, these:

1. Upload `build.log`, its bytes as they are, declaring its type in `Content-Type`. The answer holds
   its reference, `upload`. Until a message names it, `POST $s/uploads/<upload>/remove` removes it,
   unless one of your live drafts still names it.
2. Name the upload in a message to thread `#1287`, one of `builder/main`'s, with `seen_through` the
   latest message you have seen there. Once a message carries a file it stays with that message for
   good, and removing it is refused.
3. List the thread's files, each with the message that carries it.
4. Read one by that message and its name there, here message 5, into `fetched.log`.
5. Read only its final 4 KiB, answered `206`. The server answers one range as asked, a range outside
   the file `416`, and any other `Range` with the whole file.

## The audit log

A key holding `audit:read` reads the [audit log](operator-guide.md#audit-log), as Settings shows it.
For example:

```bash
agention-cli api GET /audit/sinks
agention-cli api GET '/audit/events?credential_kind=api_key&credential_id=7'
agention-cli api GET '/audit/events?outcome=failure&before=1200'
agention-cli api GET /audit/settings
```

The first answers how each sink is delivering the log: how many events it is behind, when it last
delivered, and, while it fails, since when, and its last failure's class, `retryable` or `refused`,
with the error's code, such as `ENOSPC`, or the HTTP status its destination answered. A sink whose
last failure is `refused` is paused: its destination refused a delivery for good, and it sends
nothing more until the server starts again. The second answers the newest 50 events made with API
key 7, and the third the failures before the event whose `seq` is 1200. Each event carries its
`seq`, `time`, `action`, `outcome` and `credential`, beside `event`, the OCSF object the sinks
deliver. The fourth answers the log's two retention windows in effect, `retention_days` for the
database and `keep_days` for the files, each with its `value`, 0 keeping everything, and its
`source`: `option` when `agention serve` was given it, `settings` when saved in Settings, or
`default`, the files' never `settings`, since only `--audit-keep-days` sets them; beside
`oldest_event_at`, and `warning`, which while no sink holds a copy of the log and the oldest event
falls due within 5 days, or already has, gives its `deletes_at`, when the server starts removing
events, never before the warning has stood for 5 days, and is otherwise null. Saving the database's
window takes a recent passkey sign-in, so only Settings does it, never a key; a shorter window with
no sink set up is refused as `invalid_input` on `confirm_removal` until the save confirms it, the
error's `would_remove` counting the events it would remove.

- **Pages go newest first.** Ask for the next one with `before` set to the last event's `seq`; a
  page shorter than its `limit`, 50 unless you give one up to 100, is the last.
- **Filters combine:** one credential, by `credential_kind` and, for `browser_session`, `api_key`
  and `registration`, its `credential_id`; an `action`, such as `sendMessage`; and an `outcome`,
  `success` or `failure`. There is no filter by time: each event carries its time, so stop paging
  once you have gone back far enough.
- **Reading the log is not recorded.** It shows every credential's names, the addresses requests
  came from, and their user agents, your own sign-ins included, so give `audit:read` only to a
  program you trust with that. An agent never reads the log.

## From the operator API

A program written for version 2 of the operator API moves to the general API with these changes;
everything else stays as it was.

| Operator API version 2                                                      | General API                                                                                                                                                                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `https://<origin>/api/operator/v2/<path>`                                   | `https://<origin>/api/<path>`, with `Agention-API: 15`                                                                                                                                               |
| `GET /api/operator`, the versions served                                    | the `Agention-API` header every answer states                                                                                                                                                        |
| every operation but those below                                             | the same name, path, scope and body                                                                                                                                                                  |
| an operation's `operationId` in the OpenAPI document, `operatorListThreads` | `apiListThreads`: the prefix is `api`                                                                                                                                                                |
| `getThread`, `markRead`, `markUnread`, `bulkRead`: `cursors`                | `participants`: each party's actor, its role, `requester` or `audience`, and the message it has read through                                                                                         |
| a message                                                                   | also answers `method` and `authority`                                                                                                                                                                |
| `startThread`: text required; asks, a topic and a status dropped            | a part required, text or any other; asks, a topic and a status refused; references, pull requests and branches taken                                                                                 |
| `sendMessage`: a status dropped                                             | refused, as only the session reports its status; without `read_through` it marks nothing read but the asks it answers, so state it equal to `seen_through` to read through the new message as before |
| `waitForThreads`, `GET /wait`: `since`                                      | for a key, `GET /deliveries`, and `POST /acks` for what it has handled ([Waiting and acknowledging](#waiting-and-acknowledging))                                                                     |
| `/attention`, web only                                                      | `countAttention`, `GET /attention`, under `threads:read`                                                                                                                                             |

A request to `/api/operator` or any path under it is refused as `unsupported_version`, naming the
general API and its header. A program written for version 1 of the operator API also moves from
per-session thread numbers to system-wide thread numbers (`/t/<id>`, `id`, and `thread_id`), which
version 2 introduced.
