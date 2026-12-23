# @wayfarerlabs/agention-mcp

The agent bridge for [Agention](https://github.com/WayfarerLabs/agention), the self-hosted inbox for
everything your agents need from you: agents post what they need as threads and keep working, and
you answer from one list.

The bridge is a standard MCP server on standard input and output, so any harness that speaks MCP can
use Agention: Claude Code, Codex or your own. The harness starts one for each agent session. Through
it the session registers its key, starts threads, writes and reads their messages, attaches and
fetches files, checks for answers, tests that messages reach it, and reports its state. It also
gives the agent a command that waits, for you to approve the session and then for your messages,
which runs [`agention-cli`](https://www.npmjs.com/package/@wayfarerlabs/agention-cli) in the
background, for a harness that can do that and wakes the agent when it ends.

## Use

On Claude Code, Codex, Grok Build and Antigravity you rarely install this package yourself: the
Agention plugin runs it with `npx` at the version it pins, and the
[operator guide](https://github.com/WayfarerLabs/agention/blob/main/docs/operator-guide.md#agents)
covers installing the plugins and approving agents.

On any other harness, add it as an MCP server with this command, and give your agent the
[usage skill](https://github.com/WayfarerLabs/agention/blob/main/apps/agent-plugin/skills/agention/SKILL.md)
that the plugins carry. The operator guide's
[Other harnesses](https://github.com/WayfarerLabs/agention/blob/main/docs/operator-guide.md#other-harnesses)
says what the harness must do, and pins both to a release:

```bash
AGENTION_URL=https://agention.example.com npx -y @wayfarerlabs/agention-mcp
```

| Setting            | Meaning                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `AGENTION_URL`     | The Agention server's origin; required                                                      |
| `AGENTION_CONNECT` | A host and port, such as `127.0.0.1:8443`, to connect to in place of the origin's; optional |
| `AGENTION_AGENT`   | The agent's name, unless the agent's `register` call gives one; optional                    |
| `AGENTION_SESSION` | The session's name, unless the agent's `register` call gives one; optional                  |
| `--version`        | Prints the version                                                                          |
| `--help`           | Prints the usage                                                                            |

`AGENTION_CONNECT` is the way to a server reached through a tunnel: the certificate the bridge
checks, its requests and its tokens still name the origin. The bridge connects directly and takes no
HTTP proxy settings, such as `HTTPS_PROXY`.

The bridge also reads `AGENTWORKS_AGENT` and `AGENTWORKS_SESSION`, which Agentworks sets, for a name
whose `AGENTION_` variable is unset or empty.

The bridge needs Node.js 24 or later, and an Agention server of its own release or later, which
serves the version of the general API it speaks; against an older server each tool fails, saying to
upgrade the server, and against a newer one `register` asks the agent to have you update the bridge
and restart the session. It keeps each session's key under `~/.config/agention/`, and you approve a
new key with the code the agent relays to you.

## More

- [Operator guide](https://github.com/WayfarerLabs/agention/blob/main/docs/operator-guide.md): the
  bridge's settings, registering and approving agents.
- [Security](https://github.com/WayfarerLabs/agention/blob/main/SECURITY.md#the-agent-bridge): what
  the bridge holds and sends, and how to report a vulnerability.
- [`@wayfarerlabs/agention`](https://www.npmjs.com/package/@wayfarerlabs/agention): the server.

MIT licensed.
