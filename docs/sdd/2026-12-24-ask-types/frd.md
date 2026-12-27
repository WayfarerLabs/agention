# Ask types: Functional Requirements

- Status: Accepted by the operator on 2026-12-24 (ruling 2).
- Date: 2026-12-24
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator at the lead's terminal on 2026-12-24, quoted under
  [The operator's direction](#the-operators-direction). What these requirements add beyond that
  conversation is listed under [Beyond the conversation](#beyond-the-conversation-for-acceptance).

## Why this exists

Open asks want different things of the operator. Merging a pull request that is ready takes a moment
and a trip to GitHub. A design to review takes an hour and the right mood. A choice between two
options falls between them. The operator already treats these differently, but nothing on an ask
says which it is: they read each question to tell, and cannot ask the list for one sort alone.

Effort does not separate them. A quick merge and a quick choice both say **Quick**, and an agent may
leave effort out. The pull requests a message names do not either: they say what the message is
about, and many real questions are about a pull request.

A type says what an ask wants the operator to do, so they can take the merges in one go, and leave
the reviews for when they have the time.

## Who this is for

- **The operator**, on a phone first and on a desktop browser, who wants to pick what kind of work
  to do now.
- **Agents**, which say what kind of attention they need.
- **Programs using the general API**, which read the same types.

## The operator's direction

Verbatim, in order:

> Ok. I've noticed that prioritize real asks vs PR merge asks differently. The PR merge asks are
> generally much quicker.
>
> Do you think there's any room to call those out as something different? I'd only want to do this
> if there's an elegant way. Perhaps related to our special handling of git stuff (PRs and
> branches)?

To the lead's first proposal, a pull request named on an ask to merge it, and no types:

> Are you sure ask type is not the right path? It seems like we could come up with a few of them.

To the four types below, with review named as the first the lead would cut:

> Yeah, I honestly like splitting decision and review. Reviews tend to be the heaviest so it's good
> to be in the mood.
>
> Yes, please draft this. thanks!

## Functional requirements

### The types

**R1. Every ask has one type**, which its requester sets when it asks:

| Type         | What the operator does                                            | For example                             |
| ------------ | ----------------------------------------------------------------- | --------------------------------------- |
| **Decision** | Chooses, permits, or tells the agent something. The default.      | "Drop the table now or later?"          |
| **Review**   | Reads something and judges it.                                    | "Do these requirements look right?"     |
| **Merge**    | Merges a named pull request that needs no more reading from them. | "Merge the 0.13.1 release"              |
| **Action**   | Does anything else outside Agention that the agent cannot do.     | "Rerun the failed CI job", "Set up npm" |

There is no type for approval: "May I upgrade staging?" is a decision.

**R2. When two could fit**, the type is what the ask needs most of the operator. A pull request they
should read before merging is a review, and one ask covers both: its question says that merging it
is the way to say yes. A merge is only for one whose requester believes it can be merged as it
stands.

**R3. A type changes nothing else.** It is one more independent property of an ask, beside impact,
priority, effort, and answer-by. It sets or limits none of them, nor the answers an ask suggests or
takes, and does not order the list.

**R4. Fixed when asked.** Like the rest of an ask, its type never changes. The requester changes it
by replacing the message, which asks again.

### Seeing and finding them

**R5. On the ask and in the list.** Every ask shows its type on its card, a decision included, and a
thread's row shows the type of the ask it leads with. Each type has an icon, the same wherever it
shows (ruling 4): with its word on the card and in the filter's sheet, and alone before the question
on the row (ruling 5). The type is also given with each ask in the thread's export and in what
`agention-cli` prints.

**R6. The Type filter.** The thread list gains a filter on the type of its open asks, taking any of
the four, with counts and a chip like the priority filter's. It joins the other filters on open
asks, so one ask must meet them all: **Merge** with **Blocking** finds merges that block, not a
thread with a merge and some other blocking ask. It is kept in the list's address and in saved
views, so the operator can save a view of merges, or of reviews, and choose whether it notifies.

Like the other filters on open asks, it keeps only threads that hold a matching one. A view of
decisions, reviews, and actions therefore leaves out threads with no open ask, and a thread with an
open merge and an open decision is in the view of each.

### Agents

**R7. Agents set the type** with the tools they already ask with. One that sets none asks for a
decision.

**R8. Agents are told how to choose.** The guidance shipped to agents gives R1's types and R2's
rule, and says that a pull request waiting only on the operator to merge it, its required checks
passed, is a merge ask, never only a message saying so. The ask's message names the pull request,
with its URL, as the guidance already asks of any message about one, so the operator can open it
from there.

### What exists already

**R9. Existing asks are decisions**, as are those of agents whose plugin predates types. Saved views
keep what they keep today.

### Engineering

**E1. A version of the general API.** The type and its filter are a change to the general API under
ADR 0013. A client stating an older version meets neither, but for a saved view filtered by type,
which still carries the filter when listed (ruling 3).

**E2. Tests** cover R1's default, R3 and R7 with an ask of each type, R6 with one ask meeting
several filters, counts, and a saved view that notifies, R9, and E1's older version, by the
released-bridge compatibility suite among others. Web and browser tests cover R5 and R6. R2 and R8
are guidance, and review shows them.

## Out of scope

- **Types agents or the operator define.** The four are fixed; adding one later is a new version of
  the general API.
- **Answering in one press**, and answers Agention supplies by type. An agent asking for a merge
  suggests "Merged" itself, and the operator chooses it and sends it, as on any ask.
- **A pull request named on the ask itself.** Its message names it already.
- **Ordering or grouping the list by type.** A thread can hold asks of several types, and the filter
  and saved views cover the need. Either can be added later.
- **Hiding a type**, so that a view keeps everything but merges, threads with no ask included.
- **Naming the type in a notification.**
- **Reading a pull request's state.** Agention still never calls GitHub.

## Definition of done

- The requirements above hold on `main`, each shown by the tests E2 names.
- The operator filters the list to merges on their phone, merges one, and answers "Merged"; a saved
  view of reviews holds reviews alone.
- A decision record amends ADR 0001's rejected alternative "Kinds instead of independent
  dimensions": a type is one more independent field, and fixes none of the others (R3).
- The permanent docs (the operator guide, `docs/web-ui.md`, `docs/architecture.md`, the general
  API's description, and the guidance shipped to agents) describe types with no reference to this
  SDD.
- Gates and CI pass, and the effort ships in a release.

## Beyond the conversation, for acceptance

The operator chose types, and chose these four. These requirements go further, and the operator's
acceptance covers them:

- The type is a decision unless the agent says otherwise, existing asks included (R1, R9).
- What decides between two types, and that a pull request to read first is a review (R2).
- A type ties down nothing else, which answers the reason ADR 0001 gave for rejecting kinds (R3).
- Where a type shows, and that a decision shows none (R5), which ruling 4 changed.
- The filter, and what a view of it leaves out (R6).
- What agents are told about merges (R8).
- Everything under [Out of scope](#out-of-scope). Three of these differ from what the lead said in
  the conversation: a merge is answered in two presses rather than one, the pull request is named on
  the message rather than on the ask, and the list is not grouped by type.

## Operator rulings, 2026-12-24 onward

1. The four types, decision, review, merge, and action, with decision and review kept apart: "Yeah,
   I honestly like splitting decision and review." (R1) This settles what the v1 requirements'
   ruling 32 wondered aloud, "Maybe this is all just one item type with suggested responses": asks
   stay one thing with suggested answers, and gain a type that says what they want of the operator.
2. **The requirements are accepted.** Asked in Agention (thread 708, message 1) "Accept the ask
   types requirements in #380?", the operator picked "Accept", described as "I record it in the
   document, then design and plan the work. I'll ask you to merge once that's recorded.", over
   "Accept, and add hiding a type". Answered on 2026-12-24 (message 2).
3. **A saved view keeps its type filter for older clients.** Asked in Agention (thread 708,
   message 3) "Let older programs still see the type filter on a saved view, as they do for
   snooze?", the operator picked "Yes, same as snooze". Answered on 2026-12-24 (message 4). E1 as
   accepted said only that an older client meets neither. (E1)
4. **A decision shows its type too, and types get icons.** Asked in Agention (thread 708,
   message 23) "Should an ask that wants a decision show "Decision"?", the operator picked "Show it
   on the card and in the list", over "Keep it unlabeled" and "Show it on the card only", and wrote:
   "I think we should lean into a strong, consistent visual language here. But perhaps icons would
   be better?" Answered on 2026-12-27 (message 24). (R5)
5. **The list shows the icon alone.** Asked in Agention (thread 708, message 25) "How should an
   ask's type look in the list?", with pictures of each, the operator picked "B: icon alone",
   described as "Leads the question in the list; the card and the filter keep the word.", over "A:
   icon and word" and "A, with different icons". Answered on 2026-12-27 (message 29). (R5)
