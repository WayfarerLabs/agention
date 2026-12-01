import { statusByErrorCode } from "@wayfarerlabs/agention-api";
import type { Context } from "hono";
import { ApiError } from "../errors.ts";
import type { RefusedVersions } from "./refused-versions.ts";

// The agent API's place, which the general API replaced. Every Agention
// bridge released before the bridge moved to the general API calls it, so a
// request there, of any method and to any path under it, is told to update
// the plugin, before anything reads its body, and spends no shared budget. The
// app answers it before the body checks, so even an upload over the body
// bound gets the fix. Before it answers, a token those bridges made, signed
// by an approved registration's key, has the agent API version it states
// recorded on its session (refused), so the sessions view marks its bridge
// too old; nothing else is recorded, and the answer is the same whatever the
// request carries.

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

// agentApiRetired answers the handler that refuses a request to the agent
// API, having recorded the version it states through refused.
export function agentApiRetired(refused: RefusedVersions): (c: Context) => Promise<Response> {
  return async (c) => {
    await refused.retired(c, c.req.header(agentApiHeader));
    const refusal = new ApiError(
      "unsupported_version",
      "This session's Agention plugin is older than this Agention server, which no longer " +
        "serves the agent API its bridge speaks. Only the operator can fix that, so tell them at " +
        "your terminal to update the Agention plugin to its newest release and restart this " +
        "session, resuming it to keep this conversation.",
    );
    c.header(agentApiHeader, retiredAgentApiVersion);
    return c.json(refusal.toBody(), statusByErrorCode[refusal.code]);
  };
}
