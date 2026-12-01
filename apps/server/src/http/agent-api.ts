import { Hono, type MiddlewareHandler } from "hono";
import type { FailureRecorder } from "../audit/record.ts";
import { unauthenticated } from "../errors.ts";
import type { Store } from "../store/index.ts";
import { agentOperations } from "./agent-operations.ts";
import { requireServedAgentApiVersion } from "./agent-api-version.ts";
import { addOperations, type IdentityEnv, type Services } from "./operations.ts";
import type { RateBudgets } from "./rates.ts";
import { addRegistration, seenMarker } from "./registration.ts";
import { signedRequestVerifier } from "./verifiers.ts";

export interface AgentApiOptions {
  store: Store;
  origin: string;
  budgets: RateBudgets;
  recordFailure: FailureRecorder;
  // Aborts when the server shuts down, ending the long polls.
  shutdown: AbortSignal;
  // Where a failure the call carries on past is written.
  log: (message: string) => void;
  // The server's configuration, which some operations read.
  services: Services;
}

// agentApi is the agent bridge's API, mounted at /api/agent, at version 9
// until the bridge moves to the general API. A request stating an agent API
// version the server does not serve is refused first. Every request carries a
// token signed by its session's key; cookies are refused, so a browser's
// sign-in never works here.
export function agentApi(options: AgentApiOptions): Hono<IdentityEnv> {
  const { store, origin, budgets, log } = options;
  const api = new Hono<IdentityEnv>();
  const seen = seenMarker(store, log);

  api.use(requireServedAgentApiVersion);
  api.use(async (c, next) => {
    if (c.req.header("cookie") !== undefined) {
      throw unauthenticated("the agent API does not accept cookies");
    }
    await next();
  });

  addRegistration(api, { store, origin, service: "agent", budgets, seen });

  // Every call on a session or a thread authenticates first, even one no
  // operation answers.
  const verify = signedRequestVerifier({ store, origin, service: "agent", budgets, seen });
  const authenticate: MiddlewareHandler<IdentityEnv> = async (c, next) => {
    c.set("identity", await verify(c));
    await next();
  };
  api.use("/s/*", authenticate);
  api.use("/t/*", authenticate);
  addOperations(api, agentOperations, {
    store,
    services: options.services,
    group: "agent",
    shutdown: options.shutdown,
    log,
    recordFailure: options.recordFailure,
    authenticate: (c) => c.var.identity,
  });
  return api;
}
