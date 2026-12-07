# Drafts and live threads: Functional Requirements

- Status: Accepted by the operator on 2026-11-30 (ruling 1).
- Date: 2026-11-29
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: the operator's thread "Better draft and 'update while viewing' behavior" in Agention
  (thread 43 of the session `agention-claude/agention-claude`, 2026-11-29). The operator reported
  that authored text is lost on leaving, that a thread updating while they work is abrupt and can
  lose an answer's notes, and that a new message both shows at once and triggers the stale warning
  on send. Offered a proposal, the operator picked drafts on the server, saved automatically,
  updates held while writing, and a design doc, adding: "let's be sure they're not immediately
  counted as read", and later: "While it definitely shouldn't be immediately read, it also shouldn't
  be impossible to mark read. We just need to find the right line." Issue: agention#212. Research:
  [prior art](prior-art-research.md).

## Why this exists

The operator writes replies, answers asks, and starts threads, often on a phone, often in pieces,
and often on more than one device. Today the web UI keeps only a reply's text and details, only in
the browser that typed them; answers, notes, and a new thread's words vanish when the operator
leaves without sending. While the operator writes, new messages appear under them, and the send is
then refused as stale anyway; an answer to an ask that the agent revises meanwhile is dropped, notes
and all. And the page marks every message it shows as read the moment it shows it, which agents read
as the operator having seen it.

Whatever the operator writes should be there when they come back, on any device, until they send or
discard it. A thread they are writing in should hold still until they choose to see what arrived,
and lose nothing of theirs when they do. And "read" should mean the operator had a real chance to
see the message.

## Who this is for

- **The operator**, the one human, on a phone first and on a desktop browser, often switching
  between them.
- **Agents**, who see how far the operator has read a thread and act on it.

## Functional requirements

### Drafts

**D1. Everything written is a draft.** For each thread, everything the operator writes or stages and
has not sent is its draft: the reply's text and details, the answers on ask cards (picks, "Other"
words, notes, and declines), a staged change of answers or edit of a message, whether the reply
settles the thread, the files attached to it, and the point in the thread it was written against. A
recording in progress is not, since it cannot be resumed; its transcript is, once it lands in the
text. A draft holds whatever the composer holds, within a size bound of its own.

**D2. A new thread's draft.** A thread being started in a session has a draft too: its title, text,
details, and files, one per session. The session's row in the Sessions list marks it; closing the
sheet keeps it, and **Discard draft** drops it.

**D3. Kept on the server, the operator's own.** Drafts are kept by the server, so a draft started on
one device is there on every other, and in backups. They are the operator's alone: agents never see
a draft or learn that one exists. A draft's contents are read and written only by the web UI; the
general API offers D6's filter, which tells a program which threads have drafts but not what they
hold.

**D4. Saved as the operator works.** A draft is saved as it changes, with no save action and no
prompt on leaving, and the page shows whether it is saved. A change the server has not yet
confirmed, for example while the device is offline, is kept on the device until it is, and the page
says so; signing out clears that copy. **Discard draft**, which asks first, is the way to drop a
draft; emptying everything in it ends it too. Sending ends what was sent, and archiving a thread
keeps its draft. Saving a draft records nothing in the audit log, as reading does not, since it
changes nothing anyone else sees; sending does, as today.

**D5. Two pages, one draft.** When the operator changes a draft on one device or tab while another
shows an older copy, nothing is overwritten silently: the older page says the draft changed
elsewhere and offers to load it, keeping the operator's own words until they choose. A copy kept on
a device while offline (D4) meets a newer draft the same way when it comes back.

**D6. Finding drafts.** The thread list marks a thread that has a draft and filters by it, with a
count, kept in the list's address and in saved views, and offered by the general API. A notifying
view may use the filter, for example to hear when an agent writes in a thread the operator is
drafting. The filter finds drafts on archived threads too.

**D7. Files in a draft** keep today's lifetime: a file waiting to be sent lasts a day after it was
uploaded, within today's limits. A draft whose file has expired says so, and the operator attaches
it again. Leaving the page keeps a draft's files.

**D8. Drafts last until sent or discarded** (ruling 2). A forgotten draft is a little text on the
server, its files keep their own lifetime (D7), and D6's filter finds old drafts to discard.

**D9. Nothing lost in the move.** A draft this browser kept before the change moves to the server
the first time the web UI opens after it. When the server already has a different draft for that
thread, for example one another device moved first, the operator chooses between them as in D5, and
the browser keeps its copy until they do; an identical copy simply merges. A draft leaves the
browser once the server holds it or the operator has chosen. This holds for 30 days (ruling 4): a
draft kept under the per-session key from before system-wide thread numbers moves until that
effort's cleanup release, and one kept under a thread's number until the first release more than 30
days after the one that ships drafts on the server. After that, a draft a browser kept and never
moved, because the web UI was not opened there in time, is gone.

### Threads that hold still

**H1. Held while writing.** While the open thread has a draft, messages that arrive after the point
the draft was written against are not shown in place, including those that arrived while the
operator was away or writing on another device: the page says how many there are and offers to show
them, and nothing on the page moves or changes under the operator. With no draft, the thread shows
new messages as they arrive, as today. When a draft ends, messages already held stay behind the
offer until the operator shows them.

**H2. Showing what arrived.** Showing the held messages moves the draft's point to the newest shown.
When showing them would clear something of the operator's (a pick or a decline on an ask that was
revised, withdrawn, or answered), the page says what first, and the operator shows them or keeps
writing.

**H3. The operator's words survive a changed ask.** When an ask the operator is answering is
revised, withdrawn, or answered elsewhere, their notes and "Other" words stay in the draft, marked
as written for the earlier version, and the operator can move them to an ask of their choosing. Send
waits while words wait for an ask, until the operator moves or removes them. Picks and declines on
that ask are cleared, visibly.

**H4. Sending with messages held.** Sending while messages are held is refused as stale, as today,
the draft is kept, and the page offers what arrived with H2's notice. The stale notice counts only
messages after the draft's point.

### Reading

**R1. Read means seen.** The operator's read mark on a thread advances only through messages the
operator has had a real chance to see (ruling 3): a message counts once its end has been on screen
for about a second while the page is visible and focused, and the operator scrolled, tapped,
clicked, or typed on the page while it was on screen. A message taller than the screen counts once
its end has been on screen. A message merely sitting on screen is not enough, and neither is loading
it onto the page, a notification, a list row, or a page in the background.

**R2. Acting on a thread reads it.** Sending a reply or answers, archiving, and marking read each
read the thread through what the operator acted on, as today.

**R3. Held messages are not read** until they are shown and meet R1.

**R4. Never impossible.** Whatever the rule, the operator can always mark a thread read: from the
list, by archiving, and from the thread itself. Marking unread works as today.

**R5. Honest to agents.** Agents keep seeing how far the operator has read, and the guidance shipped
to them says what it means under the new rule. Since that changes what the operator's read mark
means, it ships inside the general API's version 10, unreleased (ruling 6).

Since reading takes a real look, the unread counts and the Threads tab's badge can stay up longer
than today, and a thread whose notification the operator tapped but did not read notifies again only
once it is read, as today's rule for notified threads already works.

### Engineering

**E1. Compatibility.** Bridges on the general API keep working: the change adds no field and no
version.

**E2. Tests** cover D1's parts round-tripping through the server, D3's privacy from agents, D4's
unconfirmed copy and sign-out, D5's conflict, D6's filter, D7's expired file, D9's move (including
two devices moving different copies), H1 to H4, R1 to R5, and the browser flows: writing on one
device and finishing on another, holding and showing new messages, a revised ask keeping the
operator's words, and reading by the chosen rule.

## Out of scope

- **Drafts for agents.** Agents write through their own tools; nothing here keeps theirs.
- **Several drafts per thread.** One draft per thread and one new-thread draft per session.
- **A draft's history.** The latest version is what is kept.
- **Merging two pages' edits.** D5 offers one copy or the other, never a merge.
- **Recordings.** An in-progress recording is not kept (D1).

## Definition of done

- The requirements above hold on `main`, each shown by tests at the levels E2 names.
- The operator starts a reply with answers and notes on the phone, finishes it on the desktop, and
  finds it by the list's draft filter; writes undisturbed while messages arrive, shows them when
  ready, and keeps their words when an ask changes; and messages count as read by the chosen rule,
  never just by appearing.
- The permanent docs (`docs/web-ui.md`, `docs/architecture.md`, `docs/operator-guide.md`,
  `docs/operator-api.md` and the regenerated `docs/api/openapi.json`, `SECURITY.md`, whose "Drafts
  stay in the browser's storage" and audit entries change, the review checklist's draft checks, the
  screenshots that show the list row, and the guidance shipped to agents) describe drafts, holding,
  and reading with no reference to this SDD, and a decision record says why drafts live on the
  server.
- Gates and CI pass, and the effort ships in a release.

## Operator rulings

Given in Agention, thread 43 of `agention-claude/agention-claude`, 2026-11-30.

1. **Accepted.** Asked to accept these requirements with the answers to the open questions, the
   operator picked "Accept".
2. **Drafts last until sent or discarded.** Asked how long drafts last, the operator picked "Until
   sent or discarded (Recommended)" over removing a draft left untouched for 30 days.
3. **Read takes interaction, not just time on screen.** Asked when a message counts as read, with
   about a second on screen recommended, the operator answered: "Can we tell when the user scrolls?
   Simply sitting on screen can't be a enough." R1's rule, about a second on screen plus scrolling,
   tapping, clicking, or typing while the message is there, follows from that answer and was offered
   for confirmation in the same thread.
4. **Old drafts move for 30 days.** At the session's terminal on 2026-11-30, about the old resource
   format of system-wide thread numbers, the operator said: "I really don't want to be stuck
   accepting the old resource format indefinitely. Can we do it in such a way that it can be cleanly
   removed in 30 days?" That effort recorded it as its ruling 8. Applied here, D9's move of browser
   drafts ends on the same terms: the per-session key with that effort's cleanup, and the key by
   thread number 30 days after this effort's drafts ship. Asked in thread 43 to confirm "Old browser
   drafts move to the server for 30 days, then those old-key readers go (D9, ruling 4)?", the
   operator picked "Yes, 30 days (Recommended)" (2026-11-30).
5. **The read rule, confirmed.** Asked to confirm R1's rule (about a second on screen plus
   scrolling, tapping, clicking, or typing while the message is there), the operator picked "Yes,
   that rule (Recommended)", adding: "And ofc, a message should only be read if it was actually on
   screen. A new message that is off screen with a scroll that doesn't bring it on screen should
   stay unread." (2026-11-30)
6. **Drafts' agent API change waits for the actor API.** Asked "Which effort gets agent API version
   10: drafts part 2 (#223) or the actor API's one-time cutover?", the operator picked "Drafts waits
   for the actor API", which the ask described as "Part 2 ships its change inside the actor API's
   version 10." (2026-11-30) R5's change in meaning therefore ships inside the actor API's version
   10, and P2 merges no earlier than its cutover.
7. **Two tabs, two copies.** Asked "Two tabs on one device share a draft's saved copy, so a crashed
   tab can lose its words: record the limit with a follow-up issue, or fix it in #220?", the
   operator picked "Fix it in #220" (2026-11-30). D4 and D5 hold between tabs on one device as they
   do between devices: each tab's unconfirmed words are kept apart and met through the choice.
8. **The requirements follow the general API's version 10.** Asked "Should I reword R5, E1, and
   ruling 6's note in the drafts requirements as suggested?", the operator picked "Yes, as suggested
   (Recommended)". Answered in Agention, thread 43 (message 44), on 2026-12-01.
9. **A notice with Discard when the sheet closes on a draft.** Asked in Agention, thread 441 of
   `agention-claude/agention-claude`, on 2026-12-06, "When the new-thread sheet closes with
   something written, how should Agention handle the kept draft?", the operator picked "Notice with
   Discard", described as "A short notice says the draft is kept, with Discard; no prompt."
10. **A new thread's draft discards at once.** Testing the notice of ruling 9 on staging, the
    operator wrote in Agention, thread 441 of `agention-claude/agention-claude`, on 2026-12-07: "Do
    we really need to confirm that action? It's pretty explicit, right?" Asked there "Should the New
    thread sheet's Discard draft also stop asking first, like the notice's?", the operator picked
    "Both", described as "Discard draft discards at once in the sheet too." For a new thread's
    draft, in the sheet and in its notice, **Discard draft** therefore drops the draft at once,
    where D4 says it asks first; a thread page's still asks.
11. **The notice goes soon after a discard.** Testing ruling 10 on staging, the operator wrote in
    the same thread on 2026-12-07: "when exiting the new thread screen via `<esc>`, if I click
    "Discard draft" on the notice, it left the confirmation notice there until I clicked "Dismiss".
    That should only show for a couple of seconds. I don't even think we wan't/need the "Dismiss" on
    the discard confirmation notice."
