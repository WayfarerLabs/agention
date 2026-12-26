import {
  generalApi,
  generalApiAddedIn,
  holdsScope,
  type RegistrationStatus,
  type Scope,
  scopes,
} from "@wayfarerlabs/agention-api";
import type { Database } from "./database/database.ts";
import {
  agentUnauthenticated,
  type ApiError,
  apiKeyUnauthenticated,
  insufficientScope,
  type KeyRefusal,
  notFound,
  unapprovedKey,
  unauthenticated,
} from "./errors.ts";

// The credential an identity was authenticated with: an agent's approved
// registration, the operator's browser session, or one of the operator's API
// keys. A browser session is looked up by its cookie's hash, and named
// everywhere else by its own id, which is not secret, and the passkey that
// signed it in.
export type RegistrationCredential = { kind: "registration"; registrationId: number };
export type BrowserSessionCredential = {
  kind: "browser_session";
  hash: Uint8Array;
  id: string;
  passkeyId: number;
};
export type ApiKeyCredential = { kind: "api_key"; id: number };
export type Credential = RegistrationCredential | BrowserSessionCredential | ApiKeyCredential;

// Who acts: a person or a session.
export type ActorType = "person" | "session";

// How a credential is verified: a passkey, through the browser session its
// sign-in opened, an API key, or a request signed by a session's key.
export type Method = "passkey" | "api_key" | "signed_request";

// The request an identity's call arrived as: the client's address, the
// connection's peer unless a trusted proxy named another, when it is known
// and usable, the user agent cut to 256 code units, the method, the
// routed path and the route's pattern, the mount, which the audit log names
// as the API's service, the server's own origin, which a sign-in's event
// names as the service signed in to, and the general API version a request
// on the general API states, which decides what its answers leave out; the
// web mount always speaks the server's own version.
export interface RequestOrigin {
  ip: string | undefined;
  userAgent: string | undefined;
  method: "GET" | "HEAD" | "POST";
  path: string;
  route: string;
  service: "web" | "api";
  serverOrigin: string;
  generalApiVersion?: number | undefined;
}

// What an identity may act on: every session or the listed ones, and the
// scopes it holds there.
export interface Grants {
  sessions: "all" | readonly number[];
  scopes: readonly Scope[];
}

// Identity is who is acting, of which type, with what credential and method,
// what it may reach, and the request it arrived as. The actor is always taken
// from authentication, never from request content. signedInAt is when the
// passkey sign-in behind a browser session opened it, the only method with a
// sign-in; the union keeps the method, the credential and it in agreement.
interface IdentityBase {
  actor: number;
  actorType: ActorType;
  grants: Grants;
  origin: RequestOrigin;
}

export type Identity = IdentityBase &
  (
    | { method: "passkey"; credential: BrowserSessionCredential; signedInAt: number }
    | { method: "api_key"; credential: ApiKeyCredential; signedInAt?: undefined }
    | { method: "signed_request"; credential: RegistrationCredential; signedInAt?: undefined }
  );

// identityForRegistration builds the identity of an agent credential: its
// actor is the session the registration was approved for, and it reaches that
// session only, to read and write its threads. A registration never approved
// has no identity.
export function identityForRegistration(
  db: Database,
  registrationId: number,
  origin: RequestOrigin,
): Identity | undefined {
  const row = db.one<{ session_id: number; actor_id: number }>(
    `SELECT r.session_id, a.id AS actor_id
     FROM registrations r JOIN actors a ON a.session_id = r.session_id
     WHERE r.id = ?`,
    registrationId,
  );
  if (row === undefined) {
    return undefined;
  }
  return {
    actor: row.actor_id,
    actorType: "session",
    method: "signed_request",
    credential: { kind: "registration", registrationId },
    grants: { sessions: [row.session_id], scopes: ["threads:write"] },
    origin,
  };
}

// browserSessionIdentity builds the operator's identity from a browser
// session: every session, with every scope, signed in when the session opened.
export function browserSessionIdentity(session: {
  actor: number;
  hash: Uint8Array;
  id: string;
  passkeyId: number;
  createdAt: number;
  origin: RequestOrigin;
}): Identity {
  return {
    actor: session.actor,
    actorType: "person",
    method: "passkey",
    credential: {
      kind: "browser_session",
      hash: session.hash,
      id: session.id,
      passkeyId: session.passkeyId,
    },
    signedInAt: session.createdAt,
    grants: { sessions: "all", scopes },
    origin: session.origin,
  };
}

// identityForBrowserSession loads an operator browser session by cookie hash
// and builds its identity, returning undefined if none exists.
export function identityForBrowserSession(
  db: Database,
  hash: Uint8Array,
  origin: RequestOrigin,
): Identity | undefined {
  const row = db.one<{
    actor_id: number;
    id: string;
    passkey_id: number;
    created_at: number;
  }>(
    `SELECT a.id AS actor_id, b.id, b.passkey_id, b.created_at
     FROM browser_sessions b JOIN actors a ON a.person_id = b.person_id
     WHERE b.hash = ?`,
    hash,
  );
  return row === undefined
    ? undefined
    : browserSessionIdentity({
        actor: row.actor_id,
        hash,
        id: row.id,
        passkeyId: row.passkey_id,
        createdAt: row.created_at,
        origin,
      });
}

// identityForApiKey builds the identity of an API key its verifier found
// live: the person's actor, over every session, within the key's scopes.
export function identityForApiKey(key: {
  id: number;
  actor: number;
  scopes: readonly Scope[];
  origin: RequestOrigin;
}): Identity {
  return {
    actor: key.actor,
    actorType: "person",
    method: "api_key",
    credential: { kind: "api_key", id: key.id },
    grants: { sessions: "all", scopes: key.scopes },
    origin: key.origin,
  };
}

// browserSessionOf answers the browser session behind an identity signed in
// with a passkey, and undefined for any other method, which has no browser of
// its own: no device, passkey or sign-out is this browser's for it.
export function browserSessionOf(identity: Identity): BrowserSessionCredential | undefined {
  return identity.method === "passkey" ? identity.credential : undefined;
}

// requirePerson refuses, as not_found, an identity that does not act as a
// person. Enrollment holds it: only a person enrolls a passkey or an API key,
// for their own account, and only a person approves a session's key,
// whichever callers the authorization policy admits.
export function requirePerson(identity: Identity): void {
  if (identity.actorType !== "person") {
    throw notFound();
  }
}

// ownPerson answers the person an identity acts as, for the records a person
// holds of their own: their passkeys and API keys. Any other actor has no
// person, and is refused as not_found.
export function ownPerson(db: Database, identity: Identity): number {
  const row = db.one<{ person_id: number | null }>(
    "SELECT person_id FROM actors WHERE id = ?",
    identity.actor,
  );
  if (row?.person_id === null || row === undefined) {
    throw notFound();
  }
  return row.person_id;
}

// checkCredential confirms the identity's credential is still live: the
// registration still approved, the browser session unexpired, the API key
// neither revoked nor expired. It answers when the credential will expire,
// undefined for one that lives until it is revoked, so an operation that
// waits ends when its credential does. Operations call it inside their
// transaction, so a revocation and the data it protects are read in one
// snapshot and no layer above re-checks. An agent whose registration stopped
// being approved during the request, as when a revocation ends its long poll,
// is refused as authentication would refuse it, and told to call register; an
// API key revoked or expired since is refused as authentication would refuse
// it too, its refusal naming the key and why for the audit log.
export function checkCredential(db: Database, identity: Identity, now: number): number | undefined {
  const { credential } = identity;
  if (credential.kind === "registration") {
    const registration = db.one<{ status: RegistrationStatus }>(
      "SELECT status FROM registrations WHERE id = ?",
      credential.registrationId,
    );
    if (registration?.status !== "approved") {
      throw agentUnauthenticated(
        unapprovedKey(registration?.status, identity.origin.generalApiVersion),
      );
    }
    return undefined;
  }
  if (credential.kind === "api_key") {
    const key = db.one<{ revoked_at: number | null; expires_at: number | null }>(
      "SELECT revoked_at, expires_at FROM api_keys WHERE id = ?",
      credential.id,
    );
    // A key deleted as dead no longer says why it is, so its refusal names no
    // key.
    if (key === undefined) {
      throw apiKeyUnauthenticated();
    }
    const code = keyRefusalCode(key, now);
    if (code !== undefined) {
      throw apiKeyUnauthenticated({ key: credential.id, code });
    }
    return key.expires_at ?? undefined;
  }
  const live = db.one<{ expires_at: number }>(
    `SELECT min(idle_expires_at, absolute_expires_at) AS expires_at FROM browser_sessions
     WHERE hash = ? AND idle_expires_at > ? AND absolute_expires_at > ?`,
    credential.hash,
    now,
    now,
  );
  if (live === undefined) {
    throw unauthenticated();
  }
  return live.expires_at;
}

// keyRefusalCode says why a key the server found is refused, revoked before
// expired, or undefined for a live one.
export function keyRefusalCode(
  key: { revoked_at: number | null; expires_at: number | null },
  now: number,
): "key_revoked" | "key_expired" | undefined {
  if (key.revoked_at !== null) {
    return "key_revoked";
  }
  return key.expires_at !== null && key.expires_at <= now ? "key_expired" : undefined;
}

// authorize confirms the credential is live, holds the scope the operation
// requires, as authorizeScope does, and grants the session, which is
// undefined when the request named one that does not exist. Unknown and
// unauthorized sessions both fail as not_found, naming field when the session
// is one of several the request names.
export function authorize(
  db: Database,
  identity: Identity,
  scope: Scope,
  sessionId: number | undefined,
  now: number,
  field?: string,
): number {
  authorizeScope(db, identity, scope, now);
  const { sessions } = identity.grants;
  if (sessionId === undefined || (sessions !== "all" && !sessions.includes(sessionId))) {
    throw notFound(field);
  }
  return sessionId;
}

// holds says whether the identity holds a scope, directly or by inclusion.
export function holds(identity: Identity, scope: Scope): boolean {
  return holdsScope(identity.grants.scopes, scope);
}

// authorizeScope confirms the credential is live and holds the scope the
// operation requires, and answers when the credential will expire, as
// checkCredential does. Every store operation an API key or an agent can reach
// calls it, or authorize, inside its transaction, so the store holds every adapter to the
// same scopes; the mounts also refuse before reading any input.
export function authorizeScope(
  db: Database,
  identity: Identity,
  scope: Scope,
  now: number,
): number | undefined {
  const expiresAt = checkCredential(db, identity, now);
  if (!holds(identity, scope)) {
    throw scopeRefused(identity, scope);
  }
  return expiresAt;
}

// scopeRefused refuses an identity a scope it lacks: one the operation needs,
// or, naming field, one that input field needs. A refusal of an API key names
// the key, for the audit log, which no answer shows.
export function scopeRefused(identity: Identity, scope: Scope, field?: string): ApiError {
  const refusal = keyRefusal(identity, "scope");
  return insufficientScope(
    field === undefined
      ? `this credential lacks the scope ${scope}`
      : `${field} needs the scope ${scope}, which this credential lacks`,
    { field, scope, refusal },
  );
}

// policyRefused refuses an identity an operation the authorization policy
// does not let it call, saying what can: callers, the methods the operation's
// rule names, none when no rule does. A refusal of an API key names the key,
// for the audit log, which no answer shows.
export function policyRefused(identity: Identity, callers: readonly Method[]): ApiError {
  const refusal = keyRefusal(identity, "policy");
  const described = callers.map((each) => callerDescriptions[each]);
  return insufficientScope(
    described.length === 0
      ? "no caller may call this operation"
      : `this operation is called only through ${described.join(" or ")}`,
    { refusal },
  );
}

// Each method as a policy refusal names it; enrollment pairs each with one
// actor type, so the method says who calls too.
const callerDescriptions: Record<Method, string> = {
  passkey: "the operator's passkey sign-in in the web UI",
  api_key: "an API key",
  signed_request: "an agent session's signed requests",
};

function keyRefusal(identity: Identity, code: "scope" | "policy"): KeyRefusal | undefined {
  const { credential } = identity;
  return credential.kind === "api_key" ? { key: credential.id, code } : undefined;
}

// sessionScope binds the sessions an identity reaches into queries that read
// across sessions: `(:all_sessions = 1 OR session_id IN (SELECT value FROM
// json_each(:session_ids)))`.
export function sessionScope(identity: Identity): { all_sessions: number; session_ids: string } {
  const { sessions } = identity.grants;
  return sessions === "all"
    ? { all_sessions: 1, session_ids: "[]" }
    : { all_sessions: 0, session_ids: JSON.stringify(sessions) };
}

// seesSnoozes says whether the identity's reads see snoozes: the list leaving
// snoozed threads out, and the snooze's wake time on a thread's summary and
// its participants. A request through a version of the general API from
// before snooze (generalApiAddedIn) reads every thread as not snoozed, as its
// server did.
export function seesSnoozes(identity: Identity): boolean {
  return (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.snooze;
}

// seesAskTypes says whether the identity's request states a version of the
// general API with ask types (generalApiAddedIn). One stating an older version
// reads no ask's type, and may neither state one nor filter by it.
export function seesAskTypes(identity: Identity): boolean {
  return (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.askTypes;
}

// speaksAcknowledgments says whether the identity's request states a
// version of the general API with acknowledgments (generalApiAddedIn).
export function speaksAcknowledgments(identity: Identity): boolean {
  return (
    (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.acknowledgments
  );
}

// requireDeliveries refuses, as not_found, a caller that takes no deliveries
// and acknowledges none: the browser, which marks read what its operator sees
// and which the authorization policy refuses first, and a request stating a
// version of the general API from before them.
export function requireDeliveries(identity: Identity): void {
  if (identity.method === "passkey" || !speaksAcknowledgments(identity)) {
    throw notFound();
  }
}

// seesTests says whether the identity sees test threads and their messages:
// only a session does, and only its own, which authorization holds, through
// a version of the general API that has them (generalApiAddedIn). The
// operator never does, through any credential.
export function seesTests(identity: Identity): boolean {
  return (
    identity.actorType === "session" &&
    (identity.origin.generalApiVersion ?? generalApi.version) >= generalApiAddedIn.testMessages
  );
}
