# Threads that hold still, and reading means seen: LLD

- Status: Accepted by the lead, with the answers below; built in P2, as review rounds amended it.
- Date: 2026-11-30
- Requirements: [FRD](frd.md) H1 to H4, R1 to R5, E1, E2, and rulings 3 and 5; architecture:
  [HLA](hla.md) "Threads that hold still" and "Reading"; plan: [plan](plan.md) P2; builds on the
  [drafts LLD](drafts-lld.md), whose draft holder and document this extends.
- Line numbers are at `feat/drafts-hold-read` 000ebcd9.

This settles what the HLA leaves open for building P2. Code and permanent docs written from it state
behavior in their own words, without requirement numbers or pointers here. Where the code at HEAD
asks for a different shape than the HLA states, "HLA claims the code refines" says what and why.

## The thread at a point (H1)

`threadAt(messages, point)`, a pure function in a new `apps/web/src/views/thread/thread-at.ts`,
gives the messages as they read when `point` was the thread's latest: the messages at or before it,
each with the parts that later messages change worked out again by the two rules every thread read
comes from (`live_messages` and `open_asks`, `apps/server/src/database/migrations.ts:299-320`).

- **Live at the point.** A message at or before the point is live there when no message at or before
  the point replaces it: `live || replaced_by > point`. `replaced_by` stays only when it is at or
  before the point.
- **An ask open at the point.** Its message is live at the point, and no message live at the point
  answers or withdraws it. `answer` and `withdrawal` are rebuilt from the answering or withdrawing
  message's own `answers` and `withdrawals` (`packages/api/src/threads.ts:450-487, 494-513`), not
  taken from the ask as read now, since the ask now names its answer as it stands now, which may be
  a later one (`apps/server/src/store/thread-reads.ts:587-604`). An answer carries the same parts an
  ask's answer reads with (`answerParts`, `threads.ts:451-456`), so the rebuilt answer is
  `{seq, declined, picks, labels, text}` of that message's entry. At most one answer or withdrawal
  is live at any point, as the server's read says (`thread-reads.ts:560-563`).
- **An answer's ask live at the point** (`ask_live`): its ask's message is live at the point. When
  that message is loaded, the first rule decides; when it lies before the loaded span, the answer is
  live at the point when it is live now, or when a loaded message after the point replaces the ask's
  message.
- Nothing else in a message changes after it is written, so everything else is kept as read.

**What it needs of the loaded span.** Every replacement, answer, and withdrawal follows the message
it acts on, so the rules are exact when the messages given run unbroken from the span's start
through the thread's latest: every message that acts on one in the span is loaded, at or before the
point or after it. While a point is held, the page keeps its span reaching the latest ("The hold",
below), which is what the span does today unless the page opened at an early message
(`ThreadView.tsx:123-135`). The view at the point is worked out only once the page holds every
message after the point through the latest (`covers`, `hold.ts`), the same condition Show waits on;
until then the page keeps the last view it worked out whole, and a page opening on a draft loads
through the latest from the draft's point before it shows at all (`openingPoint` and `covers`, in
`ThreadView`). So a view at the point, once shown, changes only when the point moves. The view a
page showed before it held a point is the loaded messages as they stand now, which can already know
of messages after the newest it shows, as a page opened at an early message shows one replaced by a
message it has not loaded. Writing that starts there keeps that view: the page works out the
messages through the point as they stood at the thread's latest when writing started, which is what
they showed, and the draft keeps that time beside its point (`basis_as_of`, "The hold"), so nothing
changes as the rest loads, and a page that opens the draft shows the same.

**What it owns, and what stays live.** The page renders `threadAt` in place of the loaded messages
wherever it shows or acts on messages: the list and its cards (`ThreadView.tsx:596-601, 1050-1055`),
`find` (`:696-699`), the unread marks (`useFresh`, `:353-361`), the fold (`:589`), the jump's stops
(below), a change of answers' judgement (`:848-852`), and the messages a change or an edit fetches
(`messagesAt`, `:760-782`), whose liveness is taken at the point by the first rule. The thread's
head keeps the server's current roll-ups: open asks and their count, status, settled, files, and
links (`ThreadView.tsx:968-1015`; `threads.ts:579-648`), as the HLA decides.

## The hold (H1)

A new `useHold` in `apps/web/src/views/thread/hold.ts` holds the page's point for `ThreadPage`,
taking over the basis the composer holds today (`Composer.tsx:312-337`), since the messages, the
offer, the composer, and the bar all read it:

```ts
interface Hold {
  point: number | undefined; // the thread is shown as at this message, or follows the latest
  messages: Message[]; //       threadAt(loaded, point), or the loaded messages
  newest: number; //            the newest message the page shows: point, or as today (:333)
  held: number; //              messages after the point: last_seq - point, or 0
  show(): void; //              shows what arrived (H2)
  showing: Showing | undefined; // H2's notice, while it is up
  wrote(seq: number): void; //  a write landed (Composer.tsx:463)
}
```

- **Starting.** With no point, the point is taken at `newest` as soon as the draft holds something
  or a recording starts, as the composer takes its basis today (`Composer.tsx:333-337`), and from
  then on the draft's `basis` follows the point (`holder.change`, as `Composer.tsx:324-328`). A
  draft holds something by `isEmptyThreadDraft` (`packages/api/src/drafts.ts:146-155`), which now
  counts waiting words (H3, below). When the span stops short of the latest then, the view stays as
  shown: `threadAt(loaded, latest)` through the point, `latest` being the thread's latest at the
  start. The page holds that time with the point it belongs to (`asOf`, `{ point, latest }`), so it
  applies only while the point is that one, and saves it beside `basis` as the draft's
  `basis_as_of`, an optional sequence after `basis` that the draft's schema requires to be later
  (`packages/api/src/drafts.ts`). The view changes only as the point moves: by Show, which writes
  the new `basis` without a `basis_as_of`, since the span then covers it, or by a draft loaded from
  elsewhere, which brings its own. The composer tells the page when its dictation records, beside
  the asks' cards' recordings the page holds already (`ThreadView.tsx:466, 896-908`).
- **Opening, and a draft from elsewhere.** A page that opens on a live draft, or adopts one from the
  server (`DraftEvents.replaced`, `use-draft.ts:72-75`), takes the point at
  `min(draft.basis, last_seq)`, and the view's time from its `basis_as_of`, so messages after the
  draft's point are held, including those that arrived while the operator was away or wrote on
  another device, and a page opened at an earlier address keeps the draft's point rather than the
  last message it loaded. The page writes the point back to the draft only to raise its `basis`,
  never to lower it, and at its own `basis` sets the time it shows it as of. A page adopting the
  same words keeps its own point, since `sameThreadDraft` leaves `basis` and `basis_as_of` out
  (`packages/api/src/drafts.ts:312-318`) and the holder keeps the page's copy
  (`use-draft.ts:486-487`): each page keeps its point, and the draft's `basis` is where a page that
  opens or loads it starts.
- **Ending.** When the draft ends or empties, the point stays while the page knows messages after it
  (`held > 0`), and clears otherwise. A write that lands moves the point to the message written
  (`wrote`), which leaves nothing held, since a write lands only when nothing was.
- **The span.** While a point is held, `useThread` keeps the span through the latest, and starting
  at or before the point: a new `hold(point)` beside `extend` (`ThreadView.tsx:182-203`) sets the
  end to `"latest"`, and a start after the point to `max(1, point - pageSize + 1)`, refreshing when
  either changed. Held messages load as today's following span loads them, so showing them needs no
  load, and H2's judgement reads them at once. **Show later messages** never shows while held, since
  the span reaches the latest.
- **The offer.** While `held > 0`, a new `HeldOffer` at the foot of the messages section
  (`ThreadView.tsx:1029-1062`) says how many messages came after the point and offers to show them,
  as a button, with a polite status region announcing the count as it changes. The count is
  `last_seq - point`, every message after the point, the operator's own from another device
  included, as the server's stale check counts (`apps/server/src/store/threads.ts:884-893`).
- **Places past the point.** Focus moving to a held message, from an address naming one
  (`ThreadView.tsx:643-651`), the file list's link to its message (`:1014`), or the jump (below),
  goes to the offer instead, so nothing shows unasked: to its first button, whichever offer shows
  (at the messages' foot, or in the composer after a refused send) and whatever state it is in. Once
  the page shows what arrived, focus moves to the place it waited for, or else to the first message
  shown, since the button that had it goes; as the offer turns into the notice and back, focus that
  the button took with it returns to the offer's first button.
- **The jump.** `jumpStops` (`ThreadView.tsx:247-281`) takes the held view: its unread stops are the
  view's, its ask stops the asks open at the point on the view's live messages, and the summary's
  asks only before the view's first message, since the summary lists asks open now (`:252`); no stop
  lies after the point (`:274`). `hidden` (`:262-265`) counts the thread's unread less those among
  every loaded message, held ones included, so it counts only those before the span.
- **Settling on a replacement** keeps comparing with the thread's latest (`ThreadView.tsx:792`): a
  message with held messages after it is not the latest, so its replacement does not settle again.

## Showing what arrived (H2)

`staleChange` (`apps/web/src/views/thread/writer.ts:272-346`) keeps judging what is staged, but no
longer drops words, and says what changed as data rather than a sentence:

```ts
type StagedChange =
  | { kind: "edit" | "change"; replaces: number; words: boolean } // the replacement ends
  | { kind: "ask"; ask: number; how: "revised" | "withdrawn" | "answered"; words: boolean };

function staleChange(
  staged: Staged | undefined,
  landed: readonly Landed[],
): { changes: StagedChange[]; left: Staged | undefined; waiting: WaitingWords[] } | undefined;

// The draft as messages that landed leave it.
function draftAfter(
  draft: ThreadDraft,
  landed: readonly Landed[],
): { draft: ThreadDraft; changes: StagedChange[] } | undefined;
```

Each of its three branches keeps what it keeps today and moves the operator's words to `waiting`
(H3, below) where it drops them today; `words` says whether any moved:

- **An edit whose message was replaced** (`writer.ts:288-292`): the edit ends. `draftAfter` does
  what removing it does (`unstage`, `ThreadView.tsx:869-877`), but moves the boxes' text and detail,
  when not blank, to one waiting entry for that message, rather than leaving them to send as a new
  message. Its pull requests and branches follow the files' rule: those the replacement loaded go,
  and those the operator added stay.

**Links a replacement loaded.** A change or an edit loads the replaced message's pull requests and
branches into the draft's lists, and records them, by identity alone (`linkKey`, no URL), as the
staged replacement's `loaded` (`packages/api/src/drafts.ts`, `loadedLinks`, bounded by `maxLinks`;
absent, it loaded none; a draft from before the lists records the links it kept there). One pure
helper, `linksLeft` (`writer.ts`), gives the lists without them, and both `unstage` and `draftAfter`
call it, so Remove and an ending treat links as `dropKept` treats kept files. A change of answers
that becomes an edit keeps the record. The notice says the loaded links leave with an ending
(`StagedChange`'s `links`).

- **A change of answers** (`writer.ts:293-319`): whose message was replaced, it ends as an edit
  does, and each answer's words, when not blank, wait for its ask beside the boxes' entry; with asks
  revised or retracted, those answers go with the message being changed (`dropped`, as today), their
  words waiting for their asks, and the rest stays.
- **New answers** (`writer.ts:320-345`): an answer whose ask was revised, withdrawn, or answered
  loses its picks and decline, and its words, when not blank, wait for that ask.

`draftAfter` applies it to the whole draft in one step, so it runs inside `holder.change` on the
draft as it is then. `restage` (`Composer.tsx:386-395`), judging what is staged by the page's own
write that landed, keeps the words that write did not send waiting too. It judges only what is
staged, and what it moves to wait leaves what is staged, so applying it twice changes nothing more
and never adds words twice. A change of answers being staged (`ThreadView.tsx:848-853`) takes only
`left`: the words it loads are the operator's sent answers, which stay in their message.

**Showing.** `show()` works out `draftAfter(draft, held messages)` over the loaded messages after
the point, at once, once the page holds every message from the point through the latest (`ready`),
not merely a span reaching the latest, since the page opens on its read mark's page and loads back
to the point after; until then the offer's buttons are unavailable (`aria-disabled`, so they keep
focus) and do nothing:

- Nothing changes, or no draft is live: the point moves to the newest loaded message, and the
  draft's `basis` with it; with no draft the point clears, and the page follows the latest again.
- Otherwise `showing` holds the changes, and the offer becomes the notice: it says what showing will
  change, ask by ask (picks or a decline cleared, words moved to wait), and which edit or change
  ends, and offers **Show them** and **Keep writing**. **Keep writing** closes it, holding as
  before. **Show them** judges again over what is loaded then; when that says no more than the
  notice said, it applies `draftAfter` and moves the point in one `holder.change`, and otherwise the
  notice says the new changes instead.

Shown messages are not read: their markers are new to the page, so they read only by the rule below
(R3).

## Words that wait (H3)

The draft gains the words H3 keeps, as P1 reserved (`drafts-lld.md`, "A thread's draft"):

```ts
// Words the operator wrote for an ask or a message that changed since, kept until they place
// or remove them: an answer's notes or Other words, for the ask they answered (seq, ask), or a
// change's or an edit's text and detail, for the message it replaced (seq).
export const waitingWords = z.object({
  seq: sequence,
  ask: askNumber.optional(),
  words: draftText,
  detail: draftText.optional(),
});
threadDraft = threadDraft.extend({ waiting: z.array(waitingWords).default([]) });
```

- **A draft P1 saved still reads**: the default fills `waiting` on the server's read, which parses
  stored content (`apps/server/src/store/drafts.ts:87`), and on the device's copy
  (`apps/web/src/drafts/device.ts:113`), so no migration is needed, as the drafts LLD's rule allows.
  The array is held by the document's byte bound (`maxDraftBytes`, `drafts.ts:35`), as the text
  fields are, and a draft past it is refused and kept on the device as P1 does.
- **Emptiness and sameness.** `isEmptyThreadDraft` requires `waiting` empty; `sameThreadDraft`
  compares it with the rest (`drafts.ts:146-176`). Empty drafts the page builds, as `emptyReply`
  (`ThreadView.tsx:1141-1148`) and the legacy copy (`apps/web/src/drafts/legacy.ts`), gain
  `waiting: []`.
- **The list.** A new `WaitingWords` in the composer, above the staged answers
  (`Composer.tsx:606-644`), lists each entry: what it was written for (ask N on message #M, or the
  message a change or an edit replaced) and its words, offering:
  - **Move to ask**, for an answer's words, choosing among the asks open at the point on the view's
    live messages (`openAsksIn`, `thread-at.ts`, which the composer works out from the hold's
    messages): the words join that ask's card, after any words already there, as notes beside its
    picks or as its answer, through `withAnswer` (`writer.ts:172-182`), so an ask with suggested
    answers waits for a pick as words alone do today (`writer.ts:36-37`). Unavailable while a change
    or an edit is staged, as the cards are (`Messages.tsx:365-370`), and once `maxAnswers` are
    staged; an ask declined on its card is never offered, since its card takes no words, and words
    that cannot land on the card chosen stay waiting.
  - **Put in reply**: the words join the message box, and a detail the Details box, after a blank
    line when the box holds text, and the Details box opens.
  - **Remove**, as removing a staged answer does (`Composer.tsx:611-621`).
- **Send waits** while any wait: the composer's reason Send waits (`Composer.tsx`, `waiting`, read
  before `sendWait`, `apps/web/src/attach/attach.ts:229-236`) names them first, beside Send, and
  Send is ready only once `sendable` holds and nothing gives a reason to wait.
- **Change answer and Edit wait** for them as for any other draft (`drafting` counts `waiting`,
  through `isEmptyThreadDraft`), since a replacement overwrites the composer. A change whose asks
  load from the server stages nothing if the composer came to hold anything during the load, as a
  draft from another device brings (`composing`, checked again once the asks arrive).

## Sending with messages held (H4)

- The send states the point as `seen_through` (`Composer.tsx:411`), so the server refuses it as
  stale while messages are held (`threads.ts:884-893`), as today.
- The writer reports the refusal as `{ stale: number }`, the latest message it names, in place of
  `{ missed }` (`writer.ts:353-357, 426-430`), and the page refreshes, as `onWritten` does today
  (`:480-483`). `missed`, `missedNow`, `readAndWrite`, and `readMissed`
  (`writer.ts:359-385, 505-523`) go, with the inline missed messages and "Mark these read and send
  again" (`Composer.tsx:496-505, 577-599`).
- The composer then shows the offer as an alert beside Send, in place of the one at the messages'
  foot: the send was not sent, the draft is kept, and the count is `held`, taken through the
  refusal's latest message until the refresh lands, so it is the true count rather than the
  refusal's page of 50 (`apps/server/src/store/threads.ts:67-69`). The hold owns the refusal
  (`refusedThrough`, and `alert` while messages are held), which showing and sending again clear.
  Its button runs `show()`, with H2's notice. Sending again once shown sends at the new point; the
  server's read mark rises through the message, as every write raises it (`threads.ts:372`).
- The writer keeps the first phase's send rules: it takes the draft's revision for the write's
  request id from the holder (`ForDraft`, `holder.forSend`, in `drafts/holder.ts`), a revision in
  doubt that cannot be read failing the write as any other failure does, and a refusal for a request
  id a save spent starts a new id (`spentRefusal`) and reads the draft again (`readAgain`). The
  composer settles a landed send as the first phase does (`keepUnsent`, and `resumed` in a
  `finally`), with the hold's steps beside it. What a send leaves of the draft (`leftAfterSend`,
  `drafts/device.ts`) leaves out words waiting that the send sent, an answer's own words on its ask
  (`sentWords`, what `answerOf` sends: never a decline's, whose words wait aside only for its
  undoing) or a replacement's text and detail, since showing the messages that arrived before the
  send's answer, its own among them, can move them to wait first; words written since stay. The
  retry rule keeps the request id across a stale refusal, which counts the refusal's latest message
  as seen for the retry, so the send once shown keeps the id the draft it ends was given. The write
  is seen through the hold's `newest`, which is also what the page shows, so the retry rule compares
  it with what the failed attempt had seen.

## Archiving through the point

- **Archive all** (`useLeaving`, `apps/web/src/views/thread/leaving.ts:79-80, 197-240`) takes
  `last: newest` while held, so it shows through the point and archives through it; `later` is
  false, the span reaching the latest. Held messages are neither archived nor read, so a thread
  holding the agent's later messages stays on the list.
- It waits on an open ask only when one sits at or before the point: in place of `openCount > 0`
  (`ThreadView.tsx:491, 931-940`), the bar waits while the summary's earliest open ask
  (`thread.open_asks.earliest`) is at or before `newest`, exactly what the server refuses
  (`apps/server/src/store/marks.ts:109-121`).
- **Archive through here** acts on a message the view shows, so it needs nothing new.
- **Archiving reads (R2).** The page no longer reads what it loads, so each way of archiving from
  the thread page (Archive all, Archive through here, and After sending's archive, whichever way on
  follows) archives and reads through the same message in one request, the list's `read_and_archive`
  action on the thread alone (`POST /threads/actions`, `actOn` in `views/list/actions.ts`), which
  the store does in one transaction (`archiveAndRead`, `apps/server/src/store/thread-actions.ts`).
  `through` is as before: the message for Archive through here, and the point while held for Archive
  all. A thread the server keeps back for an ask open to the operator comes back in `kept`, changed
  in nothing, and the page says which ask to answer or decline first, as it says why Archive all
  waits; a request that fails changes nothing either, so trying again is a fresh start.
  `POST /t/:id/archive` stays as it is, archiving alone, for agents. The audit log records the
  page's archive as `actOnThreads`. A page that leaves the thread it archived stops reading
  (`stopReading`), so its reading sends nothing on the way out.

## Reading (R1 to R3)

### The rule

A message is **seen** once its end has been on screen for `seenAfter` (one second) while the page is
visible and focused, and the operator's own input reached it while it was there. The read mark
advances through the end of the unbroken run of seen messages after `readThrough(marks)`
(`ThreadView.tsx:107-110`): every sequence after it, in order, listed by the view and seen. A
message the view does not list, held or not loaded, ends the run, so nothing past it is read until
it is.

**Input reaches** a message whose end is on screen at the input, and one whose marker was already on
the page at the input and whose end comes on screen within `inputReach` (half a second) after it, as
a wheel turn or a key moves the page after its event fires. Input is `wheel`, `touchstart`,
`touchmove`, `keydown`, and `pointerdown`, listened for on the window, passive, in the capture
phase. `scroll` is not input. So:

- opening the page, a page-made jump (an address, a focus move), new messages, and shown held
  messages give no input, since no input preceded them with their markers on the page;
- a steady reader's scrolling, tapping, clicking, or typing reaches what is on screen, and what that
  scroll brings on screen;
- a fling or a jump past messages leaves each on screen for less than a second, so none is seen; the
  message a fling comes to rest on is seen at the next input after its momentum outlasts the reach;
- a message never brought on screen is never seen (ruling 5).

### `SeenTracker`

The rule is a pure class in a new `apps/web/src/views/thread/seen.ts`, given times explicitly, so
its tests need no browser:

```ts
class SeenTracker {
  present(seq: number, at: number): void; //       a marker joined the page
  gone(seq: number): void; //                      a marker left the page
  onScreen(seq: number, on: boolean, at: number): void;
  attention(attending: boolean, at: number): void; // visible and focused
  input(at: number): void;
  due(): number | undefined; //                    when next to call tick
  tick(at: number): void;
  seenThrough(after: number, listed: readonly number[]): number | undefined;
}
```

Each marker keeps when its current stretch on screen while attending began, whether input reached it
in that stretch, and whether it is seen, which is final for the page's life. Leaving the screen, or
the page losing visibility or focus, ends the stretch and its input. Input notes, for markers
present then and off screen, a reach until `at + inputReach`; one coming on screen before then
counts as reached.

### `useSeen`

`useSeen(listed, after, bar)` in the same module wires the tracker to the page and answers the seen
mark:

- **Markers.** `MessageList` (`apps/web/src/views/thread/Messages.tsx:1206-1236`) gains an optional
  `endOf(seq)` ref callback and renders an empty, `aria-hidden` block at the end of each message's
  `li` (`:1224-1233`), after the message, so a replaced message's marker follows its folded line
  (`:1141-1171`) and a message's marker follows its folded Details line, neither needing opening.
  Archived messages folded away are not listed (`ThreadView.tsx:596-601`), so they have no marker.
  The stale notice that listed messages without actions goes (H4), so only the page's list has
  markers.
- **One observer.** One `IntersectionObserver` over the viewport, which the page itself scrolls,
  watches every marker. Its bottom root margin leaves out the thread's bar while the bar floats over
  the messages: its height while its computed position is `sticky`, and nothing while it rests
  (`apps/web/src/styles.css:1422-1434, 1535-1551`). The composer's Send row is sticky only within
  its form, so it never lies over the messages (`styles.css:2001-2013`), and the thread page has no
  sticky header over them. `ThreadBar` takes its bar's ref from the page (`ThreadBar.tsx:46`); a
  `ResizeObserver` on it, `focusin` and `focusout` on the document, and the `(max-height: 30rem)`
  media query recompute the margin, and the observer is rebuilt when it changes, keeping each
  marker's stretch when it stays on screen.
- **Attention** follows `visibilitychange`, and the window's `focus` and `blur`, read as
  `document.visibilityState === "visible" && document.hasFocus()`.
- **Timing.** One timer, armed at `due()`, calls `tick`; the input listeners call `input`. The hook
  answers `seenThrough(after, listed)` as state, so the page renders the mark as it moves.

### Where it runs

- `useReading` (`apps/web/src/data.ts:283-345`) keeps what it does: it is given
  `{through: seen ?? 0, read: marks.read_through}` in place of what the page shows
  (`ThreadView.tsx:333-350`), and its comment says the view gives what was read: what it shows for
  the session log, which keeps today's rule (`apps/web/src/views/sessions/SessionDetail.tsx:144`),
  and what was seen for a thread. It moves into `ThreadPage`, where the markers are; the page
  reveals as today, and nothing is seen before it does.
- **Leaving.** The input that leaves the page can be the one that makes the last message seen, as a
  tap on the bar's **Threads** after reading it, and the page can go before its effects run. So
  `useReading` also sends, as it unmounts, a mark through the latest `through` it was given above
  what it has marked, while the page is visible; the request outlives the page in the app, as a mark
  under way does today.
- `onScreen` and its fold rule (`ThreadView.tsx:328-334`) go: a folded message has no marker.

## Acting reads, and Mark read (R2, R4)

- Sending reads through its message on the server, as today (`threads.ts:372`); a send lands only
  when nothing is held. Archiving takes the point, above.
- **Mark read** joins the head's actions, beside the jump (`ThreadView.tsx:1000-1009`), while a
  message the view shows is unread (`isUnread`, `:115-116`): it reads through `newest`, so through
  the point while messages are held, with `POST /t/:id/read` as `useReading` does, refreshing once
  it lands; its failure shows as the head's other failures do (`:1011`). Marking from the list and
  by archiving stay as they are (`apps/web/src/views/list/ListBar.tsx:337-346`). Marking unread
  works as today (`ThreadView.tsx:700-750`), and waits, as it waits for the page's own reads, for a
  Mark read under way, since one landing after it would undo it; once it has begun, Mark read sends
  nothing, from its button or `I`.

## Agents (R5, E1)

- **Version.** The read mark's new meaning ships inside the general API's version 10 (ruling 6, and
  the actor API's rulings 11 and 12), so the version does not move: `generalApi` stays
  `{ version: 10, oldest: 10 }` (`packages/api/src/general-api.ts`). No release has served it, and
  server releases hold until it ships whole. No field is added, so no answer is reshaped.
- **What each client sees.** The operator's read mark is the audience's `read_through` among a
  thread's participants (`packages/api/src/threads.ts`, `participant`). The operator's programs read
  it on the general API, and agents read it there too, through the bridge, which calls the general
  API since the actor API's cutover and answers the participants as the general API does. A released
  bridge, which speaks the retired agent API, is refused before it reads anything, as it is on
  `main`.
- **Guidance.** The participant's `read_through` gains a description: how far the party has read,
  and for the operator, that it moves only through messages they had on screen while using the page,
  or acted on by replying, archiving, or marking read. The bridge's `thread_get`, `thread_read`, and
  `message_wait` descriptions (`apps/bridge/src/tools.ts`) say the same where they mention the
  operator's reading, and the usage skill (`apps/agent-plugin/skills/agention/SKILL.md`, its step 4)
  says what the operator's `read_through` means and that it is no reason to write again. The plugins
  and the OpenAPI document are regenerated (`scripts/generate-plugins.sh`,
  `scripts/generate-api-docs.sh`), and the general API guide (`docs/operator-api.md`) says what the
  operator's read mark means.

## Collateral

- `docs/web-ui.md`: reading (`:294-298`), the jump (`:300-306`), Archive all (`:311-319`), and new
  paragraphs for holding, the offer, the notice, waiting words, and Mark read.
- `docs/architecture.md`: the web UI's reading where it describes it, and what the operator's read
  mark means to agents and the operator's programs; "Versions of the APIs" is unchanged.
- `docs/operator-api.md`: what the operator's read mark means.
- `docs/live-testing.md`: hunts for holding across devices, a revised ask's words, the stale offer,
  and the read rule on a real phone (a fling, a scroll, a tap, the keyboard up).
- The phone-thread screenshots (`docs/images/phone-thread-*.png`), retaken for the head's Mark read
  (`scripts/generate-screenshots.sh`).
- The usage skill and generated plugins, and `docs/api/openapi.json`, above.
- Code comments that describe today's rule: `ThreadView.tsx:91-94, 328-332`, `data.ts:283-292`,
  `Messages.tsx:74`, and `Composer.tsx:312-319`.

`ThreadView.tsx` is 1,167 lines; the new parts live in their own modules (`thread-at.ts`, `hold.ts`,
`seen.ts`, `HeldOffer.tsx`, `WaitingWords.tsx`), and `useThread` and `jumpStops` move out with them
where that keeps the page under its size.

## Tests (E2)

At the levels E2 names: **api**, `packages/api`'s unit tests; **store**, through the server's
harness; **web**, the web UI's units, with a fake `IntersectionObserver` in `src/test-setup.ts` that
puts nothing on screen until a test says so, and fake timers; **browser**, `apps/web/e2e/`. No test
asserts wording: the notice's changes and the offer's count are asserted as data or by role.

- **H1.**
  - Web, `threadAt`: a replacement after the point leaves the message live without `replaced_by`;
    one at or before it stays; an answer after the point leaves the ask open with no answer; a
    change of answers after the point leaves the earlier answer live; a withdrawal after the point
    leaves the ask open; `ask_live` at the point for an ask in the span and before it, replaced
    after the point and before the span; nothing after the point is given.
  - Web, the page: with a live draft, a refresh bringing messages changes no message or card and
    shows the offer with the count; a draft opening at an earlier basis holds what came after it;
    with no draft, new messages show as today; when the draft ends, held messages stay behind the
    offer, and with none held the page follows the latest; an address, the file list, and the jump
    reaching a held message move focus to the offer; the jump's stops and count stop at the point; a
    draft adopted from elsewhere with an earlier basis holds again; writing started on a page opened
    at an early message, before the rest loads, keeps the messages as the page showed them once it
    has.
  - Browser: the agent writes while the operator writes; nothing on the page moves; the offer counts
    it; showing it shows it.
- **H2.**
  - Web, `staleChange` and `draftAfter`: each branch moves the words it drops today to `waiting` and
    reports its changes; blank words move nothing; applying twice changes nothing more.
  - Web, the page: showing with nothing to change moves the point and the basis at once; with
    something, the notice comes first, **Keep writing** holds, and **Show them** applies; a message
    arriving while the notice is up updates it rather than applying unseen changes.
- **H3.**
  - Api: a draft without `waiting` parses with it empty; waiting words make a draft non-empty and
    two drafts differ by them.
  - Store: waiting words round-trip; a stored draft saved without them reads with none.
  - Web: the list's Move to ask, Put in reply, and Remove; Send waits while any remain.
  - Browser: the agent revises an ask the operator has picked and written notes on; showing says so,
    clears the picks, and keeps the notes waiting; moved to the revised ask, they send.
- **H4.**
  - Web: a stale refusal keeps the draft, shows the offer with the held count (not the refusal's
    page), and sends nothing more; showing then sending sends at the new point.
  - Browser: the stale-write test (`apps/web/e2e/operator.spec.ts:337-367`) becomes this: send while
    held, shown, sent.
- **Archiving.** Web: Archive all archives through the point and waits only for an ask open at or
  before it; held messages are neither archived nor read.
- **R1, R3.**
  - Web, `SeenTracker`: on screen a second with input is seen; without input is not; input then
    leaving before the second is not; input reaching a marker present and coming on screen within
    the reach counts, one added after the input does not; losing visibility or focus ends the
    stretch; the run stops at the first unseen or unlisted sequence; a tall message counts by its
    end.
  - Web, `useSeen`: the root margin follows the bar floating and resting, rebuilding the observer; a
    replaced message's marker follows its line; archived messages folded have none.
  - Web, the page: opening reads nothing; input and a second read through the run; held messages are
    never read; a tap that leaves the page, and with it makes the last message seen, sends that
    mark; the session log reads as today (its tests unchanged).
  - Browser, as the plan names: opening and waiting reads nothing; a jump the page makes (opening at
    an address) and waiting reads nothing; a scroll that never brings a new message on screen leaves
    it unread while those it did bring are read; scrolling to a message and pausing reads it. Each
    reads the agent's view of the operator's read mark (the audience's `read_through`) through the
    agent harness, and runs in Chromium, whose focus Playwright emulates.
- **R2.** Store: a send raises the read mark through its message (existing). Web: each way of
  archiving sends one `read_and_archive` request through the message it archives through, never
  `POST /t/:id/archive` or a read beside it; a thread kept back says which ask to answer first and
  folds nothing; a failure changes nothing; archiving through the point leaves held messages unread.
  Browser: after Archive through here, Archive all, and After sending's archive, the agent's view of
  the operator's cursor stands at the message archived through, with no message's end on screen to
  read it otherwise.
- **R4.** Web and browser: Mark read on the thread page reads through the newest shown message, the
  point while held.
- **R5, E1.** No version moves, so the existing version tests stand unchanged; the compatibility
  gate passes with the released bridges, refused as before. The descriptions are reviewed, not
  tested, and the OpenAPI document's test holds it regenerated.

Existing tests asserting today's rule change with it: in `ThreadView.test.tsx`, the reading tests
(`:552-640`), and those that read while marking or archiving (`:945, 1312, 1372, 1423, 1596`); in
`Composer.test.tsx`, the stale tests (`:1096, 1219, 1257, 1553, 1807`); and in `operator.spec.ts`,
the stale write (`:337`) and "opening a thread reads it" (`:527`).

## Known limits

- **The hold loads every message from the point.** While a point is held, the span runs through the
  latest (`useThread`'s `hold`, `apps/web/src/views/thread/loading.ts`), however many messages
  arrived after it, since the view at the point and showing what arrived need every one. A draft
  left for long on a busy thread loads that much once it is opened again: a page opening on a draft
  shows "Loading…" until the whole span from the point has loaded, in requests of 100 messages one
  after another (`requestLimit`, `loading.ts`), and a failure offers Try again, which loads it all
  again.
- **A thread written to through every read of a load** fails that load: a span loaded in several
  requests is read again while the thread's latest moves between them, up to `rereadLimit` times
  (`loading.ts`), and then the page keeps what it showed, saying the thread kept changing, until a
  later refresh loads it; a page opening on such a load shows that failure with Try again.
- **A tab on an older bundle** reads a draft through its own schema and saves it back without the
  parts it does not know, `waiting`, a replacement's `loaded`, and `basis_as_of` among them, as with
  the pull requests and branches drafts gained before (the drafts LLD). Words waiting are then lost
  from that save on, Remove or an ending keeps every link, which loses nothing, and a page that
  opens the draft shows it at its bare point.
- **A lost answer to a send that landed** leaves the page's remaining words on the draft's old basis
  (`holder.ts`, the send's `replaced(left)`), which brings the page back to that point, so the next
  send is refused once and offers what arrived, the operator's own message among it. The read names
  only the write's request id, not the message it wrote, so the page cannot move the point there
  without asking the server for more.

## HLA claims the code refines

1. **What covers the messages.** The HLA's root margin leaves out "the sticky header and composer",
   rebuilt as the composer's height changes (`--thread-bar-height`). At HEAD the thread page has no
   sticky header, the composer's Send row never lies over the messages (`styles.css:2001-2013`), and
   what floats over them is the thread's bar, whose height `--thread-bar-height` holds
   (`ThreadBar.tsx:9`; `action-bar.tsx:33`) and which rests in place while a text field has focus or
   on a short screen (`styles.css:1535-1551`). The margin is the bar's, while it floats.
2. **Input while on screen.** A wheel turn or a key fires before the page moves, so read literally,
   the scroll that brings a message on screen never reaches it, and the plan's browser test
   "scrolling to a message and pausing reads it" would fail until the next input. This design lets
   input reach markers already on the page that come on screen within half a second; markers added
   after the input (opening, new or shown messages) never count, which keeps the plan's other three
   tests and ruling 5. See question 2.
3. **The span.** The HLA extends the span "at least through the point". It runs through the latest
   while a point is held, which makes `threadAt` exact for answers to asks before the span, lets H2
   judge without a load, and is what the span already does unless opened early.
4. **The jump and Archive all read roll-ups.** The jump's ask stops and count come from the head's
   roll-ups (`ThreadView.tsx:252, 262-265`), and Archive all waits on every open ask (`:491`). Held,
   both would reach past the point, so they take the view's asks and the earliest open ask's place
   instead, as above.
5. **The point across devices** is the page's own while the words agree, the draft's `basis` being
   where a page opening or loading it starts, as of its `basis_as_of` when it has one, since P1
   merges drafts that differ only in basis (`packages/api/src/drafts.ts:312-318`;
   `use-draft.ts:486-487`). This keeps the HLA's "holds across reloads and devices", the thread
   showing as the writing page showed it, and means neither device moves when the other shows.

The rest stands as the HLA says it, with its line numbers moved: `extend` is at
`ThreadView.tsx:182-203`, the reading call at `:336-350`, `staleChange` at `writer.ts:272-346`, the
stale check at `threads.ts:884-893`, the missed messages at `Composer.tsx:577-599`, and a write's
read mark at `threads.ts:372`.

## Questions for the lead, answered

1. **The version.** R5 asks for a version that says the operator's cursor changed meaning, and the
   actor API's general API takes version 10. Which carries it? **Answered** by the operator (ruling
   6, and the actor API's ruling 11): the change ships inside the general API's version 10, with no
   version of its own.
2. **Input that brings a message on screen** (refinement 2): is half a second's reach for markers
   already on the page within ruling 3 ("scrolling, tapping, clicking, or typing while the message
   is there"), or does it go to the operator? Without it, a message scrolled to reads at the next
   input instead. **Answered:** accepted, as within ruling 5.
3. **A held message named by an address** moves focus to the offer rather than showing what arrived.
   Showing would be the operator's act of opening the address, but could clear their picks without
   the notice; the offer keeps one way in. Agreed? **Answered:** agreed.
4. **A draft from elsewhere with an earlier point** hides messages this page showed, since the page
   then shows the thread at the draft's point. The alternative, judging the loaded draft against
   what this page showed and saying what changed, needs a second notice path. Accept the first?
   **Answered:** accepted, one rule.
5. **Mark read's key.** The list marks read with `I`; the thread page could take the same key beside
   its `U`. Add it, or leave the button alone? **Answered:** add `I`, with the shortcut help and the
   docs.
