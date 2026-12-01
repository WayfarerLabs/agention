import { Hono } from "hono";
import type { FailureRecorder } from "../audit/record.ts";
import type { Store } from "../store/index.ts";
import { generalOperations } from "./general-operations.ts";
import { addOperations, type IdentityEnv, type Services } from "./operations.ts";
import type { RateBudgets } from "./rates.ts";
import { addRegistration, presenceMarker } from "./registration.ts";
import { apiKeyVerifier, bearerVerifier, signedRequestVerifier } from "./verifiers.ts";

export interface GeneralApiOptions {
  store: Store;
  // The server's origin, which a signed request's audience and URL name.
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

// generalApi is the general API, mounted at /api: the operation list, which
// every client but the web UI calls, each operation within the scopes its
// credential holds and as the authorization policy allows its caller. A
// request carries an API key or a token its session's key signed for that
// request, as Authorization: Bearer, and the bearer's form chooses which
// verifies it. The version and the cookie refusal are checked before this
// mount's routes, on its paths alone (requireGeneralApi), since a check
// added here would reach the paths of every other mount under /api.
export function generalApi(options: GeneralApiOptions): Hono<IdentityEnv> {
  const { store, origin, budgets, recordFailure, shutdown, log } = options;
  const api = new Hono<IdentityEnv>();
  const markPresence = presenceMarker(store, log);
  addRegistration(api, { store, origin, budgets, markPresence });
  const verify = bearerVerifier({
    apiKey: apiKeyVerifier({ store, origin, budgets, recordFailure }),
    signedRequest: signedRequestVerifier({ store, origin, budgets }),
    budgets,
  });
  addOperations(api, generalOperations, {
    store,
    services: options.services,
    shutdown,
    log,
    recordFailure,
    // A session's signed request marks its presence, connected for an
    // operation its bridge makes in the background and otherwise its agent
    // checked in, before the call's own work, so a call refused later counts
    // too.
    authenticate: async (c, operation) => {
      const identity = await verify(c);
      if (identity.credential.kind === "registration") {
        markPresence(identity.credential.registrationId, operation.background === true);
      }
      return identity;
    },
  });
  return api;
}
