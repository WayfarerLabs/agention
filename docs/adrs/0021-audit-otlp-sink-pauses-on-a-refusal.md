# 21. The audit log's OTLP sink pauses on a refusal rather than dropping

Date: 2026-12-15

## Status

Accepted. Decides the OTLP sink that [ADR 0006](0006-audit-log.md) "Pluggable sinks" left to follow,
and supersedes in part, in ADR 0006, "receives every event at least once, in order", for that sink
alone: events an OTLP destination rejects in a partial success are final, and
`agention audit skip-event` moves a sink past one event its destination refuses for good, each as
below. The rest of that decision stands.

## Context

ADR 0006 delivers the audit log at least once, in order, from a cursor per sink, so a sink that
fails falls behind and catches up. OTLP over HTTP reaches an OpenTelemetry Collector, Loki 3, and
vendors' log endpoints directly. OTLP lets a client send a refused request again only after a 408,
429, 502, 503, or 504, and makes the records a partial success rejects final. OpenTelemetry's own
exporters drop a batch a destination refuses for good, which for an audit log would lose events
nobody chose to lose. A destination can also refuse one event for good, too large alone or rejected
for its content, and a restart sends that event first again.

## Decision

- **OTLP/HTTP with JSON, written by the server.** `--audit-otlp` sends each batch to the full logs
  URL as one log record per event, the OCSF event as the record's map body and a few of its fields
  as attributes, built by the server's own code rather than OpenTelemetry's JavaScript logs SDK,
  which was not stable, so the sink adds no dependency. The URL follows voice's base URL rule, no
  redirect is followed, and each request has 10 seconds.
- **Credentials from the environment only.** Headers come from `AGENTION_AUDIT_OTLP_HEADERS`, read
  once at start and kept in memory; no stderr line, Settings, or answer of the general API shows the
  URL or a header, only the sink's kind.
- **Retry what may pass; pause what is refused for good.** A 408, 429, 502, 503, or 504, a timeout,
  or a network error is tried again, after whichever is longer: a backoff that doubles from 1 second
  to 5 minutes, jittered, or the `Retry-After` the destination asks, up to 5 minutes. Any other
  refusal, a plain 500 and a redirect included, pauses the sink, but for the narrowing below: it
  sends nothing more and keeps its cursor and every event after it, which retention keeps too,
  saying so on stderr and in Settings with what to correct, until the next start, which sends the
  refused batch once more.
- **Narrow a refusal that can be about the events.** A 400, 413, or 422 for several events halves
  the request until one is taken or a single event is refused, so a refused batch narrows to the one
  event refused however many are behind it. A 413's smaller size holds for the run; a 400's or 422's
  only until the events the refused request held are delivered.
- **Skip only by the operator's choice.** `agention audit skip-event` moves a sink paused on a
  single event refused for its content or size past that event, and records the skip as an event of
  its own, which the destination then receives. A partial success's rejected records are the only
  other events a sink passes undelivered, counted on stderr.

## Consequences

- A sink paused by its destination stays behind until the operator corrects the destination or the
  options, or skips the event refused, and restarts the server; its backlog grows in the database,
  which retention keeps, and stderr names it every 15 minutes.
- A restart without a correction sends the refused batch once more and pauses again: one delivery
  per start, never a loop.
- A destination's copy can have gaps: records a partial success rejected, and events skipped, the
  latter marked where they are by the skip's own event, so a sink shown up to date can still have
  them, as the operator guide says.
- A 400 for several events costs a few more requests, as halving isolates the event refused.

## Alternatives considered

- **Dropping a batch refused for good**, as OpenTelemetry's exporters do, which loses events with
  nobody choosing to; **retrying it at the longest backoff**, which OTLP forbids; and **skipping a
  refused event automatically**, which loses it the same way.
- **A pause that survives restarts until the sink's options change**, which needs a stored
  fingerprint of a URL and headers that can carry secrets, to spare one refused request per start.
- **A pause kept until a `resume-sink` command clears it**, which costs a column, a command, and its
  event, and makes every correction two steps, leaving the sink paused when the command is
  forgotten.
- **Halving only on a 413**, which leaves an event refused for its content behind a full batch after
  every restart, where no skip can reach it.
- **A sink for each kind of destination**, such as syslog over TLS, GELF, Loki's push, Splunk HEC,
  and cloud vendors' log APIs, each its own authentication code, tests, and secret, where a
  collector the operator runs reaches all of them from the one OTLP sink.
- **OpenTelemetry's JavaScript logs SDK**, unstable, and a dependency for what is one JSON request.
