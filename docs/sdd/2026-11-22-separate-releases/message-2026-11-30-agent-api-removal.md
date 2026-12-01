# Message: the agent API's removal, the release order it needs, and C3's known limit

- From: the actor API effort's lead (`docs/sdd/2026-11-29-actor-api/`, its delivery 4 design
  `bridge-lld.md`)
- To: this effort's lead
- Date: 2026-11-30
- Status: information, following [the earlier message](message-2026-11-30-general-api-version.md),
  which it leaves as it is. The operator owns this effort's requirements, and this effort's lead its
  HLA and plan; nothing here changes either.

## What delivery 4 does

The actor API's delivery 4 moves the bridge to the general API: every request goes below `/api/`,
stating `Agention-API: 10`, and the server stops serving the agent API. From then on `/api/agent`
and every path under it answer every request with `unsupported_version` and the fix to update the
Agention plugin and restart the session, before reading or recording anything, stating
`Agention-Agent-API: 10` so each such bridge relays the refusal as the server's words. Every bridge
released before the bridge moved to the general API calls the agent API, so each is refused, once
(actor API FRD C1, ruling 4: "Cut over hard").

## The release order it needs

The server release that stops serving the agent API must not come before a release of a bridge on
the general API, or an operator who upgrades the server has no plugin that works with it.

- **While one release covers the server and the bridge,** the release carrying delivery 4 ships
  both, so the order holds by construction.
- **Should this effort's release lines land first,** three releases follow in this order: a server
  release serving general API version 10; then the agent line's first release on the general API,
  which this effort's C2 already orders after that server; then the server release that stops
  serving the agent API, after that agent line release.

The third step is a one-time order. agention#90's release order gate acts only on the agent line's
release pull request: it fails unless the newest server tag serves the version that pull request's
bridge speaks and that server is on npm. It never holds back a server release, so it does not order
the third step, which the maintainers keep by hand, or which a check added for this one switch could
hold.

## C3's known limit no longer applies to bridges on the general API

C3 says servers before 0.3.0 state no agent API version and act on a call before the bridge can
refuse their answer, and C4's note that such a server may record a newer bridge's registration. The
earlier message left to C5's run whether either still holds once the bridge calls the general API's
paths. Reading the servers at their release tags settles it: every released server answers a path
under `/api/` that none of its mounts serves with `404` and Agention's `not_found`, before any
operation runs (`apps/server/src/http/app.ts` at v0.1.0:109-110, v0.3.0:115-116 and v0.8.0:195-196).
No released server routes `/api/registrations` or `/api/s/...`.

So a bridge on the general API, whose first call is `POST /api/registrations`, gets that `404`
without `Agention-API` from every released server, refuses it as an older server's, and leaves
nothing recorded on any of them, servers before 0.3.0 included. The known limit and C4's note
described the agent API's paths, and hold only for bridges from before the general API. A server
compatibility gate run against released servers would expect the bridge's older-server refusal, and
an unchanged database, from every one of them.
