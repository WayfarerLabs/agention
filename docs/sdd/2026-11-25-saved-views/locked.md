# Saved views: Locked

- Locked: 2026-11-28
- Shipped in: agention#184; released in 0.8.0

## What shipped

- A saved view: a name and one whole thread list (every filter, the order and its direction, and the
  grouping), stored as it was saved and read back strictly.
- **Saved views** in the list's head, naming the current view, with a sheet to open a view, replace
  one with the list on screen (asking first), save the list as a new view, and manage views; `g v`
  opens it. Settings' **Saved views** section renames and removes them.
- Opening a view navigates to its list's address, so Back, reloading, and copying the link behave as
  for any list. A renamed tag is rewritten in the views naming it; a removed group or tag keeps no
  threads rather than showing more.
- Operator operations on the web and operator mounts under `saved-views:read` and
  `saved-views:write`. No agent route or tool reads or writes a view, and no view is the default
  list.
- ADR 0007, which records the design's durable rationale.

The browser tests cover the plan's done-when flows, including a view opened in another browser; no
live run is on record. Notifications (agention#201) since built its rules on saved views: a view may
notify.

## Where it lives now

The permanent record is in `docs/adrs/0007-saved-views.md`, `docs/architecture.md`,
`docs/web-ui.md`, `docs/operator-guide.md`, `SECURITY.md`, `docs/review-checklist.md`,
`docs/live-testing.md`, `CONTRIBUTING.md`, `README.md`, and the API reference,
`docs/api/openapi.json`. Nothing here is needed to understand or work on the system.

## What follows

Nothing is planned. The FRD leaves out shared views, a default view, colors, icons, a manual order,
and counts on views.
