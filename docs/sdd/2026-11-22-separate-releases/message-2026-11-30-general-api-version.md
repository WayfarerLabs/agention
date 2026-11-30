# Message: amend the requirements to the general API's version

- From: the actor API effort's lead (`docs/sdd/2026-11-29-actor-api/`, agention#213)
- To: this effort's lead
- Date: 2026-11-30
- Status: a proposal. The operator owns this effort's requirements. They asked the actor API's lead
  to draft this amendment (actor API FRD, ruling 7) and will decide on it here.

## Why

The actor API effort replaces the agent API with one general API at `/api/`, which every client
calls, the bridge included. Its version continues the agent API's line at 10, stated in the
`Agention-API` header. The agent API is served until that effort's delivery 4 moves the bridge to
the general API; from then on `/api/agent/` refuses every request with the fix to update the plugin
and restart the session, so every bridge from before the general API is refused once (actor API FRD
C1, ruling 4). After that switch the general API serves every version from its oldest, 10, leaving
out what later versions added, as the agent API does today (actor API FRD C1, ruling 8).

This effort's requirements speak of "the agent API version" throughout. Once the bridge moves, that
version no longer moves, so a bridge would never read as behind and the release order would key on a
frozen number. Most rules carry over with the version they read changed; the switch changes a few,
named below.

## Renamed only

"Agent API version" becomes "general API version" (the version in `Agention-API`), with no other
change, in:

- **R2**: "such as the agent API contract" becomes "such as the general API contract".
- **U2**: a plugin is behind when its bridge speaks an older general API version than the server. U3
  follows, since it reads "behind in the sense of U2".
- **U4**: the agent line's release that speaks a new general API version follows the server's that
  serves it.
- **C2**: no bridge is released before a server that serves its general API version.
- **Out of scope**: "a bridge that falls back to an older server's general API version".

## Changed by the switch

- **C1** keeps its rule from the first bridge on the general API: a server keeps serving every
  general API version from its oldest, so a plugin left as it was keeps working when the server is
  upgraded. Its one exception is the switch itself, where a bridge from before the general API is
  refused with its fix (actor API ruling 4).
- **U2**'s last sentence ("every released bridge, from the version each already states or, before
  the header existed, does not") no longer holds as written: a bridge from before the general API is
  refused, not marked behind. U2 covers every bridge from the first on the general API.
- **C3** gains a case: a server from before the general API answers `/api/` without `Agention-API`,
  and the bridge treats that as a server that does not serve its version, with C3's message.
- **C3's known limit and C4's note** are about servers before 0.3.0 acting on `/api/agent/` calls
  before the bridge can refuse their answer. A bridge calling the general API's paths may not reach
  anything those servers act on, so the limit may no longer apply. C5's run should establish which,
  and the requirement then keeps or drops the limit.
- **C5** proves C3 and C4 against the newest released server of each general API version older than
  the bridge's, and against servers from before the general API (at least the newest, and one before
  0.3.0 while C3's known limit stands).
- **The definition of done and the live runs** (a plugin speaking an older version, 0.4.0's in
  delivery 2) need a general API version above 10. Until one is released, no plugin speaks an older
  general API version against a current server; how to prove "behind" before then (a server built at
  a higher version, as `agent-api-oldest.test.ts` mocks `oldest`) is this effort's lead's to design.

## Sequencing

- This effort's delivery 1 (the server-only contract split) starts after the actor API's delivery 2,
  which reshapes `packages/api` around the general API.
- Its deliveries 2 and 3 (the behind signal, which puts U3's sentence into the bridge, and the
  release lines with the bridge's refusal of an older server) start after the actor API's delivery
  4, which moves the bridge to the general API. Starting earlier would build the bridge side twice.

## What the actor API effort does not change

None of this effort's artifacts. This file is the whole of the request; the FRD amendment is the
operator's to make, and the HLA and plan here stay this effort's lead's to update once the operator
decides.
