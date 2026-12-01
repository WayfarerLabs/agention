# Session problem notifications: Functional Requirements

- Status: Draft, proposed to the operator for acceptance; nothing here binds until they accept it.
- Date: 2026-12-01
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs,
  which follow acceptance, and records operator rulings here verbatim or as close transcription.
- Origin: the operator's direction at the terminal of session `wf-agention-dev/wf-agention-repo`
  (2026-12-01), on session problems: "we should make sure these turn into notifications if they
  match a notification filter", then, offered a choice between saved views matching sessions and a
  switch of its own: "Yeah, I like (A). Basically the filter is bigger than just the threads tab.
  It's just that some things only apply to threads. Although that said, with aggregated status, most
  filter stuff probably doesn't apply to sessions. But I'm not sure how far we want to take this.
  Let's do one PR to get the new visual language in place and then a second PR with the proposal on
  notifications." This document is that proposal.
- Baseline: notifications as shipped (`docs/sdd/2026-11-23-notifications/`: a saved view that
  notifies, set off by an agent's message), and session problems (each a kind and a severity, an
  error or a warning, shown in the sessions view and counted on the Sessions tab while an error).

## Why this exists

A session with an error cannot work: today the only errors are a bridge the server refuses, too old
or too new for it, and every call that session makes fails. Its agent says so at its own terminal,
but an agent left running unattended has nobody there, and the session sits stopped until the
operator happens to open the sessions view. That is the same cost as an unanswered blocking ask,
which already reaches the operator's phone.

The operator should be told when a session they care about starts failing, through the notifications
they already set up, and should not be told about warnings, which only limit a session.

## Who this is for

- **The operator**, the one human, on a phone first.
- **Agents** change nothing: a refused bridge is what sets the error off, and no agent route, tool
  or answer changes.

## The question this answers

Notifications today are saved views of the thread list that notify when an agent's message leaves a
thread they keep. A session's problem is not a message and belongs to no thread, so "matches a
notification filter" needs a rule. Of a saved view's filters, four describe a session as well as a
thread: agent, session, group and tag. The rest describe only threads: status, priority, impact,
overdue, effort, Settled, draft, the agent's reading, topic, pull request, branch and search. Unread
and including archived threads change nothing for notifying, as they already do not (notifications
R1).

Matching only by the four leaves a gap the operator would trip over: the one starting view, Blocking
asks, has impact on, so it would never notify of a session's error, and a view with only session
filters on, the only kind that would, also notifies of every agent message in those sessions. So
this proposal adds a filter of its own for session problems, which the thread list takes too.

## Functional requirements

**S1. A session's new error notifies.** When a session comes to have an error it did not have, it
notifies through every notifying saved view that matches it (S2), once for that error, until the
error goes. A warning never notifies, as a warning never counts on the Sessions tab. An error that
goes and comes back notifies again.

**S2. Which views match a session.** A view matches a session's error when its **Session problems**
filter (S3) keeps errors and every other filter it has on describes sessions and holds for that
session: its agent, the session itself, its group, its tags. A view with any filter on that
describes only threads never matches a session; unread and including archived threads are ignored,
as notifications R1 ignores them. A view naming something that no longer exists matches as its list
does (saved views R9).

**S3. A Session problems filter.** The thread list gains **Session problems**, which keeps the
threads whose session has a problem: **Errors**, those whose session has an error, or **Any**, those
whose session has any problem. Like every filter it can be saved in a view. A view that notifies
keeps notifying of agent messages as today, now also within those threads.

**S4. A starting view, stored once.** Agention adds one saved view that notifies, **Session
errors**, with Session problems at Errors and no other filter on, its name numbered if a view
already has it, added under the same terms as Blocking asks (notifications R3): not when the
operator already keeps the most views there can be, and never again once added.

**S5. What it shows and opens.** A session's notification names the agent and session and the
problem, such as "builder/main: Bridge too old for the server", never anything an agent wrote, and
opening it opens that session in the sessions view, signed in as usual.

**S6. Volume.** One notification per session per error until the error goes, across all views; a
later one for the same session replaces the earlier where the device supports replacing.

## Out of scope

- Warnings notifying, now or as an option.
- Problems other than the bridge's: each future kind notifies by its severity, with no further
  requirement.
- Registrations waiting for approval, which notifications left out and this does too.
- Notifying agents, or anyone other than the operator.

## What this changes in notifications' requirements

Notifications R2 says an agent's message is what notifies; S1 adds a session's new error. Its out of
scope note that "rules are thread filters" gives way to S2 and S3. Everything else there, delivery,
devices, security and content rules, applies unchanged. ADR 0001's "No server action on deadlines"
stays: an error comes from a call the server refused, never from time passing.

## Definition of done

- Every requirement above is implemented, tested at its boundary, and documented in permanent docs.
- The operator receives on their phone a notification for a session whose bridge the server refuses,
  and opens the session from it.
- The repository passes its documented checks in CI, and the effort ships in a release.
