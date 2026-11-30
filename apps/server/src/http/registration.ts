import type { RegistrationState } from "@wayfarerlabs/agention-api";
import type { Hono } from "hono";
import { verifyRegistrationToken } from "../auth/agent-tokens.ts";
import { findRegistrationByKey, markSeen, type Store, submitRegistration } from "../store/index.ts";
import { registration } from "./general-operations.ts";
import { parseBody } from "./input.ts";
import type { IdentityEnv } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
import { bindingOf } from "./verifiers.ts";

// The registration route, which the general API and the agent API both serve,
// and marking a session seen, which its calls and every signed request do.

// The least time between two logged failures to mark a session seen.
export const seenFailureLogInterval = 60_000;

// seenMarker answers the function that marks the session an approved
// registration acts for as seen. Last seen is advisory, so a failure to stamp
// it is logged and the call goes on. A failure that lasts, such as a full or
// busy database, recurs on every call, so it is logged at most once a minute,
// by the store's clock.
export function seenMarker(
  store: Store,
  log: (message: string) => void,
): (registrationId: number) => void {
  let failureLoggedAt: number | undefined;
  return (registrationId) => {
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
}

// addRegistration adds the registration route, the one route a key the
// operator has not approved may call: the token must be signed by the key it
// registers, and made as the service binds it. It is the first call of every
// conversation, so an approved key's call marks its session seen.
export function addRegistration(
  api: Hono<IdentityEnv>,
  options: {
    store: Store;
    origin: string;
    service: "agent" | "api";
    budgets: RateBudgets;
    seen: (registrationId: number) => void;
  },
): void {
  const { store, origin, service, budgets, seen } = options;
  api.on(registration.method, registration.path, async (c) => {
    const key = await budgets.spendOnFailure("failedAgentAuth", () =>
      verifyRegistrationToken(
        c.req.header("authorization"),
        bindingOf(c, service, origin),
        store.clock(),
      ),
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
      requestOrigin(c, service, origin),
    );
    return c.json(state);
  });
}
