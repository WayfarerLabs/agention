import {
  generalApi,
  newPasskeyInput,
  passkeyLinkBeginInput,
  passkeyNameInput,
  pushSubscriptionInput,
  type SessionState,
  signInFinishInput,
} from "@wayfarerlabs/agention-api";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import packageJson from "../../package.json" with { type: "json" };
import type { FailureRecorder } from "../audit/record.ts";
import { resumeBrowserSession, signOut } from "../auth/browser-sessions.ts";
import {
  beginAdding,
  beginLink,
  beginSignIn,
  type Ceremony,
  finishAdding,
  finishLink,
  finishSignIn,
  relyingParty,
  type SignedIn,
} from "../auth/passkeys.ts";
import { challengeLifetime } from "../auth/sealed-challenges.ts";
import { unauthenticated } from "../errors.ts";
import { admitCall, type WebRouteName } from "../policy.ts";
import {
  findOperator,
  refreshDevice,
  type Store,
  turnOffDevice,
  turnOnDevice,
} from "../store/index.ts";
import { parseBody } from "./input.ts";
import { addOldThreadLookup } from "./old-format.ts";
import { addOperations, type IdentityEnv, type Services } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
import { isMutation, passkeyVerifier } from "./verifiers.ts";
import { webOperations } from "./web-operations.ts";

// The cookies a server sets: its browser session and a passkey ceremony's
// sealed challenge. A browser keeps one set of cookies for a host whatever its
// port, so each is named for the port of the server's origin, 443 when it
// names none, and servers sharing a host under different ports each read only
// their own.
export function cookieNames(origin: string): { session: string; challenge: string } {
  const port = new URL(origin).port || "443";
  return {
    session: `__Host-agention-${port}-session`,
    challenge: `__Host-agention-${port}-challenge`,
  };
}

const cookieAttributes = {
  secure: true,
  httpOnly: true,
  sameSite: "Strict",
  path: "/",
} as const;

export interface WebApiOptions {
  store: Store;
  origin: string;
  // The server's name, the relying party's name a new passkey carries.
  name: string;
  budgets: RateBudgets;
  // The server's configuration, which some operations read.
  services: Services;
  log: (message: string) => void;
  recordFailure: FailureRecorder;
  // Aborts when the server shuts down.
  shutdown: AbortSignal;
}

// A signed-in browser's state, which alone carries the server's version, so
// nothing signed out learns it.
function signedIn(operatorName: string, csrfToken: string): SessionState {
  return {
    signed_in: true,
    operator: { name: operatorName },
    csrf_token: csrfToken,
    server: { version: packageJson.version },
  };
}

// webApi is the web UI's API, mounted at /api/web. The operator authenticates
// with the browser session a passkey opens, held in a cookie the page's
// scripts cannot read. Every mutation must also come from the exact origin
// and carry the session's CSRF token, and any request with an Authorization
// header is refused, so an agent's token never works here.
export function webApi(options: WebApiOptions): Hono<IdentityEnv> {
  const { store, origin, name, budgets, recordFailure } = options;
  const rp = relyingParty(origin, name);
  // A failed sign-in or link has no actor; once it has spent its budget, it
  // is recorded under the request it arrived as.
  const recordAs =
    (c: Context, action: "signIn" | "usePasskeyLink") =>
    (error: { code: string }): void => {
      if (error.code === "unauthenticated") {
        recordFailure({ kind: "none", origin: requestOrigin(c, "web", origin) }, { action });
      }
    };
  const { session: sessionCookie, challenge: challengeCookie } = cookieNames(origin);
  const api = new Hono<IdentityEnv>();

  api.use(async (c, next) => {
    if (c.req.header("authorization") !== undefined) {
      throw unauthenticated("the web API does not accept an Authorization header");
    }
    if (isMutation(c) && c.req.header("origin") !== origin) {
      throw unauthenticated(`a change must come from ${origin}`);
    }
    await next();
  });

  // The operator's routes need a live browser session, and changes need its
  // CSRF token too.
  const sessionIdentity = passkeyVerifier({ store, origin, cookie: sessionCookie });
  // admitBrowser(name) authenticates the browser session, then asks the
  // authorization policy whether it may call the route named name, before
  // the route reads any input.
  const admitBrowser =
    (name: WebRouteName): MiddlewareHandler<IdentityEnv> =>
    async (c, next) => {
      const identity = await sessionIdentity(c);
      admitCall(identity, { group: "web", name }, store.clock());
      c.set("identity", identity);
      await next();
    };

  api.get("/session", (c) => {
    const session = resumeBrowserSession(
      store,
      getCookie(c, sessionCookie),
      requestOrigin(c, "web", origin),
    );
    const state: SessionState =
      session === undefined
        ? { signed_in: false, operator_exists: findOperator(store.db) !== undefined }
        : signedIn(session.operatorName, session.csrfToken);
    return c.json(state);
  });

  // Passkey ceremonies. Begin stores nothing: it sets the cookie that seals
  // the challenge. Finish reads and clears that cookie, and on success sets
  // the session cookie. Only failures spend the ceremony's budget, after they
  // are checked, so no flood can refuse a valid passkey or link.
  const started = (c: Context, ceremony: Ceremony) => {
    setCookie(c, challengeCookie, ceremony.sealedChallenge, {
      ...cookieAttributes,
      maxAge: challengeLifetime / 1000,
    });
    return c.json({ options: ceremony.options });
  };
  const takeChallengeCookie = (c: Context) => {
    const sealed = getCookie(c, challengeCookie);
    deleteCookie(c, challengeCookie, cookieAttributes);
    return sealed;
  };
  const opened = (c: Context, result: SignedIn) => {
    setCookie(c, sessionCookie, result.session.token, {
      ...cookieAttributes,
      maxAge: result.session.maxAge,
    });
    return c.json(signedIn(result.operatorName, result.session.csrfToken));
  };

  api.post("/auth/signin/begin", async (c) => started(c, await beginSignIn(store, rp)));
  api.post("/auth/signin/finish", async (c) => {
    const sealed = takeChallengeCookie(c);
    const input = await parseBody(c, signInFinishInput, { allowUnknown: true });
    const previous = getCookie(c, sessionCookie);
    const result = await budgets.spendOnFailure(
      "failedSignIn",
      () => finishSignIn(store, rp, sealed, input, previous, requestOrigin(c, "web", origin)),
      recordAs(c, "signIn"),
    );
    return opened(c, result);
  });
  api.post("/auth/link/begin", async (c) => {
    const { token, name } = await parseBody(c, passkeyLinkBeginInput);
    return started(
      c,
      await budgets.spendOnFailure(
        "failedLink",
        () => beginLink(store, rp, token, name),
        recordAs(c, "usePasskeyLink"),
      ),
    );
  });
  api.post("/auth/link/finish", async (c) => {
    const sealed = takeChallengeCookie(c);
    const input = await parseBody(c, newPasskeyInput, { allowUnknown: true });
    return opened(
      c,
      await budgets.spendOnFailure(
        "failedLink",
        () => finishLink(store, rp, sealed, input, requestOrigin(c, "web", origin)),
        recordAs(c, "usePasskeyLink"),
      ),
    );
  });
  api.post("/auth/signout", admitBrowser("signOut"), (c) => {
    signOut(store, c.var.identity, getCookie(c, sessionCookie));
    deleteCookie(c, sessionCookie, cookieAttributes);
    const state: SessionState = { signed_in: false, operator_exists: true };
    return c.json(state);
  });

  // Adding a passkey on this device is a ceremony like the others, run by a
  // signed-in browser with a recent sign-in.
  api.post("/passkeys/register/begin", admitBrowser("beginAddingPasskey"), async (c) => {
    const { name } = await parseBody(c, passkeyNameInput);
    return started(c, await beginAdding(store, rp, c.var.identity, name));
  });
  api.post("/passkeys/register/finish", admitBrowser("finishAddingPasskey"), async (c) => {
    const sealed = takeChallengeCookie(c);
    const input = await parseBody(c, newPasskeyInput, { allowUnknown: true });
    await finishAdding(store, rp, sealed, c.var.identity, input);
    return c.json({});
  });

  // This browser's device: turning it on needs a recent sign-in, as API keys
  // do; refreshing its subscription and turning it off need none.
  api.post("/notifications/devices", admitBrowser("turnOnDevice"), async (c) =>
    c.json(
      turnOnDevice(
        store,
        c.var.identity,
        await parseBody(c, pushSubscriptionInput, { allowUnknown: true }),
      ),
    ),
  );
  api.post("/notifications/devices/refresh", admitBrowser("refreshDevice"), async (c) =>
    c.json(
      refreshDevice(
        store,
        c.var.identity,
        await parseBody(c, pushSubscriptionInput, { allowUnknown: true }),
      ),
    ),
  );
  api.post("/notifications/devices/off", admitBrowser("turnOffDevice"), (c) => {
    turnOffDevice(store, c.var.identity);
    return c.json({});
  });

  addOldThreadLookup(api, store, admitBrowser("findThreadId")); // Old format (agention#218): old addresses.

  // The general API's operations, all of them, for the browser session, which
  // holds every scope, with its own writes of messages, which end the draft
  // they were written from (web-operations.ts); the authorization policy
  // decides which it may call. Those it keeps to a passkey's sign-in, as
  // managing keys and passkeys, Settings, notifications and the drafts are,
  // are served here alone in practice, since no key or signed request has
  // one; a session's own, its status, thread list, wait, and test messages,
  // it refuses to the browser as insufficient_scope.
  addOperations(api, webOperations, {
    store,
    services: options.services,
    shutdown: options.shutdown,
    log: options.log,
    recordFailure,
    version: () => generalApi.version,
    authenticate: sessionIdentity,
  });
  return api;
}
