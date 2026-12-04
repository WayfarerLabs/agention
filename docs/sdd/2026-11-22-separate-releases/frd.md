# Separate releases: Functional Requirements

- Status: Accepted by the operator, 2026-11-22 (ruling 2); C3 and R4 amended by ruling 3, C5 by
  ruling 4, U2, U3 and the definition of done by rulings 5 to 8
- Date: 2026-11-22
- Repository: `WayfarerLabs/agention`, which holds this SDD; paths below are relative to its root
- Ownership: the operator owns these requirements. The effort lead owns the HLA, plan and LLDs and
  records operator rulings here verbatim.
- Origin: the operator's direction of 2026-11-22 (ruling 1). Agention as released in 0.6.0 is the
  baseline.

## Why this exists

Agention ships three things: the server (with the web UI it serves), the agent bridge, and the
Claude Code and Codex plugins that run the bridge. Today one version covers all three, so every
release gives the plugins a new version and pins a new bridge, even when only the server changed.
Each operator is then asked to update the plugin, and to restart their agent sessions to pick it up,
or to work out for themselves whether they can skip it.

As the bridge settles, most changes will land in the server alone. Releasing the server separately
from the bridge and plugins means a plugin update always carries a change, and the operator should
never have to work out whether they need one: Agention tells them.

## Who this is for

- **The operator**, the one human, who runs the server and installs the plugin on each agent host,
  and who should be able to keep both current without reading release notes to decide.
- **Agents**, which run whatever bridge their plugin pins and relay what the operator must fix.
- **Maintainers**, who release Agention and need the release process to stay as hands-off as it is
  today: merge a release pull request, and CI publishes.

## Functional requirements

### Release lines

**R1. Two release lines.** Agention releases on two lines, each with its own version: the server
line, which is the `@wayfarerlabs/agention` package and the web UI it serves, and the agent line,
which is the `@wayfarerlabs/agention-mcp` bridge and the Claude Code and Codex plugins. The bridge
and the plugins share one version, and each plugin release runs the bridge of the same version.

**R2. A line releases only when what it ships changes.** A change that affects only the server
releases only the server line; one that affects only the bridge or the plugins (their tools, the
usage skill, the plugin definition) releases only the agent line; one that changes what both ship,
such as the agent API contract, releases both, in the order C2 sets. A change to what neither ships
(docs, scripts, CI) releases neither, even when it rides with a change that releases one. What only
the server ships includes the parts of the API contract only the server and web UI use, so a change
to them releases only the server line (ruling 2).

**R3. Releasing stays one approval.** As today, merging a release pull request is a release's one
human approval, after which CI publishes what released and nothing else. Each release is tagged and
described as its line's, with a changelog per line.

**R4. Continuity from the last combined release.** The last release covering all three, 0.6.0 or a
later one cut before the switch, is where both lines start (ruling 3). The first release on each
line follows it in version order, and nothing an operator installed at it or earlier stops working
because of the split. Releases go on as usual until the switch.

### Knowing when to update

**U1. One rule for the operator.** The operator upgrades the server whenever they choose, and
updates the plugin when Agention tells them to. The operator guide says so, and says how to do each.

**U2. The sessions view says when a bridge is behind.** A session's bridge is behind when the
general API version it speaks is older than the newest the server serves, so the server offers
something the bridge cannot use (ruling 6). The sessions view marks such a session while it is live,
having not reported that it stopped and holding an approved, unrevoked registration, and says what
to do: update the Agention plugin, or the bridge where it runs on its own, on that agent's host to
its newest release and restart the session. A session whose bridge is current shows nothing, and so
does a stopped or revoked one, which is marked again once it resumes if still behind (ruling 5). The
general API's read of the sessions view carries the same information. This covers every bridge from
the first on the general API.

The sessions view also marks a live session whose bridge's calls the server refuses because it does
not serve the version the bridge speaks, older than the oldest it serves or newer than its own,
distinctly from a bridge that is behind, since such a session cannot work at all, with a visual
indication that makes it evident (ruling 7). This covers bridges from before the general API too,
whose agent API calls the server refuses.

**U3. The agent hears it at registration.** When a session registers, or checks its registration,
with a bridge that is behind in the sense of U2, the answer tells the agent so, in words it can
relay to the operator, without failing the call or holding up the work. This reaches agents whose
bridge is released from this effort on: every earlier bridge writes its register answer itself and
relays nothing new.

**U4. Behind means a newer plugin exists.** The agent line's release that speaks a new agent API
version follows the server's that serves it closely enough that the operator is not told to update
to a plugin that has not been released.

### An older server

**C1. Old plugins keep working.** A server keeps serving every agent API version from its oldest, as
today, so an operator who upgrades the server and leaves a plugin as it was keeps a working session.

**C2. Release order.** No bridge is released before a server that serves its agent API version is
released, so updating the plugin when Agention says so never strands a session against the
operator's current server, as long as that server is the newest release.

**C3. A newer bridge against an older server fails clearly.** When a bridge meets a server that does
not serve its agent API version, every tool call fails before anything it sent could be dropped
silently, with a message the agent can relay that names the problem and the operator's fix in terms
that hold when the two lines have different versions: upgrade the Agention server to its newest
release, which by C2 serves every released bridge, and restart the session. Servers before 0.3.0
state no agent API version and act on a call before the bridge can refuse their answer, so against
them an approved session's call is carried out, without the fields those servers do not know, and
reported as failed; that is a known limit of those three releases, which the operator guide states
(ruling 3).

**C4. A failed registration leaves nothing the operator must act on.** A server from 0.3.0 on
refuses a newer bridge before recording anything, so no pending registration appears whose code the
agent never relays. A server before 0.3.0, which states no agent API version, may record one; it
expires unapproved within the hour, and the operator guide says so.

**C5. Tested against real releases.** C3 and C4 are proved against the newest released server of
each agent API version older than the bridge's (a server that states none counting as one version),
installed from npm as an operator would install it, as the agent compatibility gate today proves
every released bridge against the server at HEAD (ruling 4).

### Engineering

**E1. Collateral.** ADR 0001's "one version covers the server, the bridge and the plugins" is
superseded by a new ADR. The architecture document, CONTRIBUTING (releasing, checking a release, the
agent API), the operator guide (installing, upgrading, the sessions view), README and the
development contract describe the two lines.

**E2. Gates follow the lines.** The repository's checks, release workflow and agent compatibility
gate work with each line's tags, and a release refuses a tag that does not match its line's version.

## Out of scope

- Making the bridge a thin proxy that takes its tools from the server, and push (agention#16). This
  effort leaves room for it, and it would make agent-line releases rarer still.
- A bridge that falls back to an older server's agent API version instead of failing (ruling 1).
- A third, separate version for the plugins.
- Updating plugins for the operator, or changing how each agent host installs and updates plugins.
- Telling the operator that the server itself has a newer release.
- Marking a plugin behind because a newer bridge release fixed something, when the server offers
  nothing it cannot use (ruling 2).

## Operator rulings, 2026-11-22 onward

1. (2026-11-22) After the effort lead proposed separate release lines, the operator agreed that
   making the bridge a thin proxy (agention#16) would not remove the need: "Users would still see a
   release whenever the server bumps. If that bumps the bridge ane plugins, they'd still have to
   figure out if they need to upgrade. The thin proxy makes it far more likely that they don't but
   the friction and congnitive overhead remain, right?" Asked how to split releases, they chose "Two
   lines": the server on one version, the bridge and plugin sharing another. Asked how users learn
   that the plugin needs updating, they chose "Sessions view and register": the server flags
   sessions whose bridge is behind, and tells the agent once at register. Asked whether to handle a
   newer bridge against an older server now, they chose "Release-order rule only", leaving graceful
   fallback to agention#16, and added: "And ofc the bridge should fail with useful error messages if
   hitting an older server. This effort should ensure that is fully up to snuff and tested." Asked
   when and how, they answered: "After 0.6.0 with a proper design doc, but use the sdd process."
   Taken: R1 and R2, U1 to U3, C2 and C3 to C5, the out-of-scope fallback, and this SDD.

2. (2026-11-22) Asked whether to accept the revised requirements, the operator chose "Accept". Asked
   whether the sessions view should also flag a plugin when a newer bridge release fixed something,
   they chose "No (recommended)": flag only when the server offers something the plugin cannot use.
   Asked whether to split the modules only the server uses out of `packages/api` so server-only
   changes stop releasing plugins, they chose "Split it (recommended)": a one-time refactor, after
   which R2 holds and the build enforces it. Taken: this FRD as accepted, R2's note on the server's
   part of the contract, and the out-of-scope bridge-only fixes.

3. (2026-11-22) Asked whether, against servers 0.1.0 to 0.2.1, to accept and document that an
   approved session's call is carried out before the bridge can refuse, or have the bridge check the
   server's version at start, the operator chose "Accept and document (recommended)". Asked whether
   to hold all release pull requests until the release split merges, so 0.6.0 stays the last
   combined release, they answered: "Do we really need to lock this down? I assume whenever we
   switch over, both release groups just get the current shared version as a starting point, right?
   Is this a bigger deal than it seems?" It is not: the lines can start from whichever combined
   release is last at the switch. Taken: C3's known limit for servers before 0.3.0, and R4 starting
   both lines from the last combined release, with releases going on as usual until the switch.

4. (2026-11-23) Asked whether to amend C5 to test the newest released server of each older agent API
   version, instead of every older server, the operator chose "Newest per version (recommended)".
   Taken: C5 as amended.

5. (2026-11-24) Sessions and their history are kept forever, so the next agent API bump would mark
   every session ever recorded at the old version, stopped and revoked ones included, with a fix
   ("restart the session") that does not apply. Asked "Mark only live sessions (not stopped,
   credential still active) as plugin-behind?", the operator chose "Only live sessions
   (recommended)": "Stopped or revoked sessions show no notice; a resumed session is marked again if
   still behind." Taken: U2 as amended, marking only live sessions.

6. (2026-11-30) After the actor API effort replaced the agent API with the general API, the operator
   wrote: "I'm still not ready for the release split. As it stands, every release has both FE and
   API changes so it's not really worth anything yet. But I do really want PR 80. Can you unstack
   that from the release split and get it ready to merge with the new actor/general api? And note
   that it's not really the "plugin" version that we're measuring. Technically you don't need plugin
   as you can just run the mcp bridge directly. It's really comparing bridge to server version. More
   specifically, it's comparing the api version spoken by the bridge to the max api version
   supported by the server, right? Or is that a different check?" It is that check. Taken: U2, U3
   and the definition of done in terms of the bridge and the general API version it speaks against
   the newest the server serves; delivery 2 lands on its own from `main`, and the release split
   (deliveries 1, 3 and 4) waits for the operator.

7. (2026-11-30) On the rebuilt signal, the operator added: "And ideally this api check should
   register if a bridge tries to connect with an unsupported version. In other words, it's not just
   "connected with an older version". That said, it's probably worth differentiating the two as the
   impact is drastically different. And then this should be evident in the session tab with an
   appropriate visual indication." Taken: U2's mark for a session whose bridge speaks a version the
   server does not serve, distinct from one that is behind.

8. (2026-12-01) Asked "Accept the FRD amendment for delivery 2: U2 reworded to a bridge on an older
   general API version, and the live run done against a dev server at version 11?", the operator
   chose "Accept (Recommended)". Asked "bridge_behind bumps the general API to 11. Should oldest
   move to 11 too, since no release ever spoke 10?", they chose "Change 10 in place" and wrote:
   "Yeah, we've been modifying in place between releases. Let's stay that course." Asked "Build the
   four-way bridge status, with refused calls authenticated and recorded (including retired agent
   API bridges), in this same PR?", they chose "Yes, as proposed (Recommended)": amber for behind;
   red plus a Sessions tab badge count for too old or too new; refused calls recorded, including
   those to the retired agent API. Taken: U2, U3 and the definition of done as amended; the signal's
   fields added to the general API's unreleased version 10 in place, a released version never
   changing; and the four-way status with refused calls recorded, which ADR 0012 records.

9. (2026-12-03) Asked, in Agention thread 415, "After the audit release, sessions on 0.9.0 plugins
   show "behind" until updated, though nothing they use changed. Accept and document it, or change
   the rule first?", the operator chose "Accept and document (Recommended)" and wrote: "Honestly, I
   think there's going to be other stuff in API v11 that will legitimately make them behind. We
   should document it but leave room for other features to make it true." Taken: behind stays judged
   against the newest version the server serves; the operator guide says the version moves with any
   change to the general API, so a session can show behind when nothing its agent uses changed.

## Definition of done

- Every requirement above is implemented, tested at its boundary, and documented in permanent docs.
- After the switch, at least one release ships on a line alone, and its tag, changelog and npm
  packages are that line's alone.
- Live on Claude Code: a session whose bridge speaks an older general API version than the server is
  marked in the sessions view, and a session on a bridge released by this effort is told at register
  when it is behind (ruling 6).
- The repository passes its documented checks in CI.
