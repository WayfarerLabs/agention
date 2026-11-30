# Message: amend the requirements to the general API's version

- From: the actor API effort's lead (`docs/sdd/2026-11-29-actor-api/`, agention#213)
- To: this effort's lead
- Date: 2026-11-30
- Status: a proposal. The operator owns this effort's requirements. They asked the actor API's lead
  to draft this amendment and will accept it here (actor API FRD, ruling 7).

## Why

The actor API effort replaces the agent API with one general API at `/api/`, which every client
calls, the bridge included. Its version continues the agent API's line at 10, stated in the
`Agention-API` header, and later versions keep serving older ones as the agent API does today (actor
API FRD C1 and ruling 8). The agent API itself is served until that effort's new bridge ships; after
that, `/api/agent/` refuses every request with the fix to update the plugin.

This effort's requirements speak of "the agent API version" throughout. Once the general API ships,
that version no longer moves, so a bridge would never read as behind and the release order would key
on a frozen number. The rules themselves still hold; only the version they read changes.

## Proposed amendment

Replace "agent API version" with "general API version" (the version in `Agention-API`) in each of
these, with no other change to their rules:

- **R2**: "such as the agent API contract" becomes "such as the general API contract".
- **U2**: a plugin is behind when its bridge speaks an older general API version than the server.
- **U4**: the agent line's release that speaks a new general API version follows the server's that
  serves it.
- **C1**: a server keeps serving every general API version from its oldest.
- **C2**: no bridge is released before a server that serves its general API version.
- **C3**: a bridge meeting a server that does not serve its general API version fails clearly. A
  server from before the general API answers `/api/` without `Agention-API`, which the bridge treats
  as a server that does not serve its version.
- **C5**: proved against the newest released server of each general API version older than the
  bridge's, and against the newest server from before the general API.
- **Definition of done**: "speaks an older agent API version" becomes "speaks an older general API
  version".

C3's known limit for servers before 0.3.0 and C4's note on them stay as they are: those servers are
older still, and the new bridge refuses them the same way.

## Sequencing

This effort's first delivery starts after the actor API effort's delivery 2, which ships the general
API and its version. Delivery 2 here (the plugin-is-behind signal) then records and compares the
general API version from the start, and nothing is built twice.

## What the actor API effort does not change

None of this effort's artifacts. This file is the whole of the request; the HLA and plan here stay
this effort's lead's to update once the operator accepts.
