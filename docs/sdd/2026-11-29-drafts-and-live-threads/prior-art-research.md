# Drafts and live threads: Prior art

<!-- cspell:ignore Autoscrolling beforeunload bfcache collab googleblog keepalive merill nngroup pagehide pageshow precedented prosemirror Qualtrics surveymonkey thenextweb unrequested visibilitychange WCAG workspaceupdates Zulip -->

- Date: 2026-11-29
- Requirements: [FRD](frd.md)
- Sources fetched on 2026-11-29. Grades in the table at the end: A official docs, standards, or
  product source code; B official blog, changelog, release notes, or staff forum posts; C
  third-party or community.

## Summary

- **Synced drafts are the norm.** Google Chat, Linear, Slack, and Gmail keep drafts on the server
  and follow the person between devices, private to them, often in a list shown only when non-empty.
  Informs D3 and D6.
- **Only Discourse documents two devices editing one draft:** a sequence number on every save, and a
  refused stale save reported as a conflict, rather than silent last-write-wins. Informs D5.
- **Autosave without a leave prompt** is what Apple's HIG and NN/g recommend, with visible saved
  state and a deliberate discard; `beforeunload` prompts are unreliable on phones. Informs D4.
- **Expiry** ranges from 30 days (Google Chat) to 180 (Discourse). Informs D8 and open question 2.
- **Holding new content behind a bar** has precedent (X's counter bar, Discourse not auto-scrolling)
  and accessibility support (WCAG 2.2.4 and 3.2.5 against unrequested changes). Informs H1 and H2.
- **Read tracking** that is honest to the other party uses time on screen with focus (Discourse,
  Teams), or says plainly that a receipt means "marked as read" (Zulip). Informs R1 to R5 and open
  question 1.
- **A changed question** keeps the answer's words and clears only picks whose option changed (Google
  Forms), while discarding answers outright is a known anti-pattern (SurveyMonkey). Informs H3,
  which keeps the words and clears every pick visibly rather than matching options.

## 1. Server-synced drafts

- **Gmail.** "Drafts are saved automatically. To find a draft, go to the label named Drafts" [G1].
  Drafts are mailbox items, so they follow the account. Save cadence and two-device conflict
  handling are not documented; one community report describes a draft reverting to an older version
  after switching computers [G2], which is what silent last-write-wins looks like.
- **Google Chat (closest analog, shipped Sept 2026).** Drafts are "synchronized across your
  devices", "saved per conversation", listed together in "the drafts shortcut", and "retained for up
  to 30 days" [GC1]. No conflict handling described.
- **Slack.** Unsent text "will automatically save as a draft"; the "Drafts & sent" view has Drafts,
  Scheduled, and Sent tabs, with bulk delete via Edit [S1]. The help center does not state sync, but
  release 25.02.30 fixed "Drafts and scheduled messages were not syncing from the Android app to
  desktop" [S2], so sync is intended. Conflict handling and expiry are undocumented.
- **Microsoft Teams.** A "Drafts quick view" (desktop, GA March to April 2026) gathers unsent drafts
  from chats and channels [T1]. Cross-device sync is undocumented; community threads ask for it
  [T2].
- **Discourse (best documented).** Drafts live on the server under a draft key with a
  `draft_sequence`. The composer saves 2 s after typing pauses, forces a save if 15 s have passed
  during continuous typing, and fires a `sendBeacon` save on `beforeunload` [D1]. Each save sends
  the client's sequence; on a match the server increments it, on a mismatch it refuses the save and
  reports a conflict ("Draft is being edited in another window") [D2]. Drafts are listed under the
  profile's Activity > Drafts; `delete_drafts_older_than_n_days` defaults to 180 [D1]. Known pain: a
  concurrent-save bug that lost content, overwrites when moving between devices, and only one reply
  draft per topic [D3].
- **GitHub.** Pending review comments are server-side: "pending and only visible to you", editable
  until submitted, and "Discard review" cancels all of them [GH1]. Ordinary comment boxes use
  GitHub's `session-resume` library: `sessionStorage`, restored only in the same tab ("excludes
  separate tabs"), "Not designed for persisted crash recovery" [GH2].
- **Linear.** "Saved drafts will persist on logout and are available across devices" [L1]; "Drafts
  are saved across all clients, so you can start an issue or a comment on one device and finish it
  on another", on a drafts page shown in the sidebar "only when you have existing drafts" [L2].
  Unsent comments are visible on the issue and in Drafts [L3].
- **Zulip.** The help center says drafts are "local to your client, and are not synced to other
  devices and browsers"; closing compose saves a draft once 3 or more characters are typed [Z1]. The
  API has server drafts synchronized via `drafts` events, but the web app implementation is still
  pending [Z2].

Patterns: synced drafts are now the norm (Google Chat, Linear, Slack). The list is a dedicated view,
often shown only when non-empty (Linear, Google Chat). Expiry ranges from 30 days (Google Chat) to
180 days (Discourse). Only Discourse documents conflict handling: an optimistic sequence number that
refuses stale writes. Drafts are private to their author everywhere.

What this suggests for Agention: keep one server draft per thread, holding everything staged in it,
and one per session for a new thread, each with a revision number, reject stale writes with a
non-modal "edited on another device" notice rather than overwriting silently, debounce around 2 s
with a maximum interval, never expose drafts to agents, and decide and document an expiry (or none).

## 2. Autosave versus "save or discard?" on leaving

- **Apple HIG.** "Help people be confident that their work is always preserved unless they cancel or
  delete it. In general, avoid making people take an explicit action to save their work." With
  autosave on, an unsaved-changes dot "is confusing, because it implies that people need to take
  action"; remove "Edited" as soon as autosave occurs [AP1].
- **NN/g.** Autosave needs visible feedback ("visual feedback must be displayed for every process a
  system undertakes") and should "allow users to revert their changes easily" [N1]. Forgiving
  defaults include "autosaving and confirming with users before they exit a page with unsaved
  changes" [N2]. Confirmation dialogs belong to serious, irreversible actions; overuse trains
  click-through, and the button should say "Discard", not "OK" [N3].
- **Browser limits.** `beforeunload` needs sticky activation, shows only a generic browser string,
  and "is not reliably fired, especially on mobile platforms"; add it only while unsaved changes
  exist; `visibilitychange` "provides a more reliable signal for when to save" [M1]. The hidden
  state is "often the last state change that's reliably observable"; avoid `unload`; `pagehide` with
  `persisted` distinguishes bfcache from termination [M2]. Never use `unload`; after `pageshow` with
  `persisted` true, refresh the page's data because it may be stale [M3].

What this suggests for Agention: the operator's choice matches platform guidance. Save on debounced
input and on `visibilitychange` to hidden (a keepalive `fetch` or `sendBeacon`), show a quiet
"Saved" state, make Discard deliberate (confirm or undo), and refetch drafts and thread state on a
bfcache restore. A `beforeunload` guard is useful only while a save is in flight or has failed.

## 3. Holding live updates while composing

- **X/Twitter (Nov 2021).** "Now you can choose when you want new Tweets to load into your
  timeline", via a counter bar at the top, after complaints about posts vanishing mid-read [X1].
- **Discourse.** New posts append live without auto-scrolling: "Autoscrolling can be mighty
  annoying, it interferes with reading" (staff, 2015); a non-modal "someone replied" bubble was
  planned [D4].
- **Slack (older mobile help).** A blue bar appears when unread activity exceeds the screen; tap to
  jump to the oldest unread, or close it to mark the channel read; a red line marks the oldest
  unread [S3].
- **GitHub.** Issues and PRs auto-update with new comments [GH3]; the diff tab says when it is out
  of date [GH4]. Nothing documents holding updates while a comment is being typed; users report
  missing comments that arrive mid-reply [GH5].
- **Accessibility.** WCAG 2.2.4 (AAA): "Interruptions can be postponed or suppressed by the user",
  so readers are not disrupted mid-read [W1]. WCAG 3.2.5 (AAA) lists moving focus as a change of
  context and recommends "a mechanism to request an update of the content instead of updating
  automatically" (G76) [W2]. `role="log"` is implicitly `aria-live="polite"`: append, and do not
  move focus out of the input [M4].
- **Scroll position.** CSS scroll anchoring (`overflow-anchor: auto`, on by default) keeps the
  viewport steady when content is inserted above it; Baseline "Newly available" since Sept 2026
  [M5].

What this suggests for Agention: the held bar is well precedented and is the accessible choice.
Reveal held messages only on an explicit tap, keep focus and caret in the composer, announce the
count politely, and rely on scroll anchoring (with a manual fallback on older browsers).

## 4. When messages count as read

- **Discourse.** A one-second tick logs time for on-screen posts (partially visible counts), only
  "if Discourse has focus"; tracking pauses after 3 minutes without scrolling; time is capped at 6
  minutes per post per view; batches flush every 60 s (`flush_timing_secs`), with unread posts sent
  immediately and a flush on navigation [D5]. A post must stay on screen a few seconds, scaled by
  length, before it counts as read [D6].
- **Zulip.** Setting "Automatically mark messages as read": Always, Only in conversation views, or
  Never. Jumping to the bottom marks the whole view read [Z3]. Read receipts "reflect whether or not
  someone has marked a message as read" (including bulk), and users can hide theirs [Z4].
- **Slack.** "When I view a channel" offers "Start at the newest message but leave the unseen
  messages unread" alongside two mark-on-open options [S4]; on mobile, swipe to mark read [S1].
- **Teams.** "Seen" requires the recipient to be active in the chat; quick entry points such as a
  profile or banner notification do not mark a message seen; receipts are reciprocal [T3].
- **Mail clients.** Gmail offers manual mark read or unread [G3]. Classic Outlook has "Mark items as
  read when viewed in the Reading Pane" with "Wait n seconds" [O1].
- **Technique.** Combine Intersection Observer thresholds with `visibilitychange` to pause timers in
  hidden tabs; another window covering the browser does not pause them [M6].
- **Accessibility (inference, not sourced).** Dwell thresholds penalize slow readers and
  magnification users, and viewport-based tracking assumes visual reading. An explicit "mark read to
  here" and "answering implies read" keep the signal achievable without timing.

What this suggests for Agention: R1 matches Teams and the Zulip caveat. Because agents act on the
read cursor, treat it as a contract: advance it only on dwell with the page visible and focused, an
explicit mark, or an operator reply or answer, and never on render, previews, notifications, or
background tabs.

## 5. Preserving an in-progress answer when the question changes

- **Google Forms.** Autosaved draft responses (30 days, tied to the account) survive owner edits
  selectively: a deleted question deletes its answer; a changed selected option is "no longer
  selected in your draft"; changed wording or other options leave the answer unaffected; changed
  branching may cut off pages [F1].
- **SurveyMonkey (anti-pattern).** Editing a live survey refreshes the page for active respondents
  and "their responses won't be saved"; they are told to retake it [SM1].
- **Qualtrics.** Changing answer choices after collection invalidates data; renaming a choice
  reassigns earlier responses; adding is safe, deleting harmful, hiding preferred [Q1].
- **Collaborative editors.** ProseMirror rebases local unconfirmed steps on top of remote steps and
  resubmits them, never discarding local work [PM1].

What this suggests for Agention: carry notes over verbatim; carry a pick only when the option still
exists unchanged (stable option identity), otherwise clear it visibly, never silently remapping;
show the operator what changed between the old and revised ask; do the carry-over on the server so
every device agrees.

## Sources

| ID  | Source                                                                                                        | Supports                                                | Grade |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----- |
| G1  | support.google.com/mail/answer/9259768                                                                        | Gmail drafts auto-saved, Drafts label                   | A     |
| G2  | support.google.com/mail/thread/12678701                                                                       | Draft reverted after switching computers                | C     |
| G3  | support.google.com/mail/answer/12516                                                                          | Gmail manual mark read or unread                        | A     |
| GC1 | workspaceupdates.googleblog.com/2026/09/pick-up-where-you-left-off-with-persistent-drafts-in-Google-Chat.html | Chat drafts synced, per conversation, 30 days, shortcut | B     |
| S1  | slack.com/help/articles/201457107                                                                             | Slack auto drafts, Drafts & sent, swipe to read         | A     |
| S2  | slack.com/release-notes/android (25.02.30)                                                                    | Draft sync fix Android to desktop                       | B     |
| S3  | slack1447178842.zendesk.com/hc/en-us/articles/360000559423                                                    | Older mobile unread bar behavior                        | C     |
| S4  | slack.com/help/articles/360043037853                                                                          | "When I view a channel" options                         | A     |
| T1  | mc.merill.net/message/MC1223827 (Microsoft message center mirror)                                             | Teams Drafts quick view, rollout                        | B     |
| T2  | learn.microsoft.com/en-ca/answers/questions/5894672                                                           | Users report drafts not syncing                         | C     |
| T3  | support.microsoft.com (Teams read receipts, 533f2334)                                                         | Seen rules, quick entry points, reciprocity             | A     |
| D1  | github.com/discourse/discourse composer.js, site_settings.yml (main)                                          | 2 s debounce, 15 s max, beacon, 180-day expiry          | A     |
| D2  | meta.discourse.org/t/150826/18 (Saffron, 2020)                                                                | Draft sequence conflict refusal                         | B     |
| D3  | meta.discourse.org/t/217981, /t/150826                                                                        | Concurrent-save bug, device overwrites                  | B/C   |
| D4  | meta.discourse.org/t/32349 (2015)                                                                             | No auto-scroll, planned reply bubble                    | B     |
| D5  | meta.discourse.org/t/115790 (Saffron, 2019)                                                                   | Read tracking tick, focus, idle, flush                  | B     |
| D6  | meta.discourse.org/t/254542                                                                                   | Few-second dwell scaled by length                       | B     |
| GH1 | docs.github.com reviewing-proposed-changes-in-a-pull-request                                                  | Pending review comments private, discard                | A     |
| GH2 | github.com/github/session-resume                                                                              | sessionStorage, same tab only                           | A     |
| GH3 | github.blog/2012-06-25-auto-updating-comments                                                                 | Live comment updates                                    | B     |
| GH4 | github.blog/2013-03-13-better-live-updates                                                                    | Out-of-date diff notice                                 | B     |
| GH5 | discourse.llvm.org/t/75382                                                                                    | Comments missed while replying                          | C     |
| L1  | linear.app/changelog/2023-05-11-issue-drafts                                                                  | Drafts across devices                                   | B     |
| L2  | linear.app/changelog/2024-08-08-project-dependencies                                                          | Drafts across clients, page when non-empty              | B     |
| L3  | linear.app/docs/comment-on-issues                                                                             | Unsent comments in Drafts                               | A     |
| Z1  | zulip.com/help/view-and-edit-your-message-drafts                                                              | Drafts local, not synced                                | A     |
| Z2  | zulip.com/api/create-drafts                                                                                   | Server drafts API, web app pending                      | A     |
| Z3  | zulip.com/help/marking-messages-as-read                                                                       | Mark-as-read settings                                   | A     |
| Z4  | zulip.com/help/read-receipts                                                                                  | Receipt means marked read, privacy toggle               | A     |
| AP1 | developer.apple.com/design/human-interface-guidelines/file-management                                         | Avoid explicit save; unsaved dot                        | A     |
| N1  | nngroup.com/articles/efficiency-vs-expectations (Harley, 2015)                                                | Autosave feedback, easy revert                          | B     |
| N2  | nngroup.com/articles/serial-task-switching                                                                    | Autosave plus exit confirmation                         | B     |
| N3  | nngroup.com/articles/confirmation-dialog                                                                      | Reserve dialogs, "Discard" label                        | B     |
| M1  | developer.mozilla.org Window/beforeunload_event                                                               | beforeunload limits, use visibilitychange               | A     |
| M2  | developer.chrome.com/docs/web-platform/page-lifecycle-api                                                     | Hidden is last reliable event, pagehide                 | A     |
| M3  | web.dev/articles/bfcache                                                                                      | No unload, refresh on pageshow persisted                | A     |
| M4  | developer.mozilla.org ARIA log_role                                                                           | Chat log polite live region, no focus move              | A     |
| M5  | developer.mozilla.org CSS overflow-anchor                                                                     | Scroll anchoring, Baseline 2026                         | A     |
| M6  | developer.mozilla.org Timing_element_visibility                                                               | IO plus visibilitychange dwell timing                   | A     |
| W1  | w3.org/WAI/WCAG22/Understanding/interruptions                                                                 | Postpone or suppress updates                            | A     |
| W2  | w3.org/WAI/WCAG22/Understanding/change-on-request                                                             | Focus change is context change, G76                     | A     |
| O1  | support.microsoft.com manage-when-items-are-marked-as-read                                                    | Outlook wait n seconds                                  | A     |
| X1  | thenextweb.com/news/twitter-fixes-auto-refresh-issue-disappearing-tweets                                      | Tweet counter bar, Nov 2021                             | C     |
| F1  | support.google.com/docs/answer/10952360                                                                       | Forms draft survives owner edits selectively            | A     |
| SM1 | help.surveymonkey.com/en/surveymonkey/manage/editing-live-surveys                                             | Live edit loses responses                               | A     |
| Q1  | qualtrics.com/support testing-and-editing-an-active-survey                                                    | Choice edits invalidate data                            | A     |
| PM1 | prosemirror.net/docs/guide/#collab                                                                            | Rebase local steps over remote                          | A     |

## Refuted or do not rely on

- "Zulip syncs drafts across devices": refuted for the web app [Z1]; only the API syncs [Z2].
- "Gmail autosaves every 20 seconds": community claim only; no official cadence found.
- "Gmail can mark read after N seconds or Never": not found in official help; Outlook has it [O1].
- "Google Chat caps drafts at 100": appeared in a search snippet, not in the official post [GC1].
- "Linear keeps drafts 6 months": unverified on current pages.
- "Teams drafts sync across devices": undocumented; community says unreliable [T2].
- "GitHub holds live updates while you type": no evidence; reports suggest the opposite [GH5].
- "Discourse shipped a new-replies bubble": planned in 2015 [D4], not verified as shipped.
- "`beforeunload` is a reliable last save on mobile": refuted [M1, M2].
- Current Slack desktop "new messages" bar details: only an older mobile article [S3].
