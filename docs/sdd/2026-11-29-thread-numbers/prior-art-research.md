# Thread numbers: Prior art

<!-- cspell:ignore cutover cheatsheets cheatsheetseries cran edgewall foss GITLABR gitlabr IDOR PHAB pipermail rdrr redirector remarkup Trac XFER Zulip zulip -->

- Date: 2026-11-29
- Requirements: [FRD](frd.md)
- Sources fetched on 2026-11-29. Grades in the table at the end: A official docs or spec, B
  official-adjacent or primary record, C community or inference.

## Summary

- **Two keys are the norm; surfacing the global one is the choice here.** Most systems keep a global
  internal id and a human number per container (GitHub per repository, GitLab's `iid`, Jira's
  project keys). Agention has the same two keys today and shows the per-container one. Systems whose
  human number is global (Launchpad bugs, Discourse topics, Zulip messages) are the ones whose links
  survive an item moving. Informs N1 and N2.
- **`#123.4` is a proven shape.** Discourse's `/t/slug/123/4`, Trac's `ticket:123#comment:4` and
  Bugzilla's `#c4` all name a message by its item's number and its position in the item, which holds
  only while message numbers never shift and messages never move between items. Both already hold in
  Agention. Informs N3 and N6 (ruling 1).
- **Old identifiers live on as permanent secondary keys.** Jira's `moved_issue_key` table, Discourse
  importers' permalinks and LLVM's `llvm.org/PR<n>` redirector each keep the old number resolving,
  forever, through one mapping written by the one code path that creates or moves items. Informs N8
  and E1: the per-session number stays as such a key.
- **Every lookup checks who asks, and absent and forbidden look the same.** OWASP treats unguessable
  ids only as defense in depth; the check on every lookup is what matters, with one public answer
  for both cases. Informs N10, which also records that a global counter shows agents how many
  threads were created elsewhere.
- **Pinned clients keep the meaning they know.** GitLab changed what an issue id in its paths means
  only at a new major API version; GitHub let old and new ids coexist behind an opt-in. Agention's
  agent API versions do this per request. Informs N4: a new meaning gets a new name. With two users,
  ruling 4 chose a hard cutover over keeping old clients' meanings (N12, E1).
- **Text references keep their old text.** Linear leaves inline references to moved issues as
  written; resolution, not rewriting history, keeps them working. Informs the out-of-scope choice
  not to link `#` numbers in text.

## 1. How comparable systems number conversations

**GitHub.** One number sequence per repository, shared by issues and pull requests: "Because pull
requests are issues, issue and pull request numbers do not overlap in a repository. For example, if
you open your first issue in a repository, the number will be 1. If you then open a pull request,
the number will be 2." [GH-EVT]. Bare `#26` resolves in the current repository; `owner/repo#26`
crosses repositories [GH-AUTO]. A separate global database `id` also exists, and the REST docs warn
that a PR fetched through Issues endpoints carries "an issue id" [GH-ISS]. So GitHub runs two keys:
a global internal id and a human number scoped to a container. Suggests: a short `#123` only works
unqualified inside one namespace; Agention's namespace is the whole server, so `#123` needs no
qualifier, which is the point of the change.

**GitLab.** Explicitly two keys: "`id`: ID that is unique across all projects" and "`iid`:
Additional, internal ID (displayed in the web UI) that's unique in the scope of a single project";
the API fetches by `iid` within the project (`GET /projects/42/issues/5`, not `/46`) [GL-API].
References use a type sigil: `#123` issues, `!123` merge requests, `%123` milestones, with
`namespace/project#123` across projects [GL-MD]. Suggests: GitLab is the closest analogue to
Agention today (per-session number = iid, plus a hidden global id); Agention is choosing to surface
the global one instead.

**Jira.** Human key is `PROJECT-number`, scoped to a project, with an immutable numeric issue id
underneath. Moving an issue changes the key; Jira records the old key in a `moved_issue_key` table
and "accesses to the previous Issue key or URL are automatically redirected to the current key or
URL", including after multiple moves [JIRA-KB]. Suggests: per-container keys force a redirect table
the moment items move; a global number avoids that class of problem.

**Linear.** Team-prefixed identifiers (`ENG-123`). Per Linear's docs (seen via search snippet; the
page itself would not fetch), moving an issue to another team creates a new identifier, old URLs
redirect, search still finds the old id, but inline `#ENG-123` references "won't update visually"
[LIN]. Suggests: rendered references in old message bodies keep their old text; the resolver, not a
rewrite of history, is what keeps them working.

**Zulip.** Message ids are server-wide integers; a channel is addressed by id with an optional name
hint (`42-channel-name`, the hint is discarded on parse) [ZU-URL]. The `near` operator is "designed
to be used for permanent links to messages", a permanent message link carries only channel, topic,
and near terms, and such links "should continue to work when the message is moved" because the
message id is authoritative and the channel/topic terms are recomputed [ZU-NAR] [ZU-HELP]. Suggests:
put the stable number in the URL and treat any slug or name in it as a non-authoritative hint.

**Discourse.** Topic ids are site-wide; the canonical permalink is
`/t/{slug}/{topic_id}/{post_number}`, where only the numbers matter and the server redirects to the
right slug [DISC-URL]. `post_id` is unique across the forum; `post_number` is the position within
the topic, and `(topic_id, post_number)` is an alias for the post id "used to keep urls looking just
right" [DISC-PN]. Suggests: this is exactly the `#123.4` shape, proven at scale; keep a global
message id internally and treat `thread.seq` as the human alias.

**Slack.** A message's `ts` uniquely identifies it "within a channel"; permalinks combine channel id
and `p<ts>`, with `thread_ts` added for replies [SLACK]. Suggests: a container-scoped message key is
workable for machines but is not something a human can say aloud; Agention's short `#123.4` is
friendlier.

**Trac, Bugzilla, Launchpad, Phabricator.** Trac tickets are numbered per environment (`#1`,
`ticket:1`), and comments are numbered per ticket: `comment:3:ticket:123` or `ticket:123#comment:3`
[TRAC]. Bugzilla: global bug ids, per-bug comment numbers starting at 0 for the description, linked
as `show_bug.cgi?id=N#cM` (observed convention, no official doc found) [BZ]. Launchpad bug numbers
are unique site-wide, so `bugs.launchpad.net/bugs/N` survives a bug moving between projects [LP].
Phabricator uses type-prefixed global monograms (`T123`, `D123`) and links a comment as `T123#412`,
where 412 is a comment id, not a per-task sequence [PHAB]. Suggests: "global item number plus
per-item comment number" (Trac, Bugzilla) is a decades-old, well-understood pattern; a global number
is what makes Launchpad links move-proof.

## 2. Referencing a message within a thread

| System      | Form                                      | Message key scope                                            |
| ----------- | ----------------------------------------- | ------------------------------------------------------------ |
| Discourse   | `/t/slug/123/4`                           | per-topic position, aliasing a global post id                |
| Trac        | `ticket:123#comment:4`                    | per-ticket sequence                                          |
| Bugzilla    | `show_bug.cgi?id=123#c4`                  | per-bug sequence, 0 is the description                       |
| GitHub      | `.../issues/123#issuecomment-<id>`        | global comment id (format observed, not documented [GH-CMT]) |
| Phabricator | `T123#412`                                | global comment id                                            |
| Zulip       | `#narrow/channel/.../topic/.../near/<id>` | global message id                                            |
| Email       | `Message-ID: <...>`                       | globally unique, "MUST" per RFC 5322 [RFC5322]               |

Tradeoffs of compound `thread.seq`:

- For: short, speakable, self-locating (the reader knows the thread without a lookup), and stable as
  long as messages are append-only and never renumbered.
- Against: it depends on the sequence being immutable. Deletion must leave a gap rather than shift
  later numbers, and moving or splitting a message into another thread breaks it (Zulip avoids this
  by keying on the global message id alone [ZU-NAR]).
- Against: `#123.4` can read as a decimal or version number; Trac and Discourse use a separator that
  cannot be misread (`#comment:`, `/`). Worth checking `.` against any parser that sees `#123.` at
  the end of a sentence.
- Mitigation used by Discourse: keep a global message id as the real key and resolve `thread.seq` to
  it, so both forms work [DISC-PN].

Suggests: adopt `#123.4` as the display alias and never renumber. Agention already identifies a
message by its thread and its sequence, which never change, so `#123.4` needs no new message key;
Discourse's global post id is comparative evidence, not a model to copy.

## 3. Migrations and keeping old identifiers working

Evidence graded by how directly the source documents the mechanism.

- **Jira project moves (solid, A).** Old key kept as a secondary key in `moved_issue_key`; old key
  and URL redirect; history accumulates across repeated moves. Failure mode: third-party apps moving
  issues through the Java API sometimes skip the table, silently breaking redirects [JIRA-KB].
  Lesson: the alias write must be in the same code path as every move, not optional.
- **GitHub issue transfer (solid, A).** "The original URL redirects to the new issue's URL"
  [GH-XFER]. The page does not say whether the number changes (the destination repository's own
  sequence presumably assigns a new one; unverified).
- **Linear team moves (moderate, B).** New identifier, old URL redirects, old id searchable, inline
  references keep old text [LIN].
- **Discourse imports (solid, A/B).** Official guide: permalinks map old paths to topics, posts,
  categories, or users with `301 Moved Permanently`; "many official importers create permalinks
  automatically"; normalizations rewrite paths before lookup but do not redirect alone; exact match
  only, no wildcards [DISC-PERM]. Lesson: a mapping table keyed on the old address, not a pattern
  rewrite, is the durable mechanism.
- **LLVM Bugzilla to GitHub, 2021 (moderate, B).** Bugzilla made read-only; `llvm.org/PR<n>`
  redirects keyed on the old Bugzilla number ("<https://llvm.org/PR1000> will redirect to the
  migrated bugzilla id 1000"), while newer numbers are GitHub-native; migrated issues get a
  `bugzilla` label [LLVM]. An earlier status mail described an intermediate archive repository that
  preserved numbers [LLVM-STAT]. Lesson: a stable redirector whose number space is the old one,
  living beside the new one.
- **GitLab id to iid in API v4 (moderate, B).** Project-scoped routes switched from global `id` to
  `iid` as a breaking change reserved for the next API major version ("Since this is a breaking
  change, this should go into API v4") [GL-9530]. Client libraries kept v3-only helpers to translate
  iid to id [GITLABR]. Exact merge date not confirmed.
- **GitLab importing GitHub (weak, C).** A 2016 commit reportedly sets the GitHub number as the
  GitLab iid "to keep references"; seen only as a search snippet.
- **CPython bpo to GitHub (weak, C).** PEP 588 proposed "moved to" and origin cross-link fields, but
  is an outdated draft; the final mechanism is in psf/gh-migration and was not verified.
- **GitLab issue move (moderate, A for behavior).** Moving closes the original and creates a copy in
  the target project; a `moved_to` attribute exists, but no documented URL redirect was found
  [GL-MOVE].

Suggests: keep `(session, per-session number)` as a permanent secondary key mapped to the global
thread id, resolve old URLs through that table with a permanent redirect, and route every thread
creation through the one code path that writes both numbers.

## 4. Privacy and enumeration of global sequential ids

- A global counter reveals volume: anyone who sees two numbers learns how many threads were opened
  between them, across all agents. The German tank estimator (max observed times `(1 + 1/k) - 1`) is
  the classic illustration (C, general knowledge). For a single-operator inbox the only viewer is
  the operator, so the leak is mostly between agents: an agent seeing `#900` learns about activity
  it did not create.
- OWASP IDOR cheat sheet: "implement access control checks for each object that users try to
  access"; random identifiers are only "a defense-in-depth measure", and "even with complex
  identifiers, access control checks are essential"; it recommends that missing and forbidden
  objects "map both cases to the same public response", for example 404 [OWASP-IDOR].
- OWASP API Top 10 2023, API1 BOLA: apply authorization "in every function that uses an input from
  the client to access a record"; "prefer the use of random and unpredictable values as GUIDs for
  records' IDs" [OWASP-API1].
- GitHub uses 404 instead of 403 "to avoid confirming the existence of private repositories"
  [GH-404].

Suggests: scope every agent-facing lookup by `#123` to the calling agent's own threads and return
the same not-found for absent and not-yours; accept the counter as visible to the operator by
design, and consider whether agents need to see global numbers at all.

## 5. Changing an identifier's meaning for pinned clients

- **GitLab v3 to v4:** the `:issue_id` path segment changed meaning from global id to project iid
  only at an API major version; v3 kept the old meaning until removed [GL-9530] [GITLABR].
- **GitHub global node ids:** legacy and next-format ids coexist; default output depends on the
  object's creation date; clients opt in with `X-Github-Next-Global-ID: 1`, legacy-id queries return
  a deprecation warning carrying `next_global_id`; clients should "treat these IDs as opaque
  strings" and update stored references [GH-NODE].
- **Stripe:** requests are pinned to an account default or a `Stripe-Version` header, and responses
  render in that version [STRIPE]. Stripe classes changing the length or format of opaque ids as
  backward compatible (seen via search snippet of the same page, B), which works only because Stripe
  ids were always opaque strings, never ordinal numbers.

Suggests: do not reinterpret an existing field. Keep the per-session `number` field meaning exactly
what it means today for older protocol versions, add the global number as a new field, and switch
what newer bridges display rather than what old ones receive.

## Sources

| Key        | Source                                                                                                                    | Supports                                                          | Grade |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----- |
| GH-EVT     | docs.github.com/en/enterprise-server@3.0/developers/webhooks-and-events/events/issue-event-types                          | Issues and PRs share one number sequence                          | A     |
| GH-AUTO    | docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/autolinked-references-and-urls          | `#26`, `owner/repo#26` references                                 | A     |
| GH-ISS     | docs.github.com/en/rest/issues/issues                                                                                     | Every PR is an issue; issue id vs PR id                           | A     |
| GH-XFER    | docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository | Old URL redirects after transfer                                  | A     |
| GH-404     | docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api                                                   | 404 instead of 403 for private repos                              | A     |
| GH-NODE    | docs.github.com/en/graphql/guides/migrating-graphql-global-node-ids                                                       | Coexisting id formats, opt-in header                              | A     |
| GH-CMT     | docs.github.com/en/rest/issues/comments                                                                                   | Comment ids exist; `#issuecomment-` anchor not documented         | B     |
| GL-API     | docs.gitlab.com/api/rest/                                                                                                 | `id` vs `iid` definitions and example                             | A     |
| GL-MD      | docs.gitlab.com/user/markdown/                                                                                            | `#`, `!`, `%` reference sigils                                    | A     |
| GL-MOVE    | docs.gitlab.com/user/project/issues/managing_issues                                                                       | Move closes original and copies                                   | A     |
| GL-9530    | gitlab.com/gitlab-org/gitlab-foss/-/merge_requests/9530                                                                   | v4 routes switch to iid as breaking change                        | B     |
| GITLABR    | rdrr.io/cran/gitlabr/man/gl_to_issue_id.html                                                                              | Client helper for v3 iid-to-id translation                        | C     |
| JIRA-KB    | support.atlassian.com/jira/kb/moved-issues-no-longer-redirect-from-previous-issue-key-or-url-in-jira/                     | `moved_issue_key` redirect table and its failure mode             | A     |
| LIN        | linear.app/docs/move-to-new-team (via search snippet; direct fetch 404)                                                   | New id on team move, redirects, inline refs unchanged             | B     |
| ZU-NAR     | zulip.com/api/construct-narrow                                                                                            | `near`/`with` permanent links survive moves                       | A     |
| ZU-URL     | zulip.com/api/zulip-urls                                                                                                  | Id-plus-name-hint channel operands                                | A     |
| ZU-HELP    | zulip.com/help/link-to-a-message-or-conversation                                                                          | Message links survive topic moves                                 | A     |
| DISC-URL   | meta.discourse.org/t/removing-title-from-url-breaks-links/121455 and related threads                                      | `/t/slug/id/post_number`, slug is cosmetic                        | C     |
| DISC-PN    | meta.discourse.org/t/why-post-number/52634, /t/from-post-number-to-post-id/193247                                         | post_id global, post_number alias                                 | C     |
| DISC-PERM  | meta.discourse.org/t/redirect-old-forum-urls-to-new-discourse-urls-using-permalinks/20930                                 | Import permalinks, 301, normalizations                            | B     |
| SLACK      | docs.slack.dev/reference/methods/chat.getPermalink                                                                        | `ts` unique within channel; permalink format                      | A     |
| TRAC       | trac.edgewall.org/wiki/TracLinks                                                                                          | Ticket and per-ticket comment links                               | A     |
| BZ         | bugzilla.mozilla.org bug threads (e.g. id=697371#c8)                                                                      | `#cN` per-bug comment numbering                                   | C     |
| LP         | ubuntu.com/docs/launchpad comment syntax; launchpad.net/bugs/237153                                                       | Site-wide bug numbers, project-free URLs                          | B     |
| PHAB       | secure.phabricator.com/book/phabricator/article/remarkup/                                                                 | Monograms and `T123#412` comment links                            | A     |
| LLVM       | lists.llvm.org/pipermail/cfe-dev/2021-December/069580.html                                                                | `llvm.org/PR<n>` redirect keyed on old numbers                    | B     |
| LLVM-STAT  | lists.llvm.org/pipermail/cfe-dev/2021-November/069443.html                                                                | Interim archive repo preserving numbers                           | B     |
| RFC5322    | rfc-editor.org/rfc/rfc5322#section-3.6.4                                                                                  | Message-ID globally unique; References threading                  | A     |
| OWASP-IDOR | cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html                       | Per-object checks; random ids are defense in depth; same response | A     |
| OWASP-API1 | api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization                                            | Authorization on every id-taking function                         | A     |
| STRIPE     | docs.stripe.com/upgrades                                                                                                  | Version pinning; opaque id format changes compatible              | A     |

## Refuted or do not rely on

- "GitHub docs state issues and PRs share numbers" on the current REST page: they do not; the
  statement is on the Enterprise Server 3.0 issue-event-types page [GH-EVT].
- "GitHub's docs say the transferred issue keeps its number": the transfer page says only that the
  URL redirects [GH-XFER].
- "OWASP says return 404, not 403": it says map missing and forbidden to the same public response
  and gives 404 as an example; it does not mandate a status code [OWASP-IDOR].
- "GitHub returns 404 for any resource you cannot access": the troubleshooting page ties it to
  private repositories and unauthenticated or under-scoped requests [GH-404].
- "GitLab introduced iid in 2012": not confirmed; the earliest dated record found is a 2014
  changelog commit.
- "Zulip documents literal `/near/` URLs": the docs define the operators and say they may appear in
  web app URLs but give no literal example [ZU-NAR].
- "GitLab redirects a moved issue's old URL": not documented; the original is closed with a
  `moved_to` link [GL-MOVE].
- "Phabricator `T123#412` is a per-task comment number": 412 is a global comment id [PHAB].
- "LLVM preserved Bugzilla numbers as GitHub issue numbers": not established; the interim status
  mail says an archive repo preserved them, and the final announcement documents only a redirector
  keyed on old numbers [LLVM] [LLVM-STAT].

## Open questions the research did not settle

- How much a released bridge's agent will keep citing per-session numbers in practice, which depends
  on how soon plugins update (ruling 2).
