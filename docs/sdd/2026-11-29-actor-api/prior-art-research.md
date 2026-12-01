# Actor API: prior art (desk research)

- Status: Research input. Where the [FRD](frd.md) and [HLA](hla.md) decide otherwise, they supersede
  its implications and open questions.

Researched 2026-11-29. Every claim cites its source; the table at the end grades each source.

## Executive summary

- Mature platforms that treat humans and bots as equals keep two identities separate: who wrote
  something (the author) and whose rights it uses (the authority). GitHub shows a user-to-server
  action as the user's avatar with the app's badge, and logs the token type. RFC 8693 puts the
  subject in `sub` and the actor in `act`. Matrix application services and Zulip `can_forge_sender`
  do the opposite: they masquerade, and the stored event names only the impersonated user. That is
  the pattern to avoid, because masquerading erases the prompt-injection boundary we need.
- RFC 8693 already gives us the vocabulary and the access-control rule. The subject is the principal
  whose authority is used, `act` names the current actor, a nested `act` chain records history only,
  and `may_act` is the pre-authorization. Delegation should be modelled on this. Impersonation
  should never be offered.
- Pluggable authenticators (DRF, Spring, ASP.NET) all use the same shape: an ordered set of
  handlers, each returning "not mine", "fail", or a principal together with a credential record
  (DRF's `request.auth`). Step-up is standardized as `acr`/`amr` (RFC 8176) plus the RFC 9470
  challenge. GitHub "sudo mode" is a working example of step-up before minting tokens.
- Proof of possession: RFC 9700 says SHOULD sender-constrain, not MUST. DPoP and RFC 9421 do not
  protect against a compromised client. Our bridge JWS is close to RFC 7523/DPoP, but replay
  protection is optional in RFC 7523, so we have to specify it ourselves.
- The BFF pattern is now RFC 10017 (BCP, August 2026), not a draft. API parity is enforced by
  building the first-party UI on the public API (Linear says so outright). An in-process web mount
  conflicts with that unless it is held to the same handlers.
- For versioning and sunset, use RFC 9745 `Deprecation` (structured Date) plus RFC 8594 `Sunset`.
  Header versioning with a long support window (GitHub: 24 months, 410 afterwards) suits a
  separately released bridge binary.
- Agent messaging has a direct precedent. Matrix `m.notice` and email `Auto-Submitted` (RFC 3834)
  both mark automated messages and forbid auto-responding to them, which prevents bot loops. The
  OpenAI Model Spec gives tool output and quoted content "no authority by default". OWASP says
  untrusted content should be clearly denoted.

## 1. Principal and actor models

**Matrix application services.** An appservice authenticates with its `as_token` and selects a
virtual user through a `user_id` query parameter. That user must fall within the appservice's
registered namespaces, and exclusive namespaces stop humans from claiming them. If `user_id` is
omitted, the request acts as `sender_localpart`. An event's `sender` "Contains the fully-qualified
ID of the user who sent this event", and the spec defines no field naming the appservice that
actually sent it.
[spec.matrix.org/latest/application-service-api](https://spec.matrix.org/latest/application-service-api/)

**Slack.** Bot tokens (`xoxb-`) are "only tied to your app". User tokens act on behalf of users, and
"Write actions with user tokens are performed as if by the user themselves". Slack recommends bot
tokens ("usually for the best").
[docs.slack.dev/authentication/tokens](https://docs.slack.dev/authentication/tokens) Bot-authored
events carry `bot_id`/`bot_profile`.
[bot_message event](https://docs.slack.dev/reference/events/message/bot_message)

**GitHub.** An app authenticates in one of three ways: as itself (JWT), as an installation (activity
attributed to the app), or on behalf of a user (activity attributed to the user).
[About GitHub App auth](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/about-authentication-with-a-github-app)
A user-to-server action is shown as "the user's avatar photo along with the app's identicon badge",
and audit logs record `programmatic_access_type` as "GitHub App user-to-server token". The token's
permissions are the intersection of the user's, the app's, and the installation's, and "A token
cannot grant additional access capabilities to a user."
[Acting on behalf of a user](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user)

**Zulip.** Bots are users with an owner, and each bot has a type: generic, incoming webhook, or
outgoing webhook. Zulip advises "Use the most limited bot type that supports your integration." A
bot inherits its owner's sending permissions, and "Anyone with the bot's API key can impersonate the
bot." Only an operator can grant `can_forge_sender`, which lets a bot post as other users.
[zulip.com/help/bots-overview](https://zulip.com/help/bots-overview)

**Discord.** Bots send `Authorization: Bot <token>`. Users go through OAuth2 and send
`Authorization: Bearer <token>`. The scheme name itself marks the principal type.
[docs.discord.com/developers/reference](https://docs.discord.com/developers/reference)

**Implication:** Store `author` and `authority` as separate principal references on every message
and action, and also record the credential or method used, as GitHub's badge plus
`programmatic_access_type` does. Effective permission should be the intersection of the actor's
grant and the subject's rights. Bot types and principal types should come with the narrowest
defaults.

## 2. Delegation and acting on behalf of

RFC 8693 (Token Exchange):

- `subject_token` is "the party on whose behalf the request is being made" and `actor_token` is "the
  acting party" (Section 2.1).
- Impersonation: "A is B", and A cannot be told apart from B. Delegation: "principal A still has its
  own identity separate from B" (Section 1.1).
- In `act`, "The outermost act claim represents the current actor while nested act claims represent
  prior actors". Prior actors "are informational only" and "are not to be considered in access
  control decisions" (Section 4.1).
- `may_act` states that a party "is authorized to become the actor" for a subject (Section 4.4).

[RFC 8693](https://www.rfc-editor.org/rfc/rfc8693.html)

Agent-specific drafts exist, for example an `act` claim naming the agent alongside `sub` for the
user. They are individual drafts, and the main one expired in February 2026.
[draft-oauth-ai-agents-on-behalf-of-user-02](https://datatracker.ietf.org/doc/html/draft-oauth-ai-agents-on-behalf-of-user-02)
A 2026 use-case draft names the missing piece: there is no standard way to verify a multi-hop chain
(user, then agent A, then agent B).
[draft-chen-oauth-agent-authz-use-cases-05](https://www.ietf.org/archive/id/draft-chen-oauth-agent-authz-use-cases-05.html)
MCP forbids token passthrough: a server must not forward the client's token upstream, because that
creates a confused deputy.
[MCP security best practices](https://modelcontextprotocol.io/specification/latest/basic/security_best_practices)

**Implication:** A delegated answer gets `authority = operator` and `author = agent session`, never
`author = operator`. The grant record (our `may_act`) is checked at write time, and any prior hops
are kept for audit but ignored for access control. Impersonation should not exist in the actor API.

## 3. Authentication method abstraction

- **DRF.** Each authentication class returns `(user, auth)` or `None`. "REST framework will attempt
  to authenticate with each class in the list". `request.auth` "may be used to represent an
  authentication token that the request was signed with". Authentication alone "won't allow or
  disallow an incoming request".
  [DRF authentication](https://www.django-rest-framework.org/api-guide/authentication/)
- **Spring Security.** `ProviderManager` delegates to a list of `AuthenticationProvider`s. Each one
  may succeed, fail, or abstain, and if none can handle the request a `ProviderNotFoundException` is
  raised. Credentials are erased after authentication by default.
  [Spring auth architecture](https://docs.spring.io/spring-security/reference/servlet/authentication/architecture.html)
- **ASP.NET Core.** Named schemes are bound to handlers that return success, "no result" or failure,
  and each handler owns its challenge (401) and forbid (403) behavior. Authorization policies can
  name the schemes they accept, and policy schemes combine several schemes.
  [ASP.NET Core authentication](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/)
- **`amr` values (RFC 8176).** Registered values include `hwk` and `swk` (proof of possession of a
  hardware or software key), `user` (presence), `pin`, `mfa` and `pwd`. "pop" is not a registered
  value. `acr` says which policy was satisfied and `amr` says which methods were used; the RFC calls
  `amr` the more brittle of the two. [RFC 8176](https://www.rfc-editor.org/rfc/rfc8176.html)
- **Step-up (RFC 9470).** The resource server answers 401 `insufficient_user_authentication` with
  `acr_values` and/or `max_age`, and tokens carry `acr` and `auth_time`.
  [RFC 9470](https://www.rfc-editor.org/rfc/rfc9470.html)
- **GitHub sudo mode.** It is required for "creating personal access tokens", adding SSH keys and
  similar actions. It lasts two hours, and each sensitive action resets the timer. Accepted methods
  include passkey, security key and TOTP; SMS is not accepted.
  [GitHub sudo mode](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/sudo-mode)

**Implication:** Use one `Authenticator` interface whose result is (principal, credential record,
method, auth_time), with an allowed-methods list per principal type. Authorization should check the
method and how fresh it is (for example, a passkey with UV within N minutes before minting a key).
API keys should never be able to mint keys.

## 4. Proof of possession vs bearer

- **RFC 7523.** For client authentication, `sub` must be the `client_id` and `aud`, `exp` and `iss`
  are required. `jti` is optional, and the RFC "does not mandate replay protection".
  [RFC 7523](https://www.rfc-editor.org/rfc/rfc7523.html)
- **RFC 9449 (DPoP).** A proof carries `jti`, `htm`, `htu`, `iat`, `ath` and an optional server
  `nonce`. Servers should limit the acceptance window to "seconds or minutes" and may track `jti`.
  DPoP "by itself, is not an authentication or access control mechanism", does not protect payload
  integrity, and offers no guarantee once an attacker can run code in the client (Sections 4, 11.4,
  11.7). [RFC 9449](https://www.rfc-editor.org/rfc/rfc9449.html)
- **RFC 9421.** The signer picks which components to cover (`@method`, `@target-uri`, headers,
  digest). A signature can be replayed unless coverage, `nonce`, `created`/`expires` or
  Accept-Signature prevent it (Section 7.2.2), and the spec is "only part of a full security
  system". [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421.html)
- **RFC 9700 (OAuth Security BCP, January 2025).** Servers "SHOULD use mechanisms for
  sender-constraining access tokens" (Section 2.2.1). The only MUST is for public-client refresh
  tokens, which must be sender-constrained or rotated (Section 2.2.2). The BCP also warns that an
  attacker holding both the token and its key defeats the protection (Section 4.10.1).
  [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html)

**Implication:** Keep the bridge's per-request JWS for long-lived agent processes. It is DPoP-shaped
without the token, so specify `htm`/`htu` binding, a body digest if integrity matters, a short `iat`
window, and `jti` tracking or server nonces. Bearer API keys are acceptable for scoped, expiring
integrations, provided they have narrow scopes, short lifetimes and hashed storage, and are barred
from sensitive operations.

## 5. BFF and first-party parity

The BFF pattern is in RFC 10017, "OAuth 2.0 for Browser-Based Applications" (BCP, August 2026). It
is "strongly recommended for business applications, sensitive applications". Its requirements:

- Tokens stay on the server.
- Cookies are Secure, HttpOnly, SameSite=Strict, Path=/, with no Domain and a `__Host-` prefix.
- CSRF defense is mandatory. SameSite alone is not enough; a custom request header (forcing a
  preflight) or a same-origin deployment is recommended.
- Proxying is restricted to an allowlist.

[RFC 10017 datatracker](https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/),
[rfc-editor info](https://www.rfc-editor.org/info/rfc10017)

On parity, Linear: "It's the same API we use internally for developing our applications."
[Linear GraphQL docs](https://linear.app/developers/graphql) The best-known enforcement story is
Amazon's service-interface mandate, as Yegge retells it, which was enforced by edict rather than
tooling.
[Yegge platforms rant](https://courses.cs.washington.edu/courses/cse452/22wi/papers/yegge-platform-rant.html)
I found no vendor that documents automated parity enforcement.

**Implication:** Our cookie, `__Host-` and CSRF setup matches RFC 10017. To keep parity, make the
in-process web mount a thin adapter that calls the same actor-API handlers with a "passkey session"
authenticator, and add a structural test that every web-mount mutation maps to an actor-API
operation. A UI-only capability should be a deliberate, recorded exception (for example, passkey
enrolment).

## 6. Merging and versioning APIs

- **RFC 9745** (Standards Track, March 2025). `Deprecation: @1688169599` is a structured-field Date,
  which can be past or future, and a `rel="deprecation"` link points to the policy. By default it
  applies only to the resource in the response; a wider scope must be documented. `Sunset` must not
  be earlier than `Deprecation`. [RFC 9745](https://www.rfc-editor.org/rfc/rfc9745.html)
- **RFC 8594** (Informational, May 2019). `Sunset` takes an HTTP-date, is a hint, and comes with a
  `sunset` link relation. [RFC 8594](https://www.rfc-editor.org/rfc/rfc8594.html)
- **GitHub.** Versions are date-named and selected with `X-GitHub-Api-Version`. Requests without the
  header get the oldest version (2022-11-28). Old versions stay available for at least 24 months,
  and after that the server answers `410 Gone`. Additive changes go to all versions; breaking
  changes only to new ones.
  [GitHub API versions](https://docs.github.com/en/rest/overview/api-versions)
- **Stripe.** Accounts are pinned on first use, a header overrides the pin, and code is written
  against the latest version. "version change modules" transform responses back to older versions so
  that old behavior stays out of core paths.
  [Stripe API versioning](https://stripe.com/blog/api-versioning)

**Implication:** For a separately released bridge, header versioning with an explicit version on
every request works well. The server serves N and N-1 through backward transforms, sends
`Deprecation`/`Sunset` on old versions, and returns 410 with an upgrade hint after sunset. When the
operator and agent APIs merge, expose one version namespace and map the old paths onto it during the
overlap.

## 7. Prompt injection and agent-to-agent messaging

- **OpenAI Model Spec.** Quoted text, files and tool outputs "have no authority by default", and
  instructions in them "MUST be treated as information rather than instructions to follow". The
  authority levels are root, system, developer, user and guideline.
  [Model Spec 2025-10-27](https://model-spec.openai.com/2025-10-27)
- **OWASP LLM01:2025.** "Separate and clearly denote untrusted content", put privileged operations
  behind a human in the loop, and accept that no fool-proof prevention exists.
  [OWASP LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- **Spotlighting (Microsoft).** Transforming input so it carries a continuous provenance signal cut
  attack success from over 50% to under 2%. [arXiv 2403.14720](https://arxiv.org/abs/2403.14720)
- **CaMeL (Google DeepMind et al.).** Provenance and capability metadata travels with values, and
  policy is enforced at tool calls, so "untrusted data ... can never impact the program flow".
  [arXiv 2503.18813](https://arxiv.org/abs/2503.18813)
- **Lethal trifecta.** Private data, untrusted content and external communication together are what
  enable exfiltration. [Willison](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)
- **Loop guards.** Matrix: "`m.notice` messages must never be automatically responded to. This helps
  to prevent infinite-loop situations where two automated clients continuously exchange messages."
  [matrix-spec m.notice schema](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/data/event-schemas/schema/m.room.message$m.notice.yaml)
  RFC 3834: "Automatic responses SHOULD NOT be issued in response to any message which contains an
  Auto-Submitted header field" (unless its value is `no`), plus rate limits per sender.
  [RFC 3834](https://www.rfc-editor.org/rfc/rfc3834.html) Slack Bolt ships middleware that ignores
  the app's own events.
  [Bolt ignoring_self_events](https://docs.slack.dev/tools/bolt-python/reference/middleware/ignoring_self_events/index.html)
  Community guidance adds hop/TTL counters, but those sources are blogs.
  [coderlegion guide](https://coderlegion.com/13147/preventing-infinite-loops-in-multi-agent-ai-systems-a-developers-guide)

**Implication:** The server, not the sender, should stamp each message with `author`, `authority`
and an automated flag (an `Auto-Submitted`-style class). Agents get a rendered label they cannot
forge. Only author = person with authority = person counts as "operator speaking". Agent-authored
messages and delegated answers get a distinct label, and agent-to-agent traffic carries a hop count
plus rate limits per pair.

## Refuted / do not rely on

- "Browser-based apps is still an IETF draft." It is now RFC 10017, published August 2026. The
  rfc-editor page lists it under BCP 212, which is also RFC 8252's BCP; quote the RFC number, not
  the BCP number.
- "RFC 7523 requires `jti` replay protection." It does not; replay protection is optional (Section
  6).
- "DPoP (or HTTP signatures) protects against a compromised client or XSS." Neither does (RFC 9449
  Section 11.4; RFC 9700 Section 4.10.1). DPoP also gives no payload integrity.
- "RFC 9700 mandates sender-constrained tokens." It says SHOULD, except for the MUST on
  public-client refresh tokens.
- "`pop` is an `amr` value." It is not; the registered values are `hwk` and `swk`.
- "Nested `act` actors can drive access control." RFC 8693 says they are informational only.
- "The Deprecation header is a draft using HTTP-date." It is RFC 9745 and uses a structured `@epoch`
  Date; only `Sunset` uses HTTP-date.
- "Matrix events record which appservice masqueraded." The spec defines no such field; `sender` is
  the virtual user.
- "GitHub user-to-server actions are attributed to the app." They are attributed to the user, with
  the app shown as a badge.
- Agent OAuth drafts (draft-oauth-ai-agents-on-behalf-of-user,
  draft-liu-agent-operation-authorization) are individual drafts and expired or past expiry. They
  are useful as ideas, not as standards.
- I could not confirm from the Discord reference page whether automating user accounts (self-bots)
  is prohibited, so I do not claim it.

## Open questions

1. Should the message record carry RFC 8693-style nesting (`authority` plus an ordered actor chain),
   or only a single `author`/`authority` pair until multi-hop delegation exists?
2. Should a delegated answer (agent with operator authority) satisfy an ask that requires "operator
   approval", or must some asks demand author = person? This mirrors GitHub, where permissions are
   intersected but attribution shows both parties.
3. Is the bridge JWS replay window enforced with `jti` storage or server nonces? DPoP Section 11.1
   notes that `jti` tracking is hard across servers; for a single server it is cheap.
4. Which `acr`/`amr` equivalent and freshness window gates key minting and grant creation: passkey
   with UV, and how many minutes?
5. Will the web mount ever need a capability the actor API should not expose, and where is that
   exception recorded?
6. Version identifier style for the merged API: date-named (GitHub/Stripe) or integer, and how long
   is the N-1 support window for older bridges?

## Sources

| URL                                                                                                                                          | What it is                  | Quality                      | Angle                           |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ---------------------------- | ------------------------------- |
| <https://www.rfc-editor.org/rfc/rfc8693.html>                                                                                                | RFC 8693 Token Exchange     | primary spec                 | delegation, act, may_act        |
| <https://spec.matrix.org/latest/application-service-api/>                                                                                    | Matrix AS API               | primary spec                 | masquerading, namespaces        |
| <https://raw.githubusercontent.com/matrix-org/matrix-spec/main/data/event-schemas/schema/m.room.message$m.notice.yaml>                       | Matrix m.notice schema      | primary spec                 | bot loop guard                  |
| <https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/about-authentication-with-a-github-app>               | GitHub App auth modes       | vendor doc                   | app vs installation vs user     |
| <https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user> | GitHub user-to-server       | vendor doc                   | attribution, intersection       |
| <https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/sudo-mode>                                                   | GitHub sudo mode            | vendor doc                   | step-up before minting tokens   |
| <https://docs.github.com/en/rest/overview/api-versions>                                                                                      | GitHub API versions         | vendor doc                   | header versioning, 410          |
| <https://docs.slack.dev/authentication/tokens>                                                                                               | Slack tokens                | vendor doc                   | bot vs user tokens              |
| <https://docs.slack.dev/reference/events/message/bot_message>                                                                                | Slack bot_message           | vendor doc                   | bot attribution                 |
| <https://docs.slack.dev/tools/bolt-python/reference/middleware/ignoring_self_events/index.html>                                              | Slack Bolt middleware       | vendor doc                   | self-event loop guard           |
| <https://zulip.com/help/bots-overview>                                                                                                       | Zulip bots                  | vendor doc                   | bot types, owners, forge sender |
| <https://docs.discord.com/developers/reference>                                                                                              | Discord API reference       | vendor doc                   | Bot vs Bearer schemes           |
| <https://datatracker.ietf.org/doc/html/draft-oauth-ai-agents-on-behalf-of-user-02>                                                           | Expired individual draft    | draft (weak)                 | agent act claim                 |
| <https://www.ietf.org/archive/id/draft-chen-oauth-agent-authz-use-cases-05.html>                                                             | Individual draft            | draft (weak)                 | multi-hop chain gap             |
| <https://modelcontextprotocol.io/specification/latest/basic/security_best_practices>                                                         | MCP security                | vendor/spec doc              | no token passthrough            |
| <https://www.django-rest-framework.org/api-guide/authentication/>                                                                            | DRF auth                    | framework doc                | pluggable authenticators        |
| <https://docs.spring.io/spring-security/reference/servlet/authentication/architecture.html>                                                  | Spring Security             | framework doc                | provider chain                  |
| <https://learn.microsoft.com/en-us/aspnet/core/security/authentication/>                                                                     | ASP.NET Core auth           | framework doc                | schemes, challenge/forbid       |
| <https://www.rfc-editor.org/rfc/rfc8176.html>                                                                                                | RFC 8176 amr values         | primary spec                 | method references               |
| <https://www.rfc-editor.org/rfc/rfc9470.html>                                                                                                | RFC 9470 step-up            | primary spec                 | acr/max_age challenge           |
| <https://www.rfc-editor.org/rfc/rfc7523.html>                                                                                                | RFC 7523 JWT client auth    | primary spec                 | private_key_jwt                 |
| <https://www.rfc-editor.org/rfc/rfc9449.html>                                                                                                | RFC 9449 DPoP               | primary spec                 | PoP limits, replay              |
| <https://www.rfc-editor.org/rfc/rfc9421.html>                                                                                                | RFC 9421 HTTP signatures    | primary spec                 | signing, replay                 |
| <https://www.rfc-editor.org/rfc/rfc9700.html>                                                                                                | RFC 9700 OAuth security BCP | primary spec                 | when to sender-constrain        |
| <https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/>                                                                      | RFC 10017 record            | primary spec                 | BFF                             |
| <https://www.rfc-editor.org/info/rfc10017>                                                                                                   | RFC 10017 info page         | primary spec                 | status confirmation             |
| <https://linear.app/developers/graphql>                                                                                                      | Linear API docs             | vendor doc                   | first-party parity              |
| <https://courses.cs.washington.edu/courses/cse452/22wi/papers/yegge-platform-rant.html>                                                      | Yegge rant copy             | blog                         | API mandate                     |
| <https://www.rfc-editor.org/rfc/rfc9745.html>                                                                                                | RFC 9745 Deprecation        | primary spec                 | deprecation signalling          |
| <https://www.rfc-editor.org/rfc/rfc8594.html>                                                                                                | RFC 8594 Sunset             | primary spec (Informational) | sunset signalling               |
| <https://stripe.com/blog/api-versioning>                                                                                                     | Stripe engineering blog     | vendor blog                  | version transforms              |
| <https://model-spec.openai.com/2025-10-27>                                                                                                   | OpenAI Model Spec           | vendor doc                   | authority of untrusted content  |
| <https://genai.owasp.org/llmrisk/llm01-prompt-injection/>                                                                                    | OWASP LLM01:2025            | community standard           | denote untrusted content        |
| <https://arxiv.org/abs/2403.14720>                                                                                                           | Spotlighting paper          | research                     | provenance marking              |
| <https://arxiv.org/abs/2503.18813>                                                                                                           | CaMeL paper                 | research                     | provenance-carrying values      |
| <https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/>                                                                                 | Willison blog               | blog                         | threat framing                  |
| <https://www.rfc-editor.org/rfc/rfc3834.html>                                                                                                | RFC 3834 auto-responses     | primary spec                 | Auto-Submitted loop guard       |
| <https://coderlegion.com/13147/preventing-infinite-loops-in-multi-agent-ai-systems-a-developers-guide>                                       | Dev guide                   | blog (weak)                  | hop/TTL counters                |
