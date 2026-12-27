# The web UI

This page describes the web UI you answer your agents in, control by control: the thread list, a
thread, the sessions view and Settings, with the Markdown messages are written in, groups and tags,
saved views, and the keyboard shortcuts. The [operator guide](operator-guide.md) covers installing,
running and connecting an instance, and the settings each feature needs.

The web UI is laid out for a phone first and follows the browser's light or dark setting. With a
mouse or a trackpad, its controls and spacing are more compact than on a touch screen. Every view
refreshes itself every 10 seconds while it is visible, and as soon as you return to it.

The top bar, with the server's name, the views' tabs, and **New thread**, stays at the top of the
screen as the page scrolls beneath it, on a phone and a desktop alike, except on a screen too short
to spare it the room, such as a phone held sideways, where it scrolls away with the page.

The tabs, **Threads**, **Sessions**, and **Settings**, take you between the views. From another tab,
**Threads** and **Sessions**, and `g` then `t` or `s`, return to the view as you last left it while
you stay signed in on the page: the thread list with its filters, order, grouping, and search, and
any thread open from it, or the sessions as you arranged them, and any session open. From a thread
or a session they go to the list it was opened from, as `u` does, and on the list itself they open
it afresh, the thread list with no filter on, each as you last arranged it. A thread you open in the
page, from the list, a link in a message, **New thread**, or a notification, keeps the thread list
you were last on; one you open by its address, or in a new window, returns to the list with no
filters. Reloading the page keeps the view on screen as it is.

This browser remembers the order and grouping you last chose, in **Threads** and in **Sessions**
apart, the defaults included once you choose them, and uses them whenever an address names neither:
as you open Agention, in a new window, from the server's name in the top bar, and by links between
the two views. The page's address then names them, so it stays as it is while another window chooses
otherwise. An address that names an order or a grouping, as a bookmark or a saved view does, shows
what it names, any part it leaves out at its default, and changes nothing the browser remembers.
Each browser remembers its own, so your phone and your computer can differ.

On a screen at least 1024 pixels wide at the browser's usual text size, a desktop's, **Threads**
shows the thread list and the thread you open side by side across the window, the list on the left;
on a narrower screen, or with text enlarged until they no longer fit, it shows one at a time, as on
a phone. Resizing the window across that width keeps the thread you have open as it is, with
anything you were writing or attaching. Side by side, each thread keeps its own address, so **Back**
and **Forward** move between the threads you opened, and back to the list with none open. The list
stays as you set it, its filters, order, folds and scroll, as threads open beside it and as you go
back and forward; the row of the thread open is outlined, and choosing it again takes you to the
thread; and choosing another order or filter keeps the thread open. The thread scrolls with the page
while the list stays in view, scrolling on its own. One at a time, the list waits behind the thread
as you left it, its filters, order, folds, selection, and scroll, dropping a search you were still
typing as you opened the thread. Going back to the list from a thread, with its **Threads** button,
**Back**, `u`, or `Esc`, puts focus on the row of the thread you left, and on a phone the list is
where you left it. Should that row leave the list, as a thread you read leaves a list of the unread,
or should any row holding focus leave it, focus moves to the row in its place; should another list
take the list's place, as going back to a list with other filters does, focus moves to the page's
heading. Opening a thread, from the list, with **Thread above** or **Thread below**, or as archiving
or sending moves you on, puts focus on its heading once it has loaded, on a phone too, unless you
have moved focus elsewhere while it loaded.

Side by side, a divider between the list and the thread sets how wide the list is. Drag it to give
the list more or less of the window's width, or focus it with `Tab` and move it with the left and
right arrow keys, `Home` to make the list its narrowest and `End` its widest; double-click it, or
press `Enter` while it has focus, to return the list to its usual width. The pointer turns into a
resize arrow over it, and it shows as a line while the pointer rests on it or it has focus from the
keyboard. The list stays at least as wide as a phone shows it and leaves the thread room to read, as
the window narrows too. This browser keeps the width you choose, for the sessions' rows beside a
session as well, and a phone's single pane has no divider.

**New thread**, at the right of the top bar beside the views' tabs, and above them beside the
server's name on a phone, starts a thread on any session from wherever you are. It opens a list of
every session to pick from, under its group in your order with no group last, each agent's sessions
by name, as the sessions view arranges them, with each session's title; typing narrows it by agent,
session, group or title. While the thread list, or a thread opened from it, is on screen and the
list has a filter on that narrows sessions, by agent, session, group, tag or topic, the sessions it
keeps come first, under **Current filter**, and every other session after them, under **Other
sessions**. When the server's list of sessions leaves some out, as it does past its first agents or
an agent's first sessions, the list says so, and finding no match means no listed session matches.
Picking a session opens the same new thread sheet as its **New thread** option in the sessions view
([The sessions view](#the-sessions-view)), with its draft, following the session as the list
refreshes; if a later list leaves the session out, the sheet says it cannot tell whether the session
will see the thread soon.

Where a thread is, its agent, its session and its topic, shows each part behind a small badge: **A**
for the agent, **S** for the session and **T** for the topic; holding the pointer over a badge names
it. A topic is a name like an agent's or a session's, such as `auth`, and belongs to its session:
beside its session it shows alone, and elsewhere as `session/topic`.

## The thread list

**The thread list**, **Threads**, shows every thread you have neither archived nor snoozed. The
**Threads** tab counts those holding a message you have not read, the threads the **Unread** filter
keeps with no other filter on, and reading or archiving them clears the count. The list's head is
one row of icon controls: **Saved views**, a bookmark, which opens your saved views, as
[Saved views](#saved-views) describes; **Search**, a magnifying glass; **Filters**, a funnel with
the number of filters that are on; **Sort**, the order the list is in, beside a checkbox, an arrow
pointing up, that reverses it; **Group**, how the list is grouped; and, while it is grouped, **Fold
all** and **Unfold all**, set off at the row's right end, as described below for a grouped list.
Holding the pointer over one names it, and **Search**, **Sort**, and **Group** each carry a dot
while set to anything but their default. Where the list has room, as in a tablet's window or beside
a thread on a wide screen, **Sort** and **Group** show their choice beside their icons, and with
more room every button but **Saved views**, **Fold all**, and **Unfold all** shows its words.
**Sort** and **Group** are pick lists, and here as everywhere in the web UI the lower corner of such
a compact control says what kind it is: a small down caret marks a pick list, which opens its
choices and changes nothing until you choose one; a small box marks a checkbox, hollow while it is
off and filled, with the control tinted and outlined, while it is on; and a button, which acts when
pressed or opens a dialog or a menu of things to do, has nothing there.

`Esc` on any of the head's controls, other than the open search field, puts focus back on the list,
and so does choosing an order in **Sort** or a grouping in **Group**, once the list it chose shows:
on the thread or header that last had focus there, if the list still shows it, or else, beside an
open thread, that thread's row, or else the first thread or header. The list's keys then act again.
An order or a grouping chosen with the arrow keys on the closed pick list, as some browsers do,
leaves focus on it, so the arrows go on through the choices; `Esc` then returns to the list.

As the list refreshes, it holds its place as threads and sessions move past what you are looking at;
at the very top of the list, what arrives shows there.

### Search, sorting, grouping, and filters

- **Search** opens the search field in the row's place, holding the search on, such as
  **"release"**, which its chip shows, with focus in it; this is where you change the search. Its
  cross, or Escape, closes it, applying what you typed at once, and so does Enter. Text the search
  cannot take keeps the field open on Enter, and closing the field puts back the search that was on.
- **Sort** orders the list by:
  - **Priority**, the default: the threads with asks open to you first, each by the most pressing of
    its asks: by priority, then those blocking the agent's work, then by the earliest answer-by,
    then the oldest ask. The rest follow, latest message first.
  - **Due**: the threads with an open ask that has an answer-by first, soonest first; then the other
    threads with open asks, as **Priority** orders them; then the rest, latest message first.
  - **Effort**: the threads with an open ask that says how long answering takes first, quickest
    first, those alike as **Priority** orders them; then the other threads with open asks, as
    **Priority** orders them; then the rest, latest message first.
  - **Latest message**: every thread by its latest message, newest first.
  - **Created**: every thread by when it began, newest first, which is the order of the threads'
    numbers.
- The checkbox beside **Sort**, an arrow pointing up, reverses the order: it is on, its corner box
  filled, while the order is reversed. Its name, which it shows in words where there is room, is
  what turning it on gives, on or off: **Least pressing first** for **Priority**, **Latest first**
  for **Due**, **Longest first** for **Effort**, and **Oldest first** for **Latest message** and
  **Created**. Reversing turns around the threads the order ranks: for **Priority** those with asks
  open to you, for **Due** those whose ask has an answer-by, for **Effort** those whose ask says how
  long it takes, and for **Latest message** and **Created** every thread. The threads it does not
  rank still follow them, as before. Choosing another order starts it in its own direction.
- **Group** shows the list **Flat**, the default, or folded under headers: by **Group**, each
  session group's sessions under its header when the list holds two or more groups, those in none
  under **No group**, and each session as **Session** folds it; by **Session**, each session's
  threads under its header; by **Topic**, each session's threads under its header, and under their
  topics' when they carry two or more, those without one under **No topic**; or by **Agent**, each
  agent's threads under its header, and under their sessions' when it has two or more. Groups,
  sessions, topics, and agents come in the order of their first thread. Every session the list holds
  has its header, up to 500, whether or not any of its threads has loaded. A session loads its own
  threads once it is expanded and near the screen, a page at a time, with **Show more** at its end
  while it holds more; one under a collapsed header, its own or an agent's or a group's above it,
  loads nothing, so after **Fold all** the list shows no threads and its sessions load none. As the
  list refreshes, only the sessions expanded and near the screen load again; any other does once it
  is next expanded and near. When the list holds more than 500 sessions, it ends by saying so, and a
  filter narrows it to the rest. Each header shows all its group holds, collapsed or not, and before
  any of it has loaded: how many threads, the closed envelope with how many are unread or the open
  envelope when none is, **Blocked on you** when an agent's ask blocks its work on your answer, the
  highest priority of an open ask, the archive box when all are archived, and, in the warning's
  color on a session's or an agent's header while it is quiet, **last seen** and when, or **never
  seen** (an agent is quiet while every session it shows is). A session group's header adds up its
  sessions'. A header's name, and each of those marks a filter matches, is a link that adds what the
  header heads (its group, session, topic, or agent) and the mark's own filter to the filters on,
  keeping the others, the order, and the grouping: the name and the count keep all its threads, the
  envelope its unread ones, **Blocked on you** those blocking an agent on your answer, and the
  priority those with an ask at that priority. While a filter on open asks is on, **Blocked on you**
  and the priority link nowhere, since they count every open ask of the threads shown while those
  filters keep a thread for one ask meeting them all. **No topic**, which no filter names, the
  archive box, and **last seen** link nowhere. A session's header, whichever way the list is
  grouped, follows its name with a small arrow of its own, which opens the session's page in the
  sessions view; an agent's, a topic's, and a group's have none. The chevron before a header's name
  collapses everything under it or expands it again, as a click anywhere else on the header does but
  on a link. Every header starts expanded, and this browser keeps the ones you collapse, for each
  way of grouping, a session group's however you rename it. **Fold all**, two chevrons pointing
  together, folds every header, at every level, at once, and **Unfold all**, two chevrons pointing
  apart, unfolds them all. They stand at the right end of the list's head, after its other controls,
  as the room that row leaves them allows: both side by side where it has room for both, as on a
  desktop; where it has room for one, as on many phones, one button in their place, **Fold all**
  while any header the list holds is expanded, at any level and whether or not a folded header hides
  it, and **Unfold all** once every one is folded; and where it has room for neither, both on a line
  of their own beneath the row. While the search field takes the head's row, they give way to it,
  and `z` then `m` or `r` still fold or unfold the list. A header that arrives afterwards, as a
  session's threads load under their topics or a new group, session, topic, or agent appears,
  arrives folded after **Fold all** and unfolded after **Unfold all**, until you fold or unfold it
  on its own, so unfolding one header after **Fold all** shows the headers under it folded, and you
  open the list a level at a time. This browser keeps what they did with the rest of the folds, for
  each way of grouping. Nothing folded loads: a session under a collapsed header keeps what it had
  loaded, which shows again at once as you expand it.
- Every way of narrowing the list is a filter. Different filters combine, each narrowing what the
  others keep; several values chosen in one filter, such as two agents, each keep their own threads.
  **Filters** opens a sheet holding them all, each a row of choices whose first turns it off, and
  each value not chosen shows in parentheses how many threads it keeps with every other filter as it
  is, which for a filter taking one value is how many the list would hold if you chose it:
  - **Search** keeps the threads whose title holds every word you type, or one of whose messages
    does in its text and details, each as the start of a word, ignoring case and accents. A message
    you or an agent replaced no longer matches; its replacement does. A word naming a thread by its
    number, such as `#123`, or a message of it, such as `#123.4`, also keeps that thread while your
    other words, if any, match it: `#123` alone shows thread #123 beside the threads that mention
    it, and `#123 release` those of them that hold "release". Such a number matches whole, so `#12`
    finds no mention of 123. It applies once you pause typing, or at once on Enter or on choosing
    another filter, order, or grouping, which keeps it. A link or Back that shows another list
    before then drops it. The head's search field and this one are the same search: typing in either
    shows in both. Text the search cannot take, such as a tab or an invisible character, stays in
    the box, which says why, and the list stays as it was, until you choose another filter, order,
    or grouping, which drops it. An agent's own search of its threads looks at titles alone.
  - **Status** keeps the threads of one status, which rolls up the asks on their messages: **Open**
    while one waits for your answer; **Answered** once none does and you answered or declined at
    least one; **Withdrawn** when the agent withdrew every one; and **None** for a thread that asks
    nothing. Beneath it, the properties of open asks: **Type**, any of **Decision**, **Review**,
    **Merge**, and **Action**, what an ask wants of you ([Asks and replying](#asks-and-replying)),
    each a checkbox under its type's icon, showing its count whether checked or not; **Priority**,
    any of **Urgent**, **High**, **Normal**, and **Low**, each a checkbox keeping the asks at that
    priority alone, so checking **Urgent** and **High** keeps both, and each showing its count
    whether checked or not; **Impact**, **Blocking** where the work the ask is for waits on your
    answer while the agent carries on with other work, or **Assuming** where it goes on under an
    assumption; **Due**, **Overdue** past its answer-by; and **Effort** at most **Quick** (a glance,
    about two minutes), **≤15m** or **≤1h**, which keeps only asks whose agent said how long
    answering takes. Together they keep the threads with one open ask that meets them all, and any
    of them keeps only open threads, so **Status** shows **Open** while one is on: choosing one
    under another status chooses **Open**, and choosing any other status turns them all off.
  - **Settled**: **Show**, the default, shows Settled threads among the rest; **Only** keeps them
    alone, and **Hide** leaves them out. A thread is Settled while its latest message settles it, as
    [A thread](#a-thread) describes.
  - **Read**: **Unread** keeps the threads with messages you have not read, and **Read by agent**:
    **Unread** those with a message of yours the agent has not read yet, and **Stranded** those
    among them whose agent is not there to read it, as
    [Running the server](operator-guide.md#running-the-server) says.
  - **Draft**: **Show**, the default, shows the threads you have a draft of a reply to among the
    rest; **Only** keeps them alone, archived ones included, so a draft on a thread you archived is
    still found, and **Archived** shows **Show**, unavailable, while it is on; **Hide** leaves them
    out. It reads the drafts the server holds, not a copy this device has yet to save. **Only**
    finds a snoozed thread's draft too.
  - **Snoozed**: **Hide**, the default, leaves the threads you snoozed out of the list, as every
    list but the **Draft** filter's **Only** does until their snooze ends; **Only** keeps them
    alone, archived ones included, and **Archived** shows **Show**, unavailable, while it is on.
    Each row then says, beneath it, **Snoozed until** its wake time, with **Unsnooze**, which ends
    the snooze now and takes the row off this list. A saved view keeps it, as it keeps any filter.
  - **Agent**, **Session** and **Topic**, each beside its badge, open a list of the agents, the
    sessions or the topics holding a thread, each with its count, which stays as you check and
    uncheck them; a search box above narrows them by what they show. Check up to 50 of each.
    Sessions show their agent beside them, and while agents are chosen only their sessions are
    offered, with any you already chose. Topics show as `session/topic` with their agent beside
    them: while sessions are chosen only their topics are offered, or else while agents are chosen
    only their agents' topics, with any you already chose. Each lists at most 500, and says so when
    there are more. One you chose that the list no longer holds, such as one in a shared address,
    stays offered with no threads, so you can uncheck it. Escape, **Done** or a tap outside closes
    the list.
  - **Group** and **Tag** open such lists too: **Group** of your session groups holding a thread, in
    your order, each beside its color, and **No group** for the sessions in none; **Tag** of the
    tags on a session holding a thread or on its agent. A thread is kept when its session is in a
    group you chose, or when its session or its agent carries a tag you chose.
  - **Pull request** and **Branch** open such lists too, of the GitHub pull requests and branches
    the threads' messages name, each by its short form, such as `owner/name#135` or
    `owner/name:branch`, as it was last written. A thread is kept when one of its messages names one
    you chose; a message you or an agent replaced no longer counts, unless its replacement names it
    again. The owner and repository match ignoring case, the number and the branch exactly. Since
    they gather without end, each lists only those the threads the other filters keep name, the most
    recently named first, at most 500, and says so when there are more.
  - **Archived**: **Show** adds the threads you archived.

  The list behind the sheet follows each change. **Reset filters** turns every filter off, saying
  how many threads the list holds with none, and the button at the foot closes the sheet, saying how
  many threads the list holds; so does Escape.

- At the right end of the row of chips, just above the first thread, the list says how many threads
  its filters keep, such as **143 threads**, as the label of the checkbox that selects every thread
  they keep, on every device. The row holds it alone while no filter is on, so it takes no row of
  its own, and it wraps to the right end of a line of its own where the chips leave it no room. It
  follows the filters, and threads arriving or leaving; it says nothing while the count is not yet
  known, holding a one-digit count's room, and shows no checkbox while a list has no threads; while
  a list loads it holds the checkbox's room, so a usual count arrives without moving anything, and
  it stays while another order or grouping loads. The bar at the foot of the list says how many of
  them are shown.
- Each filter that is on shows beneath the head as a compact chip, such as **Unread**, **Status:
  Withdrawn**, **Priority: Urgent, High**, **Settled only** and **Settled hidden**, or **Drafts
  only** and **Drafts hidden**; an agent, session or topic shows behind its badge, such as
  **builder**, a topic as `session/topic`, or **2 agents** when you chose several. A group or a tag
  shows by its name now, such as **Group: Billing** or **Tag: infra**, or as **2 groups**. A group
  you have since removed keeps nothing, and its chip says **Removed group**; so does a tag you have
  removed, whose chip begins **Removed tag**. A single group's or tag's chip shows its color. A pull
  request or a branch shows beside an icon of two lines merging into one, by its short form, or as
  **2 pull requests** or **2 branches**. A long label is cut short, at its front for an agent,
  session, topic, pull request, or branch, so its end stays; holding the pointer over a chip says it
  whole. Choosing a chip removes its filter. A chip naming one session ends in an arrow of its own,
  which opens the session's page in the sessions view; the rest of the chip still removes the
  filter. The grouping, the order and its direction are no filters, so they stay when filters go.
- The page's address holds the filters, the order, its direction and the grouping, so a list you
  bookmark or share opens as you left it.

### Rows and bulk actions

- A row shows the thread's number and title, such as **#123 Release checklist**. While it holds
  messages you have not read, the row stands out in blue, with a thick bar at its start, a tint, and
  a dot before its title, set extra bold; while it does, the closed envelope with how many are
  unread over all the messages it holds, yours included and a replaced message counted once, through
  its replacement, such as **2/5**, and once you have read them all, the open envelope with how many
  it holds, such as **5**; a pencil while you have a draft of a reply to it, saved on the server or
  kept on this device until it saves; the archive box when you archived it; where it is, its agent,
  session and topic, and when it last changed; and, when an ask is open to you, the question of the
  one the list leads with, the first in its order among those the filters keep, led by the icon of
  its type, which its tooltip names and a screen reader says, with its priority, blocked and
  assuming marks, how long answering takes when the agent said, and how many more are open;
  otherwise, muted, **Answered**, or **Withdrawn:** and the agent's latest reason on one line. A
  Settled thread says so first on that line, whatever else the row shows, with a **Settled** flag
  filled in its own green, led by a check mark, and who settled it: **by you**, or by its session's
  name, such as **by main**; a screen reader says **Settled by main**. While you have read it all,
  its card's border takes the same green. It keeps its place in the list's order. When any of the
  asks open to you has an answer-by, the row also shows the earliest answer-by among them, whichever
  ask carries it: **Due** and the time when that falls today, or the date and time on another day,
  with the year only when it is not this year's; and once the server finds it passed, as the
  **Overdue** filter does, **Overdue since** then. Holding the pointer over the time shows it in
  full. A stranded thread shows a **Stranded** tag in the warning's color, as the sessions view
  flags stranded threads, saying why: its session **stopped**, with how; it is quiet, **last seen**
  when, or **never seen**; or it has **no active credential**. A session with no active credential
  also shows its own tag, unless the stranded tag already says so. When the thread's messages name
  one GitHub pull request or branch, it shows beneath, beside the same icon of two lines merging
  into one, by its short form, which adds it to the filters on, keeping the others, the order and
  the grouping; its link to GitHub is on the thread's page. When they name two or more, that icon
  among the row's marks says how many, which a screen reader says in full, such as **2 pull
  requests, 1 branch**, and the thread's head lists them.
- A bar at the foot of the list, **List actions** to a screen reader, acts on every thread shown,
  leaving out those under a folded header. It stays in view as the list scrolls, below its last row
  once you reach it, and a row you move to with the keys scrolls into view above it. While you type
  in the list's search field, it waits at the end of the list instead. Its caption says how many
  threads are shown, such as **25 of 40 shown** while more match, and after an action, what that
  action did, as the status line does. Each of its buttons shows an icon over a short word and keeps
  its place: **Mark all read** marks read the threads shown that hold anything unread, and **Archive
  all read**, while archived threads are not included and no filter keeps only threads with open
  asks, archives those that hold nothing unread, keeping those with an ask open to you, each through
  the latest message shown. Neither asks first. Each is dimmed while it would act on no thread,
  **Archive all read** also while every thread it would archive holds an ask open to you. Once its
  action is done, focus stays on the one you pressed while it can act again, and otherwise moves to
  **Select all**, without moving the list, so pressing again does nothing unasked. Both act on at
  most 500 threads at once, and say when more remain. While anything is selected, the same bar acts
  on the threads selected instead.
- **Selecting threads** acts on several at once. With a mouse or a trackpad, each row has a checkbox
  at its start; on a phone or a tablet, hold a row down, anywhere on it, its pull request or branch
  too, to select it, and then, while anything is selected, a tap selects or unselects a row rather
  than opening it or following its pull request or branch. `x` selects or unselects the row holding
  focus, on its link, its checkbox, or its pull request or branch. The checkbox above the list,
  which a phone or a tablet shows too with nothing selected, selects the whole list as it stands:
  every thread the filters keep, whether shown, under a folded header, or not loaded yet, as the
  list was last loaded; a thread started since is not among them, nor counted, and shows unselected,
  its checkbox unavailable and a tap on it opening it, until you select the whole list again. A
  thread that already existed and comes back into the list since, as an archived thread getting a
  message, or a read one while the list keeps only the unread, shows selected and counts in a folded
  header, though it was not in the list as you selected it; acting on the whole list then finds the
  list changed, acts on nothing, and asks again with the list as it stands, unless another left the
  list as it came back, as below. It is labelled with how many that is, such as **21 threads**,
  followed, while fewer show, by how many do, such as **20 shown**, and read aloud as, for example,
  "21 threads, select all". It is checked while every one is selected, mixed while some are, any
  unselected among them, a thread started since too, and empty while none is; pressed while checked
  it clears the selection, and otherwise selects the whole list. Unselecting a thread then leaves
  every other one selected, those folded away and not loaded among them, until you select it again
  or the list no longer holds it; once the list holds nothing, nothing is selected. A folded header
  holding selected threads says how many beside its count, such as **1 selected**, leaving out any
  thread started since you selected the whole list. While the filters keep more than 500 threads,
  the most one action takes, the checkbox selects nothing, drawn as a gray box, with its dash while
  rows are selected one by one, its tooltip and, pressed, the status line saying to narrow the
  filters, unless every thread is already selected, which it then clears; rows can still be selected
  one by one. While anything is selected, the bar at the foot of the list says how many and offers,
  after **Clear**, **Read**, which marks them read; **Unread**, which marks each thread unread from
  the agent's latest message, leaving out a thread holding none, so the count it gives is of the
  threads now unread; **Archive**, which marks them read and archives them, keeping each thread
  holding an ask open to you as it was and saying how many it kept; and **Decline**, available while
  a thread selected holds an ask open to you, which first declines every such ask in messages of
  yours, up to ten answers to a message, which the agent reads, then marks the thread read and
  archives it. A screen reader names them in full: **Clear selection**, **Mark read**, **Mark
  unread**, **Mark read and archive**, and **Decline, mark read and archive**. With more than 500
  selected, or the whole list selected when it held more than 500, only **Clear** is available, and
  the bar says to select fewer or to narrow the filters. Declining the threads selected one by one
  asks first, with how many asks and threads, and acts on at most 500 at once, each through the
  latest message the list showed, as the other actions on them do without asking. Every action on
  the whole list asks first, with how many, and for declining with how many of them hold an ask open
  to you, as the counts of the filters give it; it acts on every thread the filters keep but those
  unselected, each through its latest message when the whole list was selected, leaving out a thread
  started since. Selecting the whole list loads the list again, and with it only the sessions
  expanded and near the screen; nothing folded loads for it, and a session far from the screen loads
  once it comes near. The question asks at once, but its confirming button waits until the list and
  those sessions have loaded since you selected the whole list, the question saying so meanwhile, as
  does pressing it; a load that failed shows its error and **Try again** in the list. Changing the
  selection while it asks, as by unselecting a thread, closes it, so you choose again with the
  selection as it now stands. A thread leaving the list after you selected the whole list leaves the
  count in the bar as it was, and the first confirm then finds the list changed and acts on none, so
  you look again. When the threads that match have changed in number since, as when a deadline
  passed, or a thread unselected no longer matches, it acts on none, though one thread leaving the
  list as another comes into it keeps their number, which it does not catch: it lets go of each
  thread unselected that no longer matches, loads the list again, selects the whole list as it now
  stands, and asks again at once, its confirming button waiting again until the list has loaded,
  unless that is more than 500, you chose otherwise meanwhile, or the list could not load, which the
  list then shows. Either way a message that arrived since stays unread and brings its thread back,
  and declining leaves as it was a thread holding such a message, since you have not seen it. The
  status line says what the action did, and the selection clears. **Clear**, or `Esc` within the
  list, clears it too; with the question open, `Esc` answers it with **Cancel**. Focus that was in
  the bar as the selection clears moves to **Select all**. The selection stays as the list refreshes
  and loads more, and a thread selected one by one that leaves the list leaves it.

## A thread

**A thread** reads like an email. Its head starts with its heading, which leads with the thread's
number, as a row's does, and shows the archive box beside it while the thread is archived for you;
the browser's tab names it the same way, followed by the server's name. Under it, its agent, session
and topic say where the thread is, and each opens the list narrowed to it alone, with no other
filter on, showing everything there in the order and grouping you left the list in. A small arrow
just after the session opens the session's own page in the sessions view, and **Back** returns to
the thread. Beneath, a Settled thread shows the **Settled** flag its row shows, with by whom, you or
its session, and when, as [Settling a thread](#settling-a-thread) describes; then, muted, a thread
whose asks were answered or withdrawn says so, as its row does, and a stranded thread says why its
session has not read your latest messages: it stopped, and how, or its agent was last seen when, or
never; a session with no active credential says so in a notice under the head, its name opening the
session's page. **Threads** stays marked in the navigation. The head holds **Jump to unread** while
anything is unread or an ask is open to you. The messages open on the newest ones, or on the first
one you had not read after those you archived when that comes before them, and show earlier and
later ones when you ask.

Every thread has a number of its own, counted across all your sessions in the order threads begin,
and each message a number within its thread, so a message is named by both: message 4 of thread
**#123** is **#123.4**, as its head, the lines that say a message was answered, replaced, retracted
or withdrawn in another, and the thread's files name it. A thread's address is its number, `/t/123`,
and a message's opens its thread at that message, `/t/123.4`: the page shows it, moves focus to it,
and rings it as the address's target. A message number past the thread's latest opens the thread as
usual. An address from before threads were numbered this way, `/s/<agent>/<session>/threads/<n>`,
still opens its thread, at the thread's own address, or says the thread is not found, until the
first release more than 30 days after the one that numbered them.

### Reading, archiving, and message options

- A bar at the foot of the page, **Thread actions** to a screen reader, holds the ways off it, each
  an icon over a short word: **Threads**, back to the list as you left it, with its filters, order,
  and grouping, or with none when you opened the thread directly; **Above** and **Below**, **Thread
  above** and **Thread below** in full; and, at its end, **Snooze** and **Archive all**, each with
  the arrow of where finishing a thread takes you beside its icon. It comes after the composer and
  stays at the foot of the screen as the thread scrolls, with the composer's **Send** row just above
  it while the composer is on screen, or the Send strip while answers wait and the composer is off
  screen ([Asks and replying](#asks-and-replying)). While you type in the composer or an ask's box,
  and on a screen too short to spare the room, the bar waits at the end of the page, under the
  composer, so only the **Send** row or the strip holds the foot of the screen, above a phone's
  keyboard; leaving the box brings it back.
- A message counts as read once you have had a real chance to see it: its end has been on screen for
  about a second while the page is visible and has focus, with no sheet or other dialog open over
  it, and you scrolled, tapped, clicked, or typed on the page while it was there, or with the scroll
  that brought it there. A message taller than the screen counts once its end has been on screen. A
  message merely sitting on screen does not count, so opening the thread and leaving it alone, a
  jump the page makes to a message, and messages that arrive or that you show read nothing until you
  act on the page while they are there; a message never on screen, such as one a scroll stopped
  short of, stays unread. The thread reads through the messages you have seen in order, stepping
  over your own, so it stops at the first of the agent's you have not, and the agent sees that as
  how far you have read. Each of the agent's messages shows the closed envelope and a blue
  background while you have not read it, as unread rows do; once you have, the envelope opens and
  the background fades. A blue bar at its start and a dot before its author mark each message you
  had not read when it appeared, read since or not, until you leave the page or archive it, so you
  can still tell what was new. Your reading wakes no agent waiting for messages, which sees it the
  next time it reads the thread.
- **Mark read**, beside **Jump to unread** while a message the page shows is unread, or `I`, reads
  the thread through the newest message it shows, whatever you have seen of it. Marking read from
  the list, sending from the composer, and archiving read it too, each through the message it acts
  on, and what you archive is never unread. Sending from the Send strip reads only as far as you had
  read, and through the messages whose asks it answers, however you reached them, so you can answer
  an ask in the middle of a long thread and keep the messages after it that you have not seen unread
  ([Asks and replying](#asks-and-replying)); your own messages are never unread.
- **Jump to unread** moves you to a message you have not read, whether it shows the closed envelope
  or is not shown yet, or to the card of one of the 50 most pressing asks still open to you, read or
  not. The first press goes to the first of them after what you had read when you opened the page,
  and each press after it to the next in the thread's order, showing earlier or later messages when
  needed, and round to the first in the thread after the last. Once nothing is unread it is **Jump
  to open ask**, going round those asks alone, and with neither it is gone. Its count says how many
  messages are unread, or how many asks it goes round. While messages wait after your draft's point,
  as [While you write](#while-you-write) describes, it goes nowhere past that point and counts none
  of them.
- Each message of yours shows, quietly at its bottom right, an envelope and the word **agent**: the
  envelope closed and accented while the agent has not read it, and open once it has. A screen
  reader says **Unread by agent** or **Read by agent**.
- Finishing a thread, by **Archive all**, **Snooze**, **Mark unread from here**, **Archive through
  here** on the latest message, or a message you send with **Move on** checked, takes you where
  **When you finish a thread, go to**, in Settings under **Threads**, says: back to the list, or the
  thread just above or just below where the thread stood in the list, as the list showed it before
  you finished it. A browser holding any choice or fold an earlier release kept starts where its
  **Auto-advance** sent **Archive all**, the thread above unless you chose otherwise, and one
  holding nothing starts at the list. Each of these carries that way's arrow, and its name and
  tooltip say where it goes, such as **Archive all, then the thread below**. Going back to the list
  as the setting says, and going on after archiving or marking the thread unread, takes the thread's
  place, so **Back** does not return to it; a message sent with **Move on**, archiving nothing,
  leaves the thread as it was, so **Back** from the thread it moves on to returns to it. At the end
  of the list that way it goes back to the list, which says so, taking the thread's place only when
  the thread was archived or marked unread. If finding that thread fails, you stay on the thread and
  the page says so.
- **Archive all** first shows every message through the latest, loading those not yet shown, then
  archives through it, taking the thread off your list until the agent writes to it again, and
  finishes the thread. While an ask is open to you, answer or decline it first: **Archive all** is
  dimmed, and pressing it, or `e`, says why in the bar. Writing to a thread you archived keeps it
  archived, and what you archived never counts as unread. While messages wait after your draft's
  point, **Archive all** archives through that point, waiting only for an ask open there or before
  it, and the messages waiting are neither archived nor read, so the thread comes back to your list
  for them.
- **Snooze** asks until when, in a sheet: **Later today**, three hours on; **Tomorrow morning**,
  9:00 the next day, or from midnight until 5:00 the same day; **Next week**, 9:00 on the next
  Monday, a week on from a Monday; each showing the date and time it means on this device's clock;
  or **Pick a date and time**, at most 365 days ahead, which says so for a time past that or already
  gone. Choosing one snoozes the thread through the newest message the page shows and finishes the
  thread, as **Archive all** does; **Cancel** or Escape leaves it as it was. The thread leaves your
  list, every saved view, the unread count, and the sessions view's counts, but for the **Snoozed**
  filter and the **Draft** filter's **Only**, and its notification closes on your devices, until the
  wake time, a new message in it, yours or the agent's, or **Unsnooze**. Nothing else changes:
  nothing is read or archived, and its asks stay open. Should a message have arrived since the page
  showed its newest, the thread is not snoozed: the page shows what arrived, and the head says why.
  Snoozing a snoozed thread moves its wake time. There is no shortcut for it.
- A snoozed thread's head says **Snoozed until** its wake time, with **Unsnooze**, which ends the
  snooze and leaves you on the page. Its asks stay answerable, and anything you send ends the
  snooze.
- **Thread above** and **Thread below**, or `[` and `]`, open the row just above or below this
  thread in the list **Threads** returns to, as that list stands when you press them, with its
  filters, order and grouping, read or not. Change that list or its folds while they look, and they
  look again in the list as you left it; should it keep changing, they stay and say so. That is the
  list beside the thread side by side, so if answering or replying here moves the thread in it, they
  follow it to its new place, on a phone as beside the list. A thread the list's filters leave out,
  such as one read out of a list kept to the unread, or an archived one, counts where the list's
  order would put it, its groups placed as they stood while the list held it. A thread you opened by
  its address, or in a new window, moves through the list with no filters, the one **Threads**
  returns to; a reload keeps the list you opened it from. In a grouped list they skip the groups you
  folded in this browser, as the list shows them, on a phone too, where no list is beside the
  thread; a thread in a folded group moves out to the nearest threads shown either side, and moving
  never unfolds anything. At the top or bottom of the list, they go back to the list, which says so.
  **Back** returns to this thread. Side by side, the thread opens beside the list, which scrolls its
  row into view, outlined, loading it first when the list had not loaded it yet, while focus stays
  on the thread; on a phone the same buttons are in the thread's bar. They go where they say,
  whatever finishing a thread is set to.
- The messages you archived fold into one line at the top, **N archived messages**, which shows
  them, each with the archive box. A message you send to an archived thread is archived with the
  rest, but stays in view until you leave the page. Once you show them, a thin rule, **Archived
  through here**, sets apart the messages you have not archived after them. It moves as you archive
  further, and appears when the agent writes to a thread you archived.
- The **⋯** button on a message opens its options: **Mark unread from here** and **Archive through
  here**, until you have archived that message; **Change answer** on a message carrying your answers
  while an ask it answered is still live; **Edit** on your other messages; **Read aloud**, wherever
  the browser can speak; and, on every message, **Copy address**, which copies the whole address
  that opens the thread at the message, such as `https://agention.example/t/123.4`, and says so, or
  shows the address to copy by hand where the browser refuses the clipboard. A replaced message
  offers **Read aloud** and **Copy address** too, once you open it. Escape, a tap elsewhere, or
  moving on to another control closes them. **Mark unread from here** makes the agent's messages
  from that one on unread again, and finishes the thread; it never marks read what you have not
  read. **Archive through here** archives that message and every earlier one, and your own replies
  right after it, which fold away while the page stays; on the latest message it archives all of the
  thread, as **Archive all** does, and finishes it. It waits, naming the ask to answer or decline
  first, while an ask open to you sits in that message or an earlier one. **Read aloud** speaks the
  message in the browser's own voice for the page's language, which some browsers get from a service
  of their maker's ([SECURITY.md](../SECURITY.md#voice)). It reads its text and details, a code
  block or a diagram named rather than read, then its asks with their suggested answers, and its
  answers. The option reads **Stop** while it speaks; reading another message aloud, starting a
  recording or leaving the thread stops it too. A device that cannot speak, such as one without
  voices installed, says so under the message, and **Read aloud** is offered again. Nothing is read
  aloud unless you ask.

### Messages, files, and links

- A message a program of yours wrote with one of your [API keys](operator-guide.md#api-keys) is
  yours, as one you typed is, and says **by program** after your name in its head.
- A message's text is a short summary of what the matter is and what is needed. Whatever else the
  message says is in its details: a **Details** line directly under the text opens them in place and
  folds them again, and details you opened stay open as the page refreshes.
- The copy button at the end of a message's head, beside its **⋯** button, copies the whole message
  as Markdown, as it was written: its text, and its details too, after a blank line, while you have
  them open. Its asks, answers, references and files are not copied. Every message with text has
  one, a replaced message too once you open it, and a message without text has none. The button
  shows a check for a moment once the message is copied. Where the browser refuses the clipboard,
  the message says so, and you can select the text to copy it by hand. Each code block in a message
  has a copy button of its own, as [Markdown and diagrams](#markdown-and-diagrams) describes.
- A message's files show under it, and **Attach** beside **Send**, a pasted image, or files dropped
  anywhere on the thread add yours, as [Attachments](operator-guide.md#attachments) describes. While
  the thread's current messages carry any, its head holds **Files**, folded, with how many there are
  and the space they take.
- The GitHub pull requests and branches a message is about show on one short line under its text,
  beside an icon of two lines merging into one: one by its short form, `owner/name#135` for a pull
  request or `owner/name:branch` for a branch; two or more as a count, such as **2 pull requests, 1
  branch**, which unfolds to the list. While the thread's messages name any, its head holds **Pull
  requests and branches**, folded, with how many there are, listing each once, pull requests and
  then branches, each the most recently named first. Each short form opens the thread list narrowed
  to it alone, with no other filter on, so it shows every session's threads that name it, in the
  order and grouping you left the list in, as the thread's agent, session, and topic do. When its
  writer gave its URL, a small link beside it opens its page on GitHub in a new tab, followed by the
  site's name. A replaced message keeps its own, but they leave the thread's list unless its
  replacement names them again. They are what the writer declared: Agention never contacts GitHub,
  so a link says nothing about whether the pull request is open, merged, or still exists, which the
  message's text says when it matters. Programs using the [general API](operator-api.md) can name
  them on a message, and on the first message of a thread they start, too, and list and count
  threads by them as the filters do.
- You name them on your own message with the button beside **Attach** that shows the same icon. It
  opens a field under the boxes that takes a pull request's or a branch's GitHub URL, such as one
  you paste from the browser, or its short form, and **Add**, or **Enter** in the field, adds it to
  the list below, where each shows by its short form with **Remove**. A URL from any of a pull
  request's tabs names the pull request, and keeps its link; a short form has none. A URL with
  `/tree/` in it names a branch whose name is the whole rest of the path, so paste the branch's own
  page, not a folder or a file in it, or write `owner/name:branch`. The field says why when it
  cannot add one: it is neither, the list holds it already, or the message names 20 of that kind
  already. **Done**, or **Escape** in the field, closes it, and the list stays. A message may name
  pull requests and branches alone, with no text.

### Exporting and printing

The **⋯** button at the end of the thread's heading, **Thread options**, keeps a copy of the thread.
Each choice reads every message of the thread afresh, as it stands, whatever the page shows or holds
still while you write, and says beneath the head what it is doing, as which message or file it is on
of how many, and why when it fails. The page stays usable while it works.

- **Export as Markdown** downloads `thread-<n>.md`, such as `thread-123.md`. It starts with the
  thread's title, a link to the thread, its agent, session and topic, its status, and when it
  started and last changed; then each live message in order, a replaced one as its replacement
  alone, with its number, author and time, the asks it answers or withdraws, its text, its details
  in full, its pull requests, branches, references and files as links, and its asks, each with its
  type, a decision's too, its suggested answers and how it stands: open, answered, your picks
  checked and your words beneath, declined, or withdrawn with the reason. Times are in ISO 8601, in
  UTC. A message's text and details keep their Markdown, written out as inert as the page shows
  them, whatever reads the file: raw HTML is text, an image is a link to it rather than loaded, only
  `https` links stay links, each followed by its site's name where its text shows another address, a
  bare address stays text, the message's headings sit below the file's own, a code block keeps no
  language, so a diagram shows as its source, and neither a `$` nor `%%` starts math or a comment. A
  link a message makes to one of its own files opens that file from the extracted attachments, as
  the file's own link does.
- **Download attachments**, while the thread's messages carry files, downloads
  `attachments-<n>.zip`, which holds a folder for each message by its number, holding its files, as
  `4/build.log`. Save it in the folder you saved the Markdown in and extract it there into a folder
  named after it, `attachments-<n>`, which is what Windows' **Extract All** and Android's Files app
  do by default, and the Markdown's links open the files, as `attachments-123/4/build.log`. A name
  Windows cannot hold is changed in the archive and the link alike: characters Windows refuses
  become `_`, trailing dots and spaces go, a device's name such as `CON` gains a leading `_`, and of
  two names in one message that differ only in case, the later is numbered, as `notes (2).txt`. A
  name longer than Windows holds, 255 characters, is shortened before its extension. A file whose
  contents are gone is left out. The page reads the files itself and stores them in the archive as
  they are, uncompressed; an archive of 4 GiB or more, or of more than 65,534 files, cannot be made,
  and the page says so. A second download the browser renames, as `attachments-123 (1).zip`,
  extracts to a folder of that name, where the Markdown's links do not look. Windows' **Extract
  All** can fail on a path longer than 260 characters, as a deep Downloads folder and a long file
  name together make.
- **Print or save as PDF** opens the browser's print dialog, which can save a PDF, on the thread's
  head and every live message, each with its details open, its pull requests and branches listed,
  its asks and answers, its references, and its files by name. The banner, the list beside the
  thread, the bars, the composer, and the buttons are left out, colors and diagrams are the light
  scheme's, and each time says when beside how long ago. Printing from the browser's own menu prints
  the page as it shows, without the same controls, and cancels a print this is still preparing, at
  any point before its dialog opens.

### Asks and replying

- Each ask shows as a card on its message, which may carry several. Asks are numbered within the
  thread as the agent writes them, and the card leads with the number (**Ask 3**), then the
  question, its type, by icon and word, its priority, impact, how long answering takes when the
  agent said, and answer-by, what the agent will do without an answer, and whether it is open,
  answered, revised or withdrawn. The type says what the agent wants of you: a **Decision** to
  choose, permit, or tell it something; a **Review** to read something and judge it; a **Merge** to
  merge a named pull request it believes needs no more reading from you; or an **Action** for
  anything else outside Agention that it cannot do. It changes nothing about how you answer. An
  agent that revises an ask asks it again under a new number. An agent withdraws an ask it no longer
  needs answered, such as one answered elsewhere, with a reason: its card reads **Withdrawn in
  #123.7:** and the reason, and the message that withdrew it says **Withdrew ask 3:** and the reason
  for each ask it withdrew. An agent may withdraw an ask in the message that revises its others, and
  the card reads withdrawn all the same. A withdrawn ask takes no answer. An answered card checks
  the suggested answers you picked, sets the others apart and shows your words under **Notes**
  beside your picks, or under **Other** when you picked none; a declined one says so. The message
  carrying your answers says the same for each, naming the ask by its number: the suggested answers
  you picked, with notes when you wrote them, or **Other**, with your words beneath; your words
  alone on an ask without suggested answers; or that you declined.
- You answer on the card. Where the ask allows one answer, its suggested answers are radio buttons
  under **Choose one**; where it allows several, checkboxes under **Choose any that apply**. The
  last choice, **Other**, is for an answer in your own words instead, in place of any picks:
  choosing it unchecks them, and picking a suggested answer unchecks it. Once you choose anything, a
  **Notes** field opens under the choices: beside your picks, what you write there is optional notes
  that go with the answer; with **Other** chosen, the field is your answer, so choosing **Other**
  moves you there. Changing your choice keeps what you wrote. Where several may be picked and you
  uncheck everything, the field stays while it holds words, and the answer waits until you choose
  again or clear them. An ask without suggested answers has only a field, for your answer. Your
  answer goes with the composer's message, so `Ctrl+Enter` or `Cmd+Enter` in the field sends as the
  composer's **Send** does, or, while the Send strip below shows, as the strip's **Send** does, as
  [Keyboard shortcuts](#keyboard-shortcuts) describes, leaving you on the card when you stay on the
  thread, and `Esc` leaves the field for the card, keeping what you wrote. While
  [voice](operator-guide.md#voice) is on, **Dictate** under the field puts what you say in it, as
  the composer's does. Files for an answer go with the message that sends it: attach them in the
  composer. **Decline to answer**, below the choices, sets them aside and declines the ask when you
  send, until you undo it. While the card holds an answer or a decline you have not sent, **Clear**
  there removes it as **Remove** in the line above the box does, leaving you on the card as it was
  before you chose anything. **Change answer**, in the options of a message carrying your answers,
  opens again the card of every ask that message answered that is still live, with your answers and
  notes, moves you to the first, unfolding the archived messages when it is among them, and puts
  that message's text and details in their boxes. An answer to an ask the agent since revised or
  retracted stays with that message, and the line above the box says so. When the asks it changes
  have to load first, and the page learns meanwhile that the message was replaced, or the composer
  comes to hold a draft, as one saved on another device, nothing is staged, and the draft stays as
  it is.
- **Edit** in the options of your other messages changes their text and details, and drops their
  answers to asks the agent since revised or retracted. **Change answer** and **Edit** replace the
  whole message, so they need empty boxes with nothing staged, no pull request or branch named, no
  words waiting to be placed, and **Settle the thread** unchecked. They keep its references as they
  are, and load its pull requests and branches into the list, where you can remove one or add
  another; removing the change or the edit empties the boxes and takes the ones it loaded out of the
  list, leaving any you added, as it does with files. A replaced message folds into one line naming
  its replacement, and opens to show what it said; one replaced by a message carrying nothing reads
  **retracted in** that message, which says **Retracted** and the message it retracted, such as
  **#123.2**.
- At the foot is a box labelled **Additional information** while you write answers and **Message**
  otherwise, a **Details** line under it that opens a second box for the message's details, and one
  **Send** button. The message box holds a summary of up to 1,000 characters, and **Details** up to
  20,000; neither cuts what you type or paste, but while either is over, or there are details and no
  message, **Send** waits and the box says why. You can answer several asks at once, up to ten, and
  **Send** sends the answers, the text or both as one message. A line above the box names each
  answer or decline by its ask's number (**Ask 3: “Postgres”**, with notes when you wrote them),
  each with **Remove** to drop it, which also clears its card, as **Clear** on the card does; a
  change of answers or an edit shows as one line, removed whole there, and the cards of a change
  offer no **Clear**. **Send** is available only when there is something complete to send: **Other**
  without words is not, and its field says so once you leave it. Once ten cards hold answers, the
  other asks' choices are unavailable until you send or remove one. While a change or an edit is
  staged, nothing else can be started until you send or remove it, and removing it empties both
  boxes, takes the pull requests and branches it loaded out of the list, and turns **Settle the
  thread** off. An edit needs text, a file, a pull request, or a branch.
- While an answer or a decline you have not sent waits on a card and the composer's **Send** is off
  screen, as it is when you answer in the middle of a long thread, a strip just above the bar at the
  foot of the page, **Answers to send** to a screen reader, names the asks they are for, such as
  **Answers: ask 3, ask 5**, or **Asks 3, 5** on a phone, with **Edit message** and **Send**. Its
  **Send** sends what the composer's would, the answers with anything the composer holds, as one
  message, but reads the thread only as far as you had read it, and through the messages whose asks
  it answers, so the messages after them that you have not seen stay unread, counted, and notifying;
  and it leaves you where you are, whatever **After sending** says, never moving on or archiving.
  The strip then says for a moment what it sent, and focus moves to the card of the first ask it
  answered. While the strip shows, `Ctrl+Enter` or `Cmd+Enter` in a card's field sends as its
  **Send** does, and `a` moves focus to its **Send**, or to **Edit message** while **Send** waits,
  since the strip comes after the composer for `Tab`. **Edit message** opens the composer's boxes in
  a sheet over the page, holding the same draft: the line naming each answer, the message box,
  **Details**, the files, the pull requests and branches, and **Settle the thread**, with
  **Attach**, the git control, and, while voice is on, **Dictate** at its foot. Its **Send** sends
  as the strip's does, staying and reading only as far as you had read even once you remove every
  answer in it, and closing it, by **Close** or `Esc`, keeps what you wrote, which the composer then
  shows; **Edit message** waits while a message is on its way. What answers a send from the strip
  shows there: why it failed, or that messages arrived first, with the offer to show them, as
  [While you write](#while-you-write) describes; a send from the sheet refused for them closes the
  sheet, moving you to the offer, and one refused for an answer's own words, as when dictation took
  them past their limit, closes it, moving you to that answer's field on its card, which says why. A
  send that lands after you moved on to another thread changes nothing there. Messages that were
  already there when you started writing, past those the page had loaded, refuse none of these
  sends, only ones that arrived since. The strip goes once nothing waits, and gives way to the
  composer's own **Send** once that is on screen, which reads the whole thread and follows **After
  sending**. It holds one row down to the narrowest phone, and while you type in a card's field it
  waits just above a phone's keyboard, as the **Send** row does.
- **Settle the thread**, a checkbox under the boxes, makes the message settle the thread, as
  [Settling a thread](#settling-a-thread) describes. It needs text in the message box, saying why,
  and **Send** waits until there is some. When an ask is still open, the server refuses the message,
  naming the asks, and the checkbox says so, until you change it, with your draft kept: answer or
  decline them on their cards, in this message or before, and send again. A change of answers or an
  edit of a settling message that is still the thread's latest loads it checked, so the replacement
  settles too unless you uncheck it; one of an older settling message, with a reply after it, loads
  it unchecked.

### Drafts

- The server keeps your draft as you write, one for each thread, so you can start a reply on one
  device and finish it on another: the composer opens with it wherever you are signed in, and the
  thread holds still from where the draft started, so a message the agent wrote while you were away
  waits for you to show it, as [While you write](#while-you-write) describes. A draft holds
  everything the composer holds: the text and details, whether **Details** is open, **Settle the
  thread**, what you staged, a change or an edit with the text it loads, the files you attached once
  they have uploaded, the pull requests and branches you named, and the words waiting for you to
  place them. A recording is not kept. Once a message is sent, only what it carried leaves the
  draft: a pull request you added while it was on its way stays, for the next.
- It saves about a second after you stop, as you put the browser in the background, and as you leave
  the page. Under the boxes the composer says **Saving draft**, **Draft saved**, or **Not saved
  yet** while the server has not answered, such as offline: this device then keeps a copy, which
  saves once the browser is back online or Agention next opens, whatever page is open. Each tab
  keeps its own copy, so two tabs of one draft never lose each other's words: reloading a tab, or
  opening the draft again after a tab closed or crashed, finds what it held, and words two tabs both
  hold meet as from two devices, below. A draft larger than the server holds, 1 MiB, stays on this
  device only, and the composer says so.
- When the draft changed on another device or tab since this page last saved it, the page keeps your
  words, says the draft changed elsewhere, or was sent or discarded there, and offers a choice.
  **Load it** takes the other draft; once that draft was sent or discarded, **Drop mine** takes its
  place and empties the composer. **Keep mine** saves yours over it. Until you choose, the page
  saves nothing, and this device keeps your words. A page holding nothing of its own simply loads a
  draft started elsewhere, saying so, and one whose words were all saved empties once the draft is
  sent or discarded elsewhere.
- **Discard draft**, under the boxes while they hold anything and no recording is there, asks once,
  then empties the composer, ends the draft on the server, and removes the files only it held;
  anything you write while that is on its way stays as your draft, and **Send** waits until it is
  done. Sending ends the draft with the message, in one step, so it never comes back on another
  device; a message that fails to send keeps it. Reloading the page or closing the tab while a
  message is being sent keeps its words on this device: if the message landed, what it sent goes
  from the draft, and anything you wrote after pressing **Send** stays as your draft; if it did not,
  the words are your draft again. A message that lands only after its words were saved as your
  draft, as when the tab closed mid-send or the answer was lost while the page stayed open, is
  refused, so pressing **Send** again sends them once. A message still being prepared as you leave
  the thread, before it went, is not sent, and its words stay as your draft. Leaving the thread
  keeps the files a draft holds. An attached file the server has since let expire shows as expired,
  and sending waits until you **Remove** it or, while the page still holds the file, **Upload
  again**.
- Drafts kept in this browser before the server kept them move to the server once you are signed in.
  Where the server has a different draft for the thread, or one that has since ended, the page
  offers the choice as above rather than saving over it. Signing out here, or removing the passkey
  this browser signed in with, forgets the copies this device had yet to save; the drafts on the
  server stay.

### Sending and voice

- Beside **Send**, **After sending** is two compact checkboxes for what follows once a message is
  sent, their icons alone on a phone, and past a phone's width a word beside each, after the words
  **After sending**. Holding the pointer over one names it and says whether it is on.
  - The first, **Move on**, carries the arrow of where finishing a thread takes you, which Settings
    chooses under **Threads**: pointing back to the list, as **Threads** does, or up or down to the
    thread above or below, as their buttons do; its name says which, such as **Move on to the thread
    below after sending**. While it is on, once the message lands you go there, the thread above or
    below being the one around this thread before the message moved it in the list's order, as a new
    entry in the browser's history, so **Back** returns to this thread; going back to the list takes
    its place instead. While it is off, you stay on the thread.
  - The second is an archive box named **Archive after sending**. While it is on, this thread is
    archived once the message lands, and then you move on or stay as **Move on** says, so a reply
    that answers the last ask open to you can archive the thread too, whatever you do next. A thread
    you go on to takes the archived thread's place, so **Back** does not return to it; staying shows
    the thread archived.

  The thread sending takes you to says beside its **Send** what you sent, or the list does, saying
  too when you reached its end. If an ask is still open to you, the archive is refused and you stay
  on the thread, and beside **Send**, after what was sent, the page says which ask to answer or
  decline first; when the thread to open cannot be found, it says that there instead. While a
  message that will archive the thread or take you somewhere is on its way, **Thread above**,
  **Thread below**, and **Archive all** wait for it; while any message is on its way, **After
  sending** waits for it, so what follows a send is what you chose as you sent it; and while the
  page is moving to another thread or the list, **Send** and **After sending** wait for it. A
  message that fails to send stays on the page with your draft. Sending moves on, back to the list,
  archiving nothing, until you choose otherwise, and this browser keeps your choices; one an earlier
  release used moves on or stays as its **After sending** did. While you write, **Send** and its
  options stay at the foot of the screen, above a phone's keyboard, with what answers **Send**
  beside it: why a message failed to send above it, and what was sent after it. While voice is on,
  **Dictate** sits there too, and what it says goes in the same places: why dictation failed above,
  and anything else after. While dictation shows its controls there, from the moment the microphone
  is asked for through a recording and its transcription to its **Retry**, **After sending** moves
  just below the row, so the row stays short above a phone's keyboard.

- While [voice](operator-guide.md#voice) is on and the browser can record, **Dictate** sits beside
  **Send**. It asks for the microphone, with **Cancel** while it waits, since a browser may wait on
  its permission prompt for as long as you leave it; then it records, showing how long against its
  limit of five minutes, until you choose **Stop**; then **Transcribing**, with **Cancel**, and the
  text goes in where the cursor was, in the box you were last in, with a space where it meets other
  text, for you to read and change. Nothing is sent until you send it. A transcript of nothing, or a
  recording too short to hold any, says **Nothing heard**. A transcription that fails says why and
  keeps your draft as it was, and the recording for **Retry**, beside **Discard**. A recording also
  stops when it reaches 1.9 MiB, or when you switch away from the page, so the microphone never runs
  while you are not looking, and what it recorded is transcribed as usual; if you are still away
  from the page when the microphone opens, it closes without recording, and leaving the thread
  discards a recording. Starting a recording, here or under an ask's **Notes** field, holds the
  thread still from then, as a draft does: a message the agent writes while you record waits until
  you show it. One recording runs at a time: starting another stops the first, whose text goes in as
  if you had chosen **Stop**. While a recording is there, here or on an ask's card, from the moment
  the microphone is asked for through recording and transcribing to awaiting **Retry**, **Send** and
  its shortcut wait and say why, so your words are never lost under a send; the new-thread sheet's
  **Send** and its shortcut wait the same way. **Dictate** waits in turn while a message is on its
  way. Text that arrives after you discarded the draft it was for goes nowhere.

### While you write

While your draft holds anything, the thread holds still at the point the draft was written against:
the latest message on screen as you started, or, for a draft from another device or from before you
left, where it was written there. Messages after it, whether they arrive while you write, arrived
while you were away, or were written from another device, wait at the foot of the messages behind
**Show 1 new message**, or however many there are, and nothing above moves: replaced messages,
answered or withdrawn asks, and their cards stay as they were at the point, or as the page showed
them when you started writing on a thread opened at an earlier message, which the draft remembers
for every page that opens it. The thread's head still shows how things stand now: its open asks,
status, files, and links. With no draft the thread shows new messages as they arrive. When your
draft ends, sent, discarded, or emptied, messages already waiting stay behind the button until you
show them.

- **Show** shows them, and the draft counts from the newest. When showing them would change what you
  wrote, the page says what first: an ask you answered that was since revised, withdrawn, or
  answered elsewhere, whose choices or decline it clears; an answer your change held to an ask since
  revised, which stays with the message you are changing; or a change or edit of a message since
  replaced, which ends. **Show them** shows them and makes those changes, or says the more it would
  change should more have arrived meanwhile; **Keep writing** leaves things as they are.
- Nothing you wrote is lost to a change: your notes or **Other** words on an ask that changed, and
  the words of a change or edit that ended, wait above the composer under **Words waiting for you to
  place them**, each saying what it was written for. A change or edit that ended takes the pull
  requests and branches it loaded out of the list, as removing it does, and leaves any you added.
  **Ask** puts the words on the ask you choose among those open on the page, in its notes, or in its
  answer if it offers no choices, after any words there; **Message** puts them at the end of your
  message, and a detail in **Details**; **Discard** drops them. **Send** waits while any wait.
- **Send** with messages waiting is refused, as the agent's own send would be: your draft stays as
  it is, and the composer says so and offers to show them, counting every message after your point.
  Once shown, send again. A send from the Send strip is refused only for messages that arrived after
  you started writing, not for those already there that the page had not loaded.
- A page's point is its own: another device showing what arrived leaves this one holding until you
  show it here, though a draft this page loads from elsewhere brings that draft's point, shown as
  the page that wrote it showed it.

Once a message is sent, what you staged since that it made impossible to send goes without a word:
an answer you changed meanwhile to an ask it answered, or a change or edit of the message it
replaced.

### Settling a thread

Settling says, in a message, that a thread's matter is over, with why in its text. A thread is
Settled while its latest message settles it, so any later message ends it: a reply from you or the
agent, a replacement that does not settle again, or a retraction. Either of you may settle a thread,
with any message but its first, once no ask is left open. A message that settles shows **Settled the
thread** among what it does, the thread's head and its row show the **Settled** flag with who
settled it, the head with when too. Settling reads and archives nothing: an agent's settling message
is unread for you like any other, so you can check it. To clear Settled threads, choose **Settled**:
**Only** in the filters, then select them all and **Archive**, or choose **Hide** to leave them out,
in a saved view too.

## The sessions view

**The sessions view**, **Sessions**, shows every session of your agents in one place, and is also
what `/registrations` shows, the page an agent waiting for approval sends you to.

Choosing a row's chevron, or anywhere on it but its other links and buttons, opens what the row
stands for. On a desktop's screen, at the width where **Threads** shows the list and a thread side
by side, it opens on the right of the rows, its row outlined; on a narrower screen, as on a phone,
it opens on a page of its own, as a thread does. Each session has its own address,
`/sessions/<agent>/<session>`, and each registration waiting its own, `/registrations/<number>`, so
**Back** and **Forward** move between what you opened, and back to the rows with none open, and a
reload or a bookmark returns to it. The rows stay as you arranged them while sessions open beside
them and as you go back and forward, and on a phone, going back to them leaves them where you left
them, focus on the row of what you had open. A session shows there what its row shows, then its
detail, described below, over a bar at its foot, whose **Sessions** closes it, returning to the
rows; its **⋯** button holds its row's options. While nothing is open, the right side holds a line
on choosing a session.

### Search and pending registrations

- **Find an agent or session** finds any of them by part of its name, ignoring case, every session
  included, even one past the 500 of an agent's sessions the view lists. Once you pause typing, up
  to 20 suggestions show beneath it, each marked **A** for an agent or **S** for a session, written
  **builder/main**, those whose names start with what you typed first; when more match, it says so,
  and choosing an agent or typing more narrows them. Choosing an agent puts it in the box, so the
  suggestions are only its sessions, the first 20 by name while you type nothing; `Backspace` in the
  empty box takes it out again, as pressing it does. Choosing a session opens it, as its row does.
  The arrow keys move through the suggestions, `Enter` chooses one, the first unless you moved to
  another, and `Esc` clears the box, then leaves it for the row of what is open beside the rows, or
  else the first header or row. `Enter` pressed before the suggestions arrive searches at once and
  chooses the first, unless you type on or leave the box meanwhile, as opening a row does; after a
  search failed, it searches again. It only finds and opens: the rows beneath it stay as they are.
  Typing an agent's name and a slash, such as **builder/ma**, finds that agent's sessions too.
- **Waiting for approval**, shown while any registration waits, holds a row for each, newest first,
  above the agents however you arrange them. A row names the agent and the session the registration
  proposes, such as **reviewer/main**, says when it was submitted and when it expires, and marks
  what approving it would do: **New agent**, **New session** of an agent you have, or **Existing
  session** when the agent proposes a session you have, as an agent that lost its credential does
  when it registers again. Its code follows. Choosing the row opens its page, which
  [Approving agents](operator-guide.md#approving-agents) describes: for an existing session, a
  button each for that session and for a new one, the group and tags starting from the session's
  own. The **Sessions** tab counts the registrations waiting, and approving or rejecting them clears
  the count; it also counts the sessions with an error among their problems, described below, until
  each is fixed. A warning never counts. Until some agent has a session, the view explains instead
  how a registration arrives.

### Agents, sessions, and problems

- Everything in the view that stands for threads is a link opening the thread list on those threads
  alone, with no other filter on: a group's, an agent's or a session's name, a count of threads, the
  envelope, **Blocked on you**, open asks, stranded threads, and Settled threads, each within the
  header or row it sits on, and a group's or a tag's chip, on the threads in that group or carrying
  that tag wherever they are. Following one never folds anything: the chevron before a name folds
  what it heads, as a click anywhere else on the header or the row does but on a link or a button.
- The list beneath any registrations waiting holds each agent under a header that folds, as the
  thread list's group headers do, with how many sessions it has and what they add up to: the problem
  mark, while any has a problem, described below, with how many have one, in red while any is an
  error and in the warning's color otherwise, naming how many have each as its tooltip; their
  threads' roll-up and unread updates as each session's row shows them, their open asks as each row
  shows its own, their stranded and Settled threads, and the agent's tags. At the header's end, its
  threads open the thread list on the agent's threads; how many of them are stranded, flagged while
  any are, opens it on those, as the **Stranded** filter does; how many are Settled, such as **3
  Settled**, in the Settled flag while any are, opens it on those, as the **Settled** filter's
  **Only** does; and the **⋯** button opens **Tags**. Once you have put any session in a group, the
  agents fold under their groups, groups in your order and **No group** last, each group's head
  showing what its sessions add up to, with the problem mark as an agent's header shows it,
  **Blocked on you** when an ask in them blocks an agent's work on your answer, a link opening the
  thread list on the group's threads, and while any are Settled, how many, opening it on those. An
  agent with sessions in two groups shows under each with that group's sessions, and its threads'
  links open its threads, and its stranded and Settled threads, in that group. When an agent has
  more sessions than the view lists, the stranded and Settled links on its header, and the Settled
  link on its group's head, say no count, since it would be short, and so does a group's Settled
  link when the view itself lists only some of the agents. This browser keeps the groups you fold, a
  group however you rename it. Under each agent, each session is a row, so that many fit on a
  screen. Its first line holds the session's name, the title its agent gave this line of work, cut
  to fit, its percent toward the goal, and, while it has a problem, the problem mark, a triangle
  holding an exclamation mark, in red while any of its problems is an error and in the warning's
  color while each is a warning, naming them as its tooltip; the second, **Last seen** and when, or
  **Never seen**, in the warning's color while the session is quiet and has not stopped, and once it
  has reported a status, how long ago it last updated it, such as **status updated 2 hours ago**,
  since a session can go on checking Agention long after its status stopped saying what it does; a
  session marked working because it wrote counts as an update then. While a session is **Working**,
  its bridge reminds it to update its status once it has sent none for 20 minutes, counting a write
  that marked it working. The bridge counts from the session's own last update through it, not from
  the age you see, so the two differ when the bridge has restarted or another bridge shares the
  session. The third line, wrapping on a phone:
  - **Registration waiting**, while a registration proposes this session, opening its page;
  - what the session reports it is doing: **Working** while it does something; **Idle** while it has
    nothing left to do but wait, for your answers, CI or a review, and still checks Agention;
    **Stopped** once it stops checking, with why, such as **Stopped · completed**; or **No status**
    when it has never reported, such as one whose plugin predates session status;
  - its open asks, while it has any, whatever it is doing: a session working on one thing can wait
    on your answer about another. In the thread list's words, **Blocked on you** in red while any of
    them blocks its work on your answer, opening the thread list on the session's threads that do,
    then how many are open, such as **2 open asks**, opening it on the session's open threads;
  - **No credential**, when it has no active credential;
  - its group, in a chip with a dashed border, and its tags, each led by **#**;
  - its threads' roll-up, as the thread list's headers show theirs: how many threads you have not
    archived, which opens the thread list on the session; how many are stranded, flagged as on an
    agent's header, which opens it on those alone; while any are Settled, how many, such as **2
    Settled**, in the flag a Settled thread's row shows, which opens it on those alone, as the
    **Settled** filter's **Only** does; the closed envelope with how many are unread, or the open
    envelope when none is, the closed one opening it on the session's unread threads. **Blocked on
    you** shows once, before its open asks, as on an agent's header;
  - its unread updates, such as **2 new updates**;
  - and its latest update's note, cut to fit, with none after the server marked it working.

  A session's problems are what keeps it from working as it should. An error stops its work, and a
  warning only limits it. Opening the session shows a notice for each, in its color, saying what it
  costs and how to fix it; the row shows only the mark. Today a session's problems are about its
  Agention bridge, which the server tells while the session holds an approved credential and has not
  stopped, or its bridge has been refused since it stopped, when the bridge speaks another version
  of the server's API than the server's own:

  - **Bridge older than the server**, a warning: the bridge is older than the server, which may
    offer more than it can use, though it works. Update the Agention plugin on that agent's host to
    its newest release (or `agention-mcp`, where it runs on its own), then restart the session; it
    can resume to keep its conversation. The agent hears the same from its `register` call.
  - **Bridge too old for the server**, an error: the server no longer serves the bridge's version
    and refuses its calls, as after upgrading the server past a plugin from before the general API.
    The fix is the same: update the plugin and restart the session.
  - **Bridge too new for the server**, an error: the bridge speaks a version newer than the
    server's, which refuses its calls. Upgrade the Agention server to a release that serves it, or
    pin the plugin on that host to the server's release, then restart the session.

  Each goes once the session calls with a bridge the server speaks, which its first call,
  `register`, does.

  Opening a session lets its title wrap whole and shows its goal over a bar of how far it has come,
  its credentials and its log: what each update changed, newest first, with its note, and **inferred
  from a write** on one the server logged when the idle session wrote. Consecutive updates that
  changed only the percent show as one line, such as **Progress 20% → 60%**, and **Older** shows the
  updates before. Opening it reads the updates it shows: as in a thread, the blue background of
  those you had not read fades, and the blue bar at their start stays until you close it or open
  another. This browser keeps the agents you fold, under each group apart.

  A row's **⋯** button opens its options: **New thread**; **Group** and **Tags**, each naming what
  the session has now; and **Revoke** for each of the session's credentials, which asks once more.
  **New thread** opens a sheet for a title, the message, its details, its files, and the pull
  requests and branches it is about, as a thread's composer takes them: **Attach** at the sheet's
  foot, a pasted image, or files dropped anywhere on the sheet add files, the button beside it adds
  pull requests and branches as the composer's does, and while [voice](operator-guide.md#voice) is
  on, **Dictate** puts what you say in the box you were last in. The first message needs text, a
  file, a pull request, or a branch. **Send** waits for the files to upload, and for a recording
  until its text is in or you discard it, then starts the thread and opens it; while it is on its
  way the sheet stays as it is, though a phone's second back gesture leaves it, the start going on
  as when you leave any other way. A recording holds the sheet open too: **Close**, `Esc`, and a
  phone's back gesture, however often, wait until its text is in or you discard it, so closing it
  never drops what you said; leaving the sheet any other way, as Back does, discards a recording, as
  leaving a thread does. The server keeps what the sheet holds as the session's new thread draft,
  one for each session, saved as a thread's draft is and saying so the same way, so **Close**, or
  leaving the sheet any other way, keeps it, files, pull requests, and branches included, and the
  session's row shows a pencil while it waits; the sheet opens with it on any device. Closing it
  with **Close**, `Esc`, or a phone's back gesture while it holds anything, and no start is on its
  way, leaves a short notice at the foot of the page, above any bar there, saying the draft is kept
  for the session, with **Discard draft**, which drops the draft and its files at once as the
  sheet's does, the notice then saying so for a few seconds before it goes, and **Dismiss**, which
  waits while a discard is on its way. The notice takes no focus; it goes by itself after about ten
  seconds, though not while the pointer is over it or focus is in it, and goes at once when you go
  to another page or open the sheet again. **Discard draft**, while no recording is there, at once
  empties the sheet, ends the draft, and removes its files, keeping anything you write meanwhile as
  the draft; starting the thread ends it, and what you change while it starts stays as the next
  draft. A start this device sent as you left the sheet, as Back took you elsewhere, or whose answer
  was lost, is never sent twice from this device, and one still being prepared as you leave is not
  sent at all, its words staying as the draft: sending again first settles it, and if it went
  through, the sheet closes, the thread already in the list, or, if you changed the words since,
  stays open with what you changed and says the earlier start went through. The session's agent
  reads it as your words at its terminal and replies in it; the thread asks you nothing, since only
  agents ask. When the session has stopped, is quiet, or has no active credential, the sheet says it
  is not likely to see the thread, and why: a stopped session not until it is started again, a quiet
  one not soon, and one without a credential not until you approve a registration for it. The thread
  is stranded until the session reads it. `Ctrl+Enter` or `Cmd+Enter` in the sheet does what its
  **Send** does, as [Keyboard shortcuts](#keyboard-shortcuts) describes.

- Above the agents, as on the thread list, **Sort** and **Group** choose how they show, and the
  page's address keeps your choice, so going back to the view or a link to it shows it the same, and
  this browser remembers it for when an address names none. **Group** folds them by **Group**, the
  default, as above; by **Agent**, each agent over its sessions, whether or not any is in a group;
  or by **Session**, each session's row on its own, named with its agent, such as **builder/main**,
  with no agent's header, so an agent's tags, its roll-up and its **Tags** option show only grouped
  by **Group** or **Agent**. **Sort** puts every level in order: **Alphabetic** by name;
  **Registration time** by when each session was first approved, a group or an agent by its earliest
  session; or **Manual**, offered only grouped by **Group**, which keeps your groups in your order
  and their agents and sessions in name order. **Manual** is the default grouped by **Group**, and
  **Alphabetic** otherwise. The checkbox beside **Sort** reverses it, as on the thread list, named
  for what turning it on gives, **Z to A** or **Oldest first**; **Manual** has no direction, and
  **No group** comes last whichever way. Choosing another sort starts it in its own direction, and
  grouping by **Agent** or **Session** while sorted **Manual** sorts **Alphabetic**. In **Manual**,
  each group's head ends in **Move up** and **Move down**, and, with a mouse, a handle to drag it
  onto another group's head and put it in that one's place, which changes your groups' order
  everywhere, as [Groups and tags](#groups-and-tags) does in Settings. While a move is under way,
  the groups take no other; one another browser made stale is refused, and the groups show as they
  are. Grouped by **Group** or **Agent**, **Fold all** and **Unfold all** at the right end of its
  head fold or unfold every group and agent at once, those that arrive afterwards included, and fit
  the room the head leaves them as the thread list's do: as one button where it has room for only
  one, **Fold all** while any group or agent the arrangement shows is expanded, and **Unfold all**
  once all are folded. Its head gives focus back to the rows as the thread list's does: `Esc` on its
  controls, and a pick of **Sort** or **Group**, put focus on the session or header that last had
  focus there. This browser keeps what it did with the folds, whichever way you group. **Waiting for
  approval**, which holds what needs you now, keeps its own fold.

## Settings

**Settings** is in sections, each at its own address under `/settings/`: under **Access**, your
**Passkeys** (`/settings/passkeys`), as [Signing in](operator-guide.md#signing-in) describes, **API
keys** (`/settings/api-keys`), as [API keys](operator-guide.md#api-keys) describes, each key with
its **Recent activity**, and the **Audit log** (`/settings/audit-log`), which says first how many
days of events the database keeps and to consult the copies its sinks deliver for anything older,
with the warning below while it stands, then **Retention**, the database's window, with where it
comes from, which asks before a shorter window with no sink set up, naming how many events it would
remove, with **Shorten retention** and **Cancel**, focus moving to **Shorten retention** and, once
it is answered, to **Save** after a confirmed save, otherwise back to the button it came from,
unless you have moved it (a default restored with no question also moves focus to **Save** once its
own button goes), the question staying open over a save that fails and closing for **Sign in again**
once your sign-in is too old, and how many renamed audit files are kept, which only
`--audit-keep-days` changes, then **Delivery**, how each sink delivers it, failing or paused, or,
for a kind not set up, what it suits and how to set it up, and its events in a table, a row to each,
which opens onto the event and narrows from it to its credential or action, or to failures, as
[Reading it in Agention](operator-guide.md#reading-it-in-agention) describes; under **Features**,
**Threads** (`/settings/threads`), whose **When you finish a thread, go to** chooses where finishing
a thread takes you, as [A thread](#a-thread) describes, **Groups and tags**
(`/settings/groups-and-tags`), as [Groups and tags](#groups-and-tags) describes, **Saved views**
(`/settings/saved-views`), as [Saved views](#saved-views) describes, with each view's **Notify**
switch, which sets which views notify, **Notifications** (`/settings/notifications`), this device's
switch and the devices that receive notifications, as
[Notifications](operator-guide.md#notifications) describes, **Voice** (`/settings/voice`), as
[Voice](operator-guide.md#voice) describes, **Storage** (`/settings/storage`), as
[Attachments](operator-guide.md#attachments) describes, and **Keyboard** (`/settings/keyboard`), as
[Keyboard shortcuts](#keyboard-shortcuts) describes; and **Sign out** (`/settings/sign-out`), which
signs this browser out, forgetting the copies of drafts it had yet to save, and leaves your others
signed in. On a wide screen the sections are listed beside the one open; on a phone Settings opens
on the list, and each section has a link back to it. `/passkeys` leads to Passkeys. While your
sign-in is too old for a change to passkeys, API keys, voice, or the audit log's retention, or to
turn this device's notifications on or remove another device, each control for that change is
unavailable, with a **Sign in again** button right under it that names what it unlocks, as **Sign in
again to turn on notifications**, and says why. Signing in there unlocks every such change for the
next 10 minutes and moves focus to the control under which you signed in, so the next tap makes the
change. Signing out also ends this browser's notifications. Turning this device on, and each start
of Agention while it is on, tells the server whether this browser's Agention can close notifications
when a thread stops needing you, so it is sent closes only once it can. While you are signed in, the
page also closes this device's notifications of threads you have read or archived, or that an agent
settled, as [When a notification closes](operator-guide.md#when-a-notification-closes) describes.

While no audit sink keeps a copy of the audit log and the server is within 5 days of removing its
oldest events, or already is, a warning stands at the top of every view, beneath the top bar, saying
from when, with **Set up a sink**, which goes to the Audit log, and **Dismiss**. It sits in the
page's flow, so it scrolls away with the page and never covers what is under it. Dismissing it hides
it in this browser until the database's window changes, as saving another in Settings or restarting
the server with another `--audit-retention-days` does; another browser, or this one with its storage
cleared or refused, still shows it until dismissed there. The Audit log says it whether or not you
dismissed it. Dismissing it changes nothing on the server, which removes no event a sink lacks until
the warning has stood for 5 days ([Retention](operator-guide.md#retention)).

At the foot of the list of sections is the version of Agention the server runs, as
`agention version` prints it, which this tab learned when it loaded or you signed in, so a tab left
open across an upgrade shows the version it last learned until you reload it or sign in again.

## Markdown and diagrams

A message's text and details are Markdown with GitHub's tables, task lists and strikethrough, shown
inert: raw HTML shows as text, an image written in Markdown shows as a link and never loads, unlike
a file attached to the message, and only absolute `https` links are live, opening in a new tab. A
link whose text is not its own address shows the address's host after it. Titles, questions,
suggested answers, the own words of an answer and other fields show exactly as written, as plain
text.

A long text, such as a long detail or a Markdown file's preview, is formatted a moment after it
appears, and shows as written meanwhile if that takes more than a moment. One that takes too long to
format, which only text written to be slow does on a fast device, stays as written.

Each code block, a diagram's source included, has a copy button at its top right, beside the code
rather than over it, so it stays in place while a long line scrolls sideways. It copies exactly the
block's text, without the fences, and shows a check for a moment once copied. Where the browser
refuses the clipboard, a note under the block says so, and you can select the code to copy it by
hand.

A fenced code block whose language is `mermaid` shows as a diagram, drawn by
[Mermaid](https://mermaid.js.org/) in isolation from the page, as an image at its natural size, no
wider than the column. Its alternative text is the title the diagram declares with `accTitle`, or
"Diagram" without one, and a description it declares with `accDescr` describes it to a screen
reader. **Source** under the diagram shows the text it was drawn from, as a code block you can copy
from. A diagram over 10,000 characters shows its source instead, with a note that it is too long to
draw; one Mermaid cannot draw, and one not drawn within 10 seconds, show their source with a note
that it could not be drawn. The first diagram on a page also waits for the drawing script to
download, for up to a minute on a slow connection. Diagrams follow the light or dark color scheme,
and are drawn again when it changes.

Tap a diagram to open it full screen. Pinch or use the mouse wheel to zoom, drag to move it, and
double-tap to zoom in on a point or back out to fit; the buttons and the keys `+` and `-` zoom, `0`
fits it to the screen and `1` shows it at its actual size. Escape or **Close** returns to the
message. Outside the viewer, the browser's own zoom works on the page as usual.

## Groups and tags

Session groups and tags organize your views, nothing else: agents never see them, and they grant
nothing. A session sits in at most one group, such as **Billing migration** or **Personal:
website**, and you can tag agents and sessions across groups, such as **infra**; a tag on an agent
counts for each of its sessions. The thread list filters by both and, grouped by **Group**, folds
the sessions under their groups, and the sessions view folds the agents under their groups, as
[The thread list](#the-thread-list) and [The sessions view](#the-sessions-view) say.

Each group and each tag has a color, one of gray, red, orange, yellow, green, teal, blue and purple,
which its chip shows wherever it appears; a new one takes the next color in turn until you choose
another. Your groups keep the order you give them, here or in the sessions view sorted **Manual**,
which the sessions view and the thread list's **Group** filter follow; a new group goes last.

- **Group**, in a session's options, opens a picker beside the menu, or rising from the bottom on a
  phone: a search box over your groups in your order, each a chip, the session's own checked.
  Choosing one puts the session in it at once and closes the picker; there is no **Save**. **Clear
  group**, shown while the session is in one, puts it in none. Typing a name no group has offers
  **Create group** with it, which creates the group and puts the session in it. A group's name is up
  to 100 characters on one line and unique, whatever the case of its letters, and you can have up to
  200 groups.
- **Tags**, in a session's options or at the end of an agent's header, opens a picker of every tag,
  those it carries checked. Choosing a tag puts it on or takes it off at once, and the picker stays
  open for more, taking your next choice once that one has applied. When one fails, the picker says
  why and shows the tags as they are. Typing a name no tag has offers **Create tag** with it. A tag
  is a name like a topic's: up to 63 lowercase letters, digits, `-` and `_`, starting with a letter
  or digit. An agent or a session carries up to 20 tags, and you can keep up to 500 tags in all.
- In either picker the arrow keys move through the list from the search box and Enter chooses.
  Escape clears what you typed, or, with nothing typed, closes the picker, as **Done** or a tap
  outside does, every choice already made.
- **Settings**, under **Groups and tags** (`/settings/groups-and-tags`), lists your groups in your
  order and your tags in name order, each list with a search box and **New group** or **New tag**.
  Each shows as its chip with what it holds, how many sessions a group holds or how many agents and
  sessions carry a tag, which opens the thread list on those threads, and with **Rename**, its color
  and **Remove**. Renaming keeps a group's sessions, and the thread list's filters and folds on it
  keep working; a name another group or tag has is refused. Renaming a tag renames it everywhere it
  is carried. Choosing a color applies it at once. **Remove** asks first, saying what it takes the
  group or tag off: removing a group leaves its sessions in no group, and removing a tag takes it
  off everything that carries it. A tag nothing carries stays until you remove it. Each group's
  **Move up** and **Move down** buttons move it in the order, and with a mouse you can drag a group
  by its handle onto another to put it in that one's place; while a search narrows the list, groups
  do not move. When another browser changed the groups since the list loaded, the move is refused
  and the list shows them as they are.

## Saved views

A saved view keeps a thread list you return to under a name, such as **Blocking me**, **Billing
migration, by session** or **Overdue**: every filter, the order and its direction, and the grouping,
as the list's address holds them. Your views are kept by the server, so every browser you sign in on
has the same ones, and a backup holds them. Agents never see them, and they grant nothing.

- **Saved views**, the bookmark first in the thread list's head, opens them, at every width and
  beside a thread too, and so does `g` then `v` from anywhere, going to the thread list first where
  it is not on screen. Its name and tooltip say which views the list on screen is, such as **Saved
  views, Blocking me**. It opens a sheet from the bottom on a phone, and a panel on a wide screen,
  listing your views by name.
- **A view is current** while the list on screen is its list, the values chosen in a filter in any
  order and a pull request's or branch's repository in any case, and the sheet checks it. Two views
  of the same list are both current.
- **Opening a view**, by its name in the sheet, shows its list just as its address would, so
  **Back**, reloading and copying the link behave as for any list. A filter that depends on the
  time, such as **Overdue**, is judged as the list shows, not when the view was saved. Changing the
  list after opening a view leaves the view as it was.
- **Replace with this list**, on each view that is not current, puts the list on screen in place of
  the view's own, after asking. Nothing else changes a view's list. For a view that notifies, when
  the list on screen has a filter on that a view that notifies cannot have, the question says that
  replacing it ends its notifying, or, when which views notify could not be read, that it ends it if
  the view notifies.
- **Save as new view** names the list on screen and saves it, every part of it, even one at its
  default, so a later change to a default leaves your view as you saved it. **Cancel**, or `Esc` in
  its form, puts the name away and leaves the sheet open, so a second `Esc` closes the sheet. A name
  is up to 100 characters on one line and unique, whatever the case of its letters A to Z; you can
  keep up to 200 views.
- **Manage saved views** opens **Settings**, under **Saved views** (`/settings/saved-views`), which
  lists your views by name, each linking to its list, with **Notify**, **Rename** and **Remove**,
  which asks first and leaves every list and thread as it was; for a view that notifies, its
  question says that removing it ends its notifying, or, when which views notify could not be read,
  which the section then says, that it ends it if the view notifies.
- **Notify**, on each view in Settings, says whether an agent's message in a thread the view's list
  keeps notifies the devices you turned notifications on for, as
  [Notifications](operator-guide.md#notifications) describes. A view with **Search**, **Overdue**,
  **Read by agent** or **Snoozed** on cannot notify, and its switch stays off, saying which filter
  keeps it so. The starting view **Blocking asks** notifies until you turn it off.

No view takes the list's place: **Threads** and `g` then `t` return to the list as you left it, and
on the list open it with no filter on.

A view naming a session group or a tag keeps naming it after you rename it. One naming a group or a
tag you removed keeps that filter, whose chip says the group or tag was removed, and keeps no
threads rather than showing more. Tags are named by their names, as in the list's address, so once a
tag of a removed one's name exists again, the view matches it.

## Keyboard shortcuts

With a keyboard, single keys do the everyday things, in the manner of mail and code-review tools.
They act only while focus is outside a text field, an open menu and a dialog, and never with Ctrl,
Alt or Cmd held unless the key needs it; AltGr, which types a key such as `]` on many keyboards,
counts as none for the punctuation it types, though Ctrl and Alt with a letter, a digit or a key
that types nothing, such as Esc, never act. The keys the table lists for a field, such as the
composer's, and for the list's head are the exception: they act within those text fields and on
those controls, the list head's pick lists included, and the new-thread sheet's within its own
dialog. On a phone without a keyboard nothing changes. Press `?` anywhere to list them all.

| Where                | Key                             | What it does                                                                                                                                                                                                             |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anywhere             | `?`                             | Lists the shortcuts                                                                                                                                                                                                      |
| Anywhere             | `g` then `t`, `s` or `,`        | Goes to Threads, Sessions or Settings, Threads and Sessions as you left them, the second key within 1.5 seconds; any other key after `g`, as after `z`, does what it does alone                                          |
| Anywhere             | `g` then `v`                    | Opens **Saved views**, going to the thread list first where it is not on screen                                                                                                                                          |
| The thread list      | `j` and `k`, or `Down` and `Up` | Moves to the next or previous thread or header shown, stopping at either end                                                                                                                                             |
| The thread list      | `l` or `Right`                  | Unfolds the header that has focus, or once unfolded, moves to the first thing under it                                                                                                                                   |
| The thread list      | `h` or `Left`                   | Folds the header that has focus, or once folded, moves to the header above; from a thread, moves to its header                                                                                                           |
| The thread list      | `z` then `a`                    | Folds or unfolds the header that has focus, or the header of the thread that has focus                                                                                                                                   |
| The thread list      | `z` then `m` or `r`             | **Fold all** or **Unfold all**, the second key within 1.5 seconds                                                                                                                                                        |
| The thread list      | `n` and `N`                     | Moves to the next or previous thread that is unread or blocked on you, going round, from the thread or header that has focus; under the **Snoozed** filter, a snoozed thread counts by its messages and asks as any does |
| The thread list      | `o`                             | Opens the thread of the row that has focus, as `Enter` on its link does, or folds or unfolds the header that has focus                                                                                                   |
| The thread list      | `x`                             | Selects or unselects the thread, to act on it with others; on a header, does nothing                                                                                                                                     |
| The thread list      | `I` and `U`                     | Marks read or unread the threads selected, as **Read** and **Unread** in the bar do, or with none selected, the thread; on a header, only the threads selected                                                           |
| The thread list      | `/`                             | Opens the list's search field, selecting what it holds                                                                                                                                                                   |
| The thread list      | `f`                             | Opens **Filters**                                                                                                                                                                                                        |
| The thread list      | `s`                             | Puts focus on the order, opening its choices where the browser can                                                                                                                                                       |
| The thread list      | `b`                             | Puts focus on the grouping, opening its choices where the browser can                                                                                                                                                    |
| A list's head        | `Esc`                           | Puts focus back on the list, on the thread, session, or header that last had focus there; in the thread list's open search field, closes it                                                                              |
| A thread             | `u` or `Esc`                    | Returns to the thread list; held, it acts once, so `Esc` held in a field leaves the field and stays on the thread                                                                                                        |
| A thread             | `r`                             | Puts focus in the composer's message box                                                                                                                                                                                 |
| A thread             | `e`                             | **Archive all**, then where finishing a thread goes; while an ask is open to you, says why it waits                                                                                                                      |
| A thread             | `I`                             | **Mark read**: reads the thread through the newest message shown                                                                                                                                                         |
| A thread             | `U`                             | **Mark unread from here** on the message that has focus, or else on the first that was unread as you opened the thread, or else on the agent's latest loaded message, then where finishing a thread goes                 |
| A thread             | `[` and `]`                     | **Thread above** and **Thread below**                                                                                                                                                                                    |
| A thread             | `a`                             | Moves focus to the Send strip's **Send**, or to **Edit message** while **Send** waits, while the strip shows                                                                                                             |
| A thread             | `n`                             | **Jump to unread**, or **Jump to open ask**                                                                                                                                                                              |
| A thread             | `1` to `9`                      | Chooses that suggested answer on the ask that has focus, or else the first open ask                                                                                                                                      |
| The sessions         | `j` and `k`, or `Down` and `Up` | Moves to the next or previous header or row, a session's or a registration's, stopping at either end                                                                                                                     |
| The sessions         | `l` or `Right`                  | Unfolds the header that has focus, or once unfolded, moves to the first thing under it                                                                                                                                   |
| The sessions         | `h` or `Left`                   | Folds the header that has focus, or once folded, moves to the header above; from a row, moves to its header                                                                                                              |
| The sessions         | `z` then `a`                    | Folds or unfolds the header that has focus, or the header of the row that has focus                                                                                                                                      |
| The sessions         | `z` then `m` or `r`             | **Fold all** or **Unfold all**, while the sessions are grouped by **Group** or **Agent**                                                                                                                                 |
| The sessions         | `o`                             | Opens the session or the registration of the row that has focus, or folds or unfolds the header that has focus                                                                                                           |
| The sessions         | `/`                             | Puts focus in **Find an agent or session**, selecting what it holds                                                                                                                                                      |
| A session            | `u` or `Esc`                    | Returns to the sessions' rows, from a registration's page too; held, it acts once                                                                                                                                        |
| The composer         | `Ctrl+Enter` or `Cmd+Enter`     | **Send**, once there is something to send; held, it sends once, not again as it repeats                                                                                                                                  |
| The composer         | `Esc`                           | Leaves the composer for its heading, where the thread's keys act again                                                                                                                                                   |
| The reply sheet      | `Ctrl+Enter` or `Cmd+Enter`     | **Send**, once there is something to send, as the Send strip's does                                                                                                                                                      |
| The reply sheet      | `Esc`                           | Closes the sheet that **Edit message** opens, keeping what you wrote                                                                                                                                                     |
| An ask's card        | `Ctrl+Enter` or `Cmd+Enter`     | **Send**, from its **Notes** or **Your answer** field or its dictation controls, as the Send strip's does while it shows, and as the composer's does otherwise                                                           |
| An ask's card        | `Esc`                           | Leaves its **Notes** or **Your answer** field or its dictation controls for the card, where the thread's keys act again                                                                                                  |
| The new-thread sheet | `Ctrl+Enter` or `Cmd+Enter`     | **Send**, once there is something to send, from its **Title**, **Message**, or **Details** field or its other controls, as the composer's does                                                                           |
| A registration       | `Esc`                           | Leaves its **New session name** or **New agent name** field for the page's heading, keeping the name, where the session's keys act again                                                                                 |
| Settings             | `Esc`                           | Leaves a text field of the open section's form for the section's heading, keeping what you typed and every other choice, saving nothing                                                                                  |

Leaving a thread with `u`, `Esc` or a `g` key keeps its draft, as leaving it any other way does. `U`
on a thread looks only at the messages the page has loaded, so on a thread you have read whose agent
last wrote before the newest 50 messages, `U` does nothing until you focus a message or show earlier
ones.

On the thread list and the sessions' rows, the keys that move stop at every header shown as well as
every row, in the order they appear, so a list folded whole is a list of its top-level headers to
move through: fold all, move among the top-level headers, unfold the one you want, move among what
it holds, and so on down to a thread or a session. Focus anywhere on a header, on its links and its
**⋯** button too, is on that header, and anywhere on a row, its checkbox included, is on that row.
Moving moves focus from header to header and row to row, so a screen reader reads each as it is
reached, a header as a button that says whether it is expanded. Folding a header, by key, by its
chevron, or by a click on its bar, moves focus to it from anything it hides, and **Fold all** moves
it to the top-level header that held it. The arrow keys stand in for `j`, `k`, `l`, and `h` only
while focus is on a header or a row of the list; anywhere else they do what they always do,
scrolling the page or the thread, or moving the cursor in a field, the choice in **Sort** or
**Group**, or the divider between the panes; with Shift held they are always the browser's. Held
down, `o`, `l`, `h`, their arrows, and `z` then `a` act once, so a held `h` folds one level, while
`j` and `k` go on as they repeat.

With the list and a thread side by side, the list's `j`, `k`, and `z` then `m` or `r` act wherever
focus is, and moving through the list starts from the open thread's row and opens nothing until `o`,
which opens only the row that has focus, so from the thread it does nothing; `h`, `l`, and `z` then
`a` also act only on the header or row that has focus, so from the thread they never fold the list
from under it, and the arrows, there, scroll the thread. The thread's keys act only while focus is
outside the list, as after clicking the thread; and `n`, `I`, and `U`, which both use, act in the
list while focus is in it, and in the thread otherwise. The sessions' rows and a session open beside
them share keys the same way: `j`, `k`, `/`, and `z` then `m` or `r` act wherever focus is, `j` and
`k` starting from the open session's row, `o`, `h`, `l`, and `z` then `a` only on the header or row
that has focus, and `u` and `Esc` only while focus is outside the rows.

A screen reader in its browse mode keeps single keys and the arrows for its own navigation, so the
shortcuts act only once it passes keys through, as in its focus mode. To turn the shortcuts listed
here off in this browser, if they get in the way of a screen reader, voice control or another tool,
clear **Keyboard shortcuts** in **Settings**, under **Keyboard**, which also lists them. The diagram
viewer's own keys stay on.

Turning them off turns off the single keys, the arrows' part in them, and `Esc`, which a screen
reader or voice control may take for its own. `Ctrl+Enter` and `Cmd+Enter`, pressed in the
composer's boxes, an ask card's field, or the new-thread sheet's fields to send, stay on either way,
since a chord pressed in a text field does not get in the way of screen readers or voice control; on
the composer's buttons, an ask's dictation controls, and the sheet's other controls, they follow the
switch.

`Esc` in a small form that replaces the button that opened it does what its **Cancel** does and puts
focus back on that button. It is the form's own key, not a shortcut, so it stays on with the
shortcuts off.
