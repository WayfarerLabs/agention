import { apiKeySecret } from "@wayfarerlabs/agention-api";
import type { Context, Env } from "hono";
import { getCookie } from "hono/cookie";
import type { FailureRecorder } from "../audit/record.ts";
import { authenticateAgent, type TokenBinding } from "../auth/agent-tokens.ts";
import { authenticateApiKey } from "../auth/api-keys.ts";
import { resumeBrowserSession } from "../auth/browser-sessions.ts";
import { sameSecret } from "../auth/secrets.ts";
import { unauthenticated } from "../errors.ts";
import type { Identity } from "../identity.ts";
import type { Store } from "../store/index.ts";
import type { GeneralApiEnv } from "./general-api-version.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";

// A verifier authenticates a request by one method and answers its identity,
// or throws. Each knows its own method alone, and spends that method's
// budgets; what a mount checks of every request, those with no identity
// included, stays the mount's.
export type Verifier = (c: Context) => Identity | Promise<Identity>;

// isMutation says whether a request may change something, which the web
// mount holds to its origin and the browser session's CSRF token.
export const isMutation = (c: Context): boolean =>
  !["GET", "HEAD", "OPTIONS"].includes(c.req.method);

// passkeyVerifier authenticates the browser session a passkey sign-in opened,
// held in the cookie named cookie: the session must be live, and a change
// must also carry its CSRF token.
export function passkeyVerifier(options: {
  store: Store;
  origin: string;
  cookie: string;
}): Verifier {
  const { store, origin, cookie } = options;
  return (c) => {
    const session = resumeBrowserSession(
      store,
      getCookie(c, cookie),
      requestOrigin(c, "web", origin),
    );
    if (session === undefined) {
      throw unauthenticated("sign in first");
    }
    if (isMutation(c) && !sameSecret(c.req.header("x-csrf-token") ?? "", session.csrfToken)) {
      throw unauthenticated("the CSRF token is missing or does not match the session");
    }
    return session.identity;
  };
}

// apiKeyVerifier authenticates an API key sent as a bearer token on the
// general API. A failed authentication spends the shared failed-key budget;
// a live key spends only its own. A key the server found but refused, as
// revoked or expired, is recorded once it has spent its token; any other
// failure names no key, and is not.
export function apiKeyVerifier(options: {
  store: Store;
  origin: string;
  budgets: RateBudgets;
  recordFailure: FailureRecorder;
}): Verifier {
  const { store, origin: serverOrigin, budgets, recordFailure } = options;
  return async (c) => {
    const origin = requestOrigin(c, "api", serverOrigin);
    const { identity, keyId } = await budgets.spendOnFailure(
      "failedKeyAuth",
      async () => authenticateApiKey(store, c.req.header("authorization"), origin),
      (error) => {
        const { refusal } = error;
        if (refusal?.code === "key_revoked" || refusal?.code === "key_expired") {
          recordFailure(
            { kind: "refused_key", keyId: refusal.key, origin },
            { action: "authenticateApiKey", code: refusal.code },
          );
        }
      },
    );
    budgets.spendForApiKey(keyId);
    return identity;
  };
}

// generalApiAudience is the audience a signed request on the general API is
// made for: the general API at the server's origin.
export const generalApiAudience = (origin: string): string => `${origin}/api/`;

// bindingOf says what a signed request must be made for: the general API's
// audience and the request it arrived on: its method as sent, HEAD included,
// and its URL at the server's origin without the query, the path as the
// request sent it, percent-encoding included and never decoded, its dot
// segments resolved as a URL parser resolves them.
export function bindingOf(c: Context, origin: string): TokenBinding {
  return {
    audience: generalApiAudience(origin),
    request: { method: c.req.raw.method, url: `${origin}${new URL(c.req.url).pathname}` },
  };
}

// signedRequestVerifier authenticates a request on the general API signed by
// a session's key, which must belong to an approved registration, its token
// made for that request. A failed authentication spends the shared
// failed-authentication budget; a key that verifies spends only its own, and
// marks its session seen, speaking the general API version the request
// states, through seen, before the call's own work, so a call refused later
// counts too. It reads that version from the request's context, so it serves
// only a mount whose env carries it (E), behind requireGeneralApi.
export function signedRequestVerifier<E extends GeneralApiEnv>(options: {
  store: Store;
  origin: string;
  budgets: RateBudgets;
  seen: (registrationId: number, generalApiVersion: number) => void;
}): (c: Context<E>) => Promise<Identity> {
  const { store, origin, budgets, seen } = options;
  return async (c) => {
    const { identity, publicKey } = await budgets.spendOnFailure("failedAgentAuth", () =>
      authenticateAgent(
        store.db,
        c.req.header("authorization"),
        bindingOf(c, origin),
        store.clock(),
        requestOrigin(c, "api", origin),
      ),
    );
    budgets.spendForKey(publicKey);
    if (identity.credential.kind === "registration") {
      seen(identity.credential.registrationId, c.get("generalApiVersion"));
    }
    return identity;
  };
}

// The forms a bearer token takes: an API key, which has no dot, and a compact
// JWS, three base64url segments joined by two, which a signed request is.
// Nothing has both forms.
export function bearerForm(authorization: string | undefined): "api_key" | "jws" | undefined {
  const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
  if (token === undefined) {
    return undefined;
  }
  if (apiKeySecret.safeParse(token).success) {
    return "api_key";
  }
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ? "jws" : undefined;
}

// bearerVerifier chooses a request's verifier by its bearer token's form: an
// API key's or a signed request's. Anything else is refused, spending the
// shared failed-key budget, as a malformed key would. It serves the mount
// whose env (E) the signed request's verifier needs.
export function bearerVerifier<E extends Env>(options: {
  apiKey: Verifier;
  signedRequest: (c: Context<E>) => Identity | Promise<Identity>;
  budgets: RateBudgets;
}): (c: Context<E>) => Promise<Identity> {
  const { apiKey, signedRequest, budgets } = options;
  return async (c) => {
    const form = bearerForm(c.req.header("authorization"));
    if (form === "api_key") {
      return apiKey(c);
    }
    if (form === "jws") {
      return signedRequest(c);
    }
    return budgets.spendOnFailure("failedKeyAuth", async () => {
      throw unauthenticated(
        "the request needs an API key, or a token its session's key signed, as Authorization: Bearer",
      );
    });
  };
}
