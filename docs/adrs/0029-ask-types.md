# 29. An ask's type is one more independent field

Date: 2026-12-24

## Status

Accepted. Amends [ADR 0001](0001-agention-v1-architecture.md)'s rejected alternative "Kinds instead
of independent dimensions": an ask gains a type, which says what it wants of the operator and fixes
none of its other properties. The reason that ADR gives for rejecting kinds stands, and this
decision keeps to it.

The web UI has since come to show all four types, a decision's too, each by an icon, with its word
on the card and alone in the list, by the operator's rulings of 2026-12-27; "labels the other three
alone", below, was the first design.

## Context

Open asks want different things of the operator. Merging a pull request that is ready takes a moment
and a trip to GitHub, a design to review takes an hour and the right mood, and a choice between two
options falls between them. Nothing on an ask said which it was, so the operator read each question
to tell, and could not list one sort alone.

No other property separates them. A quick merge and a quick choice state the same effort, which an
agent may leave out, and the pull requests a message names say what it is about, not what is wanted
of the operator.

ADR 0001 rejected a fixed set of kinds because each kind fixed a combination of what is asked, how
the work is affected, and how to answer, and real situations kept needing combinations no kind
covered.

## Decision

- **Every ask has one of four types.** A decision: the operator chooses, permits, or tells the agent
  something. A review: they read something and judge it. A merge: they merge a named pull request
  that needs no more reading from them. An action: they do anything else outside Agention that the
  agent cannot do.
- **A type changes nothing else.** It sets and limits no impact, priority, effort, or answer-by, nor
  the answers an ask suggests or takes, and it orders nothing. It is stated, stored, filtered by,
  and shown beside the others.
- **A decision unless stated otherwise**, asks from before types included. The API requires no type
  of an ask, and gives one with every ask it answers. The web UI labels the other three alone, on a
  card and a row, so they stand out.
- **When two could fit, the type is what the ask needs most of the operator.** A pull request they
  should read before merging is a review, whose question says that merging it is the way to say yes.
  A merge is only for one its agent believes can be merged as it stands. This is guidance to agents,
  as for impact and priority; the server checks none of it.
- **Fixed when asked**, as the rest of an ask is. An agent changes it by replacing the message,
  which asks again.
- **The four are the contract's.** Adding one is a new version of the general API.

## Consequences

- The operator takes the merges in one go, leaves the reviews for when they have the time, and saves
  a view of either, which can notify.
- A type is only as good as the agent's choice of it. One that states none asks for a decision, as
  every agent whose plugin is from before types does.
- A thread has no type, since its asks may differ: the filter keeps a thread for one open ask that
  meets it and every other filter on open asks together, and a row shows the type of the ask it
  leads with.

## Alternatives considered

- **Kinds that also decide how an ask is answered**, such as a merge the operator answers in one
  press. That ties the type to the answer, which is what ADR 0001 rejected. An agent asking for a
  merge suggests the answers itself.
- **A pull request named on the ask, and no types.** It would mark merges alone, and store twice
  what the ask's message already names.
- **A type for approval.** Permitting something is deciding it, and nothing the operator does
  differs.
- **Ordering or grouping the list by type.** A thread can hold asks of several types, and the filter
  and saved views cover the need.
- **No type on a decision.** It saves a field, but every client would have to know that absence
  means a decision, where absence already means a server from before types.
