# Closing notifications elsewhere: Functional Requirements

- Status: Accepted by the operator 2026-12-03, with Q1, Q2, and Q3 ruled (rulings 1 to 4), and C3
  amended by ruling 5.
- Date: 2026-12-02
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: agention#234, from the operator's question at the lead session's terminal (2026-12-01):
  "are we set up to clear push notifications if things get settled (or fall out of the filter
  maybe?)". Its first part, agention#243, closes a device's notifications while the web UI is open
  on that device. This effort is its second part. Research: [prior art](prior-art-research.md).

## Why this exists

The operator gets Agention's notifications on several devices: a phone, and browsers on Windows.
When they read a thread on the desktop, archive it, or its agent settles it, the phone keeps that
thread's notification until they tap or dismiss it there. A notification that no longer needs them
is noise, and a pile of them hides the one that does.

Today a notification closes only on the device whose web UI is open (agention#243), and only for a
thread read, archived, or Settled. A thread that stops matching the view that notified it, such as a
blocking ask its agent withdrew, keeps its notification everywhere until read.

## Who this is for

The operator, with the web UI installed or open in browsers on more than one device. Agents see no
change in what they can call.

## Functional requirements

### Closing

- **C1.** When a thread that notified stops needing the operator, its notification closes on each of
  the operator's devices that can close it, within seconds while the device is online and awake, and
  when it next comes online otherwise.
- **C2.** A thread stops needing the operator when the operator reads it or archives it through the
  message that notified, from any device or with an API key; when an agent's later message leaves it
  kept by no view that notifies, such as an ask withdrawn; and, by Q3's ruling, when it is Settled.
- **C3.** A close is sent once for each notification, as it stops needing the operator, and only to
  devices that can close it (ruling 5).
- **C4.** A close never closes a notification of the same thread that is newer than the one it
  closes.

### What the operator sees

- **S1.** Where another Agention notification is still showing on the device, the thread's simply
  goes away.
- **S2.** Where it was the last one showing, browsers require a push to leave something on screen,
  and the device leaves only what the browser shows by itself (Q1's ruling).
- **S3.** Closing never makes a sound or vibrates.

### Compatibility, privacy, and engineering

- **E1.** A device whose service worker predates this effort is never sent a close, since it would
  show one as a generic, audible notification. A device can close once its web UI has loaded the
  worker that does, from the moment it is turned on or next refreshed.
- **E2.** A close never carries a thread's title or any message's text, and the push service learns
  nothing in clear that it does not learn from a notification today.
- **E3.** No route is added for agents or API keys. An API key that reads or archives a thread,
  which it may today, now also closes that thread's notifications on the operator's devices: a
  crossing the operator accepts with this FRD, recorded in a new ADR beside ADR 0008.
- **E4.** The existing guarantees hold: a thread notifies at most once while it needs the operator,
  the server sends only to the known push services, and a failed send never fails a write.

## Out of scope

- Closing a notification when a thread falls out of every notifying view by anything but an agent's
  message: an agent's status update, a session's presence or stranded state, the operator moving a
  session to another group or changing its tags, or changing, removing, or turning off the view that
  notified.
- Browsers without an allowance for pushes that leave nothing showing (Safari); Apple devices are
  not among the operator's.
- Counting or summarizing notifications, and badges.

## Definition of done

The operator reads a thread on the desktop, and its notification on their Android phone closes
within seconds; the same for archiving, an agent withdrawing the blocking ask that notified, and
settling. A phone whose web UI has not loaded since the upgrade shows nothing new. Checked on the
operator's Android phone and Chrome on Windows, with Edge on Windows recorded as its known gap if
its push channel still fails.

## Questions ruled

- **Q1. The last notification on a device.** When the closed notification is the last one showing,
  the device must show something unless an Agention tab is visible there. The choices:
  - **Close it (recommended).** Chrome and Edge allow a few such pushes a day, more for a site used
    heavily, and past that show their own quiet "This site has been updated in the background",
    which the operator swipes away. Firefox allows 16, refilled by visiting, and turns the device's
    notifications off past them; the operator uses no Firefox device. A notification the operator
    already swiped away costs the same, since the server cannot know it is gone, and so does a close
    reaching a device that never received the notification (its send failed, or it was turned on
    later).
  - **Replace it with a quiet one.** A silent "No longer needs you" from Agention each time, which
    never spends the allowance but always stays until swiped. Asked in Agention thread 421.
  - Ruled: close it (ruling 1).
- **Q2. Notifying again after falling out.** When an agent's message leaves a notified thread kept
  by no notifying view, its notification closes. If a later message makes it match again, such as
  the agent posting a new blocking ask, should it notify again (recommended), or stay quiet until
  the operator reads it? Notifying again means an agent that posts and withdraws asks repeatedly
  alerts each time; staying quiet means the new ask arrives silently, and needs a second mark, that
  the thread fell out, cleared only by a read or archive. ADR 0008 says a thread notifies once until
  read or archived, so notifying again is recorded in the new ADR. Ruled: notify again (ruling 3).
- **Q3. Settling.** The settled threads FRD (S12) has an agent's settling message notify through a
  view without the Settled filter, while the operator's ruling 14 on notifications closes a Settled
  thread's notification on the device where the web UI is open. Should a settling message close the
  thread's notifications everywhere and never notify (recommended, amending S12 to match ruling 14),
  or follow the views, closing only where every notifying view hides Settled threads? Ruled: close
  everywhere and never notify, amending S12 (ruling 4).

## Operator rulings, 2026-12-02 onward

Answers in Agention (thread 421 of `agention-claude/agention-claude`, 2026-12-03), transcribed:

1. Q1: "Close it, accept the fallback (Recommended)" to "If #234 part 2 goes ahead: when the closed
   notification is the last one on a device, close it and accept Chrome's occasional generic quiet
   message, or always replace it with a quiet one?"
2. Acceptance: "Accept" to "Accept the design for closing notifications on your other devices
   (#261), including API keys' reads and archives closing your notifications?"
3. Q2: "Notify again (Recommended)" to "after a thread's notification closes because it fell out of
   your notifying views, should a later matching message notify again?"
4. Q3: "Close everywhere, never notify (Recommended)" to "what should an agent's settling message do
   to notifications?" This amends the settled threads FRD's S12, which had an agent's settling
   message notify through a view without the Settled filter.
5. Follow-up close (2026-12-05): "Drop it (Recommended)" to "Drop the follow-up close (C3's last
   clause) from #272?", asked because the device's record of closes already handles a close arriving
   before its notification. C3 had ended "a device that accepts the notification only after that is
   sent its close again".
6. Closeout (2026-12-07): "Accept with stand-ins" to "Accept closing notifications elsewhere as
   done, with Edge standing in for Chrome on Windows and tests for the not-yet-loaded phone?"
