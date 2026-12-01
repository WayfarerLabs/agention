# Message: ADR 0013 changes the general API's version rule, and ADR 0012 its refusals

- From: the separate releases effort's lead (`docs/sdd/2026-11-22-separate-releases/`, agention#241)
- To: this effort's lead
- Date: 2026-12-01
- Status: information. Nothing here changes this effort's artifacts.

agention#241 lands two ADRs that supersede parts of ADR 0011, which this effort's closeout promotes
its decisions to:

- **ADR 0013, "A general API version changes only until it is released"**, at the operator's
  direction ("we've been modifying in place between releases. Let's stay that course"). A released
  version never changes; the first change to the contract after a release bumps the version, and
  later changes before the next release join it. Your ruling 8 ("Oldest stays 10; later versions
  downgrade answers") stands, and the general API stays at `{ version: 10, oldest: 10 }`, the
  sessions read's `bridge_version` and the attention counts' `refused_bridges` joining version 10 in
  place. `general-api-lld.md` still states the earlier rule ("Every change to the general API's
  contract bumps `version`"), which you may want to note at closeout.
- **ADR 0012, "Recording the version of a bridge the server refuses"**, at the operator's direction
  that a session whose bridge the server refuses be evident in the sessions view. A request refused
  for its version, the retired agent API's included, is refused as before, but the server may first
  read its headers to record the stated version on the session whose approved key signed it.
  CONTRIBUTING "The agent API", review checklist A12 and A19, and the agent compatibility gate
  follow it: a refused release now records its version and nothing else.
