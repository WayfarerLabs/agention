import { statusByErrorCode } from "@wayfarerlabs/agention-api";
import type { Context } from "hono";
import { ApiError } from "../errors.ts";

// The agent API's place, which the general API replaced. Every Agention
// bridge released before the bridge moved to the general API calls it, so a
// request there, of any method and to any path under it, is told to update
// the plugin, before anything reads, authenticates or records it, and spends
// no rate budget. The app answers it before the body checks, so even an
// upload over the body bound gets the fix.

// The header in which those bridges state the agent API version they speak,
// and read the server's. Each from 0.3.0 takes an answer stating no version,
// or one below its own, for an older server's, and would tell the agent to
// upgrade the server; so the refusal states 10, the version the line
// continued to as the general API's, above every one of theirs, and each
// relays the server's words. The value is a contract with bridges already
// released, so it stays 10 as the general API's version moves on.
export const agentApiHeader = "Agention-Agent-API";
export const retiredAgentApiVersion = "10";

// isAgentApiPath says whether a path is the agent API's place: /api/agent
// itself or a path under it.
export function isAgentApiPath(path: string): boolean {
  return /^\/api\/agent(?:\/|$)/.test(path);
}

// agentApiRetired refuses a request to the agent API.
export function agentApiRetired(c: Context): Response {
  const refusal = new ApiError(
    "unsupported_version",
    "This session's Agention plugin is older than this Agention server, which no longer serves " +
      "the agent API its bridge speaks. Only the operator can fix that, so tell them at your " +
      "terminal to update the Agention plugin to its newest release and restart this session, " +
      "resuming it to keep this conversation.",
  );
  c.header(agentApiHeader, retiredAgentApiVersion);
  return c.json(refusal.toBody(), statusByErrorCode[refusal.code]);
}
