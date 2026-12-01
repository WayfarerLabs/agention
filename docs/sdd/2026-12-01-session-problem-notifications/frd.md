# Session problem notifications: Functional Requirements

- Status: Draft, proposed to the operator for acceptance with the choices under
  [Choices for the operator](#choices-for-the-operator); nothing here binds until they accept it.
- Date: 2026-12-01
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs,
  which follow acceptance, and records operator rulings here verbatim.
- Origin: the operator's direction at the terminal of session `wf-agention-dev/wf-agention-repo`
  (2026-12-01), on session problems: "we should make sure these turn into notifications if they
  match a notification filter", then, offered a choice between saved views matching sessions and a
  switch of its own: "Yeah, I like (A). Basically the filter is bigger than just the threads tab.
  It's just that some things only apply to threads. Although that said, with aggregated status, most
  filter stuff probably doesn't apply to sessions. But I'm not sure how far we want to take this.
  Let's do one PR to get the new visual language in place and then a second PR with the proposal on
  notifications." This document is that proposal.
- Builds on: notifications as shipped (`docs/sdd/2026-11-23-notifications/`: a saved view that
  notifies, set off by an agent's message) and session problems (agention#254, not yet merged: each
  problem a kind and a severity, an error or a warning, marked in the sessions view, and the
  sessions with an error counted on the Sessions tab).

## Why this exists

A session with an error cannot work: today the only errors are a bridge the server refuses, too old
or too new for it, so every call that session makes fails. Its agent says so at its own terminal,
but an agent left running unattended has nobody there, and the session sits stopped until the
operator happens to open the sessions view. That costs what an unanswered blocking ask costs, which
already reaches the operator's phone.

The operator should be told when a session they care about starts failing, through the notifying
views they already keep, and should not be told about warnings, which only limit a session.

## Who this is for

- **The operator**, the one human, on a phone first.
- **Agents** change nothing: no agent route, tool or answer changes.

## Functional requirements

**S1. A refused call notifies of its session's error.** When the server refuses a call from a
session's bridge and records the error on the session (ADR 0012), the session notifies through every
notifying saved view that matches it (S2), unless it has already notified of an error since that
error last went. The error goes once the session calls with a bridge the server serves. A warning
never notifies, as a warning never counts on the Sessions tab.

An error that a server upgrade alone causes, before the session calls, notifies on the session's
first refused call after it, so the agent's call is still what sets a notification off, as
notifications R2 has it, and an upgrade never sends a burst of notifications by itself (choice 2).

**S2. Which views match a session.** A view matches a session when its agent, session, group, tag
and topic filters each keep that session or are off, topic keeping the sessions its topics belong
to. Its other filters describe only threads, and do not apply to a session (choice 1). A view naming
something that no longer exists matches as its list does (saved views R9).

**S3. What it shows and opens.** A session's notification names the agent and session and the
problem, such as "builder/main: bridge too old for the server", never anything an agent wrote, and
opening it opens that session in the sessions view, signed in as usual.

**S4. Volume.** A session notifies at most once while it has an error, whichever views match it and
whichever error it is, as a thread notifies at most once until read (notifications N1); a later one
for the same session replaces the earlier where the device supports replacing.

## Choices for the operator

**Choice 1: which filters decide whether a view matches a session.**

- **Session filters decide, the rest do not apply (recommended).** S2 as written: a notifying view
  notifies of an error in any session its agent, session, group, tag and topic filters keep.
  Blocking asks, the starting view, then notifies of every session error, which fits why this
  exists. Nothing new joins the thread list. The cost: a view notifies of errors in every session it
  does not narrow away, even when its other filters would keep none of that session's threads;
  notifying views start notifying of session errors once this ships, with nothing done to them; and
  session notifications cannot be turned off alone, short of narrowing every notifying view.
- **Thread filters disqualify, with a new filter to opt in.** A view matches a session only when no
  thread-only filter is on and a new thread-list filter, Session problems at Errors, is on; Agention
  adds a second starting view, Session errors, holding that filter alone. Existing views never start
  notifying of sessions. The cost: a new filter in the thread list, its counts and chips, a field in
  the general API's thread list and saved views, with a version bump, and a second starting view;
  and Blocking asks never notifies of a session error.

**Choice 2: what sets the notification off.**

- **The session's refused call (recommended).** S1 as written: cheap, since the server already
  records each refused call once per episode, and an upgrade notifies session by session as each
  calls. The cost: the sessions view shows an upgrade's error before it notifies, and a session
  whose agent is not calling does not notify until it calls.
- **A check when the server starts, too.** Every live session an upgrade left in error notifies at
  once, before it calls: sooner, at the cost of a new kind of server action and a burst of
  notifications set off by the operator's own upgrade.

## Out of scope

- Warnings notifying.
- Problems of kinds other than the bridge's: a later kind says in its own requirements whether it
  notifies, and none that changes with time alone ever does.
- Registrations waiting for approval, which notifications left out and this does too.
- Notifying agents, or anyone other than the operator.

## What this changes in notifications' requirements and decisions

- **R1 and R2:** a notifying view also notifies of its matching sessions' errors (S1, S2), set off
  by the session's refused call. Its out of scope note that "rules are thread filters" gives way.
- **D4 and D5:** a session's notification opens the session and names the problem (S3), not a thread
  and its title.
- **N1:** a session notifies once while it has an error (S4), beside a thread's once until read.
- **ADR 0008:** its decisions that only an agent's message notifies, that a push opens its thread,
  and that a notification shows a thread's title are amended by this effort's HLA, and the review
  checklist's push check (A21) changes with them. A view now notifies of a session its list may show
  no thread of.
- **ADR 0012:** a refused call is no longer only checked and recorded: the session's error it
  records may notify (S1), which the HLA's decision record amends, and the review checklist's
  refused-call check (A19) changes with it. The refusal itself stays as it is. ADR 0012 accepts that
  whoever knows a key's public half can spend its budget for refused calls and keep a refusal
  unrecorded; that now also keeps its notification from being sent.
- **ADR 0001:** "No server action on deadlines" stays: an error notifies on a refused call, never as
  time passes.

Delivery, devices, security and the rule that a notification never shows what an agent wrote apply
unchanged.

## Definition of done

- Every requirement above is implemented, tested at its boundary, and documented in permanent docs:
  ADR 0008's amendment, the review checklist, SECURITY's notifications section, the operator guide
  and the web UI guide.
- The operator receives on their phone a notification for a session whose bridge the server refuses,
  and opens the session from it.
- The repository passes its documented checks in CI, and the effort ships in a release.
