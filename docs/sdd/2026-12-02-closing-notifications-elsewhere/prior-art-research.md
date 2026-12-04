# Closing notifications elsewhere: Prior Art

<!-- cspell:ignore autopush deprioritized deprioritizing Deprioritizing -->

- Date: 2026-12-02; Chromium and Firefox sources read from their `main` branches on 2026-12-01.
- Question: can the server close a notification on the operator's other devices with a push, given
  that browsers require pushes to be visible, and how do browsers and push services treat such a
  push?

Grades: A, primary source code or a normative spec read directly; B, official documentation; C, bug
tracker or issue discussion; D, secondary or inferred.

## Summary

- Chromium checks each push once its handler settles, counting every notification its service worker
  has on screen. One or more remaining satisfies it, so closing one thread's notification while
  others show costs nothing (HLA "The close"). A visible tab of the site exempts it too.
- With none remaining, Chromium spends an allowance earned from the site's engagement, about six
  pushes a day at the highest engagement and proportionally fewer below; past it, it shows its own
  quiet "This site has been updated in the background." It never unsubscribes. So closing the last
  notification degrades to, at worst, one quiet generic notice (FRD S2, Q1).
- Firefox allows 16 pushes per subscription that leave nothing showing, refilled by visits, and
  unsubscribes past them.
- FCM documents deprioritizing high-priority app messages that show nothing; whether it does so for
  Web Push is unverified. Closes keep the notification's Urgency `high`, so the push service cannot
  tell them apart (HLA "The close"), and the device check watches for the cost.
- No known web app closes notifications across devices with a push; the Push API's own issue tracker
  treats it as unsolved.

## Findings

### Chromium (A)

`PushMessagingNotificationManager::EnforceUserVisibleOnlyRequirements` and
`DidCountVisibleNotifications` in
`chrome/browser/push_messaging/push_messaging_notification_manager.cc`: the count is of
notifications visible for the same service worker registration, any tag, taken after the push
event's `waitUntil` settles. A comment there records that closing a notification is not credited as
a visible action, so showing and then closing one in the handler gets no credit. Sites with a
visible active tab need show nothing. With the count at zero, `BudgetDatabase`
(`budget_database.cc`) charges 2 per push against an allowance of up to 0.5 an hour at the highest
site engagement, in chunks kept four days; without allowance it writes the generic notification,
silent, with a forced tag, and changes no permission. The same code runs on Android and desktop.

Replacement by tag: on Android `setOnlyAlertOnce(!renotify)` and no defaults when `silent`, so a
quiet replacement does not alert (A). On Windows a silent toast carries `<audio silent="true">`; no
`renotify` handling was found, so a replaced toast may show again, silently (D, untested).

### Firefox (A)

`dom/push/PushService.sys.mjs` and `PushRecord.sys.mjs`: three seconds after a push, if the site has
no visible notification, its subscription's quota drops by one, from 16
(`dom.push.maxQuotaPerSubscription`); at zero the subscription is dropped. Visiting the site, or a
tab open, refills it.

### Push services (A, B)

RFC 8030 section 5.4: a push with a `Topic` replaces an undelivered one with the same topic. Mozilla
autopush supports it (B). FCM maps Web Push `Topic` to its collapse key and documents at most four
pending collapse keys per device for app messages (B); whether the Chrome endpoint applies that cap
is unverified (D). FCM's priority page says high-priority messages that show nothing may be
deprioritized (B, app messages; applicability to Web Push unverified, D).

### Prior art (C)

w3c/push-api issue 359, "Best practices to dismiss web push notifications cross devices": no
standard way; replies say a push must show a notification. Mozilla bug 1957195 (cancelling old
pushes) is open. Mastodon's worker replaces by tag and never closes on a push (A). Slack, Discord,
Gmail, and Element were not verified.

## Refuted or do not rely on

- Every push showing nothing gets the generic notice: no, only past the allowance, and the notice is
  silent.
- Chromium counts only this push's tag: no, every visible notification of the worker counts.
- Showing then closing in the handler satisfies the rule: no, by the code's own comment.

## Open, for the device check

- The site's actual engagement, and so its allowance, on the operator's browsers
  (`chrome://site-engagement`).
- Whether a quiet replacement re-shows on Windows or moves in Android's shade.
- Whether Edge on Windows, which uses Microsoft's push service, behaves the same.
- Whether FCM's four-key cap applies to Chrome's Web Push endpoint.

## Sources

| Source                                                                                          | Grade | Angle                         |
| ----------------------------------------------------------------------------------------------- | ----- | ----------------------------- |
| Chromium `push_messaging_notification_manager.cc`, `push_messaging_service_impl.cc`             | A     | When a push must show         |
| Chromium `budget_database.cc`                                                                   | A     | The allowance                 |
| Chromium Android `StandardNotificationBuilder.java`, Windows `notification_template_builder.cc` | A     | Quiet replacement             |
| Firefox `PushService.sys.mjs`, `PushRecord.sys.mjs`, `all.js`                                   | A     | Firefox's quota               |
| RFC 8030                                                                                        | A     | Topic and Urgency             |
| Firebase "Message priority" and "Collapsible message types"                                     | B     | Deprioritizing, collapse keys |
| web.dev "Handling push messages"                                                                | B     | The generic notice            |
| w3c/push-api issue 359, Mozilla bug 1957195                                                     | C     | Prior art                     |
| Mastodon `web_push_notifications.js`                                                            | A     | Prior art                     |
