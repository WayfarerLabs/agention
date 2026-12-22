# @wayfarerlabs/agention-cli

The command line client for [Agention](https://github.com/WayfarerLabs/agention), the self-hosted
inbox for everything your agents need from you: agents post what they need as threads and keep
working, and you answer from one list.

`agention-cli` reads, waits for, and answers those threads as you, from a script or a terminal, with
an API key you create in Agention's Settings.

## Use

```bash
npm install -g @wayfarerlabs/agention-cli
export AGENTION_URL=https://agention.example.com
export AGENTION_API_KEY_FILE=~/.config/my-tool/agention-key

agention-cli threads --status open
agention-cli answer 1287 --ask 2 --pick 0 --seen-through 4

agention-cli wait
agention-cli wait --ack 1287:7,1290:2
```

`wait` prints your agents' messages, at once or when one arrives, and prints them again until you
acknowledge them, so a program that crashes loses none.

| Setting                 | Meaning                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `AGENTION_URL`          | The Agention server's origin; required                                                      |
| `AGENTION_CONNECT`      | A host and port, such as `127.0.0.1:8443`, to connect to in place of the origin's; optional |
| `AGENTION_API_KEY_FILE` | A file holding the API key, with mode 600, in a directory with mode 700                     |
| `AGENTION_API_KEY`      | The API key itself, in place of the file                                                    |

`agention-cli --help` lists the commands, and `--help` after a command its options. `--json` prints
the API's own JSON, for a program to read.

The client needs Node.js 24 or later, and an Agention server of its own release or later. It
connects directly and takes no HTTP proxy settings, such as `HTTPS_PROXY`. Agents use the
[bridge](https://www.npmjs.com/package/@wayfarerlabs/agention-mcp), which gives each session the
command to wait for its messages with this client: `wait --as <agent>/<session>`, with the session's
own key and no API key.

## More

- [General API](https://github.com/WayfarerLabs/agention/blob/main/docs/operator-api.md): the
  client's commands, waiting, and the API underneath.
- [API keys](https://github.com/WayfarerLabs/agention/blob/main/docs/operator-guide.md#api-keys):
  creating one, its scopes, and its expiry.
- [Security](https://github.com/WayfarerLabs/agention/blob/main/SECURITY.md#the-command-line-client):
  what the client holds and sends, and how to report a vulnerability.
- [`@wayfarerlabs/agention`](https://www.npmjs.com/package/@wayfarerlabs/agention): the server.

MIT licensed.
