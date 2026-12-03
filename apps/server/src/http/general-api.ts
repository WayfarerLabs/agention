import { Hono } from "hono";
import type { FailureRecorder } from "../audit/record.ts";
import type { Store } from "../store/index.ts";
import type { GeneralApiEnv } from "./general-api-version.ts";
import { generalOperations } from "./general-operations.ts";
import { addOperations, type IdentityEnv, type Services } from "./operations.ts";
import type { RateBudgets } from "./rates.ts";
import { addRegistration, seenMarker } from "./registration.ts";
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
// added here would reach the paths of every other mount under /api; the
// version a request states reaches the routes from there.
export function generalApi(options: GeneralApiOptions): Hono<IdentityEnv & GeneralApiEnv> {
  const { store, origin, budgets, recordFailure, shutdown, log } = options;
  const api = new Hono<IdentityEnv & GeneralApiEnv>();
  const seen = seenMarker(store, log);
  addRegistration(api, { store, origin, budgets, seen });
  addOperations(api, generalOperations, {
    store,
    services: options.services,
    shutdown,
    log,
    recordFailure,
    version: (c) => c.get("generalApiVersion"),
    authenticate: bearerVerifier({
      apiKey: apiKeyVerifier({ store, origin, budgets, recordFailure }),
      signedRequest: signedRequestVerifier({ store, origin, budgets, seen }),
      budgets,
    }),
  });
  return api;
}
