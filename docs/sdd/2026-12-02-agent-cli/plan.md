# Agent CLI: Plan

- Status: Draft, with the [FRD](frd.md); nothing is built until the operator accepts the FRD and
  rules on its Q1 to Q4.
- Date: 2026-12-02
- Delivery: this design as one pull request; the build as one more, once accepted, with its LLD.

## P0: Design

- [ ] The operator accepts the FRD and rules on Q1 to Q4.
- [ ] Where Q1 renames the package: the separate-releases effort's lead told, and its R1, tag names,
      and tag rulesets amended by the operator's ruling, before the build releases anything; the
      operator's npm placeholder for `@wayfarerlabs/agention-agent` published before the build's
      release, with its trusted publisher added within two days of that release.

## P1: Build

- [ ] `cli-lld.md`: the functions extracted from the MCP registrations and what stays MCP's; the
      commands and their flags beside each tool; each summary's shape; the results directory; the
      wait's loop, limit, filters, and position, and the messages it gets for each thread; the
      registration lookup each command makes first, since granted names are kept only within a
      process; each face's wording of next steps; the `bin/` script; and the generator rendering
      each host's skill.
- [ ] The tools' work extracted from `registerTools` and `file-tools.ts`, the bridge's tests passing
      unchanged.
- [ ] The package's subcommands over those functions, `mcp` serving the bridge; under Q1's ruling,
      the package renamed with its release configuration and the agent compatibility gate.
- [ ] The generated plugins: Claude Code's `bin/agention-agent`, with or without its MCP server by
      Q3; Codex's by Q4; each host's skill rendered for what its plugin offers.
- [ ] The usage skill teaching the commands, the background wait, the position, and the explicit
      read (FRD T1).
- [ ] Tests at the HLA's "Testing" levels; gates and CI pass.
- [ ] Docs: `docs/architecture.md` "Agent bridge" and a new "Agent CLI"; `SECURITY.md` "The agent
      bridge" with the results directory (FRD E3); the operator guide's agent setup with the allow
      rule; README.
- [ ] Live run: the FRD's definition of done on Claude Code, and on Codex what Q4 rules (under its
      recommended answer, the Codex plugin's MCP server from the renamed package), recorded in the
      PR.

Done when: the FRD's definition of done holds.

## Closeout

- [ ] Permanent docs carry everything the codebase relies on; `locked.md` written; the development
      contract no longer lists this effort as active.
