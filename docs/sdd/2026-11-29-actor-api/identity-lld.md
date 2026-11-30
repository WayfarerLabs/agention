# Actor API: Identity and Policy Low-Level Design

- Status: Reviewed by the effort lead, who took each recommended option (see
  [decisions](#decisions)).
- Date: 2026-11-30
- Requirements: [FRD](frd.md) G3, A1 to A7, P1 and rulings 2 to 10; architecture: [HLA](hla.md)
  "Where we start", "Authentication", "Who may call what", "Provenance"; plan item: the first box of
  "Delivery 1" in [the plan](plan.md).
- Base: `main` at 94905a6, after system-wide thread numbers (agention#217). `S/` is
  `apps/server/src/` and `A/` is `packages/api/src/`; every `file:line` is at that commit.

Delivery 1 is a refactor: no route, schema, OpenAPI field or audit event changes, and every existing
test passes unchanged in intent. This design settles what the HLA leaves open for it: the identity's
shape and where it is built, one verifier per method, the authorization policy's module and where it
is asked, every rule it starts with, enrollment's check, and the `messages.method` migration. It
designs nothing of the general API (delivery 2) or of the web-only routes becoming operations
(delivery 3) beyond what delivery 1 must leave ready for them. Code and permanent docs written from
it state behavior in their own words, without requirement numbers or pointers here.

## Where the code goes

| Where                                                                                            | Holds                                                                                                    |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `S/identity.ts`                                                                                  | `Identity` gaining `actorType`, `method` and `signedInAt`; the three builders; `ownPerson`               |
| `S/policy.ts` (new)                                                                              | the rules, as data; `decideCall`, `admitCall`, `authorizeCall`, `signedInRecently`, the window           |
| `S/http/verifiers.ts` (new)                                                                      | `passkeyVerifier`, `apiKeyVerifier`, `signedRequestVerifier`, moved out of the three mounts              |
| `S/http/operations.ts`                                                                           | `MountOptions.group`; `answer` admitting the call before the scope check                                 |
| `S/http/web-api.ts`, `S/http/operator-api.ts`, `S/http/agent-api.ts`                             | each mount built on its verifier; the web mount's `admitBrowser(name)` gate in place of `requireSession` |
| `S/auth/browser-sessions.ts`                                                                     | `signedInSession`, `SignedInSession`, `requireRecentSignIn` and `recentSignIn` removed                   |
| `S/auth/api-keys.ts`, `S/auth/operator-passkeys.ts`, `S/auth/passkeys.ts`                        | asking the policy and reading `ownPerson` in place of `signedInSession`                                  |
| `S/store/notifications.ts`, `S/store/voice-settings.ts`                                          | the same; the browser session read from the credential                                                   |
| `S/store/registrations.ts`                                                                       | approval's enrollment check                                                                              |
| `S/database/migrations.ts`, `S/database/migrations.test.ts`                                      | the migration adding `messages.method`, and its frozen hash                                              |
| `S/store/threads.ts`                                                                             | `appendMessage` writing `method`                                                                         |
| `S/policy.test.ts` (new), `S/store/recent-sign-in.test.ts` (new), and beside each changed module | the tests ([Tests](#tests))                                                                              |

## The identity

### Its shape

`Identity` (`S/identity.ts:47-52`) keeps `actor`, `credential`, `grants` and `origin`, and gains
three fields, as a union on `method` so that the method, the credential and the sign-in time can
never disagree:

```ts
export type ActorType = "person" | "session";
export type Method = "passkey" | "api_key" | "signed_request";

interface IdentityBase {
  actor: number;
  actorType: ActorType;
  grants: Grants;
  origin: RequestOrigin;
}

export type Identity = IdentityBase &
  (
    | { method: "passkey"; credential: BrowserSessionCredential; signedInAt: number }
    | { method: "api_key"; credential: ApiKeyCredential; signedInAt?: undefined }
    | { method: "signed_request"; credential: RegistrationCredential; signedInAt?: undefined }
  );
```

- **`actorType`** is what the policy reads of the actor. Each builder sets it as a fixed value
  matching the `actors` column it joins on (`actors` holds exactly one of a session or a person,
  `S/database/migrations.ts:45-50`): a registration's builder joins on `session_id`, the others on
  `person_id`. It is a field of its own, not derived from the method, so a method allowed to another
  actor type later adds a builder rather than changing the policy. `actor` stays the `actors` id
  that some forty readers use; turning it into an object would churn them for nothing delivery 1
  needs.
- **`method`** is `passkey` for a browser session, `api_key` for an API key and `signed_request` for
  an approved registration. The credential union (`S/identity.ts:17-20`) stays as it is, each member
  named as above, since the audit log, the waits and the store's own checks key on it
  (`S/audit/record.ts:148`, `S/store/operator-waits.ts:53`, `S/store/threads.ts:135`).
- **`signedInAt`** is when the passkey ceremony behind a browser session opened it, in Unix
  milliseconds: the session row's `created_at`, which `openBrowserSession` writes as the ceremony
  finishes (`S/auth/browser-sessions.ts:53-85`) and nothing ever changes; the only update of a
  browser session moves its idle expiry (`S/auth/browser-sessions.ts:182`), and a new sign-in on the
  same browser is a new row under a new hash. So reading it once, at authentication, is the value
  `signedInSession` reads again inside each transaction today
  (`S/auth/browser-sessions.ts:214-225`). It is absent for the other methods, which have no sign-in.
- **`grants`** stays as it is, and the HLA now names it so: its scopes beside the sessions the
  identity reaches.

### Where it is built

One builder per method, all in `S/identity.ts`, each called by its method's verifier and, outside a
request, only by the sign-in's audit event and by tests:

| Method           | Builder                                                                                                                                     | Also called by                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `passkey`        | `identityForBrowserSession` (`S/identity.ts:83-104`), also selecting `b.created_at`                                                         | `signedInAs` for the sign-in's audit event (`S/auth/passkeys.ts:73`); the store's test fixture |
| `api_key`        | `identityForApiKey` (new), moved out of `authenticateApiKey` (`S/auth/api-keys.ts:230-235`), taking what the row already read as one object | none                                                                                           |
| `signed_request` | `identityForRegistration` (`S/identity.ts:58-79`)                                                                                           | the store's test fixture, and `S/store/registrations.test.ts`                                  |

## Verifiers

### One per method

A verifier is the `authenticate` a mount already takes (`S/http/operations.ts:141`):
`(c: Context) => Identity | Promise<Identity>`. Each lives in `S/http/verifiers.ts`, knows its
method alone, and is what the mounts do today, moved without change:

| Verifier                | Today                                                               | Does                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `passkeyVerifier`       | `sessionIdentity`, `S/http/web-api.ts:134-147`                      | resumes the browser session from the server's cookie (`S/auth/browser-sessions.ts:155-189`); on a mutation, compares the CSRF token                                       |
| `apiKeyVerifier`        | the operator mount's `authenticate`, `S/http/operator-api.ts:73-90` | authenticates the bearer key (`S/auth/api-keys.ts:204-251`) under `failedKeyAuth`, records a refused key, spends the key's own budget                                     |
| `signedRequestVerifier` | the agent mount's middleware, `S/http/agent-api.ts:89-105`          | authenticates the JWS (`S/auth/agent-tokens.ts:102-130`) under `failedAgentAuth`, spends the key's own budget, marks the session seen through the `seen` the mount passes |

What stays at each mount applies to every route there, those with no identity included: the web
mount's refusal of `Authorization` and of a mutation from another origin
(`S/http/web-api.ts:122-130`), which the passkey ceremonies need before any session exists, and the
bearer mounts' refusal of a cookie and the agent API's version check (`S/http/agent-api.ts:53-59`,
`S/http/operator-api.ts:58-63`). Registration stays a route of its own, authenticated by the key it
submits (`S/http/agent-api.ts:65-84`), since it acts before any identity exists; so do
`GET /session` and the ceremonies, which read the session without requiring one
(`S/http/web-api.ts:153-224`).

### The bearer's form

In delivery 1 every mount runs exactly one verifier, so nothing chooses between them yet. The rule
delivery 2's general API applies, settled here: an `Authorization: Bearer` value matching
`apiKeySecret` (`A/api-keys.ts:17-20`: `agention_` and 43 base64url characters, no dot) selects
`apiKeyVerifier`; one that is a compact JWS (three base64url segments joined by exactly two dots)
selects `signedRequestVerifier`; anything else is refused as unauthenticated under the shared
failed-authentication budget. Nothing matches both, since a key has no dot, and a test holds it.
Which delivery builds the selector is [question 4](#q4-the-bearer-form-selector).

## The authorization policy

### The module

`S/policy.ts` holds the rules as data and the three functions that read them. Both the mounts and
the store import it, as both import `S/identity.ts` today; it imports only `S/identity.ts` and
`S/errors.ts`.

```ts
export interface Rule {
  actors: readonly ActorType[];
  methods: readonly Method[];
  recentSignIn: boolean;
}
```

- **Rules** are one frozen object, `rules`, keyed by group and then by operation name, each value a
  `Rule`. Its four shared values name today's four kinds of caller: `agent` (session, signed
  request), `operator` (person, passkey or API key), `browser` (person, passkey) and `recentBrowser`
  (the same, with a recent sign-in). A rule is read with `Object.hasOwn`, so a name such as
  `toString` is an unnamed operation, never a prototype's member.
- **The window** a recent sign-in lasts, ten minutes, moves here from
  `S/auth/browser-sessions.ts:196` as `recentSignInWindow`: it is a rule of the policy, not of the
  browser session.
- **`decideCall(identity, call, now)`** answers `allowed`, `refused` or `not_recent`, in that order
  of checks: a call the rules do not name is refused; so is an actor type or a method the rule
  leaves out; a rule needing a recent sign-in is `not_recent` unless
  `signedInRecently(identity, now)`.
- **`signedInRecently(identity, now)`** is `signedInAt !== undefined && now - signedInAt < window`,
  as today's `now - created_at < recentSignIn` (`S/auth/browser-sessions.ts:225`): just inside the
  window is recent, exactly at its end is not.
- **`admitCall(identity, call, now)`** throws for anything but `allowed`: `refused` as `notFound()`,
  since to a caller the policy refuses the operation does not exist, as to one without its scope
  (`S/identity.ts:212-221`), and `not_recent` as today's `notAllowed` with today's message
  (`S/auth/browser-sessions.ts:230-237`). Neither carries an audit refusal, so neither records an
  event, as no recency refusal does today.
- **`authorizeCall(db, identity, call, now)`** confirms the credential is live with
  `checkCredential` (`S/identity.ts:117-153`), then admits the call with the time given: the store's
  form, as `authorizeScope` is the store's form of the scope check (`S/identity.ts:199-210`).

No operation declaration, schema, OpenAPI field or route gains any notion of the policy (rulings 2
and 6): `Declaration` (`S/http/operations.ts:62-73`) and `S/http/openapi.ts` are untouched, and who
may call an operation changes in `rules` alone.

### Keys: a group and a name

A call is `{ group, name }`. The group is the operation list the name belongs to: `agent` for the
agent mount's list (`S/http/agent-operations.ts:23-73`), `operator` for the list the operator and
web mounts share (`S/http/operator-operations.ts`), and `web` for the web mount's own routes. Names
are unique only within a list (`S/http/operations.ts:56-57`): `waitForThreads` is the session's wait
on the agent list and the wait across sessions on the operator list, and the nine thread operations
appear in both (`S/http/thread-operations.ts:40-158`). The OpenAPI document tells them apart the
same way, prefixing each operation id with its list (`S/http/openapi.ts:196-202`), so renaming one
would change `docs/api/openapi.json`. Keying by group keeps every entry exactly what the mounts
serving its list allow ([question 1](#q1-keying-entries-by-group)); delivery 2's one list makes the
group a single value.

Typing: a `web` call's name is `keyof typeof rules.web`, so every web gate and every store call
names a real entry at compile time; `agent` and `operator` names come from the declarations at run
time, and a test holds that every one is named.

### Asked before any input

- **Operations.** `MountOptions` gains `group: "agent" | "operator"`, given beside the list at each
  `addOperations` call (`S/http/agent-api.ts:108`, `S/http/operator-api.ts:68`,
  `S/http/web-api.ts:322`). `answer` admits `{ group, name: each.name }` at `store.clock()` first,
  before the scope check (`S/http/operations.ts:211-213`) and before the path, query or body is
  read. Its refusal passes through `recordRefusal` (`S/http/operations.ts:177-200`), which records
  nothing for an error without a refusal.
- **The web mount's own routes.** `requireSession` (`S/http/web-api.ts:148-151`) becomes
  `admitBrowser(name)`, which runs `passkeyVerifier`, admits `{ group: "web", name }` and sets the
  identity, before the route's handler reads its cookie, path or body. Every route that takes
  `requireSession` today takes `admitBrowser` with its entry's name, the old-address lookup included
  (`S/http/old-format.ts:19-26` takes the middleware it is given).

### Asked again inside protected work

For every entry needing a recent sign-in the store asks the policy again inside the protected work's
transaction, with the time then, as `S/auth/api-keys.ts:128-130` checks recency today: a request
admitted just inside the window whose transaction starts after it is refused. The other functions
calling `signedInSession` today confirm only that the credential is live, with `checkCredential`
(`S/identity.ts:117-153`), since asking a rule with no recent sign-in again could refuse nothing the
mount did not ([question 6](#q6-the-store-asking-for-every-entry-it-guards-today)). Each call
replaces `signedInSession` at the same point in its transaction:

| Store function       | `signedInSession` today                 | Asks `web.`           | Recent | Reads besides                                    |
| -------------------- | --------------------------------------- | --------------------- | ------ | ------------------------------------------------ |
| `listApiKeys`        | `S/auth/api-keys.ts:111`                | none, live only       | no     | `ownPerson`; `signedInRecently` for `recent`     |
| `createApiKey`       | `S/auth/api-keys.ts:129-130`            | `createApiKey`        | yes    | `ownPerson`                                      |
| `revokeApiKey`       | `S/auth/api-keys.ts:174-175`            | `revokeApiKey`        | yes    | `ownPerson`                                      |
| `listPasskeys`       | `S/auth/operator-passkeys.ts:45`        | none, live only       | no     | `ownPerson`; the credential's passkey; `recent`  |
| `renamePasskey`      | `S/auth/operator-passkeys.ts:53`        | none, live only       | no     | `ownPerson`                                      |
| `removePasskey`      | `S/auth/operator-passkeys.ts:78, 86`    | `removePasskey`       | yes    | `ownPerson`; the credential's passkey            |
| `beginAdding`        | `S/auth/passkeys.ts:519-520`            | `beginAddingPasskey`  | yes    | `ownPerson`                                      |
| `finishAdding`       | `S/auth/passkeys.ts:557-558`            | `finishAddingPasskey` | yes    | `ownPerson`                                      |
| `readNotifications`  | `S/store/notifications.ts:50`           | none, live only       | no     | the credential's session id; `recent`            |
| `notifyView`         | `S/store/notifications.ts:75`           | none, live only       | no     |                                                  |
| `stopNotifying`      | `S/store/notifications.ts:102`          | none, live only       | no     |                                                  |
| `turnOnDevice`       | `S/store/notifications.ts:263-264`      | `turnOnDevice`        | yes    | the browser session, required                    |
| `refreshDevice`      | `S/store/notifications.ts:319`          | none, live only       | no     | the browser session, required                    |
| `removeDevice`       | `S/store/notifications.ts:336, 343-345` | none, live only       | no     | the credential's session id; its own-device rule |
| `saveVoiceSettings`  | `S/store/voice-settings.ts:155`         | `saveVoiceSettings`   | yes    |                                                  |
| `clearVoiceSettings` | `S/store/voice-settings.ts:218`         | `clearVoiceSettings`  | yes    |                                                  |

`removePasskey` asks where `signedInSession` stood, so inside its transaction too a stale sign-in is
refused before an unknown passkey is (today `S/auth/operator-passkeys.ts:83-86` checks the passkey
first); [question 2](#q2-refusal-order-on-requests-refused-either-way) covers this with the other
orders the mount's check changes.

### What the store keeps of its own

Besides the live check, which `authorizeCall` or `checkCredential` now makes, and the method check,
which the policy makes, `signedInSession` answered the person and the browser session's own facts,
which the store reads without it:

- **The person** a key or passkey belongs to comes from the actor: `ownPerson(db, identity)` in
  `S/identity.ts` answers the person an identity acts as, from `actors.person_id`, which a session's
  actor lacks, so it refuses a session's identity as `not_found`. It is enrollment's check too
  ([Enrollment](#enrollment)).
- **The browser session's own facts** (its id, which device is this browser's, and its passkey,
  which passkey is current and whether removing one signs this browser out) are read from the
  credential when the method is `passkey`, and are absent otherwise: no device is a key's own, no
  passkey is current for it, and none signs it out. `updateHeld` takes `{ id, passkeyId }` in place
  of `SignedInSession` (`S/store/notifications.ts:209-215`).
- **Turning a device on and refreshing one** register this browser's subscription, which the schema
  ties to a browser session and its passkey (`push_subscriptions.session_id` and `passkey_id`, both
  `NOT NULL`, `S/database/migrations.ts:860-871`), so they refuse an identity without one as
  `not_found`. That is what the operation is, not who may call it, as signing out needs a cookie.
- **Removing another device's subscription** needs a recent sign-in, and removing this browser's own
  does not (`S/store/notifications.ts:343-345`), so the rule depends on which device the request
  names, which no rule can see before input. `removeDevice` keeps it as its own check, reading
  `signedInRecently` and throwing the policy's refusal, until delivery 3 settles it as the HLA says
  ([question 3](#q3-removing-another-devices-subscription)).

`signedInSession`, `SignedInSession`, `requireRecentSignIn` and `recentSignIn` then have no reader
and are deleted; the two tests importing `recentSignIn` (`S/http/settings.test.ts:3`,
`S/http/operator-passkeys.test.ts:3`) import `recentSignInWindow` instead.

## Today's rules as entries

Each entry is exactly what the mounts serving its list allow today: the agent list only on the agent
mount, which takes only a registration's signed request (`S/http/agent-api.ts:53-59, 89-114`); the
operator list on the operator mount, which takes only an API key (`S/http/operator-api.ts:58-91`),
and on the web mount, which takes only the browser session a passkey opens
(`S/http/web-api.ts:122-151, 322-328`); the web mount's own routes there alone. Every browser
session and key belongs to a person and every registration to a session, by schema
(`api_keys.person_id`, `browser_sessions.person_id`, `registrations.session_id`, at
`S/database/migrations.ts:546, 789, 63`). The sessions an identity reaches stay its grants, which
the store checks as today (`S/identity.ts:172-186`); the policy does not repeat them.

77 entries: 13 agent, 43 operator, 21 web; 8 need a recent sign-in.

### The agent operations: 13 entries, `agent`

Actor `session`, method `signed_request`, no recent sign-in, each:

- `updateSession`, `createThread`, `listSessionThreads`, `waitForThreads`
  (`S/http/agent-operations.ts:25, 36, 47, 61`);
- the thread operations, from `threadOperations(agentMessageSendInput)`
  (`S/http/agent-operations.ts:72`): `getThread`, `sendMessage`, `markRead`, `markUnread`,
  `archiveThread`, `uploadFile`, `removeUpload`, `listThreadFiles`, `readFile`
  (`S/http/thread-operations.ts:42, 53, 64, 75, 86, 97, 112, 125, 137`).

### The operator operations: 43 entries, `operator`

Actor `person`, methods `passkey` and `api_key`, no recent sign-in, each, in
`S/http/operator-operations.ts`:

- the thread list and its neighbors: `listThreads` (112), `countThreads` (122),
  `findThreadNeighbors` (132), `waitForThreads` (150);
- the thread operations, from `threadOperations(messageSendInput)` (181), as above;
- `startThread` (183), `bulkRead` (194), `bulkArchive` (204), `actOnThreads` (214),
  `actOnMatchingThreads` (226);
- sessions: `listSessions` (240), `readSessionLog` (250), `markSessionLogRead` (261);
- groups and tags: `listGroupsAndTags` (272), `createGroup` (281), `orderGroups` (291),
  `renameGroup` (304), `recolorGroup` (315), `removeGroup` (326), `createTag` (339), `renameTag`
  (349), `recolorTag` (363), `removeTag` (374), `setSessionGroup` (387), `setSessionTags` (401),
  `setAgentTags` (415);
- saved views: `listSavedViews` (431), `createSavedView` (440), `renameSavedView` (450),
  `replaceSavedView` (462), `removeSavedView` (474);
- registrations: `listRegistrations` (489), `approveRegistration` (499), `rejectRegistration` (514),
  `revokeRegistration` (524).

### The web mount's own routes: 21 entries, `web`

Actor `person`, method `passkey`. Each is named for the store function its route calls, so a reader
finds the code from the name; the two halves of adding a passkey are named for what they add.

| Entry                 | Route (`S/http/web-api.ts`)                                                  | Recent | Why, today                                                          |
| --------------------- | ---------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------- |
| `signOut`             | `POST /auth/signout` (225)                                                   | no     |                                                                     |
| `listPasskeys`        | `GET /passkeys` (234)                                                        | no     |                                                                     |
| `beginAddingPasskey`  | `POST /passkeys/register/begin` (235)                                        | yes    | `S/auth/passkeys.ts:520`                                            |
| `finishAddingPasskey` | `POST /passkeys/register/finish` (239)                                       | yes    | `S/auth/passkeys.ts:558`                                            |
| `renamePasskey`       | `POST /passkeys/:id/name` (245)                                              | no     |                                                                     |
| `removePasskey`       | `POST /passkeys/:id/remove` (251)                                            | yes    | `S/auth/operator-passkeys.ts:86`                                    |
| `readSettings`        | `GET /settings` (261)                                                        | no     |                                                                     |
| `saveVoiceSettings`   | `POST /settings/voice` (262)                                                 | yes    | `S/store/voice-settings.ts:155`                                     |
| `clearVoiceSettings`  | `POST /settings/voice/clear` (266)                                           | yes    | `S/store/voice-settings.ts:218`                                     |
| `transcribe`          | `POST /transcriptions` (272)                                                 | no     |                                                                     |
| `listApiKeys`         | `GET /keys` (278)                                                            | no     |                                                                     |
| `createApiKey`        | `POST /keys` (279)                                                           | yes    | `S/auth/api-keys.ts:130`                                            |
| `revokeApiKey`        | `POST /keys/:id/revoke` (282)                                                | yes    | `S/auth/api-keys.ts:175`                                            |
| `readNotifications`   | `GET /notifications` (291)                                                   | no     |                                                                     |
| `turnOnDevice`        | `POST /notifications/devices` (294)                                          | yes    | `S/store/notifications.ts:264`                                      |
| `refreshDevice`       | `POST /notifications/devices/refresh` (297)                                  | no     |                                                                     |
| `removeDevice`        | `POST /notifications/devices/:id/remove` (300)                               | no     | another device's, in the store (`S/store/notifications.ts:343-345`) |
| `notifyView`          | `POST /notifications/views` (304)                                            | no     |                                                                     |
| `stopNotifying`       | `POST /notifications/views/:id/remove` (309)                                 | no     |                                                                     |
| `countAttention`      | `GET /attention` (316)                                                       | no     |                                                                     |
| `findThreadId`        | `GET /s/:agent/:session/threads/:number/id` (318, `S/http/old-format.ts:24`) | no     |                                                                     |

Every route that acts with an identity asks the policy, browser mechanics included (`signOut`,
`findThreadId`, `turnOnDevice`, `refreshDevice`), so no authenticated route reaches its handler
unnamed ([question 5](#q5-browser-mechanics-as-entries)).

### Outside the policy

What acts before any identity exists is not a call the policy decides: registration
(`S/http/agent-api.ts:65-84`), `GET /api/operator`, the operator API's versions
(`S/http/app.ts:190`), `GET /session` and the passkey ceremonies (`S/http/web-api.ts:153-224`).

## Enrollment

Each method's enrollment checks only the actor-type pairing and who enrolls for whom (HLA
"Enrollment"); with which method and how recent a sign-in it may be done is its policy entry, asked
as above.

| Method         | Enrolled by                                                                                                                        | Enrollment's check                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| API key        | `createApiKey` (`S/auth/api-keys.ts:121-164`)                                                                                      | `ownPerson`: the key belongs to the person the identity acts as, so a session's identity is refused and nobody enrolls a key for another |
| passkey        | `beginAdding`, `finishAdding` (`S/auth/passkeys.ts:511-567`); `finishLink` from `agention passkey-link` (`S/auth/passkeys.ts:427`) | `ownPerson`, as for a key; the link acts with no identity, authenticated by its one-time token, and stays as it is                       |
| signed request | `submitRegistration`, pending (`S/store/registrations.ts:146`); `approveRegistration` (`S/store/registrations.ts:281`)             | approval adds `requirePerson(identity)` beside its `sessions:approve` scope (`S/store/registrations.ts:252`): the approver is a person   |

`createApiKey`, `beginAdding` and `finishAdding` lose `signedInSession` and `requireRecentSignIn`,
which were their method and recency checks; `authorizeCall` asks the policy for both. Each method's
record already names its actor type by foreign key (`passkeys.person_id`, `api_keys.person_id`,
`registrations.session_id`, at `S/database/migrations.ts:76, 546, 63`), which is FRD A3 held by the
schema. `requirePerson` adds nothing a caller can reach today, since no session holds
`sessions:approve`; it makes approval's authority (FRD A6) a rule of enrollment rather than a
consequence of which scopes a registration holds, so a policy opening approval to another actor type
would still meet it.

## `messages.method`

### The migration

Appended after the last (`S/database/migrations.ts:892-900`), the one migration of its commit, which
also writes the method (see [Commit sequence](#commit-sequence)), with its hash in
`S/database/migrations.test.ts`:

```sql
-- The method of the credential each message was written with: passkey (the
-- operator's browser session), api_key or signed_request (an agent's
-- registration). Every message from this migration on records one; earlier
-- messages keep NULL, which says it was not recorded. A trigger holds it,
-- since no CHECK can require a method of new rows while older rows stay
-- NULL; allowing another method later replaces the trigger, not the table.
ALTER TABLE messages ADD COLUMN method TEXT;
CREATE TRIGGER messages_method BEFORE INSERT ON messages
WHEN new.method IS NULL OR new.method NOT IN ('passkey', 'api_key', 'signed_request')
BEGIN
  SELECT RAISE(ABORT, 'a message records the method of the credential it was written with');
END;
```

- **Older messages** keep `NULL`; messages are append-only by trigger
  (`S/database/migrations.ts:209-216`), so nothing fills it in later, and nothing guesses.
- **The trigger, not a `CHECK`.** Every new message must record a method while older rows stay
  `NULL`, which no `CHECK` can say: `ADD COLUMN ... CHECK (method IS NOT NULL)` fails on a table
  holding messages. A column `CHECK` added by `ALTER TABLE` is also fixed for good, so allowing a
  later method would mean rebuilding `messages`, with its triggers, views and full-text index, where
  a trigger is dropped and recreated in one migration.
- **Not tied to `registration_id`.** A `CHECK` that `signed_request` goes with a registration would
  hold today, but would fix the pairing of method and actor type in the table, which FRD A2 keeps to
  enrollment.
- **Tests that insert messages by hand** against the full schema (`S/database/database.test.ts`,
  `S/database/files-schema.test.ts`, `S/store/settled.test.ts`) add `method`; those inserting at an
  earlier migration, `S/database/vacuum-mode.test.ts` and the earlier-release tests in
  `S/database/database.test.ts`, stay as they are.

### Where messages are written

One statement writes every message: `appendMessage`'s `INSERT` (`S/store/threads.ts:251-273`), which
gains `method: identity.method`. Every write reaches it with the identity that wrote it:
`createThread` and `startThread` through `addThread` (`S/store/threads.ts:677, 701, 651`),
`sendMessage` (`S/store/threads.ts:718, 793`), and the declines that acting on many threads writes
(`S/store/threads.ts:837-857`, from `S/store/thread-actions.ts:121`). A replayed request appends
nothing, so its first message keeps the method it was written with.

### Not answered

No reader selects the column and no schema in `A/` gains it, so no answer, the OpenAPI document
included, changes. Delivery 2 answers it.

## Tests

New tests, each at the boundary it guards:

- **The rules** (`S/policy.test.ts`): the names in each group are exactly the agent list's, the
  operator list's and the web mount's own routes', with no entry naming anything else; every agent
  entry is `agent`, every operator entry `operator`, every web entry `browser` but the eight named
  above, which are `recentBrowser`. Each kind of rule is pinned once by value, so a change to who
  may call an operation fails here and is reviewed as one.
- **Deciding**: an unnamed call is refused to every caller, `toString` and `constructor` included; a
  rule refuses an actor type and a method it leaves out; a recent sign-in is allowed one millisecond
  inside the window, `not_recent` at its end, and `not_recent` for an identity with no `signedInAt`.
- **Asked before input**: an operation list holding an operation the policy does not name answers it
  `not_found` with a malformed body, as the mount refuses before reading it; and with a sign-in past
  the window, each of the eight web routes needing one answers `not_allowed` to a malformed body. A
  test lists every authenticated web route with its entry, and checks the list against the web
  mount's routes (Hono's `routes`) and against `rules.web`, so a route added without an entry fails.
- **Asked again inside protected work** (`S/store/recent-sign-in.test.ts`): for each entry needing a
  recent sign-in, an identity the policy admits one millisecond inside the window has its store
  function refused once the clock reaches the window's end, writing nothing and recording no audit
  event; the test's table must name exactly the entries needing one.
- **The identity**: each builder answers its method and actor type, and `signedInAt` is the browser
  session's `created_at` for a passkey and absent otherwise.
- **The bearer's form**, wherever the selector is built
  ([question 4](#q4-the-bearer-form-selector)): a key never parses as a compact JWS, nor a JWS as a
  key.
- **`messages.method`**: a database written under the migration before keeps its messages with
  `NULL` once migrated; the agent's writes record `signed_request`, the web mount's `passkey` and a
  key's `api_key`, for a new thread, a message and the declines of acting on many threads; the
  trigger refuses a `NULL` and an unknown method.
- **Enrollment**: `ownPerson` and `requirePerson` refuse a session's identity, and approving a
  registration is refused to a session's identity even holding `sessions:approve`.

Unchanged, and passing as they are but for imports: the protections of FRD A4 over HTTP
(`S/http/api-keys.test.ts`, `S/http/operator-passkeys.test.ts`, `S/http/settings.test.ts`,
`S/http/notifications.test.ts`, `S/store/notifications.test.ts`), the mount boundaries
(`S/http/authorization.test.ts`), the audit log's coverage (`S/audit/coverage.test.ts`), and the
OpenAPI parity test (`S/http/api-docs.test.ts`). Done means `scripts/generate-api-docs.sh` leaves
`docs/api/openapi.json` byte for byte as it is, and `scripts/check.sh` passes.

## Permanent docs

As the plan's delivery 1 box names, each changed in the commit whose behavior it describes:

- `docs/architecture.md` "Authentication": one verifier per method, and the identity's method and
  sign-in time; "Store" / "Authorization": the policy, its rules by group, asked before input and
  again inside protected work; "Operations": the mount's steps gaining the policy before the scope;
  "Database" / "Messages and asks": `messages.method` and its trigger.
- `SECURITY.md` "Security model" (**Separate authentication**): one policy decides which actor types
  and methods may call each operation and where a recent sign-in is needed, beside the mounts, which
  still keep each credential to its own surface; "API keys": a message written with a key records
  that a key wrote it, still not which key.
- `docs/development-context.md`: the actor API (`docs/sdd/2026-11-29-actor-api/`), accepted
  2026-11-30, among the active SDD efforts.

`docs/review-checklist.md` A4 stays true and changes with the general API, in delivery 2.

## Commit sequence

Each commit passes `scripts/lint-files.sh`, the typecheck and the tests on its own:

1. `docs(sdd): design the actor API's identity and authorization policy` (this document).
2. `refactor(server): give every identity its actor type, method and sign-in time`, with the
   builders' tests and `docs/architecture.md` "Authentication".
3. `refactor(server): authenticate with one verifier per method`.
4. `refactor(server): decide who may call each operation in one policy`: `S/policy.ts`, the mounts
   admitting before input, the rules' tests, `docs/architecture.md` "Authorization" and
   "Operations", `SECURITY.md` **Separate authentication**.
5. `refactor(server): ask the policy again inside protected work`: `signedInSession` retired,
   `ownPerson` and `requirePerson`, the recent sign-in's store test.
6. `refactor(server): record the method every message is written with`: the migration and its hash,
   `appendMessage`, the hand inserts in tests, its tests, `docs/architecture.md` "Database",
   `SECURITY.md` "API keys". The migration cannot stand alone as planned: its trigger refuses every
   message written without a method, so the commit adding it must also write one, and it is the only
   migration in the commit.
7. `docs: list the actor API among the active SDD efforts`.
8. `docs(sdd): check delivery 1's boxes`.

## Out of delivery 1

- The general API, its mount and its version header; the bearer-form selector's consumer
  ([question 4](#q4-the-bearer-form-selector)); signed requests bound to their request (FRD A7).
- The merged operations, `participants`, and `method` and `authority` in any answer.
- New scopes for the web-only routes, the routes becoming operations, and opening what waits on the
  operator to keys (ruling 6): delivery 3. Until then `web.countAttention` is `browser`, as today.
- Removing another device always needing a recent sign-in (HLA "One authorization policy"):
  delivery 3.
- Recording a key the policy refuses in the audit log, as a scope refusal is: no such refusal is
  reachable while each mount runs one verifier, so delivery 2 decides it.
- The effort's ADR, `docs/review-checklist.md`, the usage skill and the generated plugins.

## Decisions

The effort lead took the recommended option of each question below (2026-11-30), but for Q6, which
the lead reopened after the review's complexity pass and settled as "only the eight"; the design
above describes the options taken.

### Q1. Keying entries by group

Operation names repeat across the agent and operator lists, and one, `waitForThreads`, names two
different operations.

- **Group and name (recommended).** Each entry is exactly what the mounts serving its list allow;
  delivery 2 collapses the groups when the lists become one.
- **The name alone.** The shared thread operations get one entry each, as the HLA's target table has
  them, but `waitForThreads` gets one entry for two operations, allowing both kinds of caller on
  each; only the mounts would keep each to its own, and the rules would no longer reproduce any one
  mount's.
- **Renaming the agent's `waitForThreads`** now changes `agentWaitForThreads` in
  `docs/api/openapi.json`, which delivery 1 may not.

### Q2. Refusal order on requests refused either way

Asking before input means a sign-in past the window is refused before anything else is checked.
Successful answers do not change, and no audit event does, but a request refused for two reasons
gets the other refusal: `not_allowed` in place of `invalid_input` for a malformed body or path on
`POST /keys` (`S/http/web-api.ts:280`), `POST /keys/:id/revoke` (283),
`POST /passkeys/register/begin` (236), `POST /settings/voice` (263) and
`POST /notifications/devices` (295); in place of `not_found` for an unknown passkey on
`POST /passkeys/:id/remove` (`S/auth/operator-passkeys.ts:83-86`, where revoking an unknown key
already answers `not_allowed`, `S/http/api-keys.test.ts:118-119`); and on
`POST /passkeys/register/finish`, before the challenge cookie is cleared and the new passkey
verified (`S/http/web-api.ts:240-242`, `S/auth/passkeys.ts:549-558`), so a stale finish no longer
clears that cookie, which expires within five minutes and works once.

- **Accept it (recommended)**, as what the HLA's "every mount asks it before reading any input"
  means, recorded in the LLD and the delivery's pull request; the plan's "changes no answer" then
  reads as no successful answer and no refusal of a valid request.
- **Admit actor and method before input, recency only in the transaction**, keeping today's orders,
  against the plan's and the HLA's "before input is read" for recency.

### Q3. Removing another device's subscription

- **Keep it the store's own check until delivery 3 (recommended)**: `web.removeDevice` needs no
  recent sign-in, and `removeDevice` refuses another device's without one, through the policy's
  `signedInRecently` and refusal. One recency rule stays outside `rules` for one delivery.
- **`recentBrowser` now**: every removal needs a recent sign-in, which changes behavior and fails
  `S/store/notifications.test.ts:484-503`.
- **An entry the store alone asks**, for removing another's device: keeps it in `rules`, at the cost
  of an entry no route serves, an exception to the test that every entry is a route's.

### Q4. The bearer-form selector

The plan's LLD box names "the bearer's form choosing between" the verifiers, but in delivery 1 each
mount runs one verifier.

- **Settle the rule here and build it in delivery 2 (recommended)**, where the general API is its
  first consumer, with its test.
- **Build it now**, consumed only by its test until delivery 2. Using it on today's mounts would
  change their refusals' wording: the agent mount now refuses a key-shaped bearer as "not a compact
  JWS" (`S/auth/agent-tokens.ts:32-36`).

### Q5. Browser mechanics as entries

FRD G2 names signing out, the old-address lookup and turning this browser's notifications on and off
as browser mechanics, which the policy need not decide.

- **Every authenticated route asks (recommended)**: `signOut`, `findThreadId`, `turnOnDevice` and
  `refreshDevice` are `web` entries, so the web gate is one rule with no exceptions and every
  recency check of today but one is in `rules`. Deliveries 2 and 3 keep them on the web mount.
- **Mechanics exempt**: those four keep `requireSession`, and `turnOnDevice` keeps its recency in
  the store, outside `rules`.

### Q6. The store asking for every entry it guards today

The plan asks the store to ask again for every entry needing a recent sign-in, eight of the sixteen
functions calling `signedInSession`.

- **All sixteen (recommended first)**: each keeps an in-transaction check that its caller signed in
  with a passkey, now the policy's, so no defense moves; the other eight gain nothing
  time-dependent.
- **Only the eight (taken)**: the other eight keep no method check of their own, leaving the mount's
  check alone between a key and them, until delivery 3's scopes.

Taken after the complexity pass: with the actor-type and method part of all sixteen asks removed,
every test still passed, since each function's only caller is a web route that has already asked the
policy under the same name, so a second ask of a rule needing no recent sign-in cannot refuse
anything the first did not. And a store function naming its route's rule is a pattern deliveries 2
and 3 should not copy: the eight that ask again do so only for the time, which the first ask cannot
see. The other eight confirm only that the credential is live, with `checkCredential`.
