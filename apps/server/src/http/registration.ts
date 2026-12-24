import type { RegistrationState } from "@wayfarerlabs/agention-api";
import type { Hono } from "hono";
import { verifyRegistrationToken } from "../auth/agent-tokens.ts";
import { findRegistrationByKey, markSeen, type Store, submitRegistration } from "../store/index.ts";
import { registration } from "./general-operations.ts";
import { parseBody, refuseQuery } from "./input.ts";
import type { GeneralApiEnv } from "./general-api-version.ts";
import type { IdentityEnv } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
import { bindingOf } from "./verifiers.ts";

// The registration route, which the general API serves, and marking a
// session seen, which its calls and every signed request do.

// The least time between two logged failures to record what a session's call
// stated, its being seen or the API version it speaks.
export const recordFailureLogInterval = 60_000;

// failureLogger answers a function that logs a failure to record what a
// session's call stated, as what says. Such a record is advisory, so the call
// goes on. A failure that lasts, such as a full or busy database, recurs on
// every call, so it is logged at most once a minute, by the store's clock.
export function failureLogger(
  store: Store,
  log: (message: string) => void,
  what: string,
): (error: unknown) => void {
  let loggedAt: number | undefined;
  return (error) => {
    const now = store.clock();
    if (loggedAt === undefined || now - loggedAt >= recordFailureLogInterval) {
      loggedAt = now;
      log(`cannot ${what}: ${(error as Error).stack ?? String(error)}`);
    }
  };
}

// seenMarker answers the function that marks the session an approved
// registration acts for as seen, speaking the general API version its call
// states, logging a failure as failureLogger does.
export function seenMarker(
  store: Store,
  log: (message: string) => void,
): (registrationId: number, generalApiVersion: number) => void {
  const failed = failureLogger(store, log, "mark a session seen");
  return (registrationId, generalApiVersion) => {
    try {
      markSeen(store, registrationId, generalApiVersion);
    } catch (error) {
      failed(error);
    }
  };
}

// addRegistration adds the registration route, the one route a key the
// operator has not approved may call: the token must be signed by the key it
// registers, and made for that request. It is the first call of every
// conversation, so an approved key's call marks its session seen, speaking
// the general API version it states: after a bridge is updated, its register
// call is what records the newer version.
export function addRegistration(
  api: Hono<IdentityEnv & GeneralApiEnv>,
  options: {
    store: Store;
    origin: string;
    budgets: RateBudgets;
    seen: (registrationId: number, generalApiVersion: number) => void;
  },
): void {
  const { store, origin, budgets, seen } = options;
  api.on(registration.method, registration.path, async (c) => {
    const key = await budgets.spendOnFailure("failedAgentAuth", () =>
      verifyRegistrationToken(c.req.header("authorization"), bindingOf(c, origin), store.clock()),
    );
    const known = findRegistrationByKey(store.db, key);
    if (known === undefined) {
      budgets.spend("submit");
    } else {
      budgets.spendForKey(key);
      seen(known.id, c.get("generalApiVersion"));
    }
    refuseQuery(c);
    const input = await parseBody(c, registration.body);
    const state: RegistrationState = submitRegistration(
      store,
      key,
      input,
      requestOrigin(c, "api", origin),
    );
    return c.json(state);
  });
}
