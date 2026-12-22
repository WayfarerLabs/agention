# 22. A write reads only as far as its writer read

Date: 2026-12-16

## Status

Accepted. Amends [ADR 0016](0016-closing-notifications-on-every-device.md) "The mark leaves": the
operator's own message reads the thread, and so clears its notified mark, only as far as the write
says its writer read. Adds version 13 of the general API under
[ADR 0013](0013-general-api-versions-change-only-between-releases.md).

Amended by [ADR 0026](0026-delivery-until-acknowledged.md) for the general API from version 14 on: a
write without `read_through` reads only the asks it answers, and the bridge states the field.
Amended again by [ADR 0027](0027-agents-wait-with-the-command-line-client.md): the bridge does not
state it.

## Context

Writing a message raised the writer's read mark through it. The web UI otherwise reads only what the
operator has seen: a message counts as read once it has been on screen while they acted on the page.
So when the operator answered an ask from the middle of a long thread, every later message they had
never seen was marked read: the thread left the unread list and the inbox count, its notification
closed on every device, and its agent read the operator's mark as having read them. Answering also
meant scrolling to the composer at the thread's foot, past those messages, and Send then went where
After sending said, moving on or archiving. The operator asked to answer mid-thread, without
scrolling to the end, and keep the rest unread.

The writer's own message never needed the raise to be read: a thread's unread count counts only the
other party's live messages after the read mark.

## Decision

- **A write says how far its writer read.** A message's optional `read_through`, at most its
  `seen_through`, raises the writer's read mark to it, never lowering it, rather than through the
  new message, and at least through the messages whose asks the write answers (below). Without it, a
  write reads through its own message, as before. The server checks it against `seen_through` after
  the staleness check, so an overtaken write always fails as stale first, and a write that is not
  stale stating more is refused as `invalid_input`.
- **The writer's own message is never unread to them.** Unread counts only the other party's live
  messages after the read mark, so a write leaves its own message read whatever it states, and the
  other party's later messages unread: in the thread, its row in the list, the list's counts and
  filters, the inbox count, the sessions view, and the writer's mark among the thread's
  participants, which the other party reads.
- **The Send strip follows staged answers.** While an ask's card holds an answer waiting to be sent
  and the composer's Send row is off screen, a strip docked above the thread's bar says which asks
  the answers are for, with **Edit message**, which opens the composer's boxes, on the same draft,
  in a sheet over the page, and **Send**. Its Send, and the sheet's, send what the composer would,
  the answers with whatever the composer holds, through the same writer, stating as `seen_through`
  the thread as the operator's view of it stood when they started writing, and as `read_through` the
  page's read mark: the server's read and archive marks with the run of messages the operator has
  seen on the page since. The run steps over the operator's own messages, which are never unread to
  them, so one scrolled past quickly never stops it. Once the message lands, the strip says for a
  moment what was sent, where the operator is. (The operator's ruling, which named the button **Edit
  message**.)
- **A send from the middle stays, never archiving.** The strip's and the sheet's Send ignore After
  sending, and so does the Send shortcut in an ask's card's fields while the strip shows, which
  sends as the strip's Send does, focus going to the card: the page neither moves on nor archives
  the thread, and stays where the operator is, whatever After sending says for the composer's Send.
  (The operator's rulings; a keystroke from the middle that read the whole thread would lose what
  the strip keeps.)
- **The reply at the foot reads all.** The composer's own Send, at the thread's foot, states no
  `read_through`, so it reads the thread through the message it writes and goes where After sending
  says, as it always has. Reaching the foot means having come through the thread, and its Send is
  the reply that finishes it, which After sending may archive anyway; the partial mark is for the
  answer sent without getting there. (The operator's ruling.)
- **Answering reads the asks answered.** Acting on a message reads it, as archiving and Mark read
  do, so the server raises the mark of a write stating `read_through` at least through the latest
  message carrying an ask it answers or declines, for every client that states the field, however
  the writer reached the ask: in the web UI by a jump, `n`, or a fling past the messages before. The
  mark is one cursor, so the messages before that one read too, as archiving through a message reads
  them. A replacement that answers again reads the messages whose asks it answers in the same way.
  An edit that answers nothing reads nothing more: the message it replaces is the writer's own,
  never unread to them, and reading through it would claim the other party's messages before it,
  which the edit does not act on.
- **Agents read through their own messages.** The bridge's `message_send` leaves the field out, so
  an agent's message reads the thread through itself, as before. A program writing with an API key
  may state it.
- **Notifications follow the read.** The operator's own message clears the thread's notified mark
  only when the mark it raises reaches the message that notified, as every read does, so a
  notification of a message after where the operator stopped reading stays open on every device.
- **A new general API version.** `read_through` is version 13 of the general API, the first change
  after the release that serves 12. A request stating an older version that carries it is refused as
  `invalid_input`, since a server of that version would ignore it and read through the new message.

## Consequences

- The operator can answer an ask from the middle of a long thread from the Send strip, staying where
  they are, and find the messages after the ones they read still unread, counted, and notifying.
- A reply from the composer at the foot still reads the whole thread, so where the operator sends
  from decides what it reads: the same answers read less from the strip than from the foot. The
  strip shows only while the composer's Send is off screen, so the two are never side by side.
- Anything the composer holds, text, details, files, pull requests, and branches, goes with the
  strip's Send, which reads it from the same draft; Edit message shows it before sending.
- Readers stating versions 10 to 12 see the operator's read mark move by this rule too. Under
  [ADR 0013](0013-general-api-versions-change-only-between-releases.md) the fields they read are
  unchanged; only what moves the mark changed, and no version promised that a reply reads the
  thread, since Mark unread could already lower the mark below the operator's own reply.
- A program that writes as the operator without the field reads the thread through its message, as
  it did, so programs written against an older version keep their behavior.
- `read_through` is no part of a write's content: a replay with the same `request_id` returns the
  first result and moves no mark, whatever `read_through` it carries.

## Alternatives considered

- **Every send from the page stating how far the operator read.** It would keep one meaning for Send
  wherever it is pressed, but the reply at the foot follows reading the thread through, and a send
  from the foot that moved on or archived while leaving messages unread would hide them from the
  operator. The operator ruled that the foot reads all.
- **Applying After sending to a send from the middle.** Moving on or archiving would take the
  operator away from, or archive past, the messages the send leaves unread, which is what sending
  from the middle keeps for them.
- **Reading the asks answered in the web UI alone.** The page could state a `read_through` that
  reaches the asks it answers, but answering is acting on a message whichever client sends it, and a
  program stating less would leave an ask it answered unread and its notification open.
- **Reading through `seen_through`.** It names the newest message the page shows, which the operator
  may never have had on screen, so it would still read what they did not see.
- **Never raising the writer's mark on a write.** An agent replies having read the thread, and the
  operator reads its mark as how far it has read; leaving the mark where it was would show the
  operator's messages before its reply as unread to it.
- **A read before the write, from the page.** The page could mark read what the operator saw and
  then send, but the write would still read through itself, so it needs a way to say how far it
  reads all the same, and two requests could land apart.
- **Send, then mark unread.** The page could send as before and then mark the thread unread from the
  first message the operator had not seen. The write would already have closed the thread's
  notification on every device, and marking unread never reopens one; it takes two requests; and
  between them the agent sees a mark that claims more than the operator read.
