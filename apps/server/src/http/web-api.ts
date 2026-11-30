import {
  apiKeyCreateInput,
  newPasskeyInput,
  notifyViewInput,
  passkeyLinkBeginInput,
  passkeyNameInput,
  pushSubscriptionInput,
  type SessionState,
  signInFinishInput,
  voiceSettingsInput,
} from "@wayfarerlabs/agention-api";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { FailureRecorder } from "../audit/record.ts";
import { createApiKey, listApiKeys, revokeApiKey } from "../auth/api-keys.ts";
import { resumeBrowserSession, signOut } from "../auth/browser-sessions.ts";
import { listPasskeys, removePasskey, renamePasskey } from "../auth/operator-passkeys.ts";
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
  clearVoiceSettings,
  countAttention,
  findOperator,
  readSettings,
  saveVoiceSettings,
  type Store,
  type VoiceEnvironment,
} from "../store/index.ts";
import {
  notifyView,
  readNotifications,
  refreshDevice,
  removeDevice,
  stopNotifying,
  turnOnDevice,
} from "../store/notifications.ts";
import type { TranscriptionProvider } from "../transcription/provider.ts";
import { apiKeyOf, parseBody, passkeyOf, pushDeviceOf, savedViewOf } from "./input.ts";
import { addOldThreadLookup } from "./old-format.ts";
import { operatorOperations } from "./operator-operations.ts";
import { addOperations, type IdentityEnv } from "./operations.ts";
import { requestOrigin } from "./origin.ts";
import type { RateBudgets } from "./rates.ts";
import { transcribe } from "./transcription-route.ts";
import { isMutation, passkeyVerifier } from "./verifiers.ts";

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
  // The voice settings the server's environment supplies.
  voiceEnvironment: VoiceEnvironment;
  transcription: TranscriptionProvider;
  // The server's push public key, base64url, which a browser subscribes with.
  pushPublicKey: string;
  log: (message: string) => void;
  recordFailure: FailureRecorder;
  // Aborts when the server shuts down.
  shutdown: AbortSignal;
}

function signedIn(operatorName: string, csrfToken: string): SessionState {
  return { signed_in: true, operator: { name: operatorName }, csrf_token: csrfToken };
}

// webApi is the web UI's API, mounted at /api/web. The operator authenticates
// with the browser session a passkey opens, held in a cookie the page's
// scripts cannot read. Every mutation must also come from the exact origin
// and carry the session's CSRF token, and any request with an Authorization
// header is refused, so an agent's token never works here.
export function webApi(options: WebApiOptions): Hono<IdentityEnv> {
  const { store, origin, name, budgets, voiceEnvironment, recordFailure } = options;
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
    const input = await parseBody(c, signInFinishInput);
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
    const input = await parseBody(c, newPasskeyInput);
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

  // The operator's passkeys. Adding one on this device is a ceremony like the
  // others, run by a signed-in browser.
  api.get("/passkeys", admitBrowser("listPasskeys"), (c) =>
    c.json(listPasskeys(store, c.var.identity)),
  );
  api.post("/passkeys/register/begin", admitBrowser("beginAddingPasskey"), async (c) => {
    const { name } = await parseBody(c, passkeyNameInput);
    return started(c, await beginAdding(store, rp, c.var.identity, name));
  });
  api.post("/passkeys/register/finish", admitBrowser("finishAddingPasskey"), async (c) => {
    const sealed = takeChallengeCookie(c);
    const input = await parseBody(c, newPasskeyInput);
    await finishAdding(store, rp, sealed, c.var.identity, input);
    return c.json({});
  });
  api.post("/passkeys/:id/name", admitBrowser("renamePasskey"), async (c) => {
    const id = passkeyOf(c);
    const { name } = await parseBody(c, passkeyNameInput);
    renamePasskey(store, c.var.identity, id, name);
    return c.json({});
  });
  api.post("/passkeys/:id/remove", admitBrowser("removePasskey"), (c) => {
    const removed = removePasskey(store, c.var.identity, passkeyOf(c));
    if (removed.signed_out) {
      deleteCookie(c, sessionCookie, cookieAttributes);
    }
    return c.json(removed);
  });

  // The operator's settings. Every voice change needs a recent sign-in, as
  // changing passkeys does.
  api.get("/settings", admitBrowser("readSettings"), (c) =>
    c.json(readSettings(store, voiceEnvironment)),
  );
  api.post("/settings/voice", admitBrowser("saveVoiceSettings"), async (c) => {
    const input = await parseBody(c, voiceSettingsInput);
    return c.json(saveVoiceSettings(store, c.var.identity, voiceEnvironment, input));
  });
  api.post("/settings/voice/clear", admitBrowser("clearVoiceSettings"), (c) =>
    c.json(clearVoiceSettings(store, c.var.identity, voiceEnvironment)),
  );
  // Transcribing spends no rate budget: the budgets guard against failed
  // authentication and agents' submissions, and a signed-in operator
  // dictating is neither.
  api.post("/transcriptions", admitBrowser("transcribe"), (c) =>
    transcribe(c, store, voiceEnvironment, options.transcription, options.log),
  );

  // The operator's API keys, which only a browser session manages. Creating
  // and revoking one needs a recent sign-in, as changing passkeys does.
  api.get("/keys", admitBrowser("listApiKeys"), (c) => c.json(listApiKeys(store, c.var.identity)));
  api.post("/keys", admitBrowser("createApiKey"), async (c) =>
    c.json(createApiKey(store, c.var.identity, await parseBody(c, apiKeyCreateInput))),
  );
  api.post("/keys/:id/revoke", admitBrowser("revokeApiKey"), (c) =>
    c.json(revokeApiKey(store, c.var.identity, apiKeyOf(c))),
  );

  // Notifications: this browser's device and the others, and which saved
  // views notify, which only a browser session manages or sees. Turning a
  // device on and removing another need a recent sign-in, as API keys do;
  // turning this device off, refreshing its subscription, and turning a
  // view's notifying on or off need none.
  api.get("/notifications", admitBrowser("readNotifications"), (c) =>
    c.json(readNotifications(store, c.var.identity, options.pushPublicKey)),
  );
  api.post("/notifications/devices", admitBrowser("turnOnDevice"), async (c) =>
    c.json(turnOnDevice(store, c.var.identity, await parseBody(c, pushSubscriptionInput))),
  );
  api.post("/notifications/devices/refresh", admitBrowser("refreshDevice"), async (c) =>
    c.json(refreshDevice(store, c.var.identity, await parseBody(c, pushSubscriptionInput))),
  );
  api.post("/notifications/devices/:id/remove", admitBrowser("removeDevice"), (c) => {
    removeDevice(store, c.var.identity, pushDeviceOf(c));
    return c.json({});
  });
  api.post("/notifications/views", admitBrowser("notifyView"), async (c) => {
    const { view } = await parseBody(c, notifyViewInput);
    notifyView(store, c.var.identity, view);
    return c.json({});
  });
  api.post("/notifications/views/:id/remove", admitBrowser("stopNotifying"), (c) => {
    stopNotifying(store, c.var.identity, savedViewOf(c));
    return c.json({});
  });

  // What waits on the operator, which the navigation's tabs count: the web
  // UI's own summary, which no API key reaches.
  api.get("/attention", admitBrowser("countAttention"), (c) =>
    c.json(countAttention(store, c.var.identity)),
  );

  addOldThreadLookup(api, store, admitBrowser("findThreadId")); // Old format (agention#218): old addresses.

  // Every operation an API key may call, for the browser session, which
  // holds every scope.
  addOperations(api, operatorOperations, {
    store,
    group: "operator",
    shutdown: options.shutdown,
    log: options.log,
    recordFailure,
    authenticate: sessionIdentity,
  });
  return api;
}
