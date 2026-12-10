# Better read aloud and Audio Mode: prior art and options

Research notes for WayfarerLabs/agention#37, compiled 2026-12-05. Nothing was built and no
repository was changed. This builds on the 2026-11-21 voice and settings research
(`docs/sdd/2026-11-21-voice-and-settings/prior-art-research.md` on `main`, "the November notes"
below) and does not repeat it except where a fact has changed.

Source grades: **A** primary (vendor docs, pricing pages, specs, MDN and its compat data, Chromium
or W3C records); **B** primary but informal (vendor forum reply, vendor or project blog, project
data files); **C** reputable secondary (press, independent studies reported by press); **D**
anecdote (developer forums, third-party blogs, aggregators). Everything was fetched on 2026-12-05
unless a row in the sources table says otherwise. "Unconfirmed" means I looked and could not verify
it from a primary source.

Cost estimates per spoken minute assume about 900 characters per minute (150 words per minute at
about 6 characters a word including spaces). That figure is my assumption, not a vendor's.

## Executive summary

1. **OpenAI has no HTTP text-to-speech after 2027-01-06**, 32 days from today. `tts-1`, `tts-1-hd`,
   and `gpt-4o-mini-tts` (all snapshots) shut down that day; the named replacement,
   `gpt-realtime-2.1-mini`, is a conversational speech-to-speech model on `v1/realtime` only and
   lists `v1/audio/speech` as unsupported. There is no documented way to make it read supplied text
   verbatim. "Use the same provider settings and key" therefore cannot mean OpenAI for speech output
   unless Agention builds a Realtime session client and accepts a model that may paraphrase.
2. **The OpenAI-shaped `POST /v1/audio/speech` survives elsewhere**: Groq (Orpheus voices, English
   and Saudi Arabic only), Mistral (Voxtral Mini TTS 3, USD 13 per 1M characters; body-level
   compatibility unverified), and self-hosted servers (Kokoro-FastAPI, speaches, LocalAI).
   ElevenLabs, Google Cloud TTS, Gemini, and Azure Speech each need their own adapter.
3. **Privacy differs sharply.** Azure prebuilt real-time TTS and Google Cloud TTS state they do not
   store or log text or audio. OpenAI keeps speech and realtime requests 30 days for abuse
   monitoring (no training). ElevenLabs retains by default (zero retention is enterprise-only).
   Gemini API trains on unpaid-tier traffic.
4. **Browser voices are better than what Agention picks today.** Agention sets only `lang` and takes
   the default voice. Edge exposes 250+ "Online (Natural)" voices, Chrome desktop has Google network
   voices, and Android exposes "Google NAME (Natural)" voices. The readium/speech project publishes
   a maintained, BSD-licensed per-language list ranking these voices by quality, which is direct
   prior art for "best voice for the page's language". Caveat: the good voices are network voices
   (`localService: false`), so text leaves the device to Google or Microsoft; the current "on the
   device" description is not true for them.
5. **For hands-free on Android, play server audio through an `<audio>` element, not
   `speechSynthesis` or Web Audio.** Only a media element gets Android audio focus, the media
   notification, lock-screen controls, and Media Session actions; Web Audio does not request audio
   focus; `speechSynthesis` with the screen off is reported unreliable and I found no source saying
   it works. Audio playing in the last 30 seconds also exempts a hidden page from Chrome's intensive
   timer throttling and from routine discarding.
6. **Screen-off Audio Mode is the riskiest unknown.** Starting new playback from a hidden page,
   keeping a live connection alive through long silences, and holding the microphone with the screen
   off are all undocumented or contradicted on Chrome for Android. A screen-on mode with the Screen
   Wake Lock API (Baseline 2025, released whenever the page is hidden) is the only path the
   documentation supports end to end. This needs a device spike before design commits.
7. **Voice commands**: Web Speech recognition on Android Chrome sends audio to Google and has no
   on-device mode on Android (Chromium, May 2026; MDN compat data agrees). Record-then-upload with
   `gpt-transcribe` (USD 0.0045 per minute) fits push-to-talk commands; streaming
   `gpt-live-transcribe` (USD 0.017 per minute) needs client-side voice activity detection because
   it supports no server VAD, and a browser WebRTC session would make the browser call OpenAI
   directly, breaking the "only the server calls providers" rule unless the server relays.
8. **Confirmation prior art is consistent**: Android Auto and Gemini repeat the message and wait for
   "send", "change", or "cancel"; Siri reads replies back unless "Reply without Confirmation" is on;
   Google and Amazon voice design guides reserve explicit confirmation for hard-to-reverse actions
   and cap retries at two or three. None documents auto-send on a timeout. Research on voice tasks
   while driving (AAA Foundation, 2015) found voice texting highly distracting with residual
   impairment up to 27 seconds; NHTSA has no issued voice-interface guideline.

## 1. Server text-to-speech providers

### 1.1 OpenAI

- **Speech API models are all deprecated.** The deprecations page lists `tts-1`, `tts-1-hd`, and
  `gpt-4o-mini-tts` (including the 2025-03-20 and 2025-12-15 snapshots), notice 2026-10-01, shutdown
  2027-01-06, replacement `gpt-realtime-2.1-mini` (A). The TTS guide now carries the shutdown banner
  and says existing Speech API integrations keep working until then (A). This corrects the
  2026-10-07 MIXED News report that the guide had no banner (C).
- **Still documented while it lasts** (A): 13 voices (alloy, ash, ballad, coral, echo, fable, nova,
  onyx, sage, shimmer, verse, marin, cedar; the intro still says 11), `marin` and `cedar`
  recommended; `instructions` steers accent, tone, speed, and whispering on `gpt-4o-mini-tts`;
  formats mp3 (default), opus, aac, flac, wav, pcm (24 kHz 16-bit LE, headerless); chunked transfer
  streaming; `wav` or `pcm` recommended for lowest latency; no latency figures; usage policy
  requires telling listeners the voice is AI-generated.
- **Prices** (pricing page, A): `gpt-4o-mini-tts` USD 0.60 per 1M text tokens in, USD 12 per 1M
  audio tokens out (no per-minute figure on the page); `tts-1` USD 15 and `tts-1-hd` USD 30 per 1M
  characters (about USD 0.014 and 0.027 per minute by my assumption).
- **The replacement is not a TTS model.** `gpt-realtime-2.1-mini` is "a distilled reasoning model
  for faster, lower-cost realtime voice interactions"; supported endpoint `v1/realtime` only;
  `v1/audio/speech` listed unsupported; USD 10 per 1M audio input tokens and USD 20 per 1M audio
  output tokens (A). OpenAI documents no "speak this text exactly" mode; I found only a marketing
  claim that gpt-realtime follows scripts such as disclaimers more closely (C, via search).
  Per-minute cost of Realtime audio output is unconfirmed on current pages.
- **GPT-Live** (new since November): `gpt-live-1.1` is a full-duplex voice model on
  `v1/live/sessions` only, USD 0.05 per active minute and 0.02 standby; not a speech endpoint (A).
  `gpt-live-1` and `gpt-realtime-2` got notices on 2026-12-01 for shutdown 2027-06-01 (A).
- **Data** ("Your data", A): `/v1/audio/speech` and `/v1/realtime`: not used for training, 30 days
  abuse-monitoring retention, ZDR-eligible. `/v1/audio/transcriptions`: no abuse-monitoring
  retention.

### 1.2 ElevenLabs

- Models (A): `eleven_v4` (highest quality, 90+ languages), `eleven_v4_turbo` (about 100 ms median
  model latency, 90+ languages, recommended for low latency), `eleven_v3`,
  `eleven_v3_conversational` (about 165 ms), `eleven_multilingual_v2`, `eleven_flash_v2_5` (about
  100 ms, 32 languages), `eleven_flash_v2` (English, about 135 ms). `eleven_turbo_v2_5` and
  `eleven_turbo_v2` are deprecated in favour of the Flash models, no removal date. Latencies exclude
  network and application time.
- Prices (A): v4, v3, and v2 Multilingual USD 0.08 per 1K characters (about USD 0.072 per minute);
  v4 Turbo, v3 Conversational, and Flash USD 0.04 per 1K (about 0.036 per minute). Plans from free
  (10K v4 characters a month) to Business. Unchanged since November.
- Own API (`xi-api-key`, `/v1/text-to-speech/{voice_id}` and `/stream`, WebSocket), not
  OpenAI-shaped (A, November notes).
- Data: retains by default for service improvement, troubleshooting, and security; Zero Retention
  Mode (`enable_logging=false`) is enterprise-only (A). Whether non-enterprise TTS text is used for
  training is not stated in the docs I found; a competitor's blog says yes unless you opt out (D).

### 1.3 Google

- **Cloud Text-to-Speech pricing** (A): Chirp 3 HD voices USD 30 per 1M characters after 1M free a
  month (about USD 0.027 per minute); Neural2 USD 16; WaveNet and Standard USD 4 (4M free); Studio
  USD 160. Gemini-TTS in Cloud TTS is billed per token with "25 tokens per second of audio": Gemini
  3.8 Flash TTS (Preview) USD 0.50 per 1M text tokens and USD 9 per 1M audio tokens through
  2026-12-31, then USD 1 and USD 18 from 2027-01-01 (about USD 0.027 per minute); Flash-Lite TTS USD
  6 rising to USD 12 (about USD 0.018 per minute); Gemini 2.5 Pro TTS USD 20.
- **Gemini-TTS** (A): about 30 prebuilt voices, natural-language style prompts, bracket tags such as
  `[whispering]`; streaming in Cloud TTS starts only after the client half-closes; outputs include
  MP3 and OGG_OPUS for unary, PCM or OGG_OPUS for streaming; no latency figures. The docs are
  internally inconsistent: a note calls Gemini 3.8 Flash TTS GA while tables still show 3.1 preview
  IDs.
- **Gemini API (AI Studio)** (A): `gemini-3.8-flash-tts` (130+ languages) and
  `gemini-3.8-flash-lite-tts` (100+), unary WAV 24 kHz or streamed headerless PCM; extended voice
  library and voice design. Its **OpenAI compatibility layer has no `/audio/speech` or
  `/audio/transcriptions`** (A).
- **Data**: Cloud TTS: "Google does not log any customer Cloud TTS text or audio data" (A); training
  use not stated. Gemini API: unpaid tier content is used to improve Google products with possible
  human review; paid tier is not used for training but is logged "for a limited period" for abuse
  detection (A).

### 1.4 Azure Speech

- Standard neural voices in 100+ locales, HD voices, Azure OpenAI voices, and a MAI-Voice meter;
  REST or SDK; SSML for rate, pitch, pauses, and pronunciation (A).
- **Prices could not be confirmed**: the pricing page renders every figure as "$-" without
  JavaScript and the retail prices API returned nothing from this VM. Confirmed: the F0 free tier
  includes 0.5M neural characters a month (A), roughly 9 hours of speech by my assumption, which
  could cover a single operator entirely. Billing counts every character, including SSML markup.
- **Data** (A, doc updated 2026-11-24): "Microsoft doesn't retain or store the text that you provide
  with the real-time synthesis text to speech API" and does not store the audio generated. This is
  the cleanest retention statement of any hosted provider here.
- Not OpenAI-shaped (own REST with SSML body). Azure OpenAI deployments of the OpenAI TTS models are
  outside this note.

### 1.5 Mistral (new since November)

- Pricing page (A): **Voxtral Mini TTS 3, USD 13 per 1M characters** (about USD 0.012 per minute,
  the cheapest hosted option here). The earlier `voxtral-tts-26-03` is "deprecated since October 31,
  2026" (A); its weights are CC BY-NC 4.0.
- The launch post and pricing say the API is `/v1/audio/speech` (B, via search). The current TTS doc
  page gives no request fields; its legacy pages are under `/deprecated/`. Whether the body matches
  OpenAI's (`model`, `input`, `voice`, `response_format`) and whether it returns raw bytes or JSON
  is **unverified**. It does voice cloning from 2 to 3 seconds of audio.
- Latency (A): about 90 ms processing; end-to-end time to first audio about 0.8 s for PCM and about
  3 s for MP3. Data retention not researched.

### 1.6 Groq (new since November)

- `POST https://api.groq.com/openai/v1/audio/speech`, fields `model`, `input`, `voice`,
  `response_format`, default WAV (A). Models `canopylabs/orpheus-v1-english` and
  `canopylabs/orpheus-arabic-saudi` (A). Price about USD 22 per 1M characters for English according
  to an aggregator (D, unconfirmed on Groq's own page). English-only for practical purposes.

### 1.7 Self-hosted, OpenAI-compatible

- **Kokoro-FastAPI** (A): still v0.10.0 (2026-11-08), Apache-2.0. `/v1/audio/speech` and
  `/v1/audio/voices`; mp3, wav, opus, flac, aac, pcm; streaming; CPU images for amd64 and arm64.
  Reported first-chunk latency about 300 ms on a GPU, about 1 s on an M3 Pro CPU, about 3.5 s on an
  older i7. New: optional shared-key auth via `API_KEYS` (off by default, Bearer header), a TTS-only
  Realtime route, and ElevenLabs- and Cartesia-compatible WebSockets. Languages: English, Spanish,
  French, Hindi, Italian, Japanese, Brazilian Portuguese, Mandarin.
- **speaches**: no release since v0.9.0-rc.3 (2025-12-27); still pre-release (A).
- **LocalAI**: v5.2.0 released today, 2026-12-05 (A); any pin must respect the seven-day hold-back.

### 1.8 Comparison

| Provider and model                | OpenAI-shaped `/audio/speech` | Approx USD per spoken minute | First audio                     | Retention stance                                |
| --------------------------------- | ----------------------------- | ---------------------------- | ------------------------------- | ----------------------------------------------- |
| OpenAI `gpt-4o-mini-tts`, `tts-1` | Yes, until 2027-01-06         | 0.014 (`tts-1`)              | not published                   | no training, 30-day abuse logs                  |
| OpenAI `gpt-realtime-2.1-mini`    | No (Realtime only)            | unconfirmed                  | not published                   | no training, 30-day abuse logs                  |
| ElevenLabs Flash v2.5 / v4 Turbo  | No                            | 0.036                        | about 75 to 100 ms model time   | retained by default; ZRM enterprise only        |
| ElevenLabs v4                     | No                            | 0.072                        | not published                   | as above                                        |
| Google Chirp 3 HD                 | No                            | 0.027 (1M chars free/month)  | not published                   | not logged                                      |
| Gemini 3.8 Flash-Lite TTS         | No                            | 0.018 (from 2027-01-01)      | not published                   | paid: no training, limited logs; unpaid: trains |
| Azure neural                      | No                            | unconfirmed (0.5M free)      | not published                   | not stored                                      |
| Mistral Voxtral Mini TTS 3        | Path yes, body unverified     | 0.012                        | about 0.8 s PCM, 3 s MP3        | not researched                                  |
| Groq Orpheus English              | Yes                           | about 0.020 (unconfirmed)    | not published                   | November notes: 30-day logs, ZDR toggle         |
| Kokoro-FastAPI (own hardware)     | Yes                           | hardware only                | about 0.3 s GPU, 1 to 3.5 s CPU | stays on own host                               |

At 30 minutes of listening a day the hosted options range from about USD 0.36 a day (Mistral) to
about USD 2.20 a day (ElevenLabs v4). Caching audio per message and voice makes "repeat" free.

## 2. Browser `speechSynthesis` on Android Chrome and Windows Chrome and Edge

- **What Agention does today** (read from `main`, `apps/web/src/voice/speech.ts`): sets
  `utterance.lang` from the page and never sets `utterance.voice`, `rate`, or `pitch`, so the
  browser default voice for the language speaks; sentences are chained on `onend`. The chaining
  sidesteps the long-utterance cutoff but adds a gap per sentence, a plausible contributor to "slow"
  (my inference, untested).
- **Voices on each platform** (readium/speech docs and voice data, B; the docs' counts are dated
  April 2024, the voice data repo was updated 2026-12-04):
  - Windows Chrome: local SAPI voices (Microsoft David, Zira, Mark) rated "normal", plus Google
    network voices ("Google US English", "Google UK English Female/Male") rated "high". Windows 11
    natural voices are not listed in Chrome.
  - Edge (Windows): "Microsoft NAME Online (Natural)" voices, 250+ across 75 languages, rated
    "veryHigh"; online only; no pitch control; no boundary events. An enterprise policy can turn
    them off (A, Microsoft policy page via search). An Edge 150 forum report describes natural
    voices returned with undefined fields until an update (D).
  - Android Chrome: voices come from the Android TTS engine; readium lists "Google US English 1 to 7
    (Natural)" and "Android Speech Recognition and Synthesis from Google ID-network" voices as
    "high". Chrome on Android returns an unfiltered list including voices whose pack is not
    installed, falls back to English when a pack is missing, may need a per-region default voice set
    in Android settings, and does not mark the user's default (B).
- **Network voices send text off the device.** Google desktop voices and Edge natural voices need
  online access (B); `SpeechSynthesisVoice.localService` tells them apart. Agention's comment and
  any operator-facing copy saying read aloud is "on the device" is only true for local voices.
- **Known bugs**:
  - Chrome Google network voices stop after about 14 to 15 seconds of one utterance with no `end` or
    `cancel` event; Chromium 679437, now tracked as issue 332002367, open with little activity (B/D:
    PhET 2022, Caktus 2025-11). Microsoft voices are unaffected. Periodic `pause()` and `resume()`
    fixes it on desktop but **breaks speech on Android Chrome**, which never resumes (PhET, D).
    Sentence chunking avoids both.
  - `getVoices()` can be empty until `voiceschanged` (MDN, A; November notes).
  - No boundary events from Chrome desktop Google voices or Chrome for Android (B; W3C list, D).
  - Edge on Android returns an empty voice list (B), irrelevant to this operator but a fallback
    case.
  - `speak()` requires user activation since Chrome 71 (A, November notes).
- **Screen off or tab hidden**: no primary source says a page's `speechSynthesis` keeps speaking on
  Android with the screen locked. Developer reports conflict and several say it stops (D). Chrome
  130 added background play only for Chrome's own "Listen to this page" feature (C).
- **Prior art for "best voice for the language"**: readium/speech (BSD-3-Clause, active) ships
  per-language JSON (`json/en.json` and 40-odd others) with `quality` tiers, `browser`, `os`,
  `altNames`, and `controls` such as pitch and boundary support, plus a TypeScript library. A picker
  could rank `getVoices()` against such data rather than hand-maintaining a list.

## 3. Playing server-generated audio in the PWA

- **Use an `<audio>` element on Android.** Chrome for Android shows the media notification and
  lock-screen controls only for media elements; "Web Audio doesn't request Android audio focus", so
  Web Audio output must be routed through an `<audio>` element to get them; Media Session calls
  affect the notification only from the frame that owns the media; Chrome requests full audio focus
  only for media at least 5 seconds long (Chrome Media Session article, A). Consequence: a short
  clip such as "Sent." takes transient focus and does not show controls or pause the car's music,
  while a long read does.
- **Simplest streaming**: point the element at a same-origin endpoint that proxies the provider's
  chunked MP3 or Opus stream. Agention's CSP already has `media-src 'self'` and `connect-src 'self'`
  (read from `apps/server/src/http/app.ts` on `main`), and the web app appears to authenticate with
  a cookie, which a media element request carries; this keeps providers out of CSP. Whether Chrome
  starts playing a chunked response without `Content-Length` promptly is untested here (Safari
  caveats in the November notes do not apply to this operator).
- **MSE** (`MediaSource`) works in Chrome and Chrome for Android since 31 (MDN compat data, A) and
  allows appending chunks, but object URLs are `blob:` URLs, so CSP would need `media-src blob:`
  (Video.js docs and a WPT test, B/D). `ManagedMediaSource` is Safari-only (A). Not needed if
  progressive playback works.
- **PCM streams** (OpenAI `pcm`, Gemini streaming, Mistral's fast path) cannot play in a media
  element without a container; they need Web Audio (losing audio focus and notification on Android)
  or server-side wrapping into WAV or Opus. Mistral's own figures (0.8 s PCM versus 3 s MP3) show
  the latency cost of choosing a compressed container.
- **Caching**: audio is a pure function of text, voice, model, and rate, so the server can cache by
  that key, making "repeat" and re-reads free and instant. Authenticated audio should be
  `Cache-Control: private`. A client-side Blob cache needs `media-src blob:`. Retention of cached
  audio on the server is a privacy choice the operator should make.
- **Autoplay** (Chrome autoplay policy, A): sound is allowed after the user has interacted with the
  domain, and on mobile for sites added to the home screen; Web Audio is covered since Chrome 71; a
  blocked `play()` rejects with `NotAllowedError`. Whether a hidden page may _start_ new playback is
  not documented; a 2013 Chromium thread says Android Chrome blocked it then (D).

## 4. Staying alive hands-free on Android Chrome

- **Screen Wake Lock** (MDN, A; compat data: Chrome and Chrome Android 84): Baseline 2025, HTTPS
  only, Permissions Policy `screen-wake-lock` (default `self`). Locks are released automatically
  when the document is hidden or inactive and may be refused or released on low battery or power
  saver; re-request on `visibilitychange`. MDN recommends visible UI showing the lock is active with
  a way to turn it off. It keeps the screen on; it does not keep a hidden page running.
- **Media Session** (MDN and compat data, A): Chrome for Android supports `play`, `pause`,
  `previoustrack`, `nexttrack`, `seekbackward`, `seekforward` (57), `stop` (77), `seekto` (78),
  `hangup`, `togglemicrophone`, `togglecamera` (93), and slide actions (111). Controls appear only
  for actions with handlers. The notification is shown on the lock screen and synced to paired
  wearables (Chrome article, A). **How headset, Bluetooth, and car steering-wheel buttons map to
  these actions is not documented**; play/pause and next/previous presumably arrive through
  Android's media session, but that is unverified, and `togglemicrophone` and `hangup` are
  documented for conferencing, not headset buttons.
- **Throttling and discarding** (Chrome, A): intensive wake-up throttling (timers checked once a
  minute) applies to pages hidden over 5 minutes that have been silent at least 30 seconds and use
  no WebRTC; "a silent audio track doesn't count", so a silent loop does not exempt a page. A live
  `MediaStreamTrack` or open `RTCDataChannel` limits throttling to once a second. A hidden page that
  plays audio or uses WebRTC "won't be discarded unless under extreme resource constraints". Neither
  page states Android-specific freezing rules.
- **Audio with the screen off**: developer reports agree that media-element audio keeps playing on
  Android Chrome with the screen off (D). Whether JavaScript keeps receiving events (Agention's live
  updates) during silent stretches with the screen off is not documented; the throttling rules above
  suggest timers degrade after 5 minutes of silence.
- **Microphone with the screen off or page hidden**: no primary source found. Reports conflict: one
  says capture stops shortly after the screen turns off (W3C list, 2020, D), another that audio kept
  recording (Mozilla bug comment, 2019, D). Android requires foreground services that use the
  microphone to be started from the foreground (Android docs via search, A), and Chromium has a
  `MediaCaptureNotificationService`, but how Chrome applies this to a backgrounded tab is
  unconfirmed.
- **What existing web apps do**: the documented, working pattern is media playback plus Media
  Session (podcast and music players). I found no web app that documents reliable screen-off voice
  input on Android; voice assistants that work in cars are native (Assistant, Gemini, Android Auto).

## 5. Voice command recognition

- **Web Speech `SpeechRecognition`** (MDN and compat data, A): unprefixed in Chrome and Chrome
  Android 139; `processLocally`, `available()`, and `install()` exist on desktop Chrome but are
  **not supported on Chrome for Android** (compat data), and a Chromium engineer wrote on 2026-05-06
  that "Android & ChromeOS currently do not support on-device Web Speech" (A). So on the operator's
  phone, recognition audio goes to Google, outside Agention's configured provider and disclosure.
  Grammars are now no-ops; `phrases` offers contextual biasing. Continuous-mode timeouts on Android
  are undocumented; older reports describe silence cutoffs and missing events (D). **Firefox has now
  shipped `SpeechRecognition` including `processLocally` (Firefox 160 per MDN compat data 8.1.12,
  A)**, which supersedes the November notes.
- **Record then upload** (November notes, A): `gpt-transcribe` USD 0.0045 per minute with `prompt`
  and `keywords` (useful for "archive", "option two", ask numbers); Voxtral Mini Transcribe 3 USD
  0.0035 per minute (A, pricing page). For 1 to 3 second commands the cost is negligible; latency is
  upload plus processing, typically around a second (not measured here). Works with Agention's
  existing server path and key.
- **Streaming** (OpenAI realtime transcription guide, A): `gpt-live-transcribe` sends deltas as
  speech arrives; USD 0.017 per minute (pricing, A), about four times `gpt-transcribe`.
  Transcription sessions connect over WebSocket from a server
  (`wss://api.openai.com/v1/realtime?intent=transcription`) or WebRTC from a browser using a client
  secret minted by `POST /v1/realtime/client_secrets` (short-lived, `expires_at` returned, server
  sends `Cache-Control: no-store`). Input is 24 kHz mono PCM16. **The model supports no `server_vad`
  or `semantic_vad`**: the app must detect end of speech and send `input_audio_buffer.commit`.
  `delay` trades latency for accuracy. Mistral Voxtral Mini Transcribe Realtime 3 costs USD 0.008
  per minute (A). Realtime traffic is kept 30 days for abuse monitoring (A), unlike the
  transcription endpoint.
- **Architecture consequence**: browser WebRTC with an ephemeral secret means the browser talks to
  `api.openai.com` (CSP `connect-src` change, provider-specific client code). A server relay
  (browser to Agention WebSocket, Agention to provider WebSocket) keeps the "only the server calls
  providers" rule at the cost of one hop. Streaming mainly helps long dictation; for short commands
  the end-of-speech decision dominates latency either way.
- **Voice activity detection and wake words**: `@ricky0123/vad-web` 0.0.31 (2026-09-12, ISC, Silero
  VAD in the browser) is the common client-side VAD (npm, A for metadata). Picovoice Porcupine Web
  4.0.1 (2026-06-25, Apache-2.0 SDK) does in-browser wake words but needs a Picovoice AccessKey
  under Picovoice's terms (npm, A; terms not reviewed). A wake word means an always-open microphone,
  which runs into the unverified screen-off microphone behavior above.
- **Push-to-talk via a headset button**: possible in principle by treating a Media Session action
  (play/pause) as "talk" while Agention holds the media session, but there is no documentation of
  this pattern for web apps, and opening the microphone on Bluetooth typically switches the headset
  or car to the hands-free call profile, which may change what buttons send (D, commonly reported;
  untested). Needs a device test in the operator's car and with their headset.

## 6. Hands-free messaging prior art, confirmation, and driving safety

- **Android Auto with Gemini or Assistant** (Google help, A): messages are read on request or by
  tapping "Play aloud"; replies by voice; "After you say your message, Gemini or Google Assistant
  will repeat it and confirm if you are ready to send it", and the user can "ask to send, cancel, or
  refine". Gemini may rewrite rather than transcribe exactly ("craft the perfect message"). For a
  first message over 40 words, Assistant asks permission to summarize; "No" cancels and reads in
  full (A). A 2024 change made Android Auto read a message twice (C). One-tap suggested replies send
  without spoken confirmation (C, 2022). No documented auto-send on a timeout.
- **Android Auto messaging apps** (Android developer docs, A): conversations expose play, mark as
  read, and reply actions; Google recommends showing at most 5 to 10 conversations and 5 messages
  each to cut interaction time, and lowering notification importance for the visible conversation.
- **Siri Announce Notifications** (Apple support, A, via search): reads incoming messages on
  compatible headphones or CarPlay; by default Siri repeats the reply and asks before sending;
  "Reply without Confirmation" turns that off. iOS is a footnote for this operator.
- **Voice design guidance**:
  - Google conversation design (A; Actions on Google is retired but the pages remain and do not say
    so): implicit confirmation by default; explicit confirmation before hard-to-reverse actions and,
    sparingly, for "messages sent on the user's behalf"; do not confirm high-confidence yes/no. No
    Match and No Input: rapid reprompt first, escalating help second, no more than 3 errors in a
    row, end after two failed collection attempts.
  - Amazon Alexa design (A, via search): explicit confirmation for high-consequence actions;
    confirming everything "doubles the amount of questions"; vary short acknowledgements.
  - Applied to Agention: an answer or reply is sent on the operator's behalf to an agent, so it fits
    the explicit-confirmation case; "next", "repeat", and "stop" do not. "Archive" is reversible if
    unarchive exists.
- **Driving distraction**:
  - NHTSA Visual-Manual Guidelines (Phase 1, 2013; Phase 2 proposed 2016) (A): single glances away
    of 2 seconds or less, 12 seconds total per task; voluntary and nonbinding; Phase 2 proposes a
    simplified "Driver Mode" for portable devices. A voice-interface Phase 3 was announced as a
    possibility in 2012; **I could not find that it was ever issued**.
  - AAA Foundation and University of Utah (2015) (C, press release): smartphone assistants rated
    highly distracting; voice texting worst (Google Now 3.3, Siri 3.7, Cortana 4.1 on a 5-point
    scale); impairment persisted up to 27 seconds after the most distracting interactions; practice
    did not help; recommendation that voice systems be no more demanding than listening to the radio
    or an audiobook. A 2017 follow-up found voice and touch tasks took attention for more than 24
    seconds on average (C).
  - Implication: listening is the low-demand part; composing replies is the high-demand part. A
    design that lets the operator defer ("later") and keeps answers to short choices is closer to
    the guidance than free dictation. Cycling-specific guidance and local headphone or phone laws
    were not researched.

## 7. Accessibility

- **WCAG 2.2 SC 1.4.2 Audio Control** (Level A, W3C, A): if audio plays automatically for more than
  3 seconds, provide a way to pause or stop it, or volume control independent of the system. Audio
  started by a clearly labelled user control is not "automatic" (technique G171: play sounds only on
  request). Audio Mode's auto-reading of arriving messages is automatic playback once the mode is
  on, so a persistent, easy stop (page control near the top per G170, plus Media Session pause) is
  needed; per-message read aloud on a button is outside 1.4.2.
- The intent behind 1.4.2 is screen reader users: page speech competes with TalkBack or Narrator
  output on the same volume. Auto-read should yield or be off when a screen reader is in use (no
  reliable detection exists; a setting is the usual answer, my inference).
- **SC 2.2.1 Timing Adjustable** (W3C, A, via search): any process that happens without user
  initiation after a set time is a time limit. "Sends unless you say cancel within N seconds" would
  be one; defaulting to cancel on silence avoids it.

## What changed since the 2026-11-21 notes

- OpenAI's TTS guide now shows the shutdown banner; new 2026-12-01 notices retire `gpt-realtime-2`
  and `gpt-live-1` on 2027-06-01; a GPT-Live family exists on `v1/live/sessions` (A).
- Firefox shipped `SpeechRecognition` (Firefox 160 per MDN compat data); November said "not shipped"
  (A).
- Mistral now sells TTS on `/v1/audio/speech` (Voxtral Mini TTS 3, USD 13 per 1M characters);
  `voxtral-tts-26-03` deprecated 2026-10-31 (A). Not in November's TTS list.
- Groq now offers TTS on its OpenAI-compatible base (Orpheus) (A). Not in November's list.
- Google Cloud TTS and Gemini-TTS prices are now confirmed; Gemini 3.8 TTS prices double on
  2027-01-01 (A). November said Google TTS was not researched.
- Azure prebuilt real-time TTS confirmed to store neither text nor audio (A).
- Kokoro-FastAPI gained optional API keys and a Realtime TTS route (same v0.10.0) (A).
- On-device Web Speech recognition is confirmed absent on Android (A); November described it without
  the platform limit.

## Refuted or do not rely on

- "OpenAI `gpt-4o-mini-tts` is OpenAI's current TTS": shut down 2027-01-06 with every other model on
  `/v1/audio/speech`.
- "`gpt-realtime-2.1-mini` replaces it as a TTS": it cannot be called on the speech endpoint and has
  no verbatim mode; treat it as a different product.
- "The OpenAI TTS guide has no deprecation notice" (MIXED News, 2026-10-07): no longer true.
- "Gemini's OpenAI-compatible endpoint covers speech": it does not expose `/audio/speech` or
  `/audio/transcriptions`.
- "Browser read aloud is on the device": not for Google network voices or Edge natural voices.
- "Pause and resume every 14 seconds fixes Chrome's cutoff": it breaks Android Chrome; chunk
  instead.
- "A silent looping audio track keeps a hidden page unthrottled": Chrome says silent audio does not
  count.
- "Web Audio playback gets lock-screen controls": it does not request Android audio focus.
- "Chrome's on-device speech recognition covers Android": desktop only (and not ChromeOS).
- "Screen Wake Lock keeps the page running with the screen off": it keeps the screen on and is
  released when the page is hidden.
- `edge-tts` (rany2/edge-tts, 7.4.2, 2026-11-30): uses Edge's undocumented online read-aloud service
  with no key. Unofficial and without published terms for this use; do not build on it.
- Groq Orpheus price of USD 22 per 1M characters: aggregator figure only.
- ElevenLabs trains on non-enterprise TTS by default: competitor's claim, not in ElevenLabs docs.
- Azure neural TTS price: not confirmed from any page this session.
- Edge 150 "fixes" undefined natural voices: one forum anecdote.

## Open questions

1. **Screen on or screen off?** Is Audio Mode used with the phone mounted and screen on (Wake Lock
   path, documented) or in a pocket with the screen off (undocumented: hidden-page playback start,
   live updates during silence, microphone)? This is the biggest design fork; a one-day device spike
   on the operator's Android phone should answer it.
2. **Which provider for speech output?** OpenAI is gone from `/audio/speech` in a month. Options:
   accept a second provider configuration for speech (Azure for retention and free tier, Google
   Chirp 3 HD, ElevenLabs for quality), use an OpenAI-shaped provider (Mistral, Groq, self-hosted
   Kokoro), or build a Realtime client. Does the operator want one key for both directions, or best
   voice and retention?
3. **Is better browser voice selection enough for 1(a)?** Picking Edge natural or Android "Natural"
   voices may fix "robotic" with no server cost; the operator should hear them first. Is sending
   message text to Google or Microsoft through a browser voice acceptable, and should the picker
   show `localService`?
4. **Mistral request compatibility**: does `/v1/audio/speech` accept an OpenAI-shaped body and
   return raw audio? Needs a live call.
5. **Headset and car buttons**: which Media Session actions arrive from the operator's headset and
   car, and do they still arrive while the microphone is open (call profile)? Decides whether
   push-to-talk by button is possible.
6. **Commands: Web Speech or server STT?** Web Speech on Android is free and streaming but sends
   audio to Google outside Agention's configured provider; server record-then-upload keeps one data
   path. Which does the operator accept?
7. **Confirmation policy**: explicit read-back for every send, with silence meaning cancel (prior
   art and WCAG 2.2.1 point here), or a "send without confirmation" opt-in like Siri's?
8. **Server audio cache**: keep synthesized audio (for repeat and re-reads) on the server, and for
   how long, or never store it?
9. **Starting playback while hidden**: does `play()` on a new clip succeed in a hidden page that
   already played audio after a tap, and does it differ for an installed PWA? Not documented.
10. **Azure price**: confirm the per-1M-character neural and HD prices from a rendered pricing page
    or the calculator.

## Sources

| URL                                                                                                                                                      | Date (shown or fetched) | Grade | Used for                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----- | ------------------------------------------------------------ |
| <https://developers.openai.com/api/docs/guides/text-to-speech>                                                                                           | fetched 2026-12-05      | A     | voices, instructions, formats, streaming, banner             |
| <https://developers.openai.com/api/docs/deprecations>                                                                                                    | fetched 2026-12-05      | A     | TTS, realtime, live, transcription shutdowns                 |
| <https://developers.openai.com/api/docs/pricing>                                                                                                         | fetched 2026-12-05      | A     | TTS, realtime, live, transcription prices                    |
| <https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini>                                                                                    | fetched 2026-12-05      | A     | endpoints, prices                                            |
| <https://developers.openai.com/api/docs/models/gpt-live-1.1>                                                                                             | fetched 2026-12-05      | A     | GPT-Live endpoint and price                                  |
| <https://developers.openai.com/api/docs/guides/realtime-transcription>                                                                                   | fetched 2026-12-05      | A     | transcription sessions, client secrets, no server VAD        |
| <https://developers.openai.com/api/docs/guides/your-data>                                                                                                | fetched 2026-12-05      | A     | training and retention per endpoint                          |
| <https://developers.openai.com/blog/updates-audio-models>                                                                                                | about 2025-12           | B     | `gpt-4o-mini-tts-2025-12-15` context                         |
| <https://mixed-news.com/en/openai-tts-replacement-gpt-realtime-2-1-mini-audio-speech-not-supported/>                                                     | 2026-10-07              | C     | replacement mismatch, earlier missing banner                 |
| <https://elevenlabs.io/pricing/api>                                                                                                                      | fetched 2026-12-05      | A     | TTS prices, plans                                            |
| <https://elevenlabs.io/docs/overview/models>                                                                                                             | fetched 2026-12-05      | A     | model IDs, latency, deprecations                             |
| <https://elevenlabs.io/docs/developers/resources/zero-retention-mode>                                                                                    | via search 2026-12-05   | A     | ZRM enterprise-only, default retention                       |
| <https://deepgram.com/learn/how-elevenlabs-uses-your-audio-data>                                                                                         | via search 2026-12-05   | D     | training claim (competitor)                                  |
| <https://cloud.google.com/text-to-speech/pricing>                                                                                                        | fetched 2026-12-05      | A     | Chirp 3 HD, Gemini-TTS, legacy prices                        |
| <https://docs.cloud.google.com/text-to-speech/docs/gemini-tts>                                                                                           | fetched 2026-12-05      | A     | Gemini-TTS models, streaming, limits                         |
| <https://docs.cloud.google.com/text-to-speech/docs/data-logging>                                                                                         | fetched 2026-12-05      | A     | Cloud TTS does not log text or audio                         |
| <https://aistudio.google.com/docs/speech-generation>                                                                                                     | fetched 2026-12-05      | A     | Gemini API TTS models and formats                            |
| <https://aistudio.google.com/docs/openai>                                                                                                                | fetched 2026-12-05      | A     | no audio endpoints in compatibility layer                    |
| <https://aistudio.google.com/docs/terms>                                                                                                                 | fetched 2026-12-05      | A     | unpaid versus paid data use                                  |
| <https://learn.microsoft.com/en-us/azure/ai-services/speech-service/text-to-speech>                                                                      | updated 2026-11-30      | A     | voice types, billable characters                             |
| <https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/speech-service/text-to-speech/data-privacy-security>                                  | updated 2026-11-24      | A     | no storage of text or audio                                  |
| <https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/>                                                                  | fetched 2026-12-05      | A     | free tier only; prices not rendered                          |
| <https://docs.mistral.ai/inference/pricing>                                                                                                              | fetched 2026-12-05      | A     | Voxtral TTS and transcription prices                         |
| <https://docs.mistral.ai/models/voxtral-tts-26-03>                                                                                                       | fetched 2026-12-05      | A     | deprecation, licence                                         |
| <https://docs.mistral.ai/studio-api/audio/text_to_speech>                                                                                                | fetched 2026-12-05      | A     | latency, languages, cloning                                  |
| <https://mistral.ai/news/voxtral-tts>                                                                                                                    | 2026-03, via search     | B     | `/v1/audio/speech` path                                      |
| <https://console.groq.com/docs/text-to-speech>                                                                                                           | fetched 2026-12-05      | A     | endpoint, models, fields                                     |
| <https://www.developersdigest.tech/models/speech/groq>                                                                                                   | via search 2026-12-05   | D     | Orpheus price                                                |
| <https://github.com/remsky/Kokoro-FastAPI>                                                                                                               | v0.10.0 2026-11-08      | A     | endpoints, latency, images, auth                             |
| <https://github.com/speaches-ai/speaches>                                                                                                                | v0.9.0-rc.3 2025-12-27  | A     | release status                                               |
| <https://github.com/mudler/LocalAI>                                                                                                                      | v5.2.0 2026-12-05       | A     | release date                                                 |
| <https://github.com/rany2/edge-tts>                                                                                                                      | 7.4.2 2026-11-30        | A     | unofficial Edge voice access (do not rely)                   |
| <https://readium.org/speech/docs/WebSpeech.html>                                                                                                         | counts as of 2024-04    | B     | voices and quirks per browser and OS                         |
| <https://github.com/readium/speech> (`json/en.json`)                                                                                                     | updated 2026-12-04      | B     | curated voice quality data, licence                          |
| <https://github.com/phetsims/utterance-queue/issues/60>                                                                                                  | 2022-02 to 2022-05      | D     | 15 s cutoff, Android pause/resume failure                    |
| <https://www.caktusgroup.com/blog/2025/11/03/the-halting-problem/>                                                                                       | 2025-11-03              | D     | cutoff still open, issue 332002367                           |
| <https://learn.microsoft.com/en-ca/DeployEdge/microsoft-edge-policies/configureonlinetexttospeech>                                                       | via search 2026-12-05   | A     | Edge online voices policy                                    |
| <https://techcommunity.microsoft.com/discussions/edgeinsiderdiscussions/edge-version-150-javascript-speechsynthesis-getvoices-undefined-voices/4538591>  | 2026, via search        | D     | Edge 150 natural voice bug                                   |
| <https://github.com/FemiofAfrica/LatteReaderWeb/issues/1>                                                                                                | via search 2026-12-05   | D     | screen-off speech stops                                      |
| <https://www.androidcentral.com/apps-software/chromes-listen-to-this-page-now-lets-you-hear-articles-while-doing-other-tasks>                            | 2024                    | C     | Chrome 130 background "Listen to this page"                  |
| <https://developer.chrome.com/blog/media-session>                                                                                                        | fetched 2026-12-05      | A     | notification, audio focus, Web Audio caveat                  |
| <https://developer.mozilla.org/en-US/docs/Web/API/MediaSession/setActionHandler>                                                                         | fetched 2026-12-05      | A     | action list                                                  |
| <https://unpkg.com/@mdn/browser-compat-data@latest/data.json>                                                                                            | 8.1.12, 2026-12-03      | A     | support versions (Media Session, Wake Lock, Web Speech, MSE) |
| <https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API>                                                                                  | fetched 2026-12-05      | A     | Baseline 2025, release rules                                 |
| <https://developer.chrome.com/blog/timer-throttling-in-chrome-88>                                                                                        | 2021-01                 | A     | throttling conditions, silent audio                          |
| <https://developer.chrome.com/docs/web-platform/page-lifecycle-api>                                                                                      | fetched 2026-12-05      | A     | discard exemptions                                           |
| <https://developer.chrome.com/blog/autoplay>                                                                                                             | policy since 2018-04    | A     | autoplay conditions, Web Audio                               |
| <https://groups.google.com/a/chromium.org/g/chromium-dev/c/oIystpyalWE>                                                                                  | 2013                    | D     | hidden-page playback start blocked (old)                     |
| <https://developer.mozilla.org/en-US/docs/Web/API/Media_Source_Extensions_API>                                                                           | fetched 2026-12-05      | A     | MSE, ManagedMediaSource                                      |
| <https://videojs.org/docs/framework/html/concepts/security>                                                                                              | via search 2026-12-05   | B     | `media-src blob:` for MSE                                    |
| <https://bugzilla.mozilla.org/show_bug.cgi?id=1564451>                                                                                                   | 2019                    | D     | Android mic after lock (conflicting)                         |
| <https://lists.w3.org/Archives/Public/public-webrtc-logs/2020Mar/0129.html>                                                                              | 2020-03                 | D     | mic stops after screen off                                   |
| <https://developer.android.com/guide/components/foreground-services>                                                                                     | via search 2026-12-05   | A     | microphone foreground service rules                          |
| <https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition>                                                                                     | fetched 2026-12-05      | A     | properties, server-based note                                |
| <https://developer.chrome.com/blog/new-in-chrome-139>                                                                                                    | 2025-08-05              | A     | on-device recognition                                        |
| <https://groups.google.com/a/chromium.org/g/blink-dev/c/P8P-x7AnC6I>                                                                                     | 2026-05-06              | A     | no on-device Web Speech on Android                           |
| <https://groups.google.com/a/chromium.org/g/chromium-html5/c/s2XhT-Y5qAc>                                                                                | 2013 to 2015            | D     | old recognition timeouts                                     |
| <https://registry.npmjs.org/@ricky0123/vad-web>                                                                                                          | 0.0.31 2026-09-12       | A     | client VAD package                                           |
| <https://registry.npmjs.org/@picovoice/porcupine-web>                                                                                                    | 4.0.1 2026-06-25        | A     | wake word package                                            |
| <https://support.google.com/androidauto/answer/6348317?hl=en>                                                                                            | fetched 2026-12-05      | A     | read and reply flow, confirmation                            |
| <https://support.google.com/assistant/answer/14524048>                                                                                                   | fetched 2026-12-05      | A     | summaries over 40 words                                      |
| <https://developer.android.com/training/cars/communication/messaging>                                                                                    | fetched 2026-12-05      | A     | conversation limits, actions                                 |
| <https://9to5google.com/2024/04/08/android-auto-voice-message-twice/>                                                                                    | 2024-04-08              | C     | read-twice change                                            |
| <https://9to5google.com/2022/04/25/android-auto-quick-replies/amp/>                                                                                      | 2022-04-25              | C     | one-tap replies                                              |
| <https://support.apple.com/102536>                                                                                                                       | via search 2026-12-05   | A     | Announce Notifications, Reply without Confirmation           |
| <https://developers.google.com/assistant/conversation-design/confirmations?hl=en>                                                                        | fetched 2026-12-05      | A     | implicit and explicit confirmation                           |
| <https://developers.google.com/assistant/conversation-design/errors?hl=en>                                                                               | fetched 2026-12-05      | A     | No Match and No Input handling                               |
| <https://developer.amazon.com/en-US/alexa/alexa-haus/design-principles/be-trustworthy>                                                                   | via search 2026-12-05   | A     | explicit confirmation for high consequence                   |
| <https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2018/05/build-advanced-alexa-skills-confirm-what-customers-want-with-dialog-management> | 2018-05                 | B     | confirm sparingly                                            |
| <https://www.govinfo.gov/content/pkg/FR-2016-12-05/html/2016-29051.htm>                                                                                  | 2016-12-05              | A     | NHTSA glance criteria, Driver Mode, voluntary                |
| <https://www.transportation.gov/briefing-room/us-department-transportation-proposes-%E2%80%98distraction%E2%80%99-guidelines-automakers>                 | 2012-02                 | A     | Phase III voice guidelines announced as possible             |
| <https://www.eurekalert.org/news-releases/500706>                                                                                                        | 2015-10-22              | C     | AAA/Utah voice distraction, 27 seconds                       |
| <https://attheu.utah.edu/facultystaff/caution-ahead/>                                                                                                    | 2017                    | C     | 24-second follow-up                                          |
| <https://www.w3.org/WAI/WCAG22/Understanding/audio-control.html>                                                                                         | fetched 2026-12-05      | A     | SC 1.4.2, G170, G171                                         |
| <https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html>                                                                                     | via search 2026-12-05   | A     | SC 2.2.1 time limits                                         |
| Agention `main`: `apps/web/src/voice/speech.ts`, `apps/server/src/http/app.ts`                                                                           | read 2026-12-05         | A     | current read aloud behavior and CSP                          |
