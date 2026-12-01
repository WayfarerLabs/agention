import type { RegistrationState } from "@wayfarerlabs/agention-api";
import type { Hono } from "hono";
import { verifyRegistrationToken } from "../auth/agent-tokens.ts";
import {
  findRegistrationByKey,
  markBackground,
  markCheckedIn,
  type Store,
  submitRegistration,
} from "../store/index.ts";
import { registration } from "./general-operations.ts";
import { parseBody } from "./input.ts";
import type { IdentityEnv } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
import { bindingOf } from "./verifiers.ts";

// The registration route, which the general API serves, and marking a
// session's presence, which its calls and every signed request do.

// The least time between two logged failures to mark a session's presence.
export const presenceFailureLogInterval = 60_000;

// Marks the presence of the session an approved registration acts for:
// connected, for its bridge's background requests, and otherwise its agent
// checked in.
export type PresenceMarker = (registrationId: number, background: boolean) => void;

// presenceMarker answers the function that marks a session's presence.
// Presence is advisory, so a failure to stamp it is logged and the call goes
// on. A failure that lasts, such as a full or busy database, recurs on every
// call, so it is logged at most once a minute, by the store's clock.
export function presenceMarker(store: Store, log: (message: string) => void): PresenceMarker {
  let failureLoggedAt: number | undefined;
  return (registrationId, background) => {
    try {
      if (background) {
        markBackground(store, registrationId);
      } else {
        markCheckedIn(store, registrationId);
      }
    } catch (error) {
      const now = store.clock();
      if (failureLoggedAt === undefined || now - failureLoggedAt >= presenceFailureLogInterval) {
        failureLoggedAt = now;
        log(`cannot mark a session's presence: ${(error as Error).stack ?? String(error)}`);
      }
    }
  };
}

// addRegistration adds the registration route, the one route a key the
// operator has not approved may call: the token must be signed by the key it
// registers, and made for that request. It is the first call of every
// conversation, so an approved key's call marks its agent checked in, unless
// it is its bridge's background read of the registration's state, which
// marks its session connected instead.
export function addRegistration(
  api: Hono<IdentityEnv>,
  options: {
    store: Store;
    origin: string;
    budgets: RateBudgets;
    markPresence: PresenceMarker;
  },
): void {
  const { store, origin, budgets, markPresence } = options;
  api.on(registration.method, registration.path, async (c) => {
    const key = await budgets.spendOnFailure("failedAgentAuth", () =>
      verifyRegistrationToken(c.req.header("authorization"), bindingOf(c, origin), store.clock()),
    );
    const known = findRegistrationByKey(store.db, key);
    if (known === undefined) {
      budgets.spend("submit");
    } else {
      budgets.spendForKey(key);
    }
    const input = await parseBody(c, registration.body);
    if (known !== undefined) {
      markPresence(known.id, input.background === true);
    }
    const state: RegistrationState = submitRegistration(
      store,
      key,
      input,
      requestOrigin(c, "api", origin),
    );
    return c.json(state);
  });
}
