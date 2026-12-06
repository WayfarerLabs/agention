# Read aloud and Audio Mode: Functional Requirements

- Status: Draft, for the operator's acceptance. Choices are open in Agention (thread 466 of
  `agention-claude/agention-claude`); this draft takes, for each, the choice named under "Open
  choices" below.
- Date: 2026-12-05
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan, and LLDs and
  records operator rulings here verbatim or as close transcription.
- Origin: agention#37, which follows voice and settings (agention#29, locked 2026-11-22), and the
  operator's words there that read aloud is "pretty robotic and slow". Research:
  [prior art](prior-art-research.md).

## Why this exists

The operator answers agents mostly from a phone, and often away from a desk. Dictation made
answering by voice practical, but listening is still poor: read aloud speaks in the device's default
voice and hides in each message's options menu. And there is no way to keep up with agents when the
operator's eyes and hands are busy, as when driving.

This effort makes listening good enough to rely on, then builds on it an Audio Mode that reads what
needs the operator and lets them answer by voice, with nothing sent until they have heard it back
and said to send it.

Under the choices this draft takes, Audio Mode is for a phone in a car mount with its screen on: it
reads aloud on its own, and the operator taps once to speak. Use with the screen off, in a pocket,
or by a headset's or car's buttons needs speech played as audio from a speech provider, since the
browser's own speech holds no media session; the research found nothing showing it works otherwise.
That is open choice 4, and this draft does not include it. Audio Mode also needs Agention to be the
page in front: it does not read or listen behind a navigation app.

## Who this is for

- **The operator**, the one human, on Android Chrome or a Windows desktop browser.
- **Agents** are unaffected: they read and write text as they do now.

## Functional requirements

### Read aloud

**R1. A better voice by default.** Read aloud speaks in the best voice the device offers for the
page's language that keeps the text on the device, not in the device's default voice. How much
better that is depends on the device: on Android, which of the engine's well-rated voices keep the
text on the device is for the HLA to confirm on the operator's phone, while on Windows the voices
that keep text on the device are the older system voices, so there a natural voice means choosing a
network voice (R3). A chosen voice that cannot be had, such as a network voice offline, gives way to
this one rather than failing.

**R2. Voice and speed are the operator's.** Settings offer the voices the browser has and a choice
of speed, with a sample to hear the choice. These are kept on the device, since each device has its
own voices.

**R3. Where the words go is said.** Settings say, for each voice, whether its text stays on the
device or goes to the company that makes the voice, such as Google or Microsoft. Where the browser
cannot tell, the voice is treated as one whose text leaves the device. A voice that sends text off
the device is used only once the operator has chosen it.

**R4. Read aloud where it can be seen.** Each message offers Read aloud, and Stop while it is being
read, as controls of its own, not only in its options menu.

### Audio Mode

**A1. Turned on deliberately, on the device in hand.** Audio Mode starts only when the operator
turns it on, on the device they turn it on on, and says aloud that it is on. It ends when the
operator turns it off or the page closes. It reads and listens only while its page is showing, and
keeps the screen awake meanwhile; when the page is hidden, it stops reading, and it picks up again
when the page shows. Outside Audio Mode, nothing is read aloud unless the operator asks.

**A2. Reads what needs the operator.** In Audio Mode, the threads not archived that have unread
messages or asks open to the operator are read aloud one thread at a time. Each next thread is the
first of those in the thread list's Priority order at that moment, so a pressing ask that arrives is
read next, though it does not interrupt the thread being read. Each thread begins with which agent
and session it is from and its title, then its unread messages in order, then any of its open asks
already read, with their suggested answers. A thread is read once, and comes back only when
something new arrives in it. When nothing is left, Audio Mode says so and waits.

**A3. Moving on.** Large controls on the screen go to the next thread, repeat what was just read,
and stop. Repeating an ask repeats its suggested answers.

**A4. Answering by voice.** The operator can answer any ask by voice: pick one or more suggested
answers, as the ask allows, by number or label; answer in their own words instead, as an ask with no
suggested answers is answered; add notes; or decline it. The operator can also reply to a thread in
their own words.

**A5. Heard back before anything is sent.** Before anything is sent, Audio Mode reads back what it
heard and what it will do, says it is listening, and waits for the operator to say to send it or to
cancel it. Nothing is sent without that word: silence, or anything else, cancels, and Audio Mode
says so. Words that were not sent are not kept: the operator says them again. A command Audio Mode
did not understand is said to be not understood, and nothing happens.

**A6. Listening only when asked.** Audio Mode listens only for a command the operator started with a
control on the screen, and for that command's confirmation. It never listens on its own or while it
is reading: starting a command stops what it is reading. It says when it starts and stops listening.

**A7. Audio goes where dictation's goes.** What the operator says in Audio Mode is transcribed as
dictation is, through the server, under dictation's rules. Audio Mode is offered only while voice is
on.

**A8. Hearing is seeing.** Hearing a message read in full reads its thread through it, as seeing it
on the screen does. One stopped part-way is not read. An answer or reply is sent only once every
message after where the thread was already read has been heard in full, so sending marks nothing
read unheard.

**A9. Failures are said.** While its page is showing, Audio Mode never stops reading or listening
without saying so. When the network, the transcription, or the microphone fails, it says what
happened and whether anything was sent. A send whose outcome it cannot know is said to be one that
may have been sent, never that nothing was, and nothing is sent twice. When something new arrived in
a thread after it was read, including an answer, withdrawal, or change made elsewhere, nothing is
sent: Audio Mode reads what arrived, and the operator answers again if an ask is still open.

### Engineering

**E1. Agents unchanged.** No agent route, tool, or answer changes, and the agent API version stays
as it is.

**E2. Collateral.** An ADR amends ADR 0002: its decision that read aloud stays on the device, only
when asked, with no setting, and its premise that the operator controls what is sent, which in Audio
Mode rests on the provider's transcription of the confirmation. It notes that the voice settings are
kept on the device rather than in the database. The operator guide, the web UI guide, SECURITY.md,
the architecture document, and the live tests describe read aloud's voices, where their words go,
and Audio Mode. The web UI guide says Audio Mode is for use only where it is safe to listen and
speak, and SECURITY.md that the transcription provider hears the confirmation: a provider that heard
"cancel" as "send", or a passenger or radio saying "send", could send what was read back, though
never change it.

## Out of scope

- A speech provider through the server, and with it Audio Mode with the screen off or by a headset's
  or car's buttons (open choice 4).
- A wake word, or any listening the operator did not start.
- Archiving, settling, or marking read by a voice command (open choice 3).
- Reading on from one message through the rest of a thread outside Audio Mode, and pausing part-way.
- Telling agents that an answer was spoken.
- Native Android Auto or car integration.
- Running a speech model inside the Agention server.
- Provider-agnostic voice settings and the Settings layout (agention#38).
- Apple devices beyond what automated WebKit runs can cover (voice and settings, ruling 2).

## Definition of done

- On the operator's Android phone and Windows browser, read aloud speaks by default in the best
  voice that keeps the text on the device; Settings show the voices with where each one's text goes;
  a chosen voice and speed are used, and a network voice offline gives way to the default; and each
  message shows Read aloud, and Stop while it reads.
- On the operator's phone in a car mount, Audio Mode says it is on and keeps the screen awake; reads
  threads in Priority order, taking a pressing arrival next; moves on, repeats, and stops by its
  controls; stops when its page is hidden and picks up when it shows; answers an ask, including one
  with several answers or none suggested, and sends a reply by voice after the read-back; sends
  nothing on a cancel or a silence; says, when the network is cut mid-answer, that the answer may
  have been sent; and what was heard in full reads as read on another device.
- Audio Mode is not offered while voice is off, and the agent API version is unchanged.
- The collateral E2 names is current, and the live tests cover read aloud's voices and Audio Mode.

## Open choices

The operator is asked these in Agention (thread 466). Until answered, this draft takes the choice
named here.

1. **Phases** (ask 1): better read aloud first, usable on its own (R1 to R4), then Audio Mode (A1 to
   A9) in the same design.
2. **Where Audio Mode is used** (ask 3): in a car with the phone in a mount, screen on. A pocket, a
   bike, or walking needs choice 4's provider voice.
3. **What voice may do** (ask 4): answer asks and reply, each heard back first (A4, A5).
4. **Which voices** (ask 5): the device's own voices, best first (R1 to R3), with no speech
   provider. OpenAI retires its text-to-speech models on 2027-01-06 with no replacement that reads
   given text (see the prior art), so for an operator whose dictation uses OpenAI, a speech provider
   would be a second one, beside dictation's.
5. **Moving by buttons or by voice** (ask 6): moving on by large controls on the screen (A3), with
   voice kept for answering, replying, and confirming. Each spoken command costs a tap, a pause, and
   a transcription, where a button costs one tap.
6. **The default voice** (ask 7): the best voice that keeps the text on the device (R1), with a
   better network voice the operator's choice in Settings. On Windows, that default is likely the
   older system voice, so the gain there is speed until a network voice is chosen. A network voice
   as the default would send every message read aloud to Google or Microsoft without that choice.
   Which voice is best is the HLA's to settle, from the per-language quality rankings the research
   found.
7. **When Audio Mode listens** (ask 9): only after a tap (A6), so it never hears the car unasked and
   costs a transcription only when the operator speaks. Listening on its own for a few seconds after
   each ask would answer without touching the screen, at the price of sending whatever the car's
   microphone hears then to the transcription provider, and a transcription after every ask.

## Operator rulings, 2026-12-05 onward

None yet.
