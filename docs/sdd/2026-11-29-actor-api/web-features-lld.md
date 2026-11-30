# Actor API: Web-Only Features Low-Level Design

- Status: Reviewed by the effort lead, who decided Q1 to Q5 and Q7 to Q10 as recommended and, after
  the implementation's review, reversed Q4; the operator settled Q6 by holding releases (FRD
  ruling 12) ([decisions](#decisions)). [As built](#as-built) records where the implementation
  differs from the first design.
- Date: 2026-11-30
- Requirements: [FRD](frd.md) G1, G2, G3, A4 and rulings 2, 6 and 9; architecture: [HLA](hla.md)
  "One authorization policy", "Scopes", "The target"; plan item: the first box of "Delivery 3" in
  [the plan](plan.md); built on [delivery 1's design](identity-lld.md) and
  [delivery 2's](general-api-lld.md).
- Base: agention#224's head, 4d615ab, which holds deliveries 1 and 2. `S/` is `apps/server/src/`,
  `A/` is `packages/api/src/` and `W/` is `apps/web/src/`; every `file:line` is at that commit.

Delivery 3 makes the web UI's remaining features operations of the general list: what waits on the
operator, opened to API keys under `threads:read` (ruling 6); and key and passkey management,
Settings, transcription and notifications, which the policy keeps to a passkey sign-in, recent where
it is recent today (FRD A4). The web mount's own routes shrink to the browser mechanics FRD G2
names, and the parity test's list with them. Nothing structural marks an operation as passkey-only:
each is an operation like any other, with its scope, and only the policy's entry keeps keys and
signed requests from it (rulings 2 and 6). Code and permanent docs written from this design state
behavior in their own words, without requirement numbers or pointers here.

## Where the code goes

| Where                                                      | Holds                                                                                                           |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `A/scopes.ts`                                              | the new scopes, their grants and what each includes                                                             |
| `A/routes.ts`                                              | path schemas for a passkey and a key, beside `savedViewParams` (`A/routes.ts:33`)                               |
| `A/notifications.ts`                                       | the device's path schema, beside its id ([As built](#as-built))                                                 |
| `A/errors.ts`                                              | `provider_failed` from transcribing on either mount                                                             |
| `A/attention.ts`                                           | `pending_registrations` answered only with `sessions:read` ([decision Q1](#q1-registrations-in-countattention)) |
| `A/api-keys.ts`                                            | the key list's `grantable_scopes` ([decision Q3](#q3-the-scopes-a-key-may-hold))                                |
| `S/http/general-operations.ts`                             | `countAttention`; the list's grantable scopes, `grantable`, which `agention serve` gives the store              |
| `S/http/settings-operations.ts` (new)                      | the fourteen operations the web UI's Settings manage, `settingsOperations`, which the general list holds        |
| `S/store/store.ts`, `S/cli.ts`                             | `Store.grantableScopes`, none unless given, which `agention serve` sets and `createApiKey` holds a key to       |
| `S/http/operations.ts`                                     | `OperationInput.services`: the server's voice environment, transcription provider and push key                  |
| `S/http/web-api.ts`                                        | the web mount's own routes reduced to the browser mechanics; turning this browser's device off                  |
| `S/http/transcription-route.ts`                            | `transcribe` as an operation's handler, reading the request it is given                                         |
| `S/policy.ts`                                              | the general group's fifteen entries; the web group reduced to the mechanics; `grantableScopes`                  |
| `S/auth/api-keys.ts`, `S/auth/operator-passkeys.ts`        | the store's scope check; the re-asked policy entries renamed to the general group                               |
| `S/store/notifications.ts`, `S/store/voice-settings.ts`    | the same; `removeDevice` without its own-device exception; `turnOffDevice`                                      |
| `S/store/attention.ts`                                     | the registrations count under `sessions:read` alone                                                             |
| `S/http/openapi.ts`, `docs/api/openapi.json`               | the new operations documented, the API key scheme naming the new scopes                                         |
| `W/views/settings/`, `W/push/subscription.ts`, `W/App.tsx` | the key form's scopes from the server, turning this device off by its own route                                 |

## The operations

Each web-only route that is a product feature becomes an operation of the general list, keeping its
name, method and path, so the web UI's requests are unchanged but for turning its own device off
([Removing a device](#removing-a-device)). The handler is the route's own body
(`S/http/web-api.ts:226-314`), its store function unchanged in what it answers.

| Operation            | Method and path                          | Scope                   | Policy entry    | Today (`S/http/web-api.ts`) |
| -------------------- | ---------------------------------------- | ----------------------- | --------------- | --------------------------- |
| `countAttention`     | `GET /attention`                         | `threads:read`          | `operator`      | 312-314                     |
| `listPasskeys`       | `GET /passkeys`                          | `passkeys:read`         | `browser`       | 226-228                     |
| `renamePasskey`      | `POST /passkeys/:id/name`                | `passkeys:write`        | `browser`       | 239-244                     |
| `removePasskey`      | `POST /passkeys/:id/remove`              | `passkeys:write`        | `recentBrowser` | 245-251                     |
| `readSettings`       | `GET /settings`                          | `settings:read`         | `browser`       | 255-257                     |
| `saveVoiceSettings`  | `POST /settings/voice`                   | `settings:write`        | `recentBrowser` | 258-261                     |
| `clearVoiceSettings` | `POST /settings/voice/clear`             | `settings:write`        | `recentBrowser` | 262-264                     |
| `transcribe`         | `POST /transcriptions`                   | `transcriptions:create` | `browser`       | 268-270                     |
| `listApiKeys`        | `GET /keys`                              | `keys:read`             | `browser`       | 274                         |
| `createApiKey`       | `POST /keys`                             | `keys:write`            | `recentBrowser` | 275-277                     |
| `revokeApiKey`       | `POST /keys/:id/revoke`                  | `keys:write`            | `recentBrowser` | 278-280                     |
| `readNotifications`  | `GET /notifications`                     | `notifications:read`    | `browser`       | 287-289                     |
| `removeDevice`       | `POST /notifications/devices/:id/remove` | `notifications:write`   | `recentBrowser` | 296-299                     |
| `notifyView`         | `POST /notifications/views`              | `notifications:write`   | `browser`       | 300-304                     |
| `stopNotifying`      | `POST /notifications/views/:id/remove`   | `notifications:write`   | `browser`       | 305-308                     |

The general list grows from 46 operations to 61. `operator` is a person through a passkey or an API
key; `browser` a person through a passkey; `recentBrowser` the same with a sign-in within ten
minutes (`S/policy.ts:49-52`). Each entry reproduces today's web entry (`S/policy.ts:64-88`) but for
`countAttention`, opened to keys (ruling 6), and `removeDevice`, which always needs a recent sign-in
([Removing a device](#removing-a-device)).

### What the handlers need

Three operations read the server's configuration, which no operation reads today: `readSettings`,
`saveVoiceSettings` and `clearVoiceSettings` the voice environment, `transcribe` the provider too,
and `readNotifications` the push public key (`S/http/web-api.ts:85-89`). `OperationInput`
(`S/http/operations.ts:88-99`) gains `services`, those three values, which `MountOptions` carries
from `createApp` to the general API and the web mount alike
([decision Q7](#q7-how-handlers-reach-the-servers-configuration)).

`transcribe` declares its body as bytes, as `uploadFile` does
(`S/http/thread-operations.ts:96-111`), so the mount reads no body and the handler reads the
recording from `request`, as `S/http/transcription-route.ts:23-66` reads it from the context today.
Its body bound stays the 2 MiB every body but an upload's has, and it spends no rate budget, as
today. `provider_failed` (`A/errors.ts:36`) can then come from either mount.

### The store's own checks

Every general operation's store function confirms its scope inside its transaction, as the store
does for every other (`authorizeScope`, `S/identity.ts:273`), and a test over the list holds it
(`S/http/operations.test.ts:297`). These fifteen do not today, since only a browser session, which
holds every scope, reaches them: each gains its `authorizeScope`, beside the live check and
`ownPerson` it has (`identity-lld.md` "What the store keeps of its own"). The store's re-asks of the
policy for recency name the general group in place of `web` (`S/auth/api-keys.ts:138, 183`,
`S/auth/operator-passkeys.ts:78`, `S/store/voice-settings.ts:155, 218`); `turnOnDevice` keeps its
web entry (`S/store/notifications.ts:282`). A browser session holds every scope, the new ones
included, so nothing the web UI does changes.

### What waits on the operator

`countAttention` counts the unread threads under `threads:read` and the registrations waiting under
`sessions:read`, refusing an identity without both (`S/store/attention.ts:15-16`). Opened to keys
under `threads:read` (ruling 6, the plan's second box), a key holding only that scope would be
refused. The operation declares `threads:read`, and `pending_registrations` is answered only to a
credential holding `sessions:read`, left out otherwise, as an answer leaves out what its caller may
not read ([decision Q1](#q1-registrations-in-countattention)). The web UI already counts a missing
one as 0 (`W/App.tsx:201`).

### Key and passkey management

- **Passkey ceremonies stay mechanics.** Adding a passkey (`beginAddingPasskey`,
  `finishAddingPasskey`, `S/http/web-api.ts:229-238`) sets and reads the challenge cookie, so it
  stays the web mount's, as FRD G2 names the ceremonies. Listing, renaming and removing are
  operations.
- **Removing the passkey that signed this browser in** ends its browser session, and the route
  deletes the session cookie today (`S/http/web-api.ts:247-249`). An operation answers JSON and sets
  no cookie: the session ends in the store as today, and the answer's `signed_out` tells the web UI
  (`W/views/settings/Passkeys.tsx:152`). The cookie is left, naming a session that no longer exists,
  until the browser drops it ([decision Q4](#q4-the-cookie-of-a-removed-passkey)).
- **Which scopes a key may hold.** A key holding `keys:write` would reach nothing while the policy
  keeps key management to a passkey, and would reach it the day the policy opens it. So
  `createApiKey` refuses, as `invalid_input` on `scopes`, a scope no operation the policy lets an
  API key call requires, and `listApiKeys` answers the scopes a key may hold as `grantable_scopes`,
  which the key form offers in place of every scope (`W/views/settings/ApiKeyForm.tsx:190`). The set
  is `grantableScopes(operations, rules)` in `S/policy.ts`, a function of the general list and the
  policy's rules. The store cannot import the operations, which import it, so `agention serve`
  computes the set and gives it to the store (`Store.grantableScopes`), and `createApiKey` holds a
  key to the store's own set rather than to one its caller passes; a store given none creates no
  key. The handler adds the set to the key list's answer. Today's scopes all stay grantable
  ([decision Q3](#q3-the-scopes-a-key-may-hold)).

### Removing a device

Today one route removes a device by its id: this browser's own with no recent sign-in, another with
one, a rule the store keeps itself since it depends on the device named
(`S/store/notifications.ts:365-367`; `identity-lld.md` decision Q3, deferred here). It splits:

- **`turnOffDevice`, a mechanic:** `POST /notifications/devices/off` on the web mount removes the
  subscription held under this browser session, which `push_subscriptions.session_id` makes at most
  one (`S/database/migrations.ts:866`), with no recent sign-in, under the web entry `browser`. It
  answers `not_found` when this browser holds none and records `removePushDevice`, as removing it
  does today. The web UI turns its own device off through it (`W/push/subscription.ts:246`,
  `W/views/settings/Notifications.tsx:211-216`), so FRD G2's "turning this browser's notifications
  on and off" are all mechanics ([decision Q5](#q5-the-own-device-routes-path)).
- **`removeDevice`, an operation:** any device by its id, this browser's included, under
  `recentBrowser`, so the policy decides it before input and the store's exception goes. Settings'
  Remove on another device calls it, with the recent sign-in it already asks for.

### Which views notify

`readNotifications`, `notifyView` and `stopNotifying` are operations under the notifications scopes,
kept to a passkey sign-in, which a key never has, so no key sees or sets which views notify, as
today (`SECURITY.md` "Notifications"). `readNotifications` answers this browser's device as
`current`, which is absent for any other caller, as no device is a key's own (`identity-lld.md`
"What the store keeps of its own").

## Scopes

The HLA's scopes (`hla.md` "Scopes") with a read scope beside each write the reads need
([decision Q2](#q2-the-new-scopes)):

| Scope                   | Grants                                                       | Includes             |
| ----------------------- | ------------------------------------------------------------ | -------------------- |
| `keys:read`             | the key list                                                 |                      |
| `keys:write`            | creating and revoking keys                                   | `keys:read`          |
| `passkeys:read`         | the passkey list                                             |                      |
| `passkeys:write`        | renaming and removing passkeys                               | `passkeys:read`      |
| `settings:read`         | the settings, with the space attachments take                |                      |
| `settings:write`        | saving and clearing the voice settings                       | `settings:read`      |
| `transcriptions:create` | transcribing a recording                                     |                      |
| `notifications:read`    | the devices, and which views notify                          |                      |
| `notifications:write`   | removing a device, and turning a view's notifying on and off | `notifications:read` |

Each is written once in `scopeGrants` and `included` (`A/scopes.ts:23-57`), which the key form and
the API key scheme read. None is grantable to a key while the policy keeps its operations to a
passkey ([decision Q3](#q3-the-scopes-a-key-may-hold)). `countAttention` takes the existing
`threads:read`.

## The authorization policy

The general group gains the fifteen entries of [The operations](#the-operations). The web group
(`S/policy.ts:64-88`) keeps only the mechanics, each acting with an identity:

| Web entry             | Rule            | Route                                       |
| --------------------- | --------------- | ------------------------------------------- |
| `signOut`             | `browser`       | `POST /auth/signout`                        |
| `beginAddingPasskey`  | `recentBrowser` | `POST /passkeys/register/begin`             |
| `finishAddingPasskey` | `recentBrowser` | `POST /passkeys/register/finish`            |
| `turnOnDevice`        | `recentBrowser` | `POST /notifications/devices`               |
| `refreshDevice`       | `browser`       | `POST /notifications/devices/refresh`       |
| `turnOffDevice`       | `browser`       | `POST /notifications/devices/off`           |
| `findThreadId`        | `browser`       | `GET /s/:agent/:session/threads/:number/id` |

The session's read and the sign-in and link ceremonies act before any identity exists, as today. A
key or a signed request calling a passkey-only operation is refused as `not_found` by `admitCall`
before its input is read, and a key so refused is recorded as `admitCall` with the code `policy`
(`general-api-lld.md` decision Q6).

## The parity test

The web mount's own routes (`S/http/admission.test.ts:63-95`) become the seven web entries above and
the five before an identity, with no entry marked "Operation:". The test compares them, with the
general list's paths, to the mount's routes, as today (`S/http/admission.test.ts:107-118`), so the
web mount serves nothing outside the browser mechanics and the general list (FRD G2 in full). The
recent sign-in tests beside it (`S/http/admission.test.ts:133-157`) keep the mechanics needing one
and gain the operations needing one, refused before input through the web mount; through the general
API, no caller reaches them, since no key or signed request has a sign-in.

## The audit log

The fifteen operations record what their routes record today, from the same store functions: no
action, class or field changes. An event names its request's service, `web` through the web mount
and `api` through the general API, where a passkey sign-in never reaches them, so only
`countAttention`, which records nothing, is called there. A key refused one of them by the policy is
recorded as `admitCall`, with the operation and its activity, as for any operation.

`S/audit/coverage.test.ts` drives every POST declaration of the general list, and each POST route of
the web mount's own (`S/audit/coverage.test.ts:562-595, 777`): the moved routes' drivers move to the
declarations, the browser session driving them, and `turnOffDevice` gains its own. Two operations
record an action of another name, `saveVoiceSettings` as `setVoiceSettings` and `removeDevice` as
`removePushDevice`, and `transcribe` records nothing; the test's rule that a declaration's name is
an audit action or a read mark becomes that each driver's listed events are actions
([decision Q8](#q8-the-coverage-tests-name-rule)).

## The OpenAPI document

The fifteen operations join the general mount's, documented as every operation is: the API key
scheme with their scope, and the signed request, so the document says nothing of who may call them
(ruling 6). `transcribe`'s body is documented as bytes in the recording types (`recordingTypes`,
`A/settings.ts:140`). The API key scheme's description lists every scope with its grant
(`S/http/openapi.ts:289-297`), the new ones included; which a key may hold is the server's answer at
run time ([decision Q3](#q3-the-scopes-a-key-may-hold)), not the contract's. `docs/api/openapi.json`
is regenerated. The web mount's mechanics stay undocumented, as today.

## Versioning

Delivery 3 adds operations and scope values to the general API, a contract change, which bumps the
version under its own rule (`general-api-lld.md` "Versioning"; CONTRIBUTING "The general API"). No
existing operation's answer changes: a key never holds a new scope, so no key's listing shows one,
and every new field is on a new operation. So whether it bumps depends on what a release has served
([decision Q6](#q6-the-version)). Settled by the operator holding releases (FRD ruling 12): delivery
3 ships in the release that first serves the general API, with deliveries 1 and 2, so the general
API stays at version 10, since no client has read version 10 without these operations. Should a
release serve version 10 first, delivery 3 is the next version, `oldest` staying 10, every version
served answering alike, since a new operation is one an older client never calls.

## Tests

- **The operations, from both mounts**: each of the fifteen answers the web UI as today through the
  web mount, and through the general API each passkey-only one is refused as `not_found` to an API
  key holding every grantable scope and to a signed request, before its input is read. A key's
  refusal by the policy is recorded as `admitCall` by the generic test in
  `S/audit/failures.test.ts`, not per operation.
- **What waits on the operator**: a key with `threads:read` counts the unread threads, and the
  registrations waiting only with `sessions:read` too; a key without `threads:read` is refused.
- **Recent sign-in**: every `recentBrowser` operation admits a sign-in just inside ten minutes and
  refuses one past it before its input, through the web mount (FRD A4), and the store's re-ask
  refuses one that expires during the work.
- **Devices**: `turnOffDevice` removes this browser's own with no recent sign-in and refuses with
  none held; `removeDevice` removes any device, this browser's included, only with a recent sign-in.
- **Keys' scopes**: `createApiKey` refuses a scope outside the store's set, naming `scopes`, and a
  store given none creates no key; the key list answers the set as `grantable_scopes`;
  `grantableScopes` answers today's seven, and a test that opens `listPasskeys` to the `operator`
  rule sees `passkeys:read` join them, while opening it only with a recent sign-in, which a key
  never has, adds nothing.
- **A removed passkey's session**: removing the passkey that signed this browser in answers
  `signed_out`, after which `GET /session` answers signed out.
- **The store's scopes**: the test over every operation holds each new one's store check.
- **The policy**: the general group names exactly the 61 operations, the web group the seven
  mechanics; the parity test; the coverage test.
- **The web UI**: the key form offering `grantable_scopes`, turning this device off through its own
  route, the navigation without `pending_registrations`; the browser tests for API keys,
  notifications and passkeys, unchanged in what they drive.
- **The OpenAPI document**: regenerated, and its parity test.
- **Live**, per the plan: an API key reading what waits on the operator and refused each
  passkey-only operation through the general API, and the web UI doing each through its mount.

## Permanent docs

As the plan's delivery 3 box names, each in the commit whose behavior it describes:

- `docs/architecture.md` "Web-only routes", which becomes the browser mechanics, with "General
  operations", "Authorization", "API keys", "Voice" (`provider_failed` from either mount,
  `docs/architecture.md:1207, 1705`) and "Notifications" where they say web-only;
- `SECURITY.md` "Voice", "Notifications" and "API keys": what only a passkey sign-in may do is the
  policy's, a key reaching none of it, and the scopes a key may hold;
- ADRs 0002, 0003 and 0008 where they state web-only facts: a status note each pointing to ADR 0011,
  which gains a decision for the web-only features as operations ([decision Q9](#q9-the-adrs));
- the operator guide (API keys, the scopes offered; notifications; voice);
- the general API's guide (`docs/operator-api.md`): `countAttention`, and the mapping table's
  `/attention` row;
- beyond the box: `docs/review-checklist.md` A4 and A18 (what no key may call is the policy's, not a
  web-only route), `docs/web-ui.md` where it says a route is the web mount's, and
  `docs/live-testing.md`. As built, `docs/web-ui.md` needed no change: it says nothing of which
  mount serves a feature, and the web UI behaves as before.

## Commit sequence

1. `docs(sdd): design the actor API's web-only features as operations` (this document).
2. `feat(server): count what waits on the operator for API keys`: `countAttention` as an operation
   under `threads:read`, opened to keys, `pending_registrations` under `sessions:read`; its tests,
   the OpenAPI document and its docs.
3. `feat(server): serve key and passkey management, Settings, transcription and notifications as operations`:
   the new scopes and grantable scopes, `OperationInput.services`, the fourteen operations and their
   store checks, the device split, the policy's groups, the parity and coverage tests, the web UI,
   the OpenAPI document and the docs above.
4. `docs(sdd): check delivery 3's boxes`, after the live run.

Commit 3 keeps together what one route move touches on every side: the policy entry, the store's
scope check, the web route's removal and the operation's addition must change at once, or the web UI
loses a route for a commit. Splitting it by feature (keys, passkeys, Settings, notifications) is
possible, each a smaller commit of the same shape; the scopes and `services` would land with the
first that needs them ([decision Q10](#q10-splitting-commit-3)).

## Out of delivery 3

- Opening any passkey-only operation to keys or signed requests: a later policy change.
- The bridge on the general API and the agent API's removal (delivery 4).
- Removing the old-address lookup, which system-wide thread numbers decides (ruling 10).
- The drafts and live threads effort's web routes, which join the general list or the mechanics as
  that effort's design says if they land first.
- Push subscriptions for anything but a browser.
- **Accepted, not fixed:** `refreshDevice` (`S/store/notifications.ts:330`) moves a device's row to
  the browser session that refreshes its push endpoint, so a stale browser session holding that
  endpoint can take a device over and then turn it off with no recent sign-in. That predates
  delivery 3, needs the device's secret endpoint URL, and redesigning takeover is beyond this
  delivery.

## Decisions

The effort lead decided Q1 to Q5 and Q7 to Q10 as recommended on 2026-11-30, reversed Q4 after the
implementation's review the same day; the operator settled Q6 by holding releases (FRD ruling 12).
Each records the option taken and the alternatives considered.

### Q1. Registrations in `countAttention`

Taken: `pending_registrations` is answered only to a credential holding `sessions:read`, optional in
the schema, so a key with `threads:read` alone counts its unread threads, as ruling 6 and the plan
ask. Considered: requiring `sessions:read` too, which refuses a `threads:read` key against the plan;
two operations, two requests where the web UI makes one.

### Q2. The new scopes

Taken: `passkeys:read` and `notifications:read` beside the HLA's seven, so each list is read under a
read scope its write includes, as every other resource's is (`A/scopes.ts:49-57`); the HLA's
"Scopes" names them. Considered: the HLA's seven alone, where the passkey list and the notifications
state would need a write scope.

### Q3. The scopes a key may hold

Taken: only those some operation the policy lets a key call requires. `createApiKey` refuses others,
and `listApiKeys` answers them as `grantable_scopes`, read from the policy through the store, which
the key form offers, so no key holds a scope that grants it nothing today. Considered: every scope,
which would widen a key issued before a later policy change, against "an existing scope never
changes what it grants" (review check A18); the form alone filtering, the same widening through the
API.

### Q4. The cookie of a removed passkey

Taken, reversing the first decision: leave the cookie. `removePasskey` sets no cookie as an
operation, the session ends in the store, and the web UI reads `signed_out` as today. A cookie
naming no live session lets nobody in, spends no budget and records nothing, and the browser drops
it at its `maxAge`. Considered: `GET /session` clearing a cookie naming no live session, the first
decision, which the review showed races a sign-in in another tab, a late `Set-Cookie` deletion
signing out a live cookie; keeping `removePasskey` a mechanic, against the plan.

### Q5. The own-device route's path

Taken: `POST /notifications/devices/off`, beside `/notifications/devices` and
`/notifications/devices/refresh`, naming no device since this browser holds at most one. Considered:
`POST /notifications/devices/current/remove`, a literal segment where the operation has `:id`;
keeping the id, two routes on one path, which the web mount cannot serve beside the operation.

### Q6. The version

An operator question, through the release it decides and `general-api-lld.md` decision Q7. Settled
by FRD ruling 12, which holds server releases until deliveries 2 and 3 and the drafts effort's part
2 merge: deliveries 1 to 3 ship in one release, so delivery 3 keeps version 10. Considered: the next
version should a release serve 10 first, `oldest` staying 10; bumping regardless, a version no
release ever served without its successor.

### Q7. How handlers reach the server's configuration

Taken: `OperationInput.services`, which `MountOptions` carries, the list staying a constant the
documentation and tests read. Considered: a list built from the configuration, which the
documentation and the policy tests would build with stand-ins.

### Q8. The coverage test's name rule

Taken: each driver's listed events are audit actions, so `saveVoiceSettings` and `removeDevice` keep
their names, which their policy entries and store functions share. Considered: renaming them to
`setVoiceSettings` and `removePushDevice`, their names then differing from their store functions'.

### Q9. The ADRs

Taken: a decision added to ADR 0011, unreleased in this effort, and status notes on ADRs 0002, 0003
and 0008. Considered: ADR 0012 for delivery 3 alone.

### Q10. Splitting commit 3

Taken: one commit, since every route moves the same way and the scopes, `services` and the policy's
groups change together, unless it splits by feature with each commit green. Considered: four commits
by feature, of the same shape.

## As built

Where the implementation differs from the design above, or settles what it left open:

- **The device's path schema** is `pushDeviceParams` in `A/notifications.ts`, beside `pushDeviceId`,
  not in `A/routes.ts`: importing the id into `A/routes.ts` closes an import cycle (`routes.ts`,
  `notifications.ts`, `old-format.ts`, `routes.ts`) that left the schema undefined at load.
- **Calling every operation with one key** in `S/http/general-api.test.ts` moves the clock on by a
  budget's interval before each call (`paced`), since 61 calls outrun a key's, and a session key's,
  burst of 60.
- **The coverage test's server** transcribes through the tests' stub provider
  (`testServices.transcription`), so `transcribe` is driven to success rather than counted on
  `not_found`.
- **Commit 3 is one commit** ([decision Q10](#q10-splitting-commit-3)): the scopes, `services`, the
  policy's groups and the tests over them change together, so no split by feature leaves each commit
  green.
- **`docs/web-ui.md`** needed no change.
- **The operations' file** is `S/http/settings-operations.ts`, with the key operations, since the
  store holds the grantable scopes and the key list's handler reads them there
  ([Key and passkey management](#key-and-passkey-management)).
