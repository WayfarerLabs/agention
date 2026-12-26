# 30. Trust a client's address only from proxies the operator names

Date: 2026-12-26

## Status

Accepted. Supersedes in part "No forwarded or network-identity headers are trusted" in
[ADR 0001](0001-agention-v1-architecture.md), for the address the audit log records alone, and
decides what [ADR 0006](0006-audit-log.md) left for "a decision of its own". That no authentication
decision or rate limit depends on source address stands.

## Context

Agention usually runs behind a proxy that terminates TLS: `tailscale serve`, a reverse proxy, or a
platform's router. The connection's peer is then the proxy, so every event in the audit log carries
the same address, and a stranger's failed sign-in cannot be told from the operator's own.

Proxies pass the client's address in a header, `X-Forwarded-For` or the standard `Forwarded`. Any
client can send either, so a server that reads one without knowing who added it records whatever the
client chose.

## Decision

- **Off unless the operator names a proxy.** `agention serve --trusted-proxy ADDR`, once for each,
  takes an IP address or a range, never a name. With none, the peer's address is recorded and no
  header is read.
- **Only a named proxy is believed.** When the peer is one, the server follows `X-Forwarded-For`
  from its end back to the first address that is not a named proxy's, and records that. What stands
  before it is the client's claim. Where an entry is missing or no address, it records the last
  proxy it reached.
- **`X-Forwarded-For` alone.** A proxy commonly writes one of the two headers and passes the other
  on as the client sent it. Reading both would let the client choose.
- **For the audit log alone.** Nothing that decides anything reads the address: no authentication,
  rate budget, or check of the `Host`.

## Consequences

- The record is as good as the proxy: one that passes on the client's own `X-Forwarded-For` without
  adding to it lets clients choose the address recorded.
- Naming an address trusts everything that connects from it. With the loopback named, any program on
  the server's machine can choose the address recorded for its own requests.
- Events recorded before the option was given keep the proxy's address.

## Alternatives considered

- **Trusting the loopback by default**, which suits `tailscale serve`: a proxy that adds nothing to
  the header would then have clients choose the address, with nobody having said to trust it.
- **A count of proxies to trust** rather than their addresses: simpler to give, but it trusts any
  peer, so a client that reaches the server directly chooses its address.
- **`tailscale serve`'s identity headers**, which name the person: they serve one proxy, and what
  they would add is identity, which Agention takes from credentials alone.
