import { type OperatorApiVersions, operatorApiVersions } from "@wayfarerlabs/agention-api";
import { Hono } from "hono";
import type { FailureRecorder } from "../audit/record.ts";
import { unauthenticated } from "../errors.ts";
import type { Store } from "../store/index.ts";
import { operatorOperations } from "./operator-operations.ts";
import { addOperations, type Declaration, type IdentityEnv } from "./operations.ts";
import type { RateBudgets } from "./rates.ts";
import { apiKeyVerifier } from "./verifiers.ts";

// The version of the operator API this mount serves, and where. A version
// changes only additively, with new operations, new optional request fields
// and new response fields; a change that would break a client is a new
// version beside the old, or in place of it, by a maintainer's decision.
// Until 1.0, a change in what a field or value means may land in place,
// marked breaking.
export const operatorApiVersion = 2;
export const operatorApiPrefix = `/api/operator/v${operatorApiVersion}`;

// The API's service, as the audit log names it.
const service = `operator/v${operatorApiVersion}` as const;

// The versions this server serves, which GET /api/operator answers.
export const servedVersions: OperatorApiVersions = { versions: [operatorApiVersion] };

// The route that answers them, at /api/operator, beside the versions' mounts.
export const versionsDeclaration = {
  name: "listVersions",
  method: "GET",
  path: "",
  summary: "List the versions of the operator API this server serves",
  response: operatorApiVersions,
} as const satisfies Declaration;

export interface OperatorApiOptions {
  store: Store;
  // The server's origin, which a key's refusal names as the service it was
  // presented to.
  origin: string;
  budgets: RateBudgets;
  recordFailure: FailureRecorder;
  // Aborts when the server shuts down.
  shutdown: AbortSignal;
  // Where a failure the call carries on past is written.
  log: (message: string) => void;
}

// operatorApi is the operator API, as of operatorApiVersion, mounted at
// operatorApiPrefix: the operations an API key may call, each within the
// key's scopes, with the same handlers the web mount runs. A key is the only
// credential it takes, as Authorization: Bearer; any request with a cookie is
// refused, so a browser's sign-in never works here, and no CSRF token or
// Origin is needed, since a browser never sends a bearer key on its own.
export function operatorApi(options: OperatorApiOptions): Hono<IdentityEnv> {
  const { store, origin: serverOrigin, budgets, shutdown, log, recordFailure } = options;
  const api = new Hono<IdentityEnv>();
  api.use(async (c, next) => {
    if (c.req.header("cookie") !== undefined) {
      throw unauthenticated("the operator API does not accept cookies; send an API key instead");
    }
    await next();
  });
  addOperations(api, operatorOperations, {
    store,
    group: "operator",
    shutdown,
    log,
    recordFailure,
    authenticate: apiKeyVerifier({
      store,
      origin: serverOrigin,
      service,
      budgets,
      recordFailure,
    }),
  });
  return api;
}
