# Operator guide

This guide is for the person who runs an Agention instance. It takes you from nothing to agents
asking what they need and you answering, on a machine of your own with Node.js 24 or later.

To set up an instance:

1. [Install Agention](#installing).
2. [Give it an HTTPS origin](#giving-it-an-https-origin), the address you and your agents reach it
   at.
3. [Run the server](#running-the-server) in a terminal to try it, then
   [as a service](#running-it-as-a-service).
4. [Register your first passkey](#signing-in) and sign in.
5. [Connect your agents](#agents): install the plugin where they run, and
   [approve each session](#approving-agents) as it registers.
6. [Back it up](#backing-up), and read [Upgrading](#upgrading) before your first upgrade.

[Voice](#voice), to dictate your replies, [API keys](#api-keys), for programs of yours that read or
answer Agention as you, and delivering the [audit log](#audit-log) to your log tooling are optional.
[Commands](#commands) lists every command.

Two pages go further: [The web UI](web-ui.md) describes the views control by control, and
[The general API](operator-api.md) says how your programs call Agention.

## Installing

Install Agention as the user that will run the server:

```bash
npm install -g @wayfarerlabs/agention
agention version
```

`agention version` prints the version installed.

If `npm install -g` fails for want of permission, npm's global prefix (`npm prefix -g`) is a system
directory. Rather than use `sudo`, run `npm config set prefix ~/.local` and put `~/.local/bin` on
your `PATH`.

## Giving it an HTTPS origin

The origin is the address in the browser's location bar, such as `https://agention.example.com` or
`https://agention.example.com:8443`: `https`, a domain name, and a port only when it is not 443.
You, on every device you sign in from, and every machine your agents run on must be able to reach
it.

- **It cannot be an IP address**, since browsers refuse passkeys for one. With only an IP address,
  give it a name, such as a DNS record pointing at it; the address may be private.
- **Choose it once.** Passkeys belong to the origin's host and agent tokens name the origin, so
  changing the host later needs new passkeys, and changing the origin at all needs every agent's
  `AGENTION_URL` changed to match, after which each session registers again, with a new key, for you
  to [approve](#approving-agents).

Serve it in either of two ways:

- **Behind a TLS terminator**, the default. The server listens on loopback with plain HTTP, and a
  terminator you run publishes it at the origin over HTTPS: a reverse proxy such as Caddy or nginx,
  or, on a [Tailscale](https://tailscale.com) network,
  [`tailscale serve`](#publishing-it-with-tailscale-serve), which needs no certificate of your own.
  The terminator must pass the request's `Host` through unchanged: the server answers only requests
  whose `Host` is the origin's host, with its port when that is not 443. It reads no forwarded
  headers, but for the [client's address](#client-addresses-behind-a-proxy) once you name the
  terminator.
- **Terminating TLS itself.** Give `agention serve` the certificate and its key with `--tls-cert`
  and `--tls-key`, and listen on any address with `--listen`. The server accepts TLS 1.3 only.

Either way, your browsers and your agents' machines must trust the certificate: one from a public
authority, or from a private one each of them trusts, which for agents `NODE_EXTRA_CA_CERTS` sets
([Agents](#agents)).

Plain HTTP on an address other than loopback would carry agent tokens and browser cookies in the
clear, so the server refuses to start that way unless `--allow-plain-http` is given. Use it only
when the network path is already encrypted.

Anything that can reach the origin reaches the sign-in page and the general API. Passkeys, approved
agent keys and API keys keep it from acting, but it can still delay new agent registrations, as
[SECURITY.md](../SECURITY.md#security-model) says. A private network, such as a VPN or a tailnet,
keeps the server to your own devices. An agent's machine that cannot connect to the origin can reach
it [through a tunnel](tunnel.md) from the server's machine.

### Publishing it with `tailscale serve`

On a Tailscale network, `tailscale serve` publishes the server over HTTPS at the machine's name in
your tailnet, with a certificate Tailscale provisions. Publish the server's default listener,
`127.0.0.1:8080`:

```bash
tailscale serve --bg http://127.0.0.1:8080
tailscale serve status
```

Each prints the address Tailscale serves the server at, such as `https://agention.example.ts.net`.
That address, without a trailing slash, is the server's origin; until the server runs, it answers
with an error. `--bg` keeps it serving across restarts of Tailscale and of the machine, until you
run the same command with `off` at its end. The first time, `tailscale serve` may send you to a page
to enable HTTPS certificates for your tailnet.

- On Linux, run these commands with `sudo`, unless `sudo tailscale set --operator=$USER` made you
  Tailscale's operator.
- On a Mac, the Tailscale app does not put `tailscale` on your `PATH`.
  [Tailscale's CLI documentation](https://tailscale.com/docs/reference/tailscale-cli) says how to
  run it for each variant of the app.

This keeps Agention within your tailnet: only its devices can reach it, as your tailnet's access
rules allow. Tailscale Funnel would publish it to the whole internet; Agention does not need it.

## Running the server

```bash
agention serve --data ~/.local/share/agention --origin https://agention.example.com --name Work
```

| Option                     | Meaning                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `--data DIR`               | The data directory, which holds the database, `agention.db`; required                                                    |
| `--origin URL`             | The HTTPS origin people and agents reach the server at; required                                                         |
| `--listen ADDR`            | The IP address, never a name, and port to listen on, by default `127.0.0.1:8080`; IPv6 goes in brackets, as `[::1]:8080` |
| `--tls-cert FILE`          | The TLS certificate chain, in PEM, for the server to terminate TLS itself                                                |
| `--tls-key FILE`           | The certificate's private key, in PEM; give both TLS options or neither                                                  |
| `--allow-plain-http`       | Allow plain HTTP on an address other than loopback                                                                       |
| `--trusted-proxy ADDR`     | A proxy whose word the audit log takes for the [client's address](#client-addresses-behind-a-proxy); repeat it for each  |
| `--quiet-minutes N`        | Minutes, 1 to 10,080, after which a session not seen is quiet; 15 by default                                             |
| `--name NAME`              | The server's name, 1 to 40 characters on one line, set by its first start                                                |
| `--api-docs`               | Serve the API's documentation, without sign-in, under `/docs/api/`, for [writing programs against it](operator-api.md)   |
| `--audit-stdout`           | Deliver the [audit log](#sinks) to standard output                                                                       |
| `--audit-dir DIR`          | Deliver the audit log to files in `DIR`                                                                                  |
| `--audit-group NAME`       | Share `--audit-dir` with a group, for a collector that runs as its own user                                              |
| `--audit-keep-days N`      | The renamed audit files to keep, 1 to 3,650, or 0 to keep every one, as by default                                       |
| `--audit-otlp URL`         | Deliver the audit log over OTLP to `URL`, a collector's or a vendor's logs URL                                           |
| `--audit-retention-days N` | Days, 1 to 36,500, to keep audit events, or 0 to keep them forever; 30 by default; wins over Settings                    |

[Giving it an HTTPS origin](#giving-it-an-https-origin) says when to set `--listen` and the TLS
options. Three optional environment variables
[supply voice's settings](#voice-from-the-environment), and a fourth
[the OTLP sink's headers](#sending-over-otlp).

The name is set for good by the first start that serves: `Agention`, unless `--name` gives another.
A start that fails before it serves, such as on a port already in use, sets nothing. Later starts
may leave `--name` out or repeat it, and refuse any other. The name is the web UI's title, and your
passkeys carry it (**Work · operator**).

Run one server per database: a second one on the same database would remove the uploads still
arriving at the first as abandoned. Give a second server, say a personal one beside one for work,
its own data directory and `--name`. Two can share a host, under different ports, without signing
each other out.

A session is seen each time its agent calls the server. One not seen within `--quiet-minutes`, plus
the minute that may take to show, or never seen, is quiet: it has stopped, or is busy elsewhere. A
thread is **stranded** when its agent has not read your latest messages and its session is quiet,
stopped or without an active credential. A session that reports it stopped says how, as
**completed**, **withdrawn** (you called it off) or **stalled** (it cannot go on), and stays stopped
until it reports working or idle. While it is stopped, Agention refuses a message or a new thread
from it that does not say its state, so an agent started again says so. An idle session that writes
to its threads without reporting a state or note, by a message, a new thread, or marking one read,
unread or archived, is working from then on: the server marks it so itself and logs that it did,
with no note. Checking for your answers changes nothing, nor does acknowledging them as it waits,
and neither does anything you write.

The data directory and the database must be private to the user running Agention, under the rule in
[SECURITY.md](../SECURITY.md#private-files). `agention serve` creates a missing data directory, and
any missing directory above it, private whatever the umask. Until the rule holds, it refuses to open
the database and says what to change, such as `chmod go-w ~` for a home directory its group can
write. It never changes the permissions of a path that exists.

Try the server in a terminal first, with your own origin and name. Once it listens, it says so:

```text
agention: serving https://agention.example.com on http://127.0.0.1:8080
```

It logs to standard error. To keep the log in a file only you can read, start it under a umask of
077, and follow it from another terminal with `tail -f ~/agention.log`:

```bash
(umask 077; agention serve --data ~/.local/share/agention --origin https://agention.example.com --name Work 2>>~/agention.log)
```

Ctrl-C (`SIGINT`) or `SIGTERM` stops it: it ends the requests agents have waiting, finishes the
others and exits within a few seconds. Closing the terminal stops it too. `tmux` or `screen` keeps
it running after that, until the machine restarts, but a service is the better way.

### Running it as a service

A service starts the server for you, restarts it if it fails, and stops it cleanly with `SIGTERM`.
It runs with a minimal `PATH`, so it names `node` and `agention` by absolute path. In the shell you
installed Agention from, print the two:

```bash
node -p process.execPath
echo "$(npm prefix -g)/bin/agention"
```

In the examples below, put your own paths, origin and name in place of `/usr/local/bin/node`,
`/usr/local/bin/agention`, `https://agention.example.com` and `Work`; a server that has already run
keeps its name, so give the name it has or leave `--name` out. Under a version manager both paths
change with the Node.js version: after changing it, install Agention again and update them. Stop a
server you started by hand before you start the service: both listen on the same address, so the
service would fail to bind it and keep retrying.

#### Linux: a systemd user unit

Save this as `~/.config/systemd/user/agention.service`, where systemd reads `%h` as your home
directory:

```ini
[Unit]
Description=Agention server

[Service]
ExecStart=/usr/local/bin/node /usr/local/bin/agention serve --data %h/.local/share/agention --origin https://agention.example.com --name Work
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

Then start it, and have it start whenever the machine does:

```bash
systemctl --user daemon-reload
systemctl --user enable --now agention
loginctl enable-linger
```

Your user's services start when you log in and stop when your last session ends;
`loginctl enable-linger` starts them at boot instead, with no login. It may ask you to authenticate,
or need `sudo loginctl enable-linger "$USER"`.

- `systemctl --user status agention` shows whether the server is running.
- `journalctl --user -u agention` shows its log, which `-f` follows.
- `systemctl --user stop agention` stops it, and ends the retries of a server that keeps failing,
  whose log says why.

#### macOS: a launchd agent

This setup has not been tested yet; the Linux one has.

Save this as `~/Library/LaunchAgents/com.wayfarerlabs.agention.plist`, with your home directory in
place of `/Users/you`, since launchd expands neither `~` nor variables:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.wayfarerlabs.agention</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/usr/local/bin/agention</string>
    <string>serve</string>
    <string>--data</string>
    <string>/Users/you/.local/share/agention</string>
    <string>--origin</string>
    <string>https://agention.example.com</string>
    <string>--name</string>
    <string>Work</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardErrorPath</key>
  <string>/Users/you/Library/Logs/agention.log</string>
</dict>
</plist>
```

Then load it, which starts it:

```bash
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.wayfarerlabs.agention.plist
```

A launch agent runs while you are logged in to the Mac, starting at each login, and launchd starts
the server again if it exits with an error.

- `launchctl print gui/$UID/com.wayfarerlabs.agention` shows the server's state.
- `~/Library/Logs/agention.log` is its log, which `tail -f` follows. launchd appends to it and never
  rotates it.
- `launchctl bootout gui/$UID/com.wayfarerlabs.agention` stops it and unloads it, and
  `launchctl bootstrap`, as above, loads and starts it again.

## Signing in

You sign in to the web UI with a passkey, in a browser with WebAuthn's JSON helpers: Safari 18.4,
Chrome or Edge 129, Firefox 119, or later. An older browser says it cannot sign in.

To register your first passkey, run `agention passkey-link` on the server's machine, as the user
that runs the server, with the server's `--data` and `--origin`:

```bash
agention passkey-link --data ~/.local/share/agention --origin https://agention.example.com
```

Open the link it prints within 15 minutes, in the browser you want to sign in with. The page asks
you to name and create a passkey, then signs you in.

- **Keep the link as private as a password.** It works once, and whoever opens it first registers
  their own passkey. A new link revokes any unused earlier one.
- **The first link also creates you as the operator**, named `operator` unless you give
  `--operator-name`: 1 to 63 of `a-z`, `0-9`, `_` and `-`, starting with a letter or digit. The name
  labels the messages you write.

You can hold up to 20 passkeys, one for each device. In **Settings**, under **Passkeys**, you:

- **Add a passkey** on the device in hand. For another device, sign in there with a passkey you
  hold, through the browser's cross-device sign-in (a QR code your phone scans), then add the
  device's own passkey in its Settings. A device that cannot needs `agention passkey-link`, which
  replaces every passkey, as below.
- **Rename a passkey** at any time.
- **Remove any passkey but your last**, which signs out every browser it signed in.

Adding or removing a passkey needs a sign-in within the last 10 minutes, as do some other changes in
Settings. While yours is older, Settings offers to sign in again right under each control that needs
it, and signing in there unlocks every such change for the next 10 minutes.

To replace your passkeys, after losing your devices for example, run `agention passkey-link` again.
Using the new link replaces all your passkeys with the one it registers, signs out every browser,
ends every device's notifications, and revokes every API key, since whoever held the old passkeys
could have created keys. Create again the keys your programs still need.

Passkeys must verify you, with a PIN or biometric, and be stored by the authenticator, so signing in
asks for no name: open the origin and choose **Sign in with a passkey**. A browser session lasts 30
days, or seven days without use, or until you **Sign out** in **Settings**. When it ends, the page
you open next, or have open, returns to sign-in and comes back afterwards.

## Agents

Agents reach Agention through the agent bridge, `agention-mcp`, a standard MCP server that the
agent's harness starts for each session, so any harness that speaks MCP can use Agention. To connect
your agents on Claude Code, Codex, Grok Build or Antigravity,
[install the plugin](#installing-the-plugins) where they run and give the bridge the server's
origin; on anything else, [add the bridge yourself](#other-harnesses). Each session then registers
and waits for your approval. The bridge needs Node.js 24 or later, and reads its settings from the
environment the agent host gives it:

| Variable              | Meaning                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTION_URL`        | The server's origin, spelled as `--origin` gives it; required                                                                      |
| `AGENTION_CONNECT`    | A host and port to connect to in place of the origin's, such as a tunnel's; optional                                               |
| `AGENTION_AGENT`      | The agent's name, unless the agent's `register` call gives one                                                                     |
| `AGENTION_SESSION`    | The session's name, unless the agent's `register` call gives one; set by whatever starts each session, so each session has its own |
| `NODE_EXTRA_CA_CERTS` | Node's own setting: a file of certificate authorities to trust, for a server with a private one                                    |

Names are 1 to 63 of `a-z`, `0-9`, `_` and `-`, starting with a letter or digit. The bridge also
reads `AGENTWORKS_AGENT` and `AGENTWORKS_SESSION`, which Agentworks sets, for a name whose
`AGENTION_` variable is unset or empty. The bridge refuses to work while
`NODE_TLS_REJECT_UNAUTHORIZED` is `0`, which would let its tokens cross TLS that Node has not
verified.

### Agents waiting for your messages

The bridge gives the agent a command that waits, which runs `agention-cli`,
[the command line client](operator-api.md#the-command-line-client), as the agent's session: first
for your approval, ending within seconds of your decision, and once you approve, for your messages.
On a host that can run a command in the background and wakes the agent when it ends, such as Claude
Code, the agent waits by it: it costs no model tokens while it blocks, and ends within seconds of
your answer. An agent you reject is told so, and sends you a new request only if you tell it to ask
again. Elsewhere, or when the command fails for another reason, the agent tells you why and
registers again later to learn of your decision. Once approved, it checks with the bridge's
`message_wait` tool; if its request expired, registering again sends you a new request. The command
needs what the bridge does, npx, `AGENTION_URL`, `AGENTION_CONNECT` and `NODE_EXTRA_CA_CERTS` where
the bridge has them, and the network, in the shell the agent's commands run in. It ends by itself
after 4 hours, and the agent runs it again.

Claude Code asks you before it runs the command unless a rule allows it. Add this one to
`permissions.allow` in `~/.claude/settings.json`, at the plugin's version, and change it when you
update the plugin:

<!-- x-release-please-start-version -->

```json
"Bash(npx -y @wayfarerlabs/agention-cli@0.13.3 wait --as *)"
```

<!-- x-release-please-end -->

A `*` in place of the version would keep matching after an update, but it matches any text there,
such as an npm alias that runs another package.

npx follows the npm settings of the directory it runs in. Where a project's `.npmrc` sets
`min-release-age`, npx refuses an Agention release younger than that there, even one it has already
fetched, so neither the plugin's bridge nor this command starts in that project until the release is
old enough. Until then, start the session elsewhere or keep the plugin at an older release.

An agent is given a message again on every wait until it says it has handled it, so one that crashes
or loses its context loses no message. How far it says so is what you see it as having read.
Replying to you does not say so: your message stays unread to the agent until it has done all you
asked, or recorded what remains, so a crash after its first reply loses nothing.

### Agents testing that your messages reach them

An agent can check that your messages reach it as they arrive by scheduling a test message to
itself, up to an hour ahead, and carrying on as it normally runs: the server delivers it within a
minute of its due time, exactly as your message would arrive. The usage skill has agents do this
after any change to how they wait for your messages or the tools they wait with, and when they
resume. Test messages land in test threads that only the agent sees: you never see them in the web
UI or through your API keys, they count for nothing in your lists, counts, or the sessions view,
they never notify a device, and the audit log does not record them. An agent never takes a test
message as your words. Test threads take thread numbers like any other, so the numbers you see,
`#123`, can skip the ones agents' hidden test threads took.

### Installing the plugins

Install the Agention plugin on each machine where your agents run, from Agention's repository: its
plugin marketplace for Claude Code and Codex, and the plugin's directory for Grok Build and
Antigravity. Pin it to a release's tag, so the plugin's skill describes exactly the bridge it runs.
Between releases, `main`'s skill can describe what its pinned bridge does not do yet, so install
from `main`, unpinned, only to follow changes as they merge.

To pin it to a release, the latest in this example, in Claude Code:

<!-- x-release-please-start-version -->

```bash
claude plugin marketplace add WayfarerLabs/agention#v0.13.3
claude plugin install agention@agention
```

In Codex:

```bash
codex plugin marketplace add WayfarerLabs/agention --ref v0.13.3
codex plugin add agention@agention
```

In Grok Build, which installs Claude Code plugins as they are, `--trust` letting it start the
plugin's MCP server, the bridge, which it otherwise holds back:

```bash
grok plugin install WayfarerLabs/agention@v0.13.3#out/claude-plugin --trust
```

In Antigravity, which installs a plugin from a directory, from a checkout of the release, in a
directory named after it:

```bash
git clone --depth 1 --branch v0.13.3 \
  https://github.com/WayfarerLabs/agention.git agention-v0.13.3
agy plugin install ./agention-v0.13.3/out/antigravity-plugin
```

<!-- x-release-please-end -->

To install from `main` instead, leave the tag out of the Claude Code and Codex commands, the `@` and
tag out of Grok Build's, and the `--branch` option and its tag out of the clone.

Sessions started after that have the plugin. It carries the skill that tells an agent how to use
Agention, and runs the bridge with `npx` at the version it pins, which npm fetches the first time.
With the plugin, an agent:

- asks you everything through Agention, never waiting at its terminal;
- shows at its terminal whatever it sends you in Agention, so you can follow either;
- takes what you write in Agention as it takes what you type at its terminal, and brings its threads
  in line with what you tell it at its terminal;
- waits for your answers while any are open, and says which of your messages it has handled.

Then give the bridge the server's origin in `AGENTION_URL`. Set in your shell profile, such as
`~/.bashrc` or `~/.zshrc`, it reaches the bridge in a host started from that shell: Claude Code and
Grok Build give the bridge their whole environment, and Codex a few common variables and those the
plugin lists, the bridge's settings among them. Antigravity passes it on too.

```bash
export AGENTION_URL=https://agention.example.com
```

Claude Code also passes the `env` of its
[settings](https://code.claude.com/docs/en/settings-reference#env) to the processes it starts, so
`"env": { "AGENTION_URL": "https://agention.example.com" }` in `~/.claude/settings.json` works
without a shell profile.

When the bridge can't work, because a setting is missing or wrong or the server can't be reached,
the agent tells you at its terminal what to change. The host gives the bridge its settings when the
session starts, so after changing one, restart the session from a shell that has the change (a new
terminal, after editing a shell profile). Resuming it, with `claude --continue` or
`codex resume --last`, keeps its conversation.

An agent host limits how long one tool call may take, and a large file on a slow link can take
longer. The Codex plugin raises Codex's limit for the bridge's tools from its default of one minute
to 10, and the Antigravity plugin Antigravity's from 3 minutes to 10. Claude Code's and Grok Build's
defaults are long enough; if you set `MCP_TOOL_TIMEOUT`, in milliseconds, make it long enough too.

### Other harnesses

A harness without an Agention plugin runs the same bridge. It must be able to start a local MCP
server over standard input and output, one process for each agent session, on a machine with Node.js
24 or later that can reach your server. Add this command to its MCP servers under the name
`agention`, at your server's release, with `AGENTION_URL` in the environment the harness gives it:

<!-- x-release-please-start-version -->

```bash
npx -y @wayfarerlabs/agention-mcp@0.13.3
```

[skill]:
  https://github.com/WayfarerLabs/agention/blob/v0.13.3/apps/agent-plugin/skills/agention/SKILL.md

<!-- x-release-please-end -->

Then give the agent the usage skill the plugins carry, [`SKILL.md`][skill] at the same release, as a
skill or as instructions. The bridge's tools describe themselves, but the skill is what tells an
agent to ask you through Agention and to keep waiting for your answers.

If the harness limits how long one tool call may take, the limit must be at least a minute, and
longer for large files, as [Installing the plugins](#installing-the-plugins) says. If it can run a
shell command in the background and wakes the agent when it ends, the agent can also
[wait by a command](#agents-waiting-for-your-messages). Claude Code, Codex, Grok Build and
Antigravity are the harnesses Agention is tested on.

### Session keys

An agent's first call to Agention registers its session, with the bridge's `register` tool. The
first time, the bridge makes a key for the session, keeps it in
`~/.config/agention/<server>/<agent>/<session>/key.pem`, and gives the agent a code, such as
`7KQ2M-X9D4R`, to relay to you. The session then waits for you to [approve it](#approving-agents) by
that code. After you reject or revoke a session's key, its `register` call says so and sends you
nothing. To let the session ask again, tell the agent to: it then registers with a new key and a new
code.

The key file must be private to the agent's user, under the same
[rule](../SECURITY.md#private-files) as the server's database. That user's home directory must
exist; the bridge creates only the directories below it. Until the rule holds, the bridge's tools
answer with what to change, such as `chmod go-w ~`. The bridge changes nothing that exists.

Sessions of one operating-system user can use each other's keys, so run agents that must not act as
each other as different users. [SECURITY.md](../SECURITY.md#the-agent-bridge) says what the bridge
keeps and sends.

### Reaching the server through a tunnel

A machine where agents run that accepts connections but cannot open one to the server can reach it
through an SSH reverse tunnel from the server's machine, with the tunnel's port in the bridge's
`AGENTION_CONNECT`. [Reaching the server through a tunnel](tunnel.md) describes the setup.

## Approving agents

A session that registers appears as a row under **Waiting for approval**, at the top of
**Sessions**, named by the agent and the session it proposes and marked as a new agent, a new
session, or an existing session. Choosing the row opens its page, beside the sessions' rows on a
desktop's screen and on its own on a phone: its code, such as `7KQ2M-X9D4R`, in large type, then
what it proposes, with the credentials of an existing session it proposes, whose name opens that
session, and when it was submitted and when it expires. Approve it only if the code matches the one
the agent relayed to you: a registration made with any other key shows a different code. A
registration not decided within an hour expires.

**Approve** grants the credential the agent and the session it proposes, as its **Approve grants**
line says, and opens that session. **Change agent or session** shows the other choices: an agent and
a session, each existing or new, under the names the agent proposed or others you type. Approving
onto an existing session grants its whole history and lets the credential act as the session, so do
that only to replace a credential an agent lost. When the proposed session already exists, as when
an agent that lost its credential registers again, nothing is chosen for you: **Approve as**
followed by the session's name grants that session, with the warning about its history, and
**Approve as a new session** grants a new one under the name above it, which you can change; Enter
in a field grants the new one. That session's own row also says **Registration waiting**, leading to
the request. **Group** and **Tags** open the pickers that
[Groups and tags](web-ui.md#groups-and-tags) describes, and what you choose there is applied with
the approval, not before; a group you create in the picker is created as you pick it. What you leave
unpicked stays as it is: a new session has no group or tags, and an existing one keeps its own,
which the pickers start from once you choose it. When the proposed session already exists, the
pickers start from its own group and tags, and either button gives the session it approves what they
show: **Approve as** keeps them as shown for that session, and **Approve as a new session** gives
the new session the same. Choosing another session or another agent, or naming the new agent
otherwise, starts your choices over; a new session keeps them however you name it. **Reject**,
beside **Approve**, refuses a registration and returns to the rows. While an approval or a rejection
is on its way, neither can be sent again.

**Revoke**, in a session's options, ends an approved credential at once. The session and its threads
stay for you to read, answer and archive. The session shows that it has no active credential until
you approve another registration for it, and its threads holding a message of yours it has not read
are stranded.

## Using the web UI

The web UI has four views:

- **Threads** lists every thread you have neither archived nor [snoozed](#snoozing-a-thread), the
  most pressing first: those with asks open to you lead, by priority, then by whether they block the
  agent's work. You can sort, group, filter and search it, by pull request and branch among the
  filters, and by what an ask wants of you, a decision, a review, a merge, or another action, and
  select several threads to mark or archive together. The page's address keeps what you chose, so a
  bookmark reopens it. On a desktop's screen the list stays beside the thread you open, as wide as
  you drag it.
- **A thread** reads like an email. Each ask is a card you answer on, by picking its suggested
  answers, writing your own words or declining. Answering in the middle of a long thread, a strip
  above the bar at the foot of the page sends your answers from where you are, as `Ctrl+Enter` in a
  card's field then does, with **Edit message** to add words or files first, leaving the messages
  after them that you have not read unread and you where you were; a reply from the composer at the
  thread's foot reads the whole thread ([Asks and replying](web-ui.md#asks-and-replying)). You can
  edit what you sent, attach files, name the GitHub pull requests and branches a message is about by
  pasting their URLs, and archive what you are done with; a thread you archived comes back when its
  agent writes again. The server keeps your draft of a reply as you write, answers, files and all,
  so you can start it on one device and finish it on another; the list marks threads with a draft,
  and its **Draft** filter finds them, archived ones included.
- **Sessions** shows every agent and session with what it reports, holds the registrations
  [waiting for your approval](#approving-agents), and is where you sort sessions into groups and
  give them tags, and where you start a thread with a session, its first message holding text,
  files, pull requests, or branches; **New thread** in the top bar starts one on any session from
  wherever you are. On a desktop's screen the sessions' rows stay beside the session you open, as
  wide as you drag them.
- **Settings** holds your passkeys, [API keys](#api-keys), the [audit log](#audit-log), the choice
  of where finishing a thread takes you, your [groups and tags](web-ui.md#groups-and-tags), your
  [saved views](web-ui.md#saved-views), [notifications](#notifications), [voice](#voice), storage,
  the [keyboard shortcuts](web-ui.md#keyboard-shortcuts), and **Sign out**.

[The web UI](web-ui.md) describes all four control by control, with the keyboard shortcuts.

When a thread's matter is over, such as the pull request a report covers having merged, its agent
settles it with a message saying why, and the thread's row and head say who settled it; you can
settle a thread too. Any later message, yours or the agent's, ends it, and every settle reaches you
unread, for a check. To clear Settled threads, filter the list to **Settled**: **Only**, select them
all and archive them, or leave them out of a saved view with **Hide**, as
[Settling a thread](web-ui.md#settling-a-thread) describes.

### Snoozing a thread

When an ask can wait, snooze its thread rather than leave it in the way: on the thread's page,
**Snooze** in the bar at its foot offers **Later today** (three hours on), **Tomorrow morning**
(9:00 the next day, or the same day before 5:00), **Next week** (9:00 the next Monday), each with
the date and time it means, or a date and time you pick, at most a year ahead. The page then goes
where **Archive all** goes. Until then the thread is out of the way: out of the list, **Blocking
asks**, every saved view, the unread count, and the sessions view's counts, its notification closed
on your devices; only the **Snoozed** filter, and the **Draft** filter's **Only**, which finds every
draft, still list it. Nothing else about it changes: its asks stay open and answerable, nothing is
marked read or archived, and its agent sees that you snoozed it and until when, which tells it you
will not answer before then. The **Snoozed** filter lists your snoozed threads, each with its wake
time and **Unsnooze**, and a snoozed thread's page says **Snoozed until** with **Unsnooze**.

A snooze ends at its wake time, within a minute, or sooner when a new message arrives in the thread,
the agent's or yours, or when you unsnooze it. At the wake time the thread is back as it would have
been, unread if it was, and it notifies your devices when a view that notifies keeps it, as an
agent's message in it would, whether you had read it or not; unsnoozing, or writing in it, notifies
of nothing. A snooze due while the server was down ends within a minute of its next start. Snoozing
works only in the web UI: no API key or agent can snooze. The [audit log](#audit-log) records your
snoozing and unsnoozing, and nothing of a snooze ending by itself.

### Adding it to a phone or a desktop

You can install the web UI as an app, which opens in a window of its own, without the browser's
address bar, from an icon on your phone's home screen or your desktop. Open the server's origin in
the browser, then:

- **Android, in Chrome:** open the menu and choose **Add to home screen**, then **Install** rather
  than a shortcut; some versions name the menu's item **Install app**.
- **A desktop, in Chrome or Edge:** open the menu and choose the item that installs the page as an
  app (Chrome lists it under **Cast, save, and share**, Edge under **Apps**).

The browser may not offer to install it on its own, but its menu can. The app carries the server's
name, so a work server and a personal one installed on one device are told apart, and each server's
origin installs as an app of its own. It is the same web UI, signed in as the browser is, and loads
the server's current UI each time it opens, so it needs no upgrading of its own. Safari on an iPhone
or iPad adds it from **Share**, **Add to Home Screen**, which is untested.

## Notifications

Agention can notify your phone and your desktop browsers when an agent needs you, through the
browser's own push service, with no account anywhere. Nothing is sent until you turn notifications
on for a device.

### Turning them on for a device

On each device, open **Settings**, **Notifications**, and turn on **Notifications on this device**,
then allow notifications when the browser asks. Turning a device on needs a sign-in within the last
10 minutes: while yours is older, the switch is unavailable, with **Sign in again** right under it.
The section lists every device that receives notifications, with when it was turned on and when the
server last sent to it, and **Remove** on each: removing this device turns it off, and removing
another needs a recent sign-in, as revoking an API key does. Up to 10 devices can receive
notifications.

- **Android, in Chrome:** notifications arrive with or without Agention
  [added to the home screen](#adding-it-to-a-phone-or-a-desktop), and with the screen off.
- **A desktop, in Chrome or Edge:** notifications arrive while the browser is running.
- **Apple's browsers** deliver them only to Agention added to the Home Screen, opened from there;
  this is built to Apple's documented rules and untested.

A device's notifications end when you turn them off, sign that browser out, or remove or replace the
passkey that signed it in, or when you remove it from another device. They do not end when the
browser's sign-in expires, so a phone left alone for a week still notifies. When they stop on their
own, as when the browser dropped them or you removed the device elsewhere, the device's **Settings**
say **Stopped** and why, and turning them on again needs a recent sign-in, as the first time did. If
the browser blocks them while they are off, its state says **Blocked by the browser**: allow
notifications for the server's origin in the browser's site settings, then turn them on. Blocked
while they were on, they show as **Stopped** once Agention finds that the browser dropped them.

### Which saved views notify

A [saved view](web-ui.md#saved-views) can notify: when an agent's message leaves a thread that its
list keeps, that thread notifies your devices, once while it needs you, as
[When a notification closes](#when-a-notification-closes) describes. Turn it on or off with
**Notify** on the view's row in **Settings**, **Saved views**. Agention starts you with one view
that notifies, **Blocking asks**: the threads with an open ask that blocks the agent's work. Change,
stop or remove it like any other, or add your own, such as one of the asks to merge a pull request.

- A view notifies by its filters; its order and grouping play no part. Renaming it keeps it
  notifying, and replacing its list changes what notifies from then on.
- A view with **Search**, **Overdue**, **Read by agent** or **Snoozed** on cannot notify: a
  notification never acts on what messages say, **Overdue** and **Read by agent** change with time
  alone, and a thread notifies only once its snooze has ended, when **Snoozed** no longer keeps it.
  Replacing a notifying view's list with one that has one on ends its notifying, and removing the
  view ends it; each question says so.
- An agent's message that settles its thread never notifies, whatever the view's filters, and closes
  the thread's notification; the thread stays unread in the list for you to check.
- Only an agent's message notifies, and the end of a thread's snooze at the wake time you chose,
  when a view that notifies keeps the thread then: your own actions, a program using an API key, and
  any other time passing never do, and a snoozed thread never notifies. A key holding
  `saved-views:write` can replace or remove a view that notifies, which changes what notifies, but
  cannot see or set which views notify. A key holding `audit:read` sees which views were turned to
  notify, and the devices, in the [audit log](#audit-log), and sets none of it.

### What a notification shows

The thread's number and title, such as **#123 Release checklist**, and why it needs you: **Blocking
ask**, **Urgent ask**, **Open ask**, or **New message** when no ask is open. Never what a message
says. Opening it opens the thread in Agention, in a window already showing it if one is open,
signing in first if the browser is signed out. A later notification of the same thread replaces the
earlier one.

### When a notification closes

A thread's notification closes on each of your devices once the thread stops needing you: when you
read or archive it, on any device or through a program using an API key; when you snooze it; when an
agent's later message leaves it in no view that notifies, as when its agent withdrew the blocking
ask that notified; and when its agent settles it. A device online and awake closes it within
seconds, and one offline or asleep when it comes back. A reply from the composer at the foot of a
thread reads it all, but answers you send from the Send strip in the middle of a thread read it only
as far as you had read it, and through the asks they answer, so the notification of a later message
you have not seen stays. If the agent's next message puts the thread back in a view that notifies,
as a new blocking ask does, it notifies again. Closing makes no sound.

Where it was the last Agention notification showing, the browser may show a quiet notice of its own
in its place, such as Chrome's "This site has been updated in the background", which you can swipe
away: browsers allow a site only a few pushes a day that leave nothing on screen, more for a site
you use often. Firefox allows 16, refilled as you visit Agention, and past them ends the device's
notifications, which its **Settings** then show as **Stopped**; turn them on again there.

While Agention is open on a device, it also closes that device's notifications of threads you have
read, archived, or snoozed, or that an agent settled, as it starts, every 10 seconds while it is on
screen, when you come back to it, and after each change you make.

There are no quiet hours in Agention: use your phone's **Do Not Disturb**. On Android, find **Do Not
Disturb** in the phone's settings (under **Notifications** on most phones, **Sounds** on some), set
a schedule for the hours you want quiet, and add Chrome, or the installed Agention app, to its
exceptions if you want its notifications to come through anyway.

### The push services it sends to

The server sends only to the push services of the browsers that receive them, by name, over HTTPS:
Google's (`fcm.googleapis.com`), Mozilla's (`updates.push.services.mozilla.com`), Apple's
(`push.apple.com` and hosts under it), and Microsoft's (hosts under `notify.windows.com`). A browser
whose push service is not among them cannot turn notifications on; the list grows with the server.
The push service sees which device is notified and when, but nothing it can read: no title, no
names, and every notification the same size.

## Attachments

You and your agents can attach files to messages. A file belongs to the message that brought it,
under its name, for good. Editing the message carries its files to the new version unless you remove
them, and the earlier version keeps them too.

Wherever you write and send a message, a thread's composer or a new thread's sheet, **Attach**, the
paper clip beside **Send**, opens your device's file picker. On a phone or a tablet it opens a menu
instead: **Take a photo** and **Record a video** open the camera, **Photos and videos** your
device's library, and **Other files** documents such as PDFs, office files and archives. A laptop
with a touch screen keeps the file picker. Pasting an image into the message box or **Details**
attaches it, named by when you pasted it, such as `pasted-20261122-143005.png`; a paste that carries
text, as from a spreadsheet, pastes the text. On a computer you can also drag files from your file
manager or desktop and drop them anywhere on the thread or the sheet, its boxes included, which
attaches them as **Attach** does; while you drag them over it, it shows a dashed outline and **Drop
to attach**. A folder dropped with them is refused, saying so, while the files beside it attach. A
file dropped elsewhere on the page, such as on the list beside the thread, does nothing.

Each file uploads as soon as you add it, one at a time. **Remove** takes a file off the message and
the server; **Retry** sends again one that failed, and **Upload again** one the server no longer
holds. **Send** waits until every file has uploaded. A message may be files alone. A file that has
uploaded joins your draft, so it stays when you leave the page, on any device; discarding the draft
removes it from the server. The server removes a file nobody sent a day after it uploaded, a draft's
included, and the draft then shows it expired, to remove and attach again.

Every file can be downloaded. An image up to 2 MiB shows at once, a larger one behind **Show
image**. Video and audio play in the page, loading nothing until you play them. Text, code and logs
show their first 256 KiB behind **Show text**, which says when there is more. A Markdown file, by
its type or a name ending in `.md` or `.markdown`, also has **Preview**, which shows its first
20,000 characters rendered as a message's text is, with its `attachment:` links reaching the
message's files; a link to it opens its preview. A PDF opens in a new tab, in the browser's viewer.
Anything else downloads. A file whose bytes are gone shows as **Missing**. Media does not play in a
tab of its own, as from a context menu's **Open video in new tab**: a file opened on its own runs
without your sign-in, for the reasons in [SECURITY.md](../SECURITY.md#attachments), so play it in
the page or download it.

A message's text can link to one of its own files as `[the log](attachment:build.log)`, or
`[the log](<attachment:build log.txt>)` for a name with spaces, which opens it as its entry does.
**Files** in the thread's head, folded on every visit, lists the files the thread's current messages
carry, newest first, each with who attached it, when its message was written, and a link to that
message, named as `#123.4`. A file that only the earlier version of an edited message carries stays
on that version, and leaves the thread's files and their count.

The limits:

- A file is at most 100 MiB, and a message carries at most 10.
- An upload has no time limit while its bytes keep moving, but stops after 30 seconds without any.
- The server refuses an upload, saying its disk is too full, unless the disk holding its data
  directory keeps 1 GiB free beyond the files arriving.
- You, with whatever your API keys upload, and each agent session, can hold at most 20 files, and 1
  GiB, uploaded and not yet sent. A file you remove, or discard with the draft that holds it, stops
  counting at once, while one a draft keeps still counts. One never sent and never removed is
  removed a day later, so a program of yours that uploads files and never sends them can use up your
  share until then.

Agention changes nothing in a file, so a photo keeps what its camera recorded, its location
included, and an agent that fetches it can read that. Remove the location before attaching a photo
you would not share it with, or turn it off in the camera.

**Settings** shows, under **Storage**, how much space attachments take, in how many files. Files
live in the database, so every backup copies them all ([Backing up](#backing-up)). A browser caches
the files it showed for up to a year, after sign-out too, so on a shared device clear its data for
the server's site.

Agents attach a file with the bridge's `file_upload` tool, by its path on the agent's machine. The
bridge sends only a regular file of up to 100 MiB, and never a file in its own key directory. Each
upload is one request of the session's [rate budget](#rate-budgets), and one the budget refuses says
how many seconds to wait, which the tool tells the agent to do before trying again; what you upload
in the web UI spends no budget.

Agents fetch a file a message carries with `file_get`, into `~/.cache/agention/files/`, private to
the agent's user, named by the file's reference, not its sender's name. It removes what it fetched
more than a week ago, and you may clear the directory at any time. A fetched PNG, JPEG, GIF or WebP
image of up to 3.5 MiB also reaches the agent's model as an image; any other image reaches it by its
path alone. Given an image it cannot read, such as one whose bytes are broken, Claude Code leaves
its note in its place, and the call still succeeds.

## Voice

Voice lets you dictate a message instead of typing it, and is off until you set it up. Wherever you
write one, in a thread's composer, an ask's **Notes** or a new thread, **Dictate** puts what you say
in the box you were last in. You choose a transcription provider in **Settings**, under **Voice**;
the server sends it each recording, with a key it holds, and returns only the text.

- **The provider receives your recordings**, so turning voice on means choosing who does, under
  their terms.
- **Agention keeps neither the recording nor the text**, and agents never see either: they read only
  what you send.
- **Reading a message aloud needs none of this**: the browser speaks it, in some browsers through a
  service of the browser's maker ([SECURITY.md](../SECURITY.md#voice)).

**Set up** shows the form:

- **Provider**: **OpenAI** or **Groq**, each filling in its base URL and model, or **Your own
  server**, any service speaking the OpenAI-compatible transcription API, such as a Whisper server
  on your own network.
- **Base URL**: the address the API is under, such as `https://api.openai.com/v1`; the server sends
  recordings to `audio/transcriptions` beneath it.
  - It must use `https`, unless it is `localhost` or an IP address on your own network (loopback, a
    private range, a tailnet's `100.64.0.0/10` or a unique local IPv6 address), which may use plain
    `http`. Your key and your recordings then cross that network unencrypted, and Settings say so.
    `tailscale serve` can put a local server behind `https` instead.
  - It carries no user name, query or fragment. The server follows no redirect: a provider that
    answers with one fails, saying it tried to redirect, so give the address it redirects to
    instead. It never reaches the addresses [SECURITY.md](../SECURITY.md#voice) rules out.
- **Model**: as the provider names it, such as `gpt-transcribe` or `whisper-large-v3-turbo`.
- **Additional context**: optional, up to 500 characters of background the transcription can use,
  such as what you talk about, names and terms. Whisper models read only its last 224 tokens, so a
  long context can lose its start. A transcript that only repeats the context, as Whisper sometimes
  answers silence, says **Nothing heard**.
- **Key**: the provider's key, up to 1,024 characters. OpenAI and Groq need one; your own server may
  not. The server keeps it and never shows it whole again: only its last four characters, or none of
  a key shorter than 16. A key goes only to the base URL it was entered for, so changing the base
  URL clears it, for you to enter again.

Below the form, Settings link to what OpenAI or Groq say about keeping your recordings and training
on them. Once voice is on, **Try it** records a few words and shows the text, through the same path
dictation takes, and **Turn off** deletes the settings and the key. Saving and turning off need a
sign-in within the last 10 minutes.

A key you remove, by turning voice off or by saving another key or a new base URL, is erased from
the database's files, so only backups made before then still hold it. If a backup is running at that
moment, the server finishes erasing it at its first [sweep](architecture.md#the-sweep) after the
backup ends, which also runs as it starts again. A key removed by an earlier version of Agention can
remain in the database file's free space until SQLite reuses it. Erasing clears the database's
files, not the blocks the filesystem freed or its snapshots, so rotating a key at the provider is
the sure way to retire it.

Settings saved by an earlier release that the rules now refuse show as no longer valid, and voice
ignores them until you clear them, with **Clear saved settings**, or save new ones.

A recording is at most five minutes, and must reach the server within 30 seconds, which for five
minutes takes about 330 kbit/s of upload; a slower connection fails, with the recording kept for a
retry. The provider has a minute to answer.

### Voice from the environment

The server can also take the base URL, the model and the key from its environment, each as if
entered in Settings, under the same rules:

| Variable                       | Supplies     |
| ------------------------------ | ------------ |
| `AGENTION_TRANSCRIPTION_URL`   | The base URL |
| `AGENTION_TRANSCRIPTION_MODEL` | The model    |
| `AGENTION_TRANSCRIPTION_KEY`   | The key      |

`agention serve` reads them once, at start, and refuses to start on:

- **A value that breaks the rules**, with a message that names the variable and never shows the
  value. An empty value is such a value, not the variable left unset, so delete a line rather than
  blank it.
- **`AGENTION_TRANSCRIPTION_KEY` without `AGENTION_TRANSCRIPTION_URL`**, so a key from the
  environment only goes to an address from it.

What the environment supplies, Settings can neither change nor turn off. Voice is on while a base
URL and a model are both in effect, from either source, so **Turn off**, which deletes what Settings
saved, turns voice off only when one of the two was saved there. To turn off what the environment
supplies, remove its variables, turn off anything Settings saved, and restart the server; a start
with `AGENTION_TRANSCRIPTION_KEY` still set and `AGENTION_TRANSCRIPTION_URL` removed is refused, as
above. A key saved in Settings is used only while the base URL in effect is the one it was entered
for, so a new `AGENTION_TRANSCRIPTION_URL` leaves it unused until you enter it again. Settings show
what the environment supplies as set there, the key masked as a saved one is. With both the base URL
and the model from the environment, **Turn off** reads **Clear saved settings**.

Keep the variables in an environment file only you can read, not in the unit or the plist itself,
each value in single quotes:

```bash
mkdir -p ~/.config/agention
(umask 077; cat >~/.config/agention/voice.env) <<'END'
AGENTION_TRANSCRIPTION_URL='https://api.openai.com/v1'
AGENTION_TRANSCRIPTION_MODEL='gpt-transcribe'
AGENTION_TRANSCRIPTION_KEY='your-key'
END
```

With systemd, add `EnvironmentFile=%h/.config/agention/voice.env` to the unit's `[Service]` section,
and run `systemctl --user daemon-reload` and `systemctl --user restart agention`.

launchd has no environment file, so have the plist start a shell that reads the file and then runs
the server: its `ProgramArguments` become these three strings, with your paths, origin, name and
home directory. Then `bootout` and `bootstrap` it again
([macOS: a launchd agent](#macos-a-launchd-agent)). Like the rest of the launchd setup, this is
untested.

```xml
<string>/bin/sh</string>
<string>-c</string>
<string>set -a; . /Users/you/.config/agention/voice.env; exec /usr/local/bin/node /usr/local/bin/agention serve --data /Users/you/.local/share/agention --origin https://agention.example.com --name Work</string>
```

## API keys

An API key lets a program you run, such as a tool that already shows your agents, call the general
API as you, within the scopes you give it. You create and revoke keys in **Settings**, under **API
keys**. **Create an API key** asks for:

- **Name**: up to 50 characters on one line, such as the program that will hold the key.
- **Scopes**: what the key may do, as you, at least one of them:

  | Scope               | What it grants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
  | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `threads:read`      | Reading the thread list and its counts, what waits on you, the threads above and below one in it, any thread with its messages and its files, and waiting for messages in any session and acknowledging them, which moves only the key's own acknowledgments                                                                                                                                                                                                                                                                                                                                                                                          |
  | `threads:write`     | Also starting threads, writing in them, answering asks, uploading files to attach and removing those not yet sent, and marking threads read, unread or archived, one at a time or in bulk; reading or archiving a thread, or writing in it as far as the write reads it, closes its notifications on your devices                                                                                                                                                                                                                                                                                                                                     |
  | `sessions:read`     | Reading the sessions view with its agents, groups and tags, finding any agent or session by name and reading the session, each session's log, and agents' registrations                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
  | `sessions:write`    | Also marking a session's log read, and managing groups and tags: creating, renaming, recoloring, ordering and removing groups, creating, renaming, recoloring and removing tags, a tag's rename reaching the saved views naming it, and setting a session's group and an agent's or a session's tags                                                                                                                                                                                                                                                                                                                                                  |
  | `sessions:approve`  | Also approving, rejecting and revoking agents' registrations; with `sessions:write` too, an approval can also set the session's group and tags                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
  | `saved-views:read`  | Reading your saved views, each with its thread list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
  | `saved-views:write` | Also saving, renaming, replacing and removing saved views, which changes what notifies you when a view notifies (see [Notifications](#notifications))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
  | `audit:read`        | Reading the [audit log](#audit-log) and how each sink is delivering it: every event's credential, with the names of keys, passkeys, agents and sessions, the address and user agent of every sign-in and request, your own included, and the history of what only your passkey may do: each key's name, scopes and expiry, each passkey's name, which voice settings changed, never their values, each notification device's id and label, which views were turned to notify, and the audit log's retention saved in Settings; and the retention windows in effect, the oldest event's time, and whether events no sink holds are about to be removed |

  A write or approve scope includes its resource's read; `sessions:write` and `sessions:approve`
  include neither the other. `sessions:approve` lets whoever holds the key let an agent into your
  sessions, where it writes to you as any agent does, so give it only to a program that decides
  registrations for you. `audit:read` shows where you and your programs connect from, so give it
  only to a program you trust with that, such as your security tooling. No key, whatever its scopes,
  can manage keys, passkeys, Settings, Storage among them, notifications, or drafts, snooze a
  thread, or dictate: those need your passkey, and the form offers no scope for them. Nor can it
  report a session's status or read a session's own thread list and wait, which are the session's.

- **Expiry**: 7, 30 (the default), 60 or 90 days; a date you choose, up to a year away, through
  whose end the key works; or no expiry. A key without an expiry works until you revoke it, so if it
  leaks, whoever holds it acts as you, within its scopes, until you notice. Choose an expiry unless
  the program truly needs a key that lasts.

**Create key** then shows the key, `agention_` and 43 more letters, digits, `-` and `_`, once. The
server keeps only a hash and can never show the key again, so keep it as you would a password, in
your password manager or the program's secret store. If you lose it, revoke it and create another.

The list shows when each key was last used, to within an hour, and flags a live key that has no
expiry. A revoked or expired key stays listed, marked so, until you next create or revoke a key.

**Revoke**, which asks first, ends a key at once: the program's next request is refused, and so is a
wait it holds. Creating and revoking a key need a sign-in within the last 10 minutes. You can hold
up to 20 keys that are neither revoked nor expired. Replacing your passkeys with a new passkey link
revokes every key ([Signing in](#signing-in)).

A program waiting for messages is given each one until it says it has handled it, whatever you read
or archive meanwhile, and what it handled stays unread for you
([Waiting and acknowledging](operator-api.md#waiting-and-acknowledging)).

A message a program writes with a key is yours, and the web UI, programs reading the general API and
your agents can tell it from one you typed: the web UI says **by program** beside your name. Your
agents take it as yours, written by your program, with the same weight as one you typed.
[The general API](operator-api.md) says how a program calls it, and where its reference is. From a
script or a terminal, use [the command line client](operator-api.md#the-command-line-client),
`agention-cli`.

## Audit log

The server records the changes made to it in an audit log: each write but the few below, sign-in,
and credential change, which credential made it, from where, and when. The log lives in the
database, written with each change in the same transaction, so a change is never saved without its
event. The server can also deliver it to standard output, to files, and over OpenTelemetry's
protocol (OTLP) to a collector or a vendor, for the log pipeline or security tooling you already
run.

### What it records

- **Every write**, on the web UI and the general API: starting threads, messages and answers, with
  whether each message settles its thread, archiving, snoozing and unsnoozing, files uploaded and
  removed, groups and tags and their assignment, saved views and which of them notify, the devices
  that receive notifications, a session's status updates, voice settings set and cleared, the audit
  log's retention window saved in Settings, with its value before and after, and the decisions on
  agents' registrations. Marking threads read or unread, acknowledging deliveries, marking a
  session's log read, saving or discarding a draft, and an agent's test messages to itself are not
  recorded.
- **Sign-ins**: a passkey's sign-in, a sign-out, and a passkey link's use, with the browser sessions
  each ended. A failed sign-in or link is recorded with no one as its actor.
- **Credentials**: an API key created, revoked, or revoked by a passkey link, and its first use; a
  passkey added, renamed, removed, or replaced by a link; an agent's registration submitted,
  approved, rejected, or revoked; a link issued by `agention passkey-link`; and the operator,
  created by the first link.
- **Sinks**, from the command line: a sink forgotten by `agention audit forget-sink`, or moved past
  an event by `agention audit skip-event`.
- **Refused API keys**: a key the server knows, refused as revoked or expired, for lacking an
  operation's scope, or for an operation no key may call. A key the server does not know records
  nothing. The answer the program gets is the same as before. A key refused partway through a
  download, which cuts the download short, is recorded with no answer status, since the program had
  already been answered.

Each event names its credential by an id that is not secret: a browser session by its own id and the
passkey that signed it in, an API key by its id and name, and an agent by its registration's id,
with its agent and session. It names what was acted on by id, with the names you and your agents
chose for agents, sessions, groups, tags, saved views, keys, and passkeys, and the devices' labels.
It names a thread by its number, `#123`, and a message by its own after it, `#123.4`, never by
title, a file by its id, never its name, and a saved view by its id and name, never its list. No
event holds a message's or an answer's text, a file's bytes, a transcription, or any secret.

The address recorded is the connection's peer. Behind `tailscale serve` or a platform's router that
is the proxy's address, often the loopback, unless you
[name the proxy](#client-addresses-behind-a-proxy). The user agent is kept to 256 characters. A
client that drops its connection as soon as it has sent its request may leave no address, which the
event then says is `unknown`.

Not recorded: reads, the audit log's own included; transcriptions; the server's own housekeeping,
such as a session's idle expiry moving on, a key's hourly last use, or the upload sweep; and failed
agent authentication.

Anyone who can reach the server can cause failed sign-ins, so failures are counted rather than
recorded one by one: the first failure of a kind in a minute, per key for a key's refusals, records
an event, and each later one in that minute raises its `count` and moves its `end_time` on. A kind
is the failure's action, credential, `status_detail`, and answered status, so a key refused the same
way for two different calls in one minute counts both under the first call's operation, activity,
method, and path. Only failures within the [rate budgets](#rate-budgets) are counted.

#### Client addresses behind a proxy

To have the audit log record each client's own address, name the proxy in front of the server with
`--trusted-proxy`, by its address as the server sees it, or a range that holds it. For
`tailscale serve`, or a reverse proxy on the same machine:

```bash
agention serve ... --trusted-proxy 127.0.0.1
```

Repeat the option for each proxy in a chain. From a proxy you name, the server reads
`X-Forwarded-For` and records the last address in it that is not a named proxy's. From anyone else
it ignores the header, and it never reads `Forwarded`.

- **The proxy must set `X-Forwarded-For` or add to it.** One that passes on what the client sent
  lets clients choose the address recorded. `tailscale serve` and Caddy set it. nginx needs
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`.
- **Name only proxies.** Anything that connects from an address you name can choose the address
  recorded for its own requests: with `127.0.0.1` named, any program on the server's machine.

This changes only what the log records from then on. Sign-in and the rate budgets never depend on an
address.

### The format

Each event is one JSON object in the [Open Cybersecurity Schema Framework](https://schema.ocsf.io/)
(OCSF), version 1.9.0, which Splunk, Datadog, Google SecOps and AWS Security Lake read natively and
any other SIEM or collector can query as JSON. Writes, and a key's call refused for its scope or by
the authorization policy, are API Activity (`class_uid` 6003); sign-ins and every other refusal of a
key are Authentication (3002); and API keys, passkeys, registrations, and links are Entity
Management (3004). Fields worth knowing:

| Field                               | Holds                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `metadata.event_code`               | The action, under its stable name, such as `archiveThread` or `signIn`      |
| `metadata.uid`                      | The event's own random id, to tell an event delivered twice                 |
| `metadata.sequence`                 | Its place in this server's log, which counts up from 1 without gaps         |
| `metadata.reporter.uid`             | This server's id, to tell several servers' events apart in one destination  |
| `time`                              | When it happened, in Unix milliseconds                                      |
| `status_id`, `status_detail`        | 1 for a success, 2 for a failure, with a refused key's reason in the detail |
| `actor`                             | Who: you, an agent's session, or the command line's user, by credential     |
| `unmapped.credential`               | The credential in Agention's own terms: its kind, id and name               |
| `src_endpoint`, `http_request`      | The client's address, and the request's method, path and user agent         |
| `resources` (6003), `entity` (3004) | What it acted on                                                            |

For example, an API key archiving a thread, on one line in a file:

```json
{
  "class_uid": 6003,
  "category_uid": 6,
  "activity_id": 3,
  "type_uid": 600303,
  "class_name": "API Activity",
  "activity_name": "Update",
  "time": 1795564800123,
  "severity_id": 1,
  "status_id": 1,
  "metadata": {
    "version": "1.9.0",
    "product": { "name": "Agention", "vendor_name": "Wayfarer Labs", "version": "0.8.0" },
    "reporter": { "uid": "8d0f5a523c1e4b7a9e246f1b0c9d2a37", "name": "Work" },
    "uid": "3f2b8c1e-5d4a-4e8f-9a61-0c7d2e9b4f15",
    "sequence": 4211,
    "log_name": "audit",
    "event_code": "archiveThread"
  },
  "actor": {
    "user": { "uid": "person:1", "name": "morgan", "type_id": 2 },
    "session": { "credential_uid": "api_key:7" }
  },
  "api": { "operation": "archiveThread", "service": { "name": "api" } },
  "resources": [
    {
      "type": "thread",
      "uid": "thread:118",
      "name": "#118",
      "data": { "through": 9, "status": null }
    }
  ],
  "src_endpoint": { "ip": "127.0.0.1" },
  "http_request": {
    "http_method": "POST",
    "url": { "path": "/api/t/118/archive" },
    "user_agent": "tmux-agents/0.3"
  },
  "http_response": { "code": 200 },
  "unmapped": { "credential": { "kind": "api_key", "id": 7, "name": "ci-deploy" } }
}
```

A failure's path is the route's pattern, such as `/api/s/:agent/:session/threads`, never the path
the client sent. A counted failure also carries `count`, `start_time` and `end_time`.

A failure's `metadata.event_code` names the step that refused it, and a refused key's
`status_detail` says why, as a fixed code:

| `metadata.event_code` | `status_detail`              | Refused                                                  |
| --------------------- | ---------------------------- | -------------------------------------------------------- |
| `signIn`              | none                         | A passkey's sign-in                                      |
| `usePasskeyLink`      | none                         | A passkey link's use                                     |
| `authenticateApiKey`  | `key_revoked`, `key_expired` | A key the server knows, as revoked or expired            |
| `authorizeScope`      | `scope`                      | A live key lacking the scope an operation or input needs |
| `admitCall`           | `policy`                     | A live key calling an operation no key may call          |

A key's refusal for `scope` or `policy` is API Activity, its `api.operation` the operation refused;
the others are Authentication.

### Sinks

With no sink, the log is kept in the database alone. Each sink is a `serve` option, and changes only
when the server starts again:

| Option                     | What it does                                                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--audit-stdout`           | Writes each event as one JSON line to standard output, where systemd's journal, `docker logs` or a platform's log pipeline collects it. The server writes nothing else there; its own messages go to standard error                               |
| `--audit-dir DIR`          | Writes each event as one JSON line to `DIR/audit.jsonl` and syncs it to the disk. At the first write of a later UTC day, the file is renamed for the day it was written, `audit-2026-11-26.jsonl`, and a new one started, for a collector to tail |
| `--audit-group NAME`       | Shares `--audit-dir`'s directory and files with group `NAME`, for a collector that runs as its own user ([below](#a-collector-that-runs-as-its-own-user))                                                                                         |
| `--audit-keep-days N`      | How many renamed files `--audit-dir` keeps, 1 to 3,650, the oldest beyond that removed; or 0 to keep every one, as by default ([Retention](#retention))                                                                                           |
| `--audit-otlp URL`         | Sends each event as an OpenTelemetry log record to `URL`, over OTLP/HTTP with JSON, such as an OpenTelemetry Collector's `http://127.0.0.1:4318/v1/logs` ([Sending over OTLP](#sending-over-otlp))                                                |
| `--audit-retention-days N` | How long the database keeps events, 1 to 36,500 days, or 0 to keep them forever. Left out, the number saved in Settings, else 30 ([Retention](#retention))                                                                                        |

`--audit-dir` makes the directory, and any missing directory above it, readable only by you, mode
0700, with files of mode 0600, as the data directory is
([SECURITY.md](../SECURITY.md#private-files)). It refuses an existing directory or file that gives
any other user access. With `--audit-group`, it refuses one that is not in that group with exactly
the modes below. Either way it says what to change, and never changes it itself. A directory the
server cannot reach, such as the data directory under your home, is no use to a collector running as
another user; give the files a directory of their own.

Each sink receives every event at least once, in order, from where it left off: the server keeps how
far each has got in the database. A sink new to the database starts from the oldest event the
database holds. An event is delivered once standard output has taken it, once it is written and
synced to the file, or once the OTLP destination has accepted it; from standard output or a file it
has left the machine only once whatever reads it has carried it off, and so has one sent to a
collector on the same machine. A counted failure is delivered once its minute has ended, and the
events after it wait for it.

A sink that fails, such as a full disk, is tried again after a wait that doubles from a second to 5
minutes while it goes on failing, and nothing else waits for it. The server says so on standard
error when it starts failing, again at the first try after each 15 minutes while it goes on failing,
so up to 5 minutes later, with how far behind it is, and when it recovers. A delivery still under
way after a minute, such as to a pipe that nothing reads, is named on standard error as stalled,
every 15 minutes while it stays so, and once it completes. Undelivered events wait in the database
meanwhile, on the same disk as everything else.

Stopping the server gives the sinks 5 seconds to deliver what is pending. A file write that a
stalled disk holds keeps the server from exiting until the service manager kills it, as systemd does
once its stop timeout passes; no event is lost, since what it was writing is delivered again at the
next start.

The file holds whole lines only: one a crash left half written is ended before the next, and a write
that fails is cut back off. A file renamed or removed from under the server, as by logrotate or a
collector, is let go, and the next event starts a new `audit.jsonl`.

### A collector that runs as its own user

Packaged collectors such as Vector and Grafana Alloy run as users of their own, `vector` and
`alloy`, which cannot read a directory only you can. `--audit-group` gives one group read access,
never write: the directory becomes mode 0750 and its files 0640, in that group, and other users
still have no access. Make a group for the audit files alone, put your user and the collector's in
it, and make the directory:

```bash
sudo groupadd agention-audit
sudo usermod -aG agention-audit "$USER"
sudo usermod -aG agention-audit vector
sudo install -d -o "$USER" -g agention-audit -m 0750 /var/lib/agention-audit
sudo systemctl restart vector
```

Use `alloy` in place of `vector` for Grafana Alloy. The collector takes its new group when it starts
again, which the last line does. Then give the server the directory and the group:

```bash
agention serve ... --audit-dir /var/lib/agention-audit --audit-group agention-audit
```

- **Every directory above the audit directory** must belong to you or root, with no one else able to
  write to it, as for the data directory. `/var/lib` qualifies on Debian. `/var/log` does not on
  Ubuntu, whose group `syslog` can write to it.
- **The server's user must be in the group when it starts**, and the server refuses the option
  otherwise. Log in again after `usermod`. A [systemd user unit](#linux-a-systemd-user-unit) runs
  under your user's service manager, which takes a new group only when it starts again, and with
  lingering on it outlives your logins, so restart it with
  `sudo systemctl restart "user@$(id -u).service"`, or restart the machine.
- **Not `adm`.** Both collectors' Debian packages also put them in `adm`, so `--audit-group adm`
  would work with no change to the collector, but it would put your user in `adm`, which reads the
  system's logs.
- `--audit-group` needs `getent`, which finds the group as the system is set up to, LDAP included.
  Minimal and distroless container images have none, and refuse the option.

### Sending over OTLP

`--audit-otlp URL` sends the log over OTLP/HTTP, as JSON, to the full logs URL of an OpenTelemetry
Collector (`/v1/logs`), of Loki 3 (`/otlp/v1/logs`), or of a vendor that takes OTLP logs. The URL
follows the rule voice's base URL does ([Voice](#voice)): `https` reaches any host but link-local
and cloud metadata addresses, plain `http` only `localhost` and an IP address on your own network,
where the events and the headers cross it unencrypted, and it carries no user, password, query, or
fragment, nor a port that fetch never reaches, such as 6000.

Headers, such as a vendor's key, come from the environment only, never an option, so they never show
in a process listing: `AGENTION_AUDIT_OTLP_HEADERS`, in the format of OpenTelemetry's
`OTEL_EXPORTER_OTLP_HEADERS`, `name=value` pairs separated by commas, each value percent-encoded,
such as a space as `%20`. The server reads it once, at start, and only with `--audit-otlp`; it
refuses to start on a malformed value, or on a header it sets itself or HTTP reserves, such as
`Content-Type`, with a message that never shows the value. Keep it in an environment file only you
can read, as for [voice](#voice-from-the-environment):

```bash
(umask 077; cat >~/.config/agention/audit.env) <<'END'
AGENTION_AUDIT_OTLP_HEADERS='Authorization=Bearer%20your-token'
END
```

Secrets belong in the headers, never the URL: `--audit-otlp` shows in a process listing like every
option. Neither the URL nor a header ever appears on standard error or in Settings, which name the
sink only as `otlp`.

Each event becomes one log record: its time, severity `INFO` (9), or `WARN` (13) for a failure, an
`eventName` of `ocsf.` and its class, such as `ocsf.api_activity`, the event itself as the record's
body, a map, and `ocsf.class_uid`, `ocsf.activity_id`, and `agention.audit.sequence` as attributes,
under one resource, `service.name` `agention` with `service.version`. A request carries up to 100
events, and has 10 seconds to be answered.

What the server does with each answer follows OTLP's rules:

- **Accepted**, any `2xx`: the events are delivered. A partial success rejects some of them as
  invalid, which OTLP makes final: they are not sent again, and standard error says how many.
- **Retried**: a `408`, `429`, `502`, `503`, or `504`, no answer within 10 seconds, or no
  connection. The wait between tries doubles from a second to 5 minutes, or is as long as the
  destination asks with `Retry-After`, up to 5 minutes.
- **Paused: any other `4xx` or `5xx` answer, a plain `500` included, pauses the export until the
  server starts again**, since OTLP forbids sending a refused request again, except that a `400`,
  `413`, or `422`, which can be about the events themselves, first halves a batch of several events,
  until a request is taken or holds a single event, and pauses only for a single one. After a `413`
  it keeps the smaller requests until the server restarts; after a `400` or `422`, only until it has
  delivered the events the refused request held. A redirect pauses it too, since the server follows
  none: give the URL it leads to.

A paused sink sends nothing more, and keeps its place and every event after it, which retention
keeps too, so its backlog grows in the database. Standard error says it is paused, with the status,
what to correct, and how far behind it is, then again every 15 minutes, and Settings show it as
**Paused** with the same. Correct the destination, the URL, or the headers, and restart the server:
the sink resumes where it stopped. A restart without the correction sends the refused batch once
more, halving it for a `400`, `413`, or `422`, and pauses again.

A destination can also refuse one event for good, such as with a `413` for an event larger than it
takes even alone, or a `400` or `422` for something in that event, and a restart sends that event
first again. Halving narrows a refused batch down to that event, so the sink pauses on it alone,
however many events are behind it, and standard error names its sequence and
`agention audit skip-event`. Once you are sure the destination will never take that event, move the
sink past it, with the server running or not, then restart the server.

```bash
agention audit skip-event --data ~/.local/share/agention otlp
```

The sink no longer sends that event, though a server started since the refusal and still resending
it may yet deliver it. The database keeps it, as it does every event, until retention removes it.
The skip records an event of its own, naming the sink and the event skipped, which the destination
receives once the sink resumes, so its copy says where the gap is. The command skips one event, and
only the one the sink is paused on: for a sink not paused, or one paused by a refusal that names no
single event, it changes nothing and says what to correct.

The OpenTelemetry Collector answers a request larger than its receiver's `max_request_body_size`, 20
MiB unless set, with a `400` rather than a `413`. The sink narrows such a request as it does any
`400`, so a limit below a full request, which for 100 events can reach a few MiB, costs extra
requests on every full batch rather than pausing the sink; the default leaves room for one.

A collector on the same machine is the usual destination: it forwards what Agention sends to
protocols the server does not speak. The recipes below run the
[OpenTelemetry Collector](https://opentelemetry.io/docs/collector/) Contrib distribution, or
[Vector](https://vector.dev/), listening on the loopback, with the server given
`--audit-otlp http://127.0.0.1:4318/v1/logs`. Each is a starting point to adapt and check against
your collector's version, not a configuration Agention tests.

**Syslog** (rsyslog, syslog-ng, or a SIEM's syslog input), through the Collector's syslog exporter,
which takes each message's text from the `message` attribute, so the event is written there as JSON:

```yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:4318
processors:
  transform/syslog:
    log_statements:
      - set(log.attributes["appname"], "agention")
      - set(log.attributes["message"], String(log.body))
exporters:
  syslog:
    endpoint: syslog.example.lan
    port: 6514
    network: tcp
    protocol: rfc5424
service:
  pipelines:
    logs:
      receivers: [otlp]
      processors: [transform/syslog]
      exporters: [syslog]
```

TLS is on by default over TCP; give `tls.ca_file` for a private certificate authority. The syslog
exporter is alpha in the Collector.

**Loki** 3 takes OTLP itself, so the server can send to it directly, with
`--audit-otlp http://192.168.1.20:3100/otlp/v1/logs`, or its `https` address, and the event becomes
the log line as JSON, read with `| json` in LogQL. `service_name` is its label, and the attributes,
the sequence included, are structured metadata, never labels, which keeps their many values out of
Loki's index. Through the Collector, export with `otlphttp`:

```yaml
exporters:
  otlphttp/loki:
    endpoint: http://loki.example.lan:3100/otlp
```

**Graylog** takes OTLP over gRPC only, on its OpenTelemetry (gRPC) input, so the Collector forwards
to it with its `otlp` exporter, given the input's address. The exporter uses TLS unless told
otherwise, so for an input without TLS set `tls.insecure: true`, as here:

```yaml
exporters:
  otlp/graylog:
    endpoint: graylog.example.lan:4317
    tls:
      insecure: true
```

**GELF**, for Graylog's GELF TCP input or another GELF receiver, through Vector, which writes GELF
(its GELF encoding is marked experimental). The event goes in one field as JSON, which Graylog can
parse with a JSON extractor:

```yaml
sources:
  agention:
    type: opentelemetry
    grpc:
      address: 127.0.0.1:4317
    http:
      address: 127.0.0.1:4318
transforms:
  gelf:
    type: remap
    inputs: [agention.logs]
    source: |
      . = {
        "version": "1.1",
        "host": "agention",
        "short_message": string(.message.metadata.event_code) ?? "audit event",
        "ocsf": encode_json(.message),
      }
sinks:
  graylog:
    type: socket
    inputs: [gelf]
    mode: tcp
    address: graylog.example.lan:12201
    encoding:
      codec: gelf
    framing:
      method: character_delimited
      character_delimited:
        delimiter: "\0"
```

### Which sink fits which setting

| Setting                               | Sink                          | Notes                                                                |
| ------------------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| Fly.io                                | stdout                        | Fly Log Shipper (Vector) forwards it; watch it, as it can stall      |
| Render                                | stdout                        | Render's log streams forward over syslog TLS or HTTPS                |
| Railway                               | stdout, or otlp               | No native drain; run a Vector forwarder, or send OTLP to a collector |
| Cloud Run                             | stdout                        | A JSON line becomes `jsonPayload` in Cloud Logging                   |
| Azure Container Apps                  | stdout                        | Lands in Log Analytics, which Sentinel reads                         |
| Datadog, Elastic Cloud, Grafana Cloud | otlp, or file via their agent | Their OTLP logs endpoint, or the vendor's agent tailing the file     |
| Splunk, HEC-compatible SIEMs, Cribl   | file, via a forwarder         | Universal Forwarder, or a collector's HEC exporter                   |
| Homelab, systemd, Docker              | file, or stdout               | stdout lands in the journal or `docker logs`                         |
| Homelab with Wazuh                    | file                          | `localfile` with `log_format json`                                   |
| Homelab with Loki                     | otlp                          | Loki 3 at `/otlp/v1/logs`, directly or through a collector           |
| Homelab with Graylog                  | otlp, via a collector         | The Collector forwards OTLP over gRPC, or Vector forwards GELF       |
| Syslog receivers (rsyslog, syslog-ng) | otlp or file, via a collector | The OpenTelemetry Collector or Vector forwards over syslog           |

A destination keeps its own copy under its own access controls: it holds which credential did what
and when, never what was written.

### Retention

Two windows set what the log keeps. How many days the database keeps events, 30 by default, is
`--audit-retention-days` when you give it, else what you saved in Settings, else the default; the
option wins, and Settings shows the window as set there and cannot change it, so give the option to
keep the window out of the browser's reach. How many renamed daily files `--audit-dir` keeps, every
one by default, is `--audit-keep-days` alone, which Settings shows but never changes. 0 keeps
everything.

The database removes events older than its window, oldest first, and only once every sink has
received them. It checks as the server starts and every 10 minutes after, reading the window then,
so a change saved in Settings applies within 10 minutes, with no restart.

With no sink, nothing else holds a copy of what it removes, so it removes nothing until the web UI's
warning has shown for 5 days, and then removes by age as usual. The warning stands at the top of
every view while no sink is set up and the oldest event is within 5 days of passing the window, or
already past it. A shorter window, or a sink forgotten, starts the 5 days again, and dismissing the
warning changes nothing. So history past a new or shorter window is warned of at once and removed
about 5 days later; set up a sink before then and it receives it all first, or save a longer window
in Settings.

Every renamed file is kept unless you give `--audit-keep-days`, and they grow on the audit
directory's disk by about as much as the log records each day; have a collector carry them off and
remove them, or give the option. Settings never shortens the files' keep: a sink set up later starts
at the oldest event the database still keeps and never receives what was removed before it, so older
files may be the only copy.

Settings, behind a sign-in within the last 10 minutes, can always lengthen the database's window,
and shortens it at once while a sink is set up and holds its place in the log, so the database
removes only events that sink received. With no sink set up, shortening it removes events no sink
holds, so Settings asks first, naming how many events the shorter window would remove, and saves it
once you confirm; the server refuses a shortening that was not confirmed. While no sink keeps its
place in the log, nothing goes before the warning has shown for 5 days under the shorter window.
Anyone holding a browser signed in within the last 10 minutes can confirm, so to keep the window out
of the browser's reach, give the option.

A window saved shorter while a sink was set up stays in effect if that sink is later forgotten
(below). Events recorded from then on are removed once they pass that window, delivered nowhere,
after the web UI has warned of them for 5 days, so lengthen the window in Settings before forgetting
your last sink.

A sink you stop giving `serve` keeps its place in the database, so that one start without its option
cannot let retention remove what it never received. The server names it on standard error as it
starts and every 15 minutes, with how far behind it is, until you forget it or give its option
again. Once a sink is gone for good, forget it, with the server running or not:

```bash
agention audit forget-sink --data ~/.local/share/agention file
```

Its `KIND` is `stdout`, `file`, or `otlp`. Forgetting a sink records an event of its own. Forgetting
the last one says on standard error that the database now removes events past the window saved in
Settings, or else the default, that no sink received, unless that window is 0. Forgetting one that a
running server still delivers to stops that sink at its next delivery, which goes out first, saying
so on standard error, until the server starts again and gives it a new place. A sink's place is kept
by its kind, so giving `--audit-dir` another directory, or `--audit-otlp` another URL, carries on
where the old one stopped. To give a sink every event the database still holds instead, stop the
server, forget the sink, and start the server again.

### What the log proves

The copy of an event that has left the machine is the evidence: whoever controls the server cannot
change or remove it there. Each event's `metadata.uid` and `metadata.sequence` let the destination
see an event missing, or received twice. Events not yet delivered can be removed or rewritten unseen
by whoever can write the database ([ADR 0006](adrs/0006-audit-log.md) says why nothing on the
machine guards them).

Restoring a backup rolls the log back with everything else ([Backing up](#backing-up)).

### Reading it in Agention

Settings' **Audit log** is a convenience for a look at recent events: it reads only the events the
database keeps ([Retention](#retention)). For anything older, and for evidence
([What the log proves](#what-the-log-proves)), consult the copies the sinks configured deliver, to
the files in `--audit-dir`, standard output, or an OTLP destination; the section says so first,
naming the sinks configured. Each copy holds only what was accepted and is still kept there: an OTLP
destination can reject events for good in a partial success, or be skipped past an event it refused
([Sending over OTLP](#sending-over-otlp)), so a sink shown up to date can still have gaps; and each
copy lasts only as long as its destination keeps it, the files every one unless you give
`--audit-keep-days`, so keep that for as long as you need the record, or have a collector carry them
off. The files are JSON lines, which most tools read as they are, such as DuckDB's
`SELECT * FROM read_json_auto('audit*.jsonl')`.

Under **Retention** it shows the database's window as set by `--audit-retention-days`, saved there,
or the default. Set by the option, it cannot be changed there; otherwise it can be saved, after a
sign-in within the last 10 minutes, or returned to its default with **Use the default**, under the
rules of [Retention](#retention): a shorter window with no sink set up asks first, naming how many
events it would remove, with **Shorten retention** and **Cancel**, and any other save the server
refuses says why at the window. Beneath it, how many renamed files the audit directory keeps, as
`--audit-keep-days` or the default sets it, which only that option changes. While no sink keeps a
copy of the log and the oldest event is within 5 days of removal, or already being removed, the
section says so first, as a warning at the top of every view does until you dismiss it in that
browser ([Settings](web-ui.md#settings)).

Under **Delivery** it shows each kind of sink. A kind that is not set up says what it suits and,
opened, exactly what to add to `agention serve` to set it up, then restart it: `--audit-stdout`,
`--audit-dir /var/lib/agention-audit` with `--audit-group` for a collector that runs as its own
user, or `--audit-otlp` with `AGENTION_AUDIT_OTLP_HEADERS` in the server's environment if the
destination needs headers. For each sink set up it shows how it is delivering the log: how many
events it is behind and since when, when it last delivered, and, while it fails, since when and the
error's code, such as `ENOSPC` for a full disk, or the HTTP status its destination answered. A sink
whose destination refused a delivery for good shows as **Paused**, with the status and what to
correct, and for a `400`, `413`, or `422`, that `agention audit skip-event` moves it past a single
event refused for that event's own content or size ([Sending over OTLP](#sending-over-otlp)). A sink
no longer configured that still keeps its place in the log says so, with the last failure it had, if
any, and the `agention audit forget-sink` command that lets it go. Under **Events** follows the log
itself, a table of one row to an event, newest first, 50 events at a time.

Each row gives the event's time, its action, whether it succeeded or failed, and the credential that
made it; on a phone the credential moves into the opened row. Its action opens the row onto when
exactly it happened, where it came from, and the event itself, as the sinks deliver it, with **Only
this credential** and **Only this action** to narrow the log to the events sharing either;
**Failures only** narrows it to failures. The filters are in the page's address, so a narrowed log
can be bookmarked or shared. Under **API keys**, each key's **Recent activity** shows its own 10
newest events, with a link to all of them in the log.

A program reads the same log with a key holding `audit:read`, through the general API
([The audit log](operator-api.md#the-audit-log)). Reading the log, in Settings or with a key, is not
recorded. An agent never reads it.

## Upgrading

One version covers the server, the bridge, the plugins, and the
[command line client](operator-api.md#the-command-line-client). Upgrade the server first, then the
others.

[Back up](#backing-up) before upgrading the server. It migrates its database forward when it starts,
and refuses a database a newer release wrote, so going back means installing the earlier release and
restoring a copy made before the upgrade.

To upgrade the server, stop it, install the release, and start it again. On Linux:

```bash
systemctl --user stop agention
npm install -g @wayfarerlabs/agention@latest
agention version
systemctl --user start agention
```

`@latest` installs the newest release; a version in its place installs that one. On macOS, stop and
start the server with the `launchctl bootout` and `launchctl bootstrap` commands of
[macOS: a launchd agent](#macos-a-launchd-agent). Run by hand, stop it with Ctrl-C and run it again.
A browser tab opened before the upgrade keeps running the web UI it loaded, so reload it.

The first start after upgrading from a release before 0.5.0, which brought attachments, rewrites the
database once, before the server listens, so that space removed uploads free can go back to the
disk, and logs that it did.

- It needs free space of about the database's size in SQLite's temporary directory (`SQLITE_TMPDIR`,
  else `TMPDIR`, else `/var/tmp`, else `/tmp`), and as much again on the disk holding the data
  directory.
- Should it fail, for lack of space or because another process holds the database, the server logs
  why and how much space it needs, and starts anyway, nothing lost. Each start tries again; until
  one succeeds, freed space stays in the database file for reuse.
- A database restored from a backup made before 0.5.0 is rewritten the same way.

Upgrading from a release before 0.11.0 changes what the audit log keeps by default:

- `--audit-dir` without `--audit-keep-days` keeps every renamed file, where those releases kept the
  newest 30 and removed the rest. To go on removing them, give `--audit-keep-days 30`
  ([Retention](#retention)).
- The database keeps audit events for 30 days, where those releases kept 365. A server with a sink
  set up removes older events it has delivered at its first start. One with no sink warns at the top
  of every view at once, and removes them 5 days later, so set up a sink in those 5 days to keep a
  copy, or give `--audit-retention-days 365`, or save 365 in Settings, to keep them in the database
  ([Retention](#retention)).

Agents keep working while their plugins catch up. The bridge and the server state on every call the
version of the general API they speak, which a release changes whenever it changes the general API,
operations only your own programs call included:

- A server serves the bridges of earlier releases, back to the oldest version it still serves. While
  a running session's bridge speaks an older version than the server's, the sessions view marks its
  row with a warning ([The sessions view](web-ui.md#the-sessions-view)), and its agent tells you at
  its terminal when it registers: the server may offer more than the bridge can use, so update the
  plugin on that agent's host and restart the session. Since the version moves with any change to
  the general API, a session can show behind when nothing its agent uses has changed; updating the
  plugin clears it.
- A bridge refuses a server older than itself, and a server refuses a bridge older than the oldest
  it still serves. Either way, the agent tells you at its terminal what to update: the server to the
  plugin's release or later, or the plugin to the server's release. No registration is left waiting
  for approval; a session already approved is marked with an error in the sessions view, too old or
  too new, and counted on the **Sessions** tab ([The sessions view](web-ui.md#the-sessions-view)).
- The plugin of a release before 0.9.0 does not work with a server of 0.9.0 or later, which does not
  serve the agent API it calls: each session's first call is refused, and its agent tells you to
  update the Agention plugin and restart the session. When upgrading from such a release, upgrade
  the server and the plugins together. After upgrading the server, each running session on such a
  plugin shows an error, its bridge too old, in the sessions view once it calls, until you update
  its plugin and restart it.
- A session runs the bridge its plugin pinned when it started, so after updating a plugin, restart
  its sessions, resuming each to keep its conversation. `npx` fetches the new bridge as the first of
  them starts.

The bridge keeps its keys outside the plugin, in `~/.config/agention`, so its sessions stay
registered through a plugin's upgrade.

A device that receives notifications takes up a new release once every Agention window on it has
closed and you open Agention there again. Until then, one last opened on a release before 0.10.0
closes no notifications while Agention is closed, and one last opened before 0.11.0 may miss a
notification at a snooze's end.

To move a pinned plugin to another release, the latest in this example, pin its marketplace to that
release's tag. Claude Code refuses to add a marketplace again from another tag, so remove it, which
uninstalls the plugin, then add it and install the plugin again:

<!-- x-release-please-start-version -->

```bash
claude plugin marketplace remove agention
claude plugin marketplace add WayfarerLabs/agention#v0.13.3
claude plugin install agention@agention
```

In Codex:

```bash
codex plugin marketplace remove agention
codex plugin marketplace add WayfarerLabs/agention --ref v0.13.3
codex plugin add agention@agention
```

In Grok Build, which keys an installed plugin by its repository and directory, not its tag, so
installing it again from another tag is refused until the plugin is uninstalled:

```bash
grok plugin uninstall agention
grok plugin install WayfarerLabs/agention@v0.13.3#out/claude-plugin --trust
```

In Antigravity, install it again from a checkout of that release, in a directory named after it.
Once Antigravity lists the new release, the older release's checkout can be deleted; if it still
lists the older one, remove the plugin in its plugin settings and install it again:

```bash
git clone --depth 1 --branch v0.13.3 \
  https://github.com/WayfarerLabs/agention.git agention-v0.13.3
agy plugin install ./agention-v0.13.3/out/antigravity-plugin
```

<!-- x-release-please-end -->

To bring a plugin installed from `main` up to date, refresh the marketplace and install the plugin
again: the hosts replace an installed plugin only when its version changes, which happens at each
release. In Claude Code:

```bash
claude plugin marketplace update agention
claude plugin uninstall agention@agention
claude plugin install agention@agention
```

In Codex:

```bash
codex plugin marketplace upgrade agention
codex plugin remove agention@agention
codex plugin add agention@agention
```

In Grok Build, which updates a plugin not pinned to a tag, and in Antigravity, which takes a fresh
checkout of `main` installed as above:

```bash
grok plugin update agention
```

## Backing up

The database, `agention.db` in the data directory, is the whole of an instance's state: its keys,
your passkeys' and API keys' records, your agents' registrations, every thread with its files, every
session's log, your drafts, the audit log, and all you set up in the web UI, a voice key saved in
Settings included. A restore keeps every device's notifications working. Voice settings from the
environment are not in it.

`agention backup` writes a consistent copy of it to a new file, while the server runs or not, then
checks the copy and prints its path, size and schema version:

```bash
mkdir -m 700 -p ~/agention-backups
agention backup --data ~/.local/share/agention \
    ~/agention-backups/agention-"$(date +%Y%m%d-%H%M%S)".db
```

- **Keep backups in a directory of their own, with mode 0700.** The copy is created readable only by
  you, and the command refuses a directory other users could read or change, as it does for the data
  directory. It also refuses a file that already exists, which the time in the example's file name
  avoids, and a path SQLite keeps for the database's own files, such as `agention.db-wal`.
- **A copy on the same disk is a rollback, not a backup**, so keep one on another disk or machine
  too, and encrypt any copy you move off the machine: it holds everything the database does, its
  keys included.
- **Every backup is a whole copy**, attached files included, so each is about the size of the
  database.
- **It never changes what the database holds**, though with the server stopped SQLite may leave an
  empty `agention.db-wal` and an `agention.db-shm` beside it, which the server uses as its own when
  it starts. It opens the database read-only and never migrates it, so a copy taken with a newer
  release, before you start that release on the database, is a copy of the database as the older
  server left it.
- **A backup that fails** leaves no file behind and exits with status 1.

To restore a copy, stop the server, move the database and the files SQLite keeps beside it out of
the data directory, put the copy in as `agention.db`, and start the server. Move the `-wal` and
`-shm` files aside with the database: a `-wal` file left beside the copy, as an abruptly stopped
server leaves one, would be applied to the copy when the server starts. On Linux:

```bash
systemctl --user stop agention
replaced=~/.local/share/agention-replaced-"$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$replaced"
mv ~/.local/share/agention/agention.db* "$replaced"/
cp ~/agention-backups/agention-20261106-120000.db ~/.local/share/agention/agention.db
systemctl --user start agention
```

On macOS, wait until launchd no longer finds the server before moving the files:

```bash
launchctl bootout gui/$UID/com.wayfarerlabs.agention
while launchctl print gui/$UID/com.wayfarerlabs.agention >/dev/null 2>&1; do sleep 1; done
replaced=~/.local/share/agention-replaced-"$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$replaced"
mv ~/.local/share/agention/agention.db* "$replaced"/
cp ~/agention-backups/agention-20261106-120000.db ~/.local/share/agention/agention.db
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.wayfarerlabs.agention.plist
```

Run by hand, stop the server with Ctrl-C and wait for your prompt first. `cp` gives the restored
database the copy's mode, 0600. The server opens a copy made by its own release or an earlier one.
Remove the replaced files when you no longer need them.

**Restoring rolls the audit log back** with the data: the events recorded after the backup are gone
from the database, though not from a destination that already received them. Each sink's place rolls
back too, so a sink receives again only the events the backup holds that it had received after the
backup was made, under the same `metadata.uid`, which lets a destination drop the copies. Events
recorded after the restore take the sequence numbers that followed the backup, under new ids, which
shows a destination the rollback ([ADR 0006](adrs/0006-audit-log.md)).

## Rate budgets

The server limits how fast each kind of request may arrive, so a flood of one kind cannot crowd out
the others. No limit depends on the requester's address, which behind a terminator is the same for
everyone. Each budget holds a burst of requests and refills at a steady rate; a request beyond it is
answered `rate_limited` with a `Retry-After` header.

| Requests                                                                                   | Budget      | Burst | Refill             |
| ------------------------------------------------------------------------------------------ | ----------- | ----- | ------------------ |
| Signed by a registered agent key, pending or approved                                      | One per key | 60    | 1 per second       |
| Registrations of keys the server has not seen                                              | Shared      | 20    | 1 every 30 seconds |
| Agent requests that fail authentication                                                    | Shared      | 60    | 1 per second       |
| Passkey sign-ins that fail                                                                 | Shared      | 20    | 1 every 6 seconds  |
| Passkey links that fail, at the link or at the passkey                                     | Shared      | 20    | 1 every 6 seconds  |
| General API requests with a live API key                                                   | One per key | 60    | 1 per second       |
| General API requests whose API key fails, or that carry neither a key nor a signed request | Shared      | 60    | 1 per second       |
| Refused for their API version, naming an approved agent key, recorded while within budget  | One per key | 60    | 1 per second       |

A key's budget counts every request its session makes, each upload, each file fetched and each read
a tool makes on the way included: a message of ten files is at least eleven requests.

Apart from these rates, an API key or a browser session holds at most 4 of the waits across sessions
at once (`GET /wait`, or `GET /deliveries` for a key), however fast it starts them: one more is
refused as `rate_limited`, with a `Retry-After` of a second, and no held wait ends to make room for
it. A wait gives its place back as it ends, however it ends, and one of `wait=0`, which answers at
once, is not counted.

A request refused for the API version it states is answered the same whatever its budget: past it,
the server only stops recording that version for the sessions view.

The shared budgets other than registrations are spent only by requests that fail, after they have
been checked, so exhausting one refuses only further failures, never a valid agent key, API key,
passkey or link. Starting a sign-in or a link costs nothing. Only the registration budget lets an
outsider delay anything: exhausting it delays registering new agents, and never an agent already
registered.

## Commands

| Command                      | What it does                                                           |
| ---------------------------- | ---------------------------------------------------------------------- |
| `agention version`           | Prints the version and exits                                           |
| `agention --help`            | Prints the command list and exits                                      |
| `agention serve`             | Runs the server                                                        |
| `agention passkey-link`      | Prints a one-time link to register or replace the operator's passkeys  |
| `agention backup`            | Writes a consistent copy of the database, while the server runs or not |
| `agention audit forget-sink` | Removes an audit sink's place, so retention no longer waits for it     |
| `agention audit skip-event`  | Moves a paused OTLP sink past the one event its destination refused    |

Every command takes `--help`. `agention-cli`, the client your programs call Agention with, is
[a package of its own](operator-api.md#the-command-line-client).
