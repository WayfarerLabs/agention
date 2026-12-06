# Notifications: Locked

- Locked: 2026-12-02
- Shipped in: agention#193 (installable web UI) and agention#201 (notifications), which settled
  agention#30, released with saved views in 0.8.0; and agention#243 (closing notifications on the
  device), the first part of agention#234

## What shipped

- The web UI installs as an app: a web app manifest with its icons, and a content security policy
  allowing the manifest and the service worker.
- Web Push to the operator's devices, each opted in from Settings with a recent sign-in, belonging
  to the passkey that signed it in, listed with a label, and removable there. A push-only service
  worker shows a notification and opens its thread.
- A rule is a saved view that notifies, matched by its filters alone, with one starting view,
  Blocking asks. Only an agent's message notifies, once per thread until the operator reads or
  archives it.
- A notification shows a thread's title and why it needs the operator, never a message's text, and
  the server sends only to the known push services.
- While the web UI is open on a device, it closes that device's notifications of threads read,
  archived, or Settled, keeping one shown after it asked for the thread's state.
- ADR 0008, which supersedes ADR 0001's "No push" for the operator and amends ADR 0007's scope
  crossings.

The operator's device check (ruling 13): on Android, a blocking ask showed a notification and its
tap opened the thread, and Chrome on Windows worked. Edge on the operator's Windows machine could
not create a push channel, a Windows-side failure named as a gap in `docs/development-context.md`
and `docs/live-testing.md`. Apple browsers are built to the platform's documented rules and are
untested.

## Where it lives now

The permanent record is in `docs/adrs/0008-web-push-to-the-operator.md`, `docs/architecture.md`,
`docs/web-ui.md`, `docs/operator-guide.md`, `SECURITY.md`, `docs/review-checklist.md`,
`docs/live-testing.md`, `CONTRIBUTING.md`, `README.md`, the development contract's optional
integrations, and the agent usage skill. Nothing here is needed to understand or work on the system.

## What follows

agention#234 keeps its second part: closing a notification on the operator's other devices, and when
a thread only stops matching the notifying view's filters. It needs its own design. The FRD leaves
out channels other than Web Push, notifying anyone but the operator, registrations awaiting
approval, batching, and holding notifications back while the operator is using Agention.
