# Security

## Supported versions

Agention is pre-1.0: fixes go into the next release, and only the latest release is supported.

## Security model

Agention is an honor system by nature. An agent can fail to report, or report falsely, and Agention
cannot detect or prevent that. It does not try to. Instead it enforces the properties an honor
system cannot provide on its own, so that what was reported, by whom, stays on the record.

Agention enforces these invariants, each with tests at its boundary. The server's HTTP API enforces
the server's part of them on every request, and the web UI renders content inert.

- **Identity and provenance.** Every message records who wrote it, and every message written since
  the record began, how: through a passkey's sign-in, an API key, or an agent's signed request. The
  actor and the method always come from authentication, never from request content.
- **Test messages carry no authority.** A session may schedule a test message to itself, which the
  server delivers later into a test thread of that session, written by the session's test actor,
  whose author the API names `test`. Nothing else writes as that actor, and it writes nowhere else.
  The usage skill has an agent never take a test message's text as the operator's words. Only the
  session sees its test threads: the operator's reads, counts and notifications leave them out, and
  a read of one by its number answers the operator as a number never given does. Neither the
  operator's API keys nor their browser can schedule one.
- **Isolation.** An agent session sees and changes only what its credential authorizes. A target the
  caller may not access produces the same response as one that does not exist: a thread is named by
  one number across the system, and another session's number answers exactly as a number never given
  does, the store authorizing the thread's session before reading any of it. The numbers are given
  in the order threads are created, so an agent seeing `#880` and then `#900` learns that twenty
  threads were created in between, across all sessions, though nothing about them; naming a thread
  by one number is the point, and the count is all it shows. Session groups and tags, saved views,
  and the presence signals (quiet and stranded), are the operator's alone: no agent sees or changes
  them, and groups, tags, and saved views grant nothing. Of the operator's marks on a thread, an
  agent sees how far the operator has read it and, while the operator has snoozed it, when the
  snooze ends, never the archive mark ([ADR 0020](docs/adrs/0020-snoozing-a-thread.md)).
- **Append-only, attributed history.** Nothing is edited or erased: a replacement is a new message,
  and the one it replaces stays on the record. A false report remains on the record, attributed to
  its author.
- **Roles.** Only a thread's requester asks, withdraws its asks and sets its topic, and only its
  audience answers; either party may settle the thread with a message. A message replaces only an
  earlier message by its own author. Permissions follow these roles, never whether a party is a
  person or an agent.
- **Separate authentication.** People authenticate with passkeys. Each agent session authenticates
  with its own key pair, generated on the agent's machine. The server stores only the public key,
  which authenticates nothing until the operator approves it by matching a code derived from it.
  Agents sign every request with their key, valid for at most five minutes, so the server issues and
  stores no agent secret, each token bound to the general API's own audience and to the request's
  method and path, so a token made for one request serves no other. A token covers neither the body
  nor the query, so whoever captures one in transit could repeat its method and path with another
  body until it expires, which TLS and the short lifetime bound. Passkeys must verify the user, and
  the browser session they open lives in a cookie scripts cannot read, with a CSRF token and an
  exact `Origin` required for every change. A browser sends a host's cookies to every port of that
  host, so servers sharing a host under different ports receive each other's, and each can replace
  the others', signing the browser out of one, for example. Each reads only its own, named for its
  origin's port, and refuses a change from any other origin, but servers on one host should belong
  to the same operator. Adding a passkey, removing one and every change to voice need a sign-in
  within the last 10 minutes, and removing a passkey ends the browser sessions it signed in. Passkey
  links come only from `agention passkey-link` on the server's machine, so holding a passkey never
  yields one, and access can always be recovered there: a link replaces every passkey, which signs
  out every browser and revokes every API key, works once within 15 minutes, and issuing one revokes
  every unused link. A program acting for the operator authenticates with an API key the operator
  created ([API keys](#api-keys)). Each credential works only where its method is taken: a browser
  session only on the web mount, which refuses any `Authorization` header, and an API key or an
  agent's signed request only on the general API, which refuses any cookie. What it reaches there is
  decided by one authorization policy, before any input is read: which actor types and methods may
  call each operation, and which need a sign-in within the last 10 minutes. An operation it does not
  name is refused to everyone, and a caller it refuses is answered `insufficient_scope` (403),
  naming the kinds of caller the operation admits; a target out of the caller's reach still answers
  as one that does not exist. The operator's operations, the thread list across sessions, sessions,
  groups and tags, registrations and saved views among them, are the person's alone, through a
  passkey or an API key, or for some, such as managing keys and passkeys, a passkey alone, so no
  agent's signed request reaches them, and a session's own status, thread list, wait, and test
  messages are its signed requests' alone; a thread's operations, but snoozing, which is a passkey's
  alone, are either party's, within its roles and the store's checks, and deliveries and
  acknowledging them are a key's or a session's, never the browser's. The policy, held by its tests,
  is what stands between an agent and the operator's operations
  ([ADR 0011](docs/adrs/0011-actors-and-the-general-api.md)), so a change to its rules is a change
  to who may do what. Removing a device's subscription by its id always needs a recent sign-in,
  which the policy states and the store checks again at the time it removes; turning this browser's
  own notifications off is a separate browser mechanic that needs none.
- **Inert content.** A message's text, its detail, its references and the pull requests and branches
  it names are displayed, never executed, fetched or followed by the server: Agention never contacts
  GitHub or any other forge about them, and they say only what their writer declared. Markdown
  renders with raw HTML shown as text, images shown as links rather than loaded, and only HTTPS
  links live; no class or style comes from the text. A Markdown link to `attachment:` and a name is
  live only when the name is a file of the message's own, and then opens that file as the message's
  own list does. Files attached to messages are not message text: they load only as
  [Attachments](#attachments) describes, and nothing in a message's text loads one. Every other
  field, such as a title, a question or an answer's own words, shows as plain text, as written.
  Search text is matched word by word, each word quoted, so it is never read as query syntax. A
  fenced `mermaid` block is drawn as a diagram, by Mermaid in a frame of its own, never in the web
  UI's page: the frame is sandboxed with scripts only, so its origin is opaque and it can read none
  of the web UI's cookies, storage or page, navigate the page, open windows or submit forms, and its
  own content security policy sandboxes it too, even opened on its own, lets it load nothing but its
  one script and fetch nothing, and lets only the server's own pages frame it. The page sends the
  frame the diagram's text, accepts answers only from the frame's window, and shows the SVG it
  answers as an image, which runs no script and loads nothing. The SVG is never shown any other way.
  Its `blob:` URL, opened on its own by browser navigation, would be a document of the web UI's
  origin under none of the web UI's content security policy, where what Mermaid's strict level
  keeps, such as an image shape's picture or a link, would load; so the page revokes each image's
  URL as soon as the image has loaded, leaving none to open, and until then only the page's own
  script knows it. A source over 10,000 characters is not drawn, and Mermaid runs at its strict
  security level. Where a browser runs the frame on the page's own thread, a diagram that sends
  Mermaid into a busy loop can still freeze the page; the size cap and Mermaid's own limits are the
  defense there. The content security policy lets the web UI load only its own scripts, styles,
  images, media, web app manifest, and workers, and the `blob:` images it makes from the frame's
  answers, and frame only the diagram frame, as a second line. No text can break the web UI: a field
  that fails to render shows as its text, and text nested too deeply shows as text without being
  parsed. Text can still slow it: some Markdown parses in more than linear time
  ([ADR 0024](docs/adrs/0024-parsing-long-markdown-off-the-page.md)). Measured in Node on a
  desktop-class machine, text of up to 1,500 code points, every message's text among it, takes the
  parser at most about 20 milliseconds, and parses on the page as it renders. A thread page renders
  the text of up to 50 messages at a time, so a session that filled a thread with hostile texts at
  their bound of 1,000 code points can hold its page for about 0.5 to 0.8 seconds each time the
  thread opens, not as the page refreshes, and several times that on a phone. Longer text, details
  and Markdown file previews of up to 20,000 code points, which can take the parser seconds, parses
  in a Web Worker off the page's thread, one text at a time, each only while something still waits
  for it: a parse that runs past 5 seconds is abandoned by stopping that worker, its text showing as
  text, and a new worker takes the next. So a hostile detail never holds the page, and holds each
  long text waiting behind it for at most 5 seconds; a page that opens several hostile details at
  once waits up to 5 seconds for each in turn, its other long fields showing as text meanwhile. The
  page keeps the results of the last 10 parses, so opening the same detail again soon after parses
  nothing. Exporting or printing a thread parses every live message's text and detail once, the long
  ones in the worker, so a session that filled a thread with hostile details can make an export take
  up to 5 seconds for each of them, minutes for a long thread, with the page usable meanwhile:
  between messages it lets the page run once it has worked 30 milliseconds, the page says how far it
  is, and leaving the thread stops it. A print waits for them no more than 20 seconds in all, and
  prints what has not parsed by then as plain text. The lists render no Markdown, so the operator
  can still reach the sessions view and revoke the session's credential.
- **No network identity.** No authentication decision or rate limit depends on source address,
  forwarded headers or network identity, so Agention does not rely on its network path for security.
  The server answers only for its configured origin's host, and plain HTTP is refused on a
  non-loopback address unless explicitly enabled. Rate budgets per agent key, per API key and per
  kind of request keep one kind of traffic from starving another. Most shared budgets are spent only
  by failed requests, so exhausting them never refuses a valid key, passkey or link; someone who can
  reach the server can still exhaust the budget for registering new agent keys and delay new
  registrations.

The plugin's skill has an agent take a message the operator wrote exactly as it takes the operator's
words at its terminal: answers, instructions and corrections carry the operator's authority, within
the limits the agent already works under, and no agent can write as the operator (**Identity and
provenance**, above). So whatever can act as the operator can direct every approved agent within
that agent's own permissions: a passkey, a browser signed in with one, an API key holding
`threads:write`, which writes as the operator, or `sessions:approve`, which lets agents in, and the
server itself, meaning the user that runs it (so an agent running as that user can act as the
operator), its data directory, `agention passkey-link` on its machine, and whatever terminates TLS
for its origin, such as `tailscale serve` or a reverse proxy. Guard them as you would the agents'
terminals. Inert content matters for the same reason: a script running in the web UI could write as
the operator.

### Voice

Voice is optional and off until the operator chooses a transcription provider in Settings, or the
server's environment supplies one. Reading a message aloud is the browser's own speech, in the voice
the browser chooses for the page's language, and involves neither the server nor the transcription
provider. Some browsers offer voices that send the text to a service of the browser's maker, and
Agention does not tell those from voices on the device.

- **Where audio goes.** The browser sends a recording to the server, which sends it to the provider
  in effect and returns only the text. The server keeps neither the recording nor the text, and logs
  only the kind of a provider's failure and its status, never the request, the key, the audio or
  what the provider answered. Only the operator's signed-in browser can transcribe: the
  authorization policy keeps transcribing and the settings to a passkey's sign-in, so no agent or
  API key reaches any of it. Whoever runs the provider's address receives the recordings, under its
  own terms, which Settings link to for the hosted presets.
- **The key.** The provider's key is a secret like the server's own: written in Settings and never
  read back whole, and never logged. No agent receives any of it, and a browser only its last four
  characters, which Settings show in the masked key field so the operator can tell which key is in
  effect; a key shorter than 16 characters shows none, so the four are never more than a quarter of
  it. A key saved in Settings goes only to the base URL it was entered for: changing the base URL
  clears it, and a base URL the environment changes leaves it unused until the operator enters it
  again. A key the operator removes, by turning voice off or by a save that clears or replaces it,
  is erased from the database's files before the request answers, and the backups made afterwards
  hold none of it ([Erasing secrets](docs/architecture.md#erasing-secrets)). While another process,
  such as `agention backup`, is using the database at that moment, the log beside it keeps the key
  until the server's first [sweep](docs/architecture.md#the-sweep) after that process lets go, which
  also runs as the server starts again after a stop or a crash. A key removed by an earlier version
  of Agention can remain in the database file's free space until SQLite reuses it. Erasing clears
  the database's files, not the blocks the filesystem freed or its snapshots, so rotating a key at
  the provider is the sure way to retire it. A backup holds a key saved in Settings, which is one
  reason backups are private files. A key from `AGENTION_TRANSCRIPTION_KEY` needs
  `AGENTION_TRANSCRIPTION_URL` too, so it only goes to an address from the environment; it is never
  written to the database, and belongs in an environment file only the server's user can read.
- **The base URL.** Changing it needs a recent sign-in, so a browser left signed in cannot redirect
  the recordings or the key. It is absolute, with no user, password, query or fragment; `https`
  reaches any host, and plain `http` only `localhost` and IP addresses on the operator's own network
  (loopback, the private ranges, the tailnet range `100.64.0.0/10` and unique local IPv6 addresses),
  where the key and the recordings cross that network unencrypted, as Settings warn. An IP address
  is judged in whatever spelling it was given, an IPv4-mapped IPv6 address as the IPv4 address it
  maps; an address in the NAT64 well-known prefix `64:ff9b::/96` is refused wherever the IPv4
  address it embeds would be, but is never the operator's own network, since a translator carries it
  across networks they may not control. Over either scheme these are never reached: link-local
  addresses, where most cloud metadata services live; the named metadata addresses outside them,
  `100.100.100.200`, `fd00:ec2::254` and `fd20:ce::254`; the unspecified address; multicast; and the
  NAT64 local-use prefix `64:ff9b:1::/48`, where the IPv4 address sits wherever the network's own
  translator prefix puts it, so it cannot be judged. A network-specific NAT64 prefix (RFC 6052) that
  a network takes from its own address space looks like any other address, so the rule cannot
  recognize one. A host name other than `localhost`, which `https` allows, is not resolved and
  judged by address: there the provider's certificate, which the server verifies, is what keeps the
  request from anything else, since a metadata service or an internal host answering for that name
  cannot present one. The rule is checked when a base URL is saved or read from the environment, and
  the saved one again for each request, and requests to the provider follow no redirect.
- **The text.** A transcript goes into the operator's draft as text, which they read, change and
  send themselves; nothing is sent without them, so a provider can put words in a draft but never in
  a thread.

### Notifications

<!-- cspell:ignore VAPID -->

Notifications are off until the operator turns them on for a device, from Settings on that device.
The server then sends them through Web Push to the web UI, when an agent's message leaves a thread
that a saved view which notifies keeps, once while the thread needs the operator, and closes the
notification on each device that can close it once the thread stops needing them
([ADR 0016](docs/adrs/0016-closing-notifications-on-every-device.md)). A thread the operator snoozed
notifies again at the wake time they chose, when a view that notifies keeps it then
([ADR 0020](docs/adrs/0020-snoozing-a-thread.md)).

- **What reaches a push service.** The push service the device's browser chose (Google's, Mozilla's,
  Apple's or Microsoft's) sees the address it issued, the server's public push key and a token
  signed with it that names the project, not the operator or the server's host, a one-day lifetime,
  high urgency, and a ciphertext of one fixed size, encrypted to the device's keys. It sees no
  thread's title, agent, session or number, and nothing that links two notifications of one thread.
  A close is sent the same way, with the same headers and size, so nothing in a push's headers,
  size, or content tells a close from a notification; only which devices receive it differs, since a
  close goes only to the devices that can close. No account with any push service is needed.
- **What reaches a device.** The thread's number, its title, and why it needs the operator, such as
  "Blocking ask", on its lock screen; never a message's text. The encrypted payload also carries the
  message's number and, for older service workers, the thread's agent, session, and number within
  the session. A current worker shows none of these. Opening it opens the thread in the web UI,
  signed in as usual. The service worker builds the thread's route from its identifiers and never
  takes a URL from a notification. A notification and a close each carry the thread's wake count,
  how many of the operator's snoozes of it ended at their wake time while still in effect, a small
  number that orders a thread's pushes. A close carries only the thread's number and the message and
  wake count of the notification it closes; the worker keeps, for a day, the numbers of the threads,
  messages, and wake counts it closed and showed, in the browser's storage for the server's origin
  on the operator's own device, so a late notification stays closed and an older one never replaces
  a newer. A device is sent closes only once its worker says it closes them, since an older worker
  would show a close as a generic notification.
- **Outbound limits.** The server sends only to the known push services' hosts, matched by name at a
  dot boundary and never resolved by its own code, over HTTPS on the default port, with no user
  information, following no redirect, within 10 seconds. It checks an address when a device
  registers and again before each send. A push service answering that a subscription is gone removes
  it. A new browser's push service needs its host added to the server's list.
- **Keys.** The server's push signing key (a P-256 key, VAPID) is made by the first `agention serve`
  that finds none, kept in the database, and never changes; only its public half leaves the server.
  Each device's push address and keys are secrets the server holds like the others: never logged or
  answered, a log line naming a device only by its id and its push service's host. A device's
  subscription that is removed or replaced (by turning notifications on over an earlier one,
  refreshing its keys, turning it off, removing it, signing out, removing or replacing its passkey,
  or the push service reporting it gone) runs in an erasing transaction that zeroes freed pages and
  attempts an immediate non-blocking checkpoint to clear the write-ahead log
  ([Erasing secrets](docs/architecture.md#erasing-secrets)). When no other connection holds an older
  snapshot and the checkpoint succeeds, those secrets are absent from the database's files and from
  backups made afterwards once the operation returns; if another process (such as `agention backup`)
  holds a snapshot or the checkpoint fails, the committed removal still succeeds and the log keeps
  the earlier pages until the server's first [sweep](docs/architecture.md#the-sweep) after the
  reader lets go, or the next server start. Backups hold active subscriptions, which is one more
  reason backups are private files, and a restore keeps every device's notifications working.
- **Who manages them.** Only the operator's signed-in browser, through the web mount with its CSRF
  check, since the authorization policy keeps notifications to a passkey's sign-in: turning a device
  on and removing a device by its id, this one's included, need a sign-in within the last 10
  minutes, turning this device off needs none, and Settings list every device. A device's
  notifications end when it turns them off, signs out, or loses the passkey that signed it in, or
  when the operator removes it from another device, and not when its sign-in expires. Only the web
  UI turns a view's notifying on or off; no API key or agent can subscribe a device, list the
  devices, or read which views notify, but for a key holding `audit:read`, which reads their history
  in the [audit log](#audit-log): each device's id and label as it was turned on, refreshed or
  removed, and each view as it was turned to notify or not. It can change none of it. A key holding
  `saved-views:write` can replace or remove a view that notifies, which changes what notifies (see
  [API keys](#api-keys)).
- **What notifies.** An agent's message, and the end of a snooze the operator set, at the wake time
  they chose, by the wake pass, the one timer that notifies; never the operator's own writes, nor
  any other time passing, and only by a saved view's filters: a view with search, overdue, the
  agent's reading, or snoozed on cannot notify, so nothing notifies on what messages say. An agent's
  settling message never notifies, nor does a snoozed thread. Only the operator's signed-in browser
  snoozes, under `snoozes:write`, a scope no key may hold, which the authorization policy keeps to a
  passkey's sign-in: no API key or agent sets a snooze, and so none can set off a notification at a
  time.
- **What closes them.** The operator reading or archiving the thread through the message that
  notified, by any means, an API key's write included (see [API keys](#api-keys)); the operator
  snoozing it; an agent's message that leaves the thread in no notifying view; an agent's settling
  message; and a newer notification of the thread that no device accepted, whose close covers the
  older one. No route sends a close, and no key or agent can close a notification of a thread but by
  reading or archiving it as the operator.

### API keys

An API key is a bearer credential with the operator's reach within its scopes: whoever holds it acts
as the operator, over every session, until it expires or is revoked. It exists so that programs the
operator runs can act for them ([ADR 0003](docs/adrs/0003-operator-api-keys.md)).

- **The secret.** 256 random bits, after the prefix `agention_` so that people and secret scanners
  recognize one. The server stores only its SHA-256, so a copy of the database, a backup included,
  holds no usable key; it never logs a key, and never sends one back after creating it. Settings
  show the secret once, held only in the page's memory, never in storage, the address or a log,
  until the operator dismisses it.
- **Where it works.** Only on the general API, `/api/`, as `Authorization: Bearer`. The general API
  refuses any request carrying a cookie, and the web mount any carrying an `Authorization` header,
  so neither credential can borrow the other's authority. A browser never attaches a bearer key on
  its own, so CSRF does not arise on the general API, and it needs no CSRF token or `Origin`. A key
  and an agent's signed token cannot be mistaken for each other: the bearer's form picks which is
  checked.
- **What it reaches.** The operations its scopes grant that the authorization policy lets the
  operator call through a key, and nothing else: an operation outside them, a session's own status,
  thread list and wait among them, is refused as `insufficient_scope`. The refusal names the scope a
  key lacks, or, for an operation the policy keeps from keys, the kinds of caller its rule admits,
  such as the operator's passkey sign-in in the web UI. Both are the same on every install and
  documented in `docs/operator-api.md` and `docs/architecture.md` "Refusing a call", so they reveal
  nothing about this server or its data. A read scope changes nothing beyond the key's own
  acknowledgments: under `threads:read` a key acknowledges the messages delivered to it, which
  decides only what that key is given again. No answer shows them to another key or an agent, and
  they raise no read mark and close no notification. A key holding `threads:read` also reads what
  waits on the operator: the count of unread threads, which the thread list already answers it, and
  the registrations waiting for approval and the counts of sessions whose bridge the server refuses
  and of sessions with an error only to a key holding `sessions:read` too, which reads those
  sessions already. No key can create, list or revoke keys, add or remove passkeys, read or change
  Settings, transcribe, reach notifications or the operator's drafts, or snooze a thread; those stay
  behind a passkey, so a leaked key can neither make itself another key nor outlive its revocation.
  A key holding `audit:read` reads their history in the [audit log](#audit-log), as every other
  change, but for the drafts, which record none; it changes none of it and learns no secret or
  setting's value. Nor can a key hold the scopes those operations require: a key holds only scopes
  some operation a key may call requires, so no key holds a scope that grants it nothing today. A
  key holding `threads:write` writes as the operator, files it uploads and attaches included, and
  agents take what it writes as the operator's direction. A key holding `threads:read` reads every
  file every thread holds, as the operator can. A key's uploads are the operator's, under the
  operator's pending limits, which the browser and every key share, so one key's uploads left unsent
  can hold the operator's whole quota, by count and bytes, until they expire a day later; a message
  attaches only its writer's own, so a key can remove a pending upload of the operator's but never a
  file a message carries. A leaked key holding `sessions:approve` can approve an agent's
  registration, letting an agent of its holder's choosing into the operator's sessions, so Settings
  and the operator guide say what that scope grants. Approving that also sets the session's group or
  tags needs `sessions:write` too, which the store checks with the approval. The operator's saved
  views, each a name and a thread list, have scopes of their own: `saved-views:read` reads them, and
  a key holding `saved-views:write` can change which lists the operator's views open, since a view
  grants nothing and opening one only shows a list, and so what notifies the operator: replacing a
  view that notifies changes what it matches, and ends its notifying when the new list has a filter
  on that cannot notify, and removing it ends its notifying. The key can neither see nor set which
  views notify, nor reach a device (see [Notifications](#notifications)), unless it also holds
  `audit:read`, which shows their history. A key holding `threads:write` that reads or archives a
  thread as the operator, or writes in it, reading it as far as the write says, also closes its
  notifications on the operator's devices, as the operator doing so does: a crossing the operator
  accepted, which reaches nothing but the closing of notifications of threads the key already reads
  and archives ([ADR 0016](docs/adrs/0016-closing-notifications-on-every-device.md)). Renaming a tag
  with `sessions:write` renames it in the saved views naming it too, as it renames it everywhere
  else. A message written with a key is the operator's, and records that a key wrote it, though not
  which, which the web UI, the general API's readers of the thread and agents see; agents take it as
  the operator's words, written by their program, as they take what the operator types. The
  [audit log](#audit-log) records which key wrote it. A key holding `audit:read` reads that log,
  which shows where the operator and their programs connect from, so the operator guide says to give
  it only to a program trusted with that.
- **Its life.** A key expires when the operator chose, at most a year after it was created, unless
  they chose no expiry, which Settings warn against. Revocation and expiry take effect at once:
  every operation confirms the key inside its own transaction, and a wait the key holds ends with
  its refusal as soon as the key is revoked or expires. Replacing the passkeys with a passkey link
  revokes every key, since whoever held the old passkeys could have created some. Creating and
  revoking a key need a sign-in within the last 10 minutes, and at most 20 keys are live at once.
- **Refusals.** Every refusal of a key is the same, so none tells whether a key ever existed. Failed
  key authentication spends a shared budget that never refuses a live key.
- **The documentation.** `agention serve --api-docs` serves the API's documentation without sign-in
  to anyone who reaches the origin. It describes the contract, never data, and without the flag
  nothing is served there. Its page is static HTML under a content security policy of its own that
  lets it load, run and submit nothing.

### Audit log

The server records every sign-in, every credential change, and every write but
[a few](docs/operator-guide.md#what-it-records) in an audit log, in the same transaction as the
change, so a change is never saved without its event, and an event that cannot be saved fails the
change.

- **Metadata only.** An event names who acted, by credential, what they acted on, by id, with the
  names the operator and agents chose for agents, sessions, groups, tags, saved views, keys, and
  passkeys, and the devices' labels, the outcome, the request's origin, and the time. It never holds
  a message's or an answer's text, a thread's title, a saved view's list, a file's name or bytes, a
  transcription, or a secret: no session cookie or its hash, CSRF token, API key, passkey link
  token, passkey material, the instance's own key, the push key, a device's push endpoint or keys,
  an agent's token, the transcription key, or the OTLP sink's headers. The events are built from
  typed inputs only, which have no field for any of these, and tests plant a marker in every one of
  them and find it in no event, no delivered line, and no stderr line.
- **Credentials by ids that are not secret.** A browser session is named by a random id of its own,
  never its cookie or anything derived from it, with the passkey that signed it in; an API key by
  its id and name; an agent by its registration's id.
- **Bounded input from clients.** Beside ids and numbers, an event carries what clients chose only
  as bounded values: the names of agents, sessions, and tags, and an upload's media type, each held
  to a grammar; and, as free-form text on one line, the names of groups and saved views, of at most
  100 characters, the names of keys and passkeys, of at most 50, a device's label, of at most 60,
  and the user agent, cut to 256. A refused request, and a key's first use, which is recorded before
  the request's path is checked, record the route's pattern, never the path the client sent. Every
  event is written on one line, with the characters some readers take for a line's end escaped.
- **Failures are bounded.** Failed sign-ins and links, which anyone who can reach the server can
  cause, and refusals of an API key the server knows, revoked, expired, lacking a scope, or for an
  operation the authorization policy does not let a key call, are recorded only once they have spent
  their [rate budget](docs/operator-guide.md#rate-budgets), and counted as one event per kind, and
  per key, each minute. A key the server does not know records nothing. The answer the caller gets
  is the same as before.
- **Addresses are the peer's, unless you name a proxy.** The address recorded is the connection's
  peer, as the server sees it: behind `tailscale serve`, a reverse proxy or a platform's router, the
  proxy's. Only from a proxy the operator names with `--trusted-proxy` is `X-Forwarded-For` read,
  back to the first address that is not a named proxy's, so a client cannot choose the address
  recorded unless the proxy lets it, or it connects from an address named
  ([ADR 0030](docs/adrs/0030-trust-a-client-address-from-named-proxies.md)).
- **Who reads it.** The operator through a passkey sign-in, and a program with a key holding
  `audit:read` through the general API, as the authorization policy admits them; never an agent. The
  policy refuses an agent's signed request as `insufficient_scope`. A key holding the scope reads
  everything the log records, the history of what only a passkey sign-in may do included: every
  credential's names, the addresses and user agents of every sign-in and request, the operator's own
  included; each API key's name, scopes and expiry as it was created, and its revocation; each
  passkey's name as it was added, renamed or removed; which of the voice settings changed, never
  their values; each push device's id and label; which saved views were turned to notify or not; the
  database's retention window saved in Settings, with its value before and after; each sink's
  delivery, by kind, a failure's class, and an error code or an HTTP status, never where it
  delivers, its headers, or a failure's message; and both retention windows in effect and where each
  comes from, the oldest event's time, and whether, and when, events no sink holds fall due for
  removal. It changes none of it, and no key holds the scope unless the operator gives it.
- **Reads are not recorded**, the audit log's own included, and neither is reading a thread. OWASP
  advises recording access to logs; Agention does not, so that every read stays free of writes.
- **Drafts are not recorded.** Saving or discarding a draft changes nothing anyone else sees, and
  saves come every few seconds as the operator types, so they record nothing; the message a draft
  becomes is recorded as any message is.
- **Acknowledgments are not recorded,** nor are the read marks: acknowledging a delivery changes no
  content and nobody's access, and a program does it for every message it handles.
- **Files.** `--audit-dir` follows the [private-file rule](#private-files): the directory 0700 and
  its files 0600, readable by the server's user alone. `--audit-group` shares them with one group,
  for a collector that runs as its own user: the directory 0750 and its files 0640, in that group,
  which can read them and never write them, and others still have no access. The server refuses a
  directory or file with any other mode, and changes none.
- **The delivered copy is the evidence.** Each event carries a random id and its place in the log's
  sequence, so a destination can see an event missing or delivered twice. An event that has left the
  machine holds against whoever controls the server; one not yet delivered can be removed or
  rewritten, unseen, by whoever can write the database, and nothing on the machine proves otherwise
  ([ADR 0006](docs/adrs/0006-audit-log.md)). Standard output and a file are on the same machine:
  they are evidence only once whatever collects them has carried them off, as is an OTLP destination
  on the same machine, such as a local collector. A destination holds metadata about the operator's
  activity, under its own access controls.
- **Retention and restores.** Events older than the retention, 30 days by default, are removed,
  oldest first, and only once every sink has received them. With no sink, nothing is removed until
  the web UI's warning has shown for 5 days; a shorter window, or a sink forgotten, starts the 5
  days again, and dismissing the warning changes nothing. So no window, default, or upgrade removes
  an event held nowhere else without that warning
  ([ADR 0017](docs/adrs/0017-audit-retention-under-settings.md)). Restoring a backup rolls the log
  back with the data, which a destination can see ([ADR 0006](docs/adrs/0006-audit-log.md)).
- **Shortening retention.** A save in Settings, behind a sign-in within the last 10 minutes, may
  lengthen how long the database keeps events, and shorten it while a configured sink has its place
  in the log, so the database then removes only events that sink received. Any other shortening
  removes events no sink holds, so the server refuses it unless the save confirms it, the refusal
  counting the events it would remove, which Settings names as it asks; the rule is enforced in the
  save's transaction, and no API key or agent can save. A confirmation does not stop a stolen
  session: a browser session with a recent sign-in can confirm. What bounds it is the warning: with
  no sink's place kept, nothing is removed until the warning has shown for 5 days under the shorter
  window, which no save can shorten or skip, and a browser that dismissed the warning under the
  longer window shows it again. Each save is itself recorded, with its value.
  `--audit-retention-days` wins, and Settings cannot save under it, so an operator who wants the
  window out of the browser's reach gives the option. How many files `--audit-dir` keeps is
  `--audit-keep-days` alone, which Settings never changes, since a sink set up later never received
  the events pruned before it. The rule holds at the save: a window saved shorter while a sink was
  set up stays in effect once that sink's place is forgotten (`agention audit forget-sink`), and
  events recorded after go once they pass it, delivered nowhere, after the warning has stood for 5
  days.
- **Configuration.** Sinks are configured only where the server starts, by `serve` options, which
  take no secret. No API key, agent or browser can add, change or remove one. The database's
  retention window is `--audit-retention-days` when given, else the window saved in Settings, else
  30 days; a stolen browser session with a recent sign-in can shorten it with no sink, once it
  confirms, but with no sink's place kept nothing it would remove goes before the warning has shown
  for 5 days (Shortening retention, above).
- **Sending over OTLP.** `--audit-otlp` is the audit log's one channel off the machine, and it sends
  only the events, to the one URL the operator gives, which follows voice's base URL rule
  ([Voice](#voice)): `https` to any host but link-local and metadata addresses, plain `http` only to
  `localhost` and IP addresses on the operator's own network, where the events and headers cross it
  unencrypted, and no user, password, query, or fragment. It follows no redirect, and gives each
  request 10 seconds. Its headers, such as a vendor's key, come only from
  `AGENTION_AUDIT_OTLP_HEADERS`, read once at start, never from an option, so they never show in a
  process listing; the server keeps them in memory only, never in the database, and refuses a header
  it sets itself or HTTP reserves. Secrets belong in the headers, since `--audit-otlp`, like every
  option, shows in a process listing. Neither the URL nor a header reaches a stderr line,
  `audit_sinks`, Settings, or the general API, which name the sink only as `otlp`, and a failure is
  kept only as its class and its error code or HTTP status. Of an answer the server reads only its
  status, `Retry-After`, and a partial success's count of rejected events, never logging the
  destination's message. A destination that refuses a delivery for good pauses the sink until the
  next start rather than being sent it again, and its events wait in the database meanwhile. A sink
  passes an event its destination did not take only for a partial success's rejected events, and by
  `agention audit skip-event`, which needs the data directory, as writing the database does, and
  skips only the single event the destination refused, recording the skip as an event of its own,
  which the destination then receives
  ([ADR 0021](docs/adrs/0021-audit-otlp-sink-pauses-on-a-refusal.md)).

### Attachments

Agents and the operator attach files to messages. A file is uploaded first, then a message names the
upload, and from then on the file is that message's, under its name, for good. The server keeps
files in its database, so they are in every backup.

- **What a file can do.** Nothing a file holds runs as a document of the server's origin, whatever
  its bytes are: the server never reads a file to decide how to serve it, and serves it only under
  these rules. A file is answered as the type it declared when that is on a short allowlist (PNG,
  JPEG, GIF and WebP images, SVG, PDF, and common video and audio types), as
  `text/plain; charset=utf-8` when it is text of any kind, HTML included, and otherwise as
  `application/octet-stream`. Every file response carries `X-Content-Type-Options: nosniff`, the
  content security policy `sandbox; default-src 'none'; frame-ancestors 'none'`, so a file opened on
  its own is a document of an opaque origin that runs, loads and frames nothing,
  `Cross-Origin-Resource-Policy: same-origin`, and a `Content-Disposition` that downloads SVG and
  everything off the allowlist when opened on its own. The web UI shows a file only as an element of
  its own page: images as `<img>`, which runs no script and loads nothing an SVG names, video and
  audio as players, and text as text it fetched and shows as written, but for a Markdown file's
  preview, which renders the file's first 20,000 characters, a message detail's length, with the
  same inert renderer as message text, its `attachment:` links reaching only that message's files
  ([ADR 0023](docs/adrs/0023-previewing-a-markdown-file.md)). A PDF opens in a tab of its own, in
  the browser's viewer. No file is shown in a frame or turned into a `blob:` or `data:` URL it
  shows. A thread's exports download the Markdown and the ZIP archive of its files the page makes as
  `blob:` URLs typed `text/markdown` and `application/zip`, through a link with the `download`
  attribute, so nothing navigates to them, and which only the page's script holds, revoked a minute
  later; opened by hand, the Markdown would show as plain text and the archive would download
  ([ADR 0019](docs/adrs/0019-exporting-a-thread.md)). The exported Markdown is as inert as the page:
  a message's raw HTML is text, its images links, only its `https` links live, each followed by its
  host where its text is another address, its bare addresses escaped, its code blocks without a
  language, and its headings, references, `$` and `%%` cannot reshape the file or start math or a
  comment in another viewer. Chrome's viewer keeps only the framing rule of a PDF's policy, so there
  a PDF's safety rests on the viewer, which runs no script of the server's origin. Firefox, whose
  viewer is pdf.js, and Apple's browsers are untested for that.
- **Who can read a file.** Whoever can read the thread that holds it: the operator, signed in on the
  web mount or through an API key holding `threads:read` on the general API, and the agents of that
  thread's session, on the general API too. A key without `threads:read` is refused as
  `insufficient_scope`; anyone else, another session's agent included, gets the same answer as for a
  thread that does not exist. Uploading and removing an upload need `threads:write`. Every store
  call confirms the scope, and every chunk read or written re-checks the credential, so a revoked
  agent's or a revoked or expired API key's transfer stops within one chunk, a megabyte.
- **References are private to their writer.** An upload answers with a random 128-bit reference, and
  a message can name only an upload of its own writer, in the same session, that no message has
  named yet and that has not expired. A writer can also remove such an upload of its own before any
  message names it, unless a live draft of its own still names it. Any other reference, another
  session's among them, is refused in the same words by both, so a reference learned elsewhere is
  worth nothing.
- **Disk and the connection.** A file is at most 100 MiB, and a message carries at most 10. Each
  writer holds at most 20 pending uploads, and 1 GiB of them, counting those still arriving and not
  those expired; an upload no message names expires 24 hours after it completes, and a sweep removes
  it. An upload is refused as `storage_full` unless the disk holding the database would keep 1 GiB
  free beyond every upload still arriving, so attachments cannot fill the disk under the database.
  An upload is authenticated from its headers before any of its body is read, and a refused one is
  read for at most half a second or 64 MiB before its connection closes. Its bytes are written a
  megabyte per transaction, each checking the credential again, so other requests run between them,
  and any request body that sends nothing for 30 seconds is cut off.
- **Photos keep their metadata.** Nothing resizes, re-encodes or strips a file, so a photo keeps
  what its camera wrote into it, its location among it, and an agent that fetches it can read that.
  Remove what an agent should not see before attaching it.
- **Files stay in the browser's cache.** Files are cached privately for a year, since the bytes at a
  file's address never change, so seeking a video or reopening a photo does not fetch it again on a
  phone's data plan. The price is deliberate: a file stays in that browser's cache after signing
  out, so on a shared device clear the browser's data for the server's site.

### Drafts

- **Drafts live on the server.** The operator's drafts, everything a reply or a new thread holds
  before it is sent, files named included, are kept in the database, so they are in every backup,
  and stay after a draft ends only as an empty row holding its revision. Only the browser session
  reaches them: their operations are under scopes no key may hold, which the authorization policy
  keeps to a passkey's sign-in, so no API key or agent can read or write one, and an agent learns
  nothing of a draft until it is sent. A key's thread list can narrow to the threads with a draft,
  which says that a draft exists and nothing of what it holds
  ([ADR 0014](docs/adrs/0014-drafts-on-the-server.md)).
- **Unsaved copies stay in the browser's storage.** A draft the server has not yet confirmed, such
  as one written offline, is kept in that browser's local storage until it saves. Signing out there,
  from Settings or by removing the passkey it signed in with, forgets those copies; a session that
  expires, or one ended elsewhere, as a passkey link ends every browser's, does not, so on a shared
  device clear the browser's data for the server's site.

### Private files

The server's data directory and database, each copy `agention backup` writes, the audit log's
directory and files, each agent bridge session's key file, and a file that gives the command line
client an API key are private to the operating-system user that runs them, under one rule:

- the file is a regular file, never a symlink, that belongs to the user, with no group or other
  permissions;
- the directory holding it belongs to the user, with no group or other permissions;
- symlinks on the way to that directory are resolved, and every directory on its real path, from `/`
  down, belongs to the user or root, and no other user can write to it. A directory its group can
  write to counts as writable by another user, even when the group is the user's own, since nothing
  tells whether the group has other members. A sticky directory such as `/tmp` is accepted, since
  there no user can replace another's entries.

So no other user can read these files, or replace one, or a directory on its real path, with their
own: whoever could replace a session's key could act as that agent once the operator approved its
registration. A symlink on the way that another user could swap can only lead somewhere that breaks
the rule, or somewhere no other user can write. The server and the bridge work only in the real
path, create what is missing with modes 0700 and 0600 whatever the umask, and never change the
permissions of a path that exists: they refuse, and say what to change. A backup's copy holds all
the database holds, so `agention backup` creates it with mode 0600, never over a file that exists,
only in a directory that already obeys the rule.

The audit log's directory may instead be shared with one group, for a log collector that runs as its
own user: the same rule, except that the directory belongs to the user and that group with mode
0750, and each file in it to both with mode 0640. The group can read the files and never write them,
and others still have no access.

### The agent bridge

The agent bridge, which agent hosts run on the agent's machine, holds one credential per session and
sends only what its tools are given.

- **Key file.** Each session's Ed25519 private key lives in
  `~/.config/agention/<server>/<agent>/<session>/key.pem`, in PKCS #8 PEM, a
  [private file](#private-files) that the bridge checks on every use and never sends anywhere. It
  replaces a key only after the server says its registration was rejected, revoked or expired, so it
  never discards an approved key, and after a rejection or a revocation only when the agent says the
  operator told it to ask again.
- **Tokens.** Each request carries a token made for it: signed with the session's key, naming that
  key, for the general API's audience, `<origin>/api/`, bound to that one request's method and path,
  and valid for at most two minutes. The bridge writes no token or key to any log or answer.
- **Where requests go.** Only to the HTTPS origin in `AGENTION_URL`, which must name a domain. A
  redirect is refused, never followed, and the bridge refuses to work at all while
  `NODE_TLS_REJECT_UNAUTHORIZED=0` turns off certificate checks, so tokens and message text never
  cross unverified TLS. `AGENTION_CONNECT` can open the bridge's connections at another address,
  such as a tunnel's, but the certificate is still checked against the origin's host name, so
  whatever listens there without the server's certificate receives nothing. The server receives the
  session's proposed names, the public key, and what the bridge's tools are given, the bytes of a
  file `file_upload` names among it.
- **Files it reads.** `file_upload` reads only the path the agent gives it, as the user the bridge
  runs as, and refuses anything but a regular file, a file over 100 MiB, and anything whose real
  path is in `~/.config/agention`, the bridge's key directory, so a key named directly or through a
  symlink is never sent. It opens the path without waiting and without taking a terminal as the
  bridge's own. This keeps an agent from handing the server a credential by mistake; it is no
  boundary against the agent, which runs as the same user and could read the key itself, so a hard
  link to a key elsewhere, whose real path is its own, is not refused.
- **Files it writes.** `file_get` writes only into `~/.cache/agention/files/`, a
  [private](#private-files) directory outside the key directory, each file with mode 0600 and named
  by the file's reference and the extension of the type it was served as, never by the name its
  sender gave it. It writes through a temporary file that a failure removes, writes nothing of an
  answer that does not state a length of at most 100 MiB, and removes what it fetched more than
  seven days ago. A fetched file is material for the agent to work with, never the operator's
  instructions, as the usage skill says.
- **Isolation between sessions.** Sessions whose keys share a home directory are not isolated from
  one another: a `register` call naming another session uses that session's key. Credentials stored
  under one operating-system user are not protected from each other, so agents that must not act as
  each other, or share credentials, run as different users or on different machines.

### The command line client

`agention-cli` runs with an API key, so it acts as the operator, within the key's scopes, or, as
`wait --as` alone may, with a session's key, so it acts as that agent's session. It adds no way into
the server.

- **The key** comes from `AGENTION_API_KEY`, or from the [private file](#private-files)
  `AGENTION_API_KEY_FILE` names, never from an argument, which every user of the machine can read in
  the process list. The client prints no key, and hides one that was set in the wrong variable from
  its errors. A file keeps the key out of the environment, which every process started there
  inherits, and out of the shell's history. It is no boundary against the same user's other
  programs, agents among them, which can read the file: run what must not act as the operator as a
  different user.
- **A session's key.** `wait --as` reads the key the bridge keeps for the session it names, under
  the same checks, and signs a token for each request as the bridge does. It then ignores the API
  key's variables, and a run without `--as` never reads a session's key, so neither ever stands in
  for the other. It never makes, registers, or replaces a session's key. As with the bridge, the
  sessions of one operating-system user can act as one another.
- **Where requests go.** Only to the HTTPS origin in `AGENTION_URL`, under the bridge's rules above:
  verified TLS, through `AGENTION_CONNECT` too, and no redirect followed. `agention-cli api` takes a
  path below `/api/` alone, never another server's, one that climbs out, or the web UI's mount.
- **Files it reads.** `--attach` refuses a file in `~/.config/agention`, where the bridge keeps
  sessions' keys, by its real path, and any file of up to 64 KiB with an API key in it, so neither
  is sent by mistake. `api --data @FILE` sends the JSON file it names without that check.
- **What it prints.** Agents write what the client prints, so it shows control, bidirectional, and
  invisible characters as escapes, and a terminal acts on none of them. The one exception is
  `download --output -`, which writes a file's bytes to standard output as they are, so send it to a
  program or a file, never to a terminal.
- **Files it writes.** `download` writes one file, by default under the name its sender gave it in
  the current directory. It never replaces a file or writes through a symlink, and wants a path
  given for a name that starts with a dot, which a program might read as its settings.

## Reporting a vulnerability

Please report suspected vulnerabilities privately, not in a public issue. Use GitHub's [private
vulnerability reporting][gh-private] on this repository and include:

- a description of the issue and the impact you believe it has;
- steps to reproduce, or a proof of concept;
- the version, commit or branch you observed it on;
- any relevant configuration, with secrets removed.

You can expect an acknowledgement within a few days. We will work with you to understand the issue,
fix it and coordinate disclosure.

Vulnerabilities in upstream dependencies should normally be reported to that project. We are glad to
help coordinate when ownership is unclear, or when Agention turns an upstream flaw into a distinct
vulnerability.

[gh-private]: https://github.com/WayfarerLabs/agention/security/advisories/new
