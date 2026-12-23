# 13. A general API version changes only until it is released

Date: 2026-12-01

## Status

Accepted. Supersedes, in [ADR 0011](0011-actors-and-the-general-api.md) "One line of versions, one
rule", that every change to the contract bumps the version: a change to a version no release has
joins that version in place, and the first change after a release bumps it. The rest of that clause
stands. Its "A released version never changes" is amended in part by
[ADR 0018](0018-insufficient-scope-for-a-call-the-credential-cannot-make.md): by the operator's
ruling, a call outside the caller's scopes, or one the authorization policy refuses, is answered
`insufficient_scope`, 403, in every version served, 10 and 11 included, rather than `not_found`; and
by [ADR 0028](0028-refuse-unknown-general-api-inputs.md): by the operator's ruling, every version
served refuses unknown query parameters, unknown JSON request body fields at any depth, and
non-empty bodies on operations that take none as `invalid_input`, 400.

## Context

ADR 0011 bumps the general API's version on every change to its contract, so that a client written
against a version keeps working against any later server. The guarantee is about clients that exist:
the operator's programs and agents' bridges run whatever they were written against, and agents run
whatever bridge their plugin pins. A version no release has yet has no such client, so bumping it
for each change between releases only spends version numbers and, with `oldest` held, makes the
server leave fields out of answers to versions nothing ever spoke. The general API's own first
version, 10, already took changes in place before its first release. The operator directed staying
that course: "we've been modifying in place between releases."

## Decision

- **A released version never changes.** Once a release serves a version, its contract is fixed: the
  first change to the contract after that release, a new operation, a new field, or a change in what
  a field or value means, bumps the version by one (amended in part by
  [ADR 0018](0018-insufficient-scope-for-a-call-the-credential-cannot-make.md), answering a call the
  credential cannot make `insufficient_scope`, and by
  [ADR 0028](0028-refuse-unknown-general-api-inputs.md), refusing unknown inputs as `invalid_input`,
  in every version served, released ones included).
- **An unreleased version changes in place.** Later changes before the next release join the version
  that first change made, or, while no release has the general API, its first version.
- **The rest stands.** The server serves every version from `oldest`, which only a maintainer's
  decision moves, and leaves out of an older version's answers the fields added after it. ADR 0005's
  change of meaning in place does not apply to a released version.

## Consequences

- Each release moves the general API's version at most once, so a version names one release's
  contract, and a client written against it works against that release and every later one.
- A build from between releases may speak a version whose contract later changes before release.
  Such a build is unreleased, and only its own developer runs it.
- Review checks a contract change against the last release, not the last commit: a change to a
  version a release already serves without a bump is a finding.

## Alternatives considered

- **Bump on every change, as ADR 0011 did.** It protects clients that do not exist, and multiplies
  versions, and the answers the server must downgrade, between two releases.
- **Version by release number.** The bridge and the server would then compare releases rather than
  contracts, which ADR 0011's one line of versions exists to avoid.
