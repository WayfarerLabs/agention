import { agentApi, agentApiHeader, agentApiVersion } from "@wayfarerlabs/agention-api";
import type { MiddlewareHandler } from "hono";
import { ApiError } from "../errors.ts";
import { parse } from "./input.ts";

// The agent API's version, as the agent mount speaks it: every answer states
// the version this server speaks, and a request stating one it does not serve
// is refused before anything else reads it. Every version it serves answers
// alike, since oldest is version (agentApi); when a version adds a field while
// an older one is still served, an answer to the older one leaves the field
// out (CONTRIBUTING.md "The agent API").

// The versions this server serves, in words: "version 9", or "versions 9 to
// 10".
export const servedAgentApiVersions: string =
  agentApi.oldest === agentApi.version
    ? `version ${agentApi.version}`
    : `versions ${agentApi.oldest} to ${agentApi.version}`;

// stateAgentApiVersion states this server's version on every answer on the
// agent mount, its refusals included, once the answer is made.
export const stateAgentApiVersion: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set(agentApiHeader, String(agentApi.version));
};

// requireServedAgentApiVersion refuses a request stating a version above this
// server's or below the oldest it serves, a missing header meaning 1, before
// authentication or any other work. The refusal is worded for the agent, as
// the bridge's own problems are, so a bridge that relays it as it is tells the
// agent what the operator updates. Anyone who reaches the server can read it,
// so it names the versions the server serves, never its release.
export const requireServedAgentApiVersion: MiddlewareHandler = async (c, next) => {
  const version = parse(agentApiVersion, c.req.header(agentApiHeader), agentApiHeader);
  const served =
    `This session's Agention bridge speaks version ${version} of the agent API, and the ` +
    `Agention server serves ${servedAgentApiVersions}`;
  if (version > agentApi.version) {
    throw unsupported(
      served,
      "upgrade the Agention server to the plugin's release or later, or to pin the Agention " +
        "plugin to a release that matches the server, and restart this session, resuming it to " +
        "keep this conversation",
    );
  }
  if (version < agentApi.oldest) {
    throw unsupported(
      served,
      "update the Agention plugin to the server's release or later, and restart this session, " +
        "resuming it to keep this conversation",
    );
  }
  await next();
};

// unsupported is the refusal of a version: problem is a sentence without its
// period, and fix what the operator does.
function unsupported(problem: string, fix: string): ApiError {
  return new ApiError(
    "unsupported_version",
    `${problem}. Only the operator can fix that, so tell them at your terminal to ${fix}. ` +
      "Carry on meanwhile, and try again at natural points.",
  );
}
