import type { RegistrationState } from "@wayfarerlabs/agention-api";
import { Hono, type MiddlewareHandler } from "hono";
import type { FailureRecorder } from "../audit/record.ts";
import { verifyRegistrationToken } from "../auth/agent-tokens.ts";
import { unauthenticated } from "../errors.ts";
import { findRegistrationByKey, markSeen, type Store, submitRegistration } from "../store/index.ts";
import { agentOperations, registration } from "./agent-operations.ts";
import { requireServedAgentApiVersion } from "./agent-api-version.ts";
import { parseBody } from "./input.ts";
import { addOperations, type IdentityEnv } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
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
}

// The least time between two logged failures to mark a session seen.
export const seenFailureLogInterval = 60_000;

// agentApi is the agent bridge's API, mounted at /api/agent. A request
// stating an agent API version the server does not serve is refused first.
// Every request carries a token signed by its session's key; cookies are
// refused, so a browser's sign-in never works here.
export function agentApi(options: AgentApiOptions): Hono<IdentityEnv> {
  const { store, origin, budgets, log } = options;
  const api = new Hono<IdentityEnv>();

  // seen marks the session an approved registration acts for as seen. Last
  // seen is advisory, so a failure to stamp it is logged and the call goes on.
  // A failure that lasts, such as a full or busy database, recurs on every
  // call, so it is logged at most once a minute, by the store's clock.
  let failureLoggedAt: number | undefined;
  const seen = (registrationId: number): void => {
    try {
      markSeen(store, registrationId);
    } catch (error) {
      const now = store.clock();
      if (failureLoggedAt === undefined || now - failureLoggedAt >= seenFailureLogInterval) {
        failureLoggedAt = now;
        log(`cannot mark a session seen: ${(error as Error).stack ?? String(error)}`);
      }
    }
  };

  api.use(requireServedAgentApiVersion);
  api.use(async (c, next) => {
    if (c.req.header("cookie") !== undefined) {
      throw unauthenticated("the agent API does not accept cookies");
    }
    await next();
  });

  // Registration is the one route a key the operator has not approved may
  // call: the token must be signed by the key it registers. It is the first
  // call of every conversation, so an approved key's call marks its session
  // seen.
  api.on(registration.method, registration.path, async (c) => {
    const key = await budgets.spendOnFailure("failedAgentAuth", () =>
      verifyRegistrationToken(c.req.header("authorization"), { audience: origin }, store.clock()),
    );
    const known = findRegistrationByKey(store.db, key);
    if (known === undefined) {
      budgets.spend("submit");
    } else {
      budgets.spendForKey(key);
      seen(known.id);
    }
    const input = await parseBody(c, registration.body);
    const state: RegistrationState = submitRegistration(
      store,
      key,
      input,
      requestOrigin(c, "agent", origin),
    );
    return c.json(state);
  });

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
    group: "agent",
    shutdown: options.shutdown,
    log,
    recordFailure: options.recordFailure,
    authenticate: (c) => c.var.identity,
  });
  return api;
}
