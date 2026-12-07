# Closing notifications elsewhere: Locked

- Locked: 2026-12-07
- Shipped in: agention#261 (this design) and agention#272 (the build), which settled the second part
  of agention#234; not yet in a release when locked

## What shipped

- A thread's notification closes on each of the operator's devices that can close it once the thread
  stops needing the operator: read or archived through the message that notified, from any device or
  with an API key; left kept by no notifying view by an agent's later message, such as an ask
  withdrawn; or Settled, which by Q3's ruling closes everywhere and never notifies.
- The server sends one close per notification as the store's clearing statements report it after
  commit, only to devices whose worker declared it can close (`can_close`, set when the web UI turns
  notifications on or refreshes them), shaped and padded like a notification and carrying no title
  or text. A newer notification of the thread cancels an older close, and a close never closes a
  newer notification than the one it covers.
- The service worker closes by tag at or below the close's sequence, without sound. Where it was the
  last notification showing, it leaves only what the browser shows by itself (Q1's ruling). It keeps
  the closes it handled for the push lifetime, so a notification arriving after its close shows
  nothing.
- After a thread's notification closes because the thread fell out of every notifying view, a later
  matching message notifies again (Q2's ruling).
- The follow-up close of C3's last clause was dropped before the build (ruling 5), since the
  worker's record of closes covers a close arriving first.
- An API key's reads and archives now close the operator's notifications, the crossing the operator
  accepted with the FRD, recorded in ADR 0016.

## Acceptance

On the operator's devices on staging, 2026-12-05 and 2026-12-06, with Android Chrome and Edge on
Windows both registered and able to close: reading a thread on either device closed the other's
notification within seconds, as did the agent settling it and the agent withdrawing the blocking ask
that notified, with no sound. The web UI reads a thread before it archives it, so on the devices an
archive closed through its read, and the store tests cover a close on an archive alone, as an API
key may make. Edge on Windows worked throughout. Two parts of the definition of done were not run on
the devices: a phone whose web UI has not loaded since the upgrade, which E1 keeps from being sent
closes and which the store and sender tests cover; and Chrome on Windows, which the notifications
effort accepted for delivery and which closes through the same worker as Edge. The operator accepted
the effort as done with those stand-ins on 2026-12-07 in Agention thread 421 of
`agention-claude/agention-claude` (FRD ruling 6).

## Where it lives now

The permanent record is in `docs/adrs/0016-closing-notifications-on-every-device.md`,
`docs/architecture.md` "Notifications" and "Closing notifications", `docs/web-ui.md`,
`docs/operator-guide.md`, `SECURITY.md`, review checks A18 and A21 in `docs/review-checklist.md`,
`docs/live-testing.md`, and `CONTRIBUTING.md`'s browser gate. Nothing here is needed to understand
or work on the system.

## What follows

Nothing is planned. The FRD leaves out closing a notification when a thread falls out of every
notifying view by anything but an agent's message (an agent's status, a session's presence, the
operator moving a session to another group or changing its tags, or changing the view that
notified), browsers without an allowance for pushes that leave nothing showing, and counts,
summaries, and badges.
