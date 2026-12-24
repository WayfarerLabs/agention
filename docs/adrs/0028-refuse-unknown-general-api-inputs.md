# 28. Refuse unknown general API inputs in every version

Date: 2026-12-24

## Status

Accepted. Makes an exception to "A released version never changes" in
[ADR 0013](0013-general-api-versions-change-only-between-releases.md) for this refusal alone: the
operator ruled on 2026-12-24 that every served version of the general API, versions 10 through 14
included, refuses unknown query parameters, unknown JSON request body fields at any depth, and
non-empty bodies on operations that take none, rather than bumping to version 15 and leaving
released versions silently dropping them. The rest of ADR 0013 stands.

## Context

The server's HTTP input helpers parsed query strings and JSON bodies through plain Zod object
schemas, which silently strip unrecognized keys, and operations declaring no query schema or no body
did not inspect the query string or body at all. A misspelled filter or field name, such as
`GET /api/threads?q=deploy` or `POST /api/threads/actions/matching` with
`{ "filters": { "q": "deploy" } }`, silently dropped the filter and read or acted on every thread
that matched the remaining fields.

The agent bridge already walked its tool schemas with `unknownField` to refuse unknown fields before
leaving the bridge, while the server's HTTP API did not. Under ADR 0013, refusing previously ignored
inputs after version 14 shipped would ordinarily bump the general API to version 15 and keep
versions 10 through 14 silently dropping them.

## Decision

- **Refuse unknown inputs on the general API and its shared web operations.** Every operation
  mounted under `/api/` (including `POST /api/registrations`) and the shared operations mounted
  under `/api/web/` refuse:
  - any unknown query parameter, including any query parameter on an operation that takes none and
    unnamed parameters such as `?=1`;
  - any unknown JSON request body field at any depth, including inside nested objects, arrays,
    preprocessed drafts, and discriminated union branches;
  - any non-empty request body on an operation declaring no body.

  Each refusal answers `invalid_input`, status 400, naming the unknown parameter or dotted field
  path in `error.field` when one exists.

- **In every served version.** Requests stating versions 10 through 14 are checked alike without
  bumping `generalApi.version` to 15: the operator chose this over keeping silent dropping in
  released versions, an exception to ADR 0013 for this refusal alone.
- **Browser-owned web-only payloads stay lenient.** The web mount's own browser ceremony routes
  carrying `PublicKeyCredential.toJSON()` (passkey sign-in, passkey link finish, and adding a
  passkey) and `PushSubscription.toJSON()` (turning notifications on and refreshing a device) keep
  ignoring extra browser-supplied members such as `clientExtensionResults` or `expirationTime`.
- **Shared schema walker.** `unknownField` lives in `packages/api` and is shared by the server's
  HTTP parsers and the bridge's MCP tools. For preprocessed schemas such as `threadDraft`, the
  walker inspects the preprocessed shape so legacy browser draft migration still succeeds while
  unknown fields are refused.
- **Auth and version checks stay first.** Version negotiation, authentication, authorization policy,
  and scope checks continue to run before input checks.

## Consequences

- Misspelled filters, parameters, and fields fail loudly as `invalid_input` across every served
  version instead of silently broadening a query or bulk action.
- The server keeps one input-checking path across `operations.ts` and `registration.ts`, with no
  version-gated non-strict mode to maintain.
- Any existing client speaking versions 10 through 14 that sent an undocumented query parameter,
  JSON body field, or body on an operation declaring none now receives `invalid_input` (400). Every
  released agent bridge is verified against the strict server by the agent compatibility gate.

## Alternatives considered

- **Gating strict refusal on general API version 15**, keeping versions 10 through 14 ignoring
  unknown inputs as ADR 0013's rule asks. Preserves released versions' lenient behavior for
  hypothetical clients sending undocumented keys, at the cost of leaving every v10 through v14
  client exposed to silent filter drops and maintaining two input-parsing modes while those versions
  are served.
- **Refusing unknown query parameters only.** Leaves bulk actions such as
  `POST /api/threads/actions/matching` vulnerable to silent filter typos inside nested JSON bodies.
- **Marking every Zod schema `.strict()` directly.** Couples shared schema definitions to HTTP
  strictness, breaking browser-owned WebAuthn and PushSubscription payloads and complicating
  preprocessed schemas; keeping `unknownField` at the HTTP and MCP boundaries lets shared schemas
  stay composable while boundaries enforce strictness.
