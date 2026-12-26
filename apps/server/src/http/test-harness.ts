// An HTTP application over a fresh store, with an operator signed in on one
// browser and helpers to sign agent requests, for the HTTP tests.
import {
  type ApiKeyCreated,
  type ApiKeyExpiry,
  type ErrorBody,
  generalApi,
  generalApiHeader,
  type PublicKey,
  publicKey,
  type RegistrationState,
  type Scope,
} from "@wayfarerlabs/agention-api";
import type { Hono } from "hono";
import { SignJWT } from "jose";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import type { SinkKind } from "../audit/actions.ts";
import type { GivenWindows } from "../audit/settings.ts";
import { openBrowserSession } from "../auth/browser-sessions.ts";
import { type PushKey, settlePushKey } from "../push/vapid.ts";
import { findOperator, type VoiceEnvironment } from "../store/index.ts";
import type { TranscriptionProvider } from "../transcription/provider.ts";
import { Fixture } from "../store/test-fixture.ts";
import { createApp, securityHeaderValues } from "./app.ts";
import type { TrustedProxies } from "./client-address.ts";
import { type ListenAddress, type Listening, listen } from "./listener.ts";
import type { Services } from "./operations.ts";
import type { Rates } from "./rates.ts";
import { cookieNames } from "./web-api.ts";

export const origin = "https://agention.test";
export const host = "agention.test";

// The server's configuration for a test calling operations outside an app:
// voice off, a provider that hears nothing and a push key no device holds.
export const testServices: Services = {
  voiceEnvironment: {},
  transcription: { transcribe: () => Promise.resolve("") },
  pushPublicKey: "",
  auditSinks: [],
  auditWindows: {},
};

// The cookies a server at the test origin sets.
export const { session: sessionCookie, challenge: challengeCookie } = cookieNames(origin);

export interface AgentKey {
  publicKey: PublicKey;
  privateKey: KeyObject;
}

export function newAgentKey(): AgentKey {
  const keys = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.parse(keys.publicKey.export({ format: "jwk" }).x),
    privateKey: keys.privateKey,
  };
}

export interface Claims {
  aud?: unknown;
  exp?: unknown;
  htm?: unknown;
  htu?: unknown;
}

export interface TokenOptions {
  claims?: Claims;
  kid?: string;
  signWith?: KeyObject;
}

export interface WebRequestOptions {
  cookie?: string | null;
  csrf?: string | null;
  origin?: string | null;
  headers?: Record<string, string>;
}

export interface Response {
  status: number;
  headers: Headers;
  body: unknown;
}

// The header stating the general API version this release speaks.
export const generalHeaders = { [generalApiHeader]: String(generalApi.version) };

export class Harness {
  readonly origin = origin;
  readonly fixture: Fixture;
  readonly app: Hono;
  readonly shutdown = new AbortController();
  readonly logged: string[] = [];
  // The server's push key, settled as agention serve settles it.
  readonly pushKey: PushKey;
  // The operator's browser: its session cookie and CSRF token.
  cookie: string;
  csrf: string;

  constructor(
    options: {
      rates?: Rates;
      webRoot?: string;
      name?: string;
      voiceEnvironment?: VoiceEnvironment;
      transcription?: TranscriptionProvider;
      apiDocs?: boolean;
      // The kinds of the audit sinks the server delivers to, and the audit
      // log's windows its options gave.
      auditSinks?: readonly SinkKind[];
      auditWindows?: GivenWindows;
      trustedProxies?: TrustedProxies;
      // How many threads another session holds first (Fixture).
      otherThreads?: number;
    } = {},
  ) {
    this.fixture = new Fixture({
      name: options.name ?? "Agention",
      ...(options.otherThreads === undefined ? {} : { otherThreads: options.otherThreads }),
    });
    try {
      this.pushKey = settlePushKey(this.fixture.db);
      this.app = createApp({
        ...(options.apiDocs === undefined ? {} : { apiDocs: options.apiDocs }),
        ...(options.voiceEnvironment === undefined
          ? {}
          : { voiceEnvironment: options.voiceEnvironment }),
        ...(options.transcription === undefined ? {} : { transcription: options.transcription }),
        ...(options.auditSinks === undefined ? {} : { auditSinks: options.auditSinks }),
        ...(options.auditWindows === undefined ? {} : { auditWindows: options.auditWindows }),
        ...(options.trustedProxies === undefined ? {} : { trustedProxies: options.trustedProxies }),
        store: this.fixture.store,
        origin,
        name: options.name ?? "Agention",
        webRoot: options.webRoot,
        ...(options.rates === undefined ? {} : { rates: options.rates }),
        shutdown: this.shutdown.signal,
        log: (message) => this.logged.push(message),
        pushPublicKey: this.pushKey.publicKey,
      });
      const session = this.#openBrowserSession();
      this.cookie = session.token;
      this.csrf = session.csrfToken;
    } catch (error) {
      // A harness whose construction fails, such as over a web root the server
      // refuses, is never handed back to be closed, so it closes its fixture.
      this.close();
      throw error;
    }
  }

  // signIn opens a new browser session for the operator as the clock now
  // stands, such as once the clock has moved past the last one's expiry.
  signIn(): void {
    const session = this.#openBrowserSession();
    this.cookie = session.token;
    this.csrf = session.csrfToken;
  }

  #openBrowserSession() {
    const operator = findOperator(this.fixture.db);
    if (operator === undefined) {
      throw new Error("the fixture has no operator");
    }
    return this.fixture.db.transaction(() =>
      openBrowserSession(
        this.fixture.db,
        operator.personId,
        this.fixture.passkeyId,
        this.fixture.now,
      ),
    );
  }

  close(): void {
    this.shutdown.abort();
    this.fixture.close();
  }

  // listen serves the app on a real listener, as agention serve does.
  listen(
    address: ListenAddress = { host: "127.0.0.1", port: 0 },
    tls?: { cert: Buffer; key: Buffer },
  ): Promise<Listening> {
    return listen(this.app, address, tls, () => securityHeaderValues(origin));
  }

  // token mints a token as the bridge does, signed by the key it names and
  // expiring two minutes from now, unless the options say otherwise.
  async token(key: AgentKey, options: TokenOptions = {}): Promise<string> {
    const claims = {
      aud: `${origin}/api/`,
      exp: Math.floor(this.fixture.now / 1000) + 120,
      ...options.claims,
    };
    return new SignJWT(claims as Record<string, unknown>)
      .setProtectedHeader({ alg: "EdDSA", kid: options.kid ?? key.publicKey })
      .sign(options.signWith ?? key.privateKey);
  }

  async request(
    method: string,
    path: string,
    init: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { host, ...init.headers };
    let body: string | Uint8Array<ArrayBuffer> | undefined;
    if (init.body !== undefined) {
      body =
        typeof init.body === "string" || init.body instanceof Uint8Array
          ? (init.body as string | Uint8Array<ArrayBuffer>)
          : JSON.stringify(init.body);
      headers["content-type"] ??= "application/json";
    }
    const response = await this.app.request(path, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON: the web UI's pages.
    }
    return { status: response.status, headers: response.headers, body: parsed };
  }

  // web makes a request on the web mount as the signed-in operator's browser:
  // with the session cookie, and for a change the CSRF token and origin.
  async web(
    method: string,
    path: string,
    body?: unknown,
    options: WebRequestOptions = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    const cookie = options.cookie === undefined ? this.cookie : options.cookie;
    if (cookie !== null) {
      headers.cookie = `${sessionCookie}=${cookie}`;
    }
    if (method !== "GET") {
      const csrf = options.csrf === undefined ? this.csrf : options.csrf;
      const requestOrigin = options.origin === undefined ? origin : options.origin;
      if (csrf !== null) {
        headers["x-csrf-token"] = csrf;
      }
      if (requestOrigin !== null) {
        headers.origin = requestOrigin;
      }
    }
    return this.request(method, `/api/web${path}`, {
      body,
      headers: { ...headers, ...options.headers },
    });
  }

  // operator makes a request on the general API as the operator's program,
  // with an API key's secret as its bearer token, stating the general API
  // version this release speaks unless the headers given state another.
  async operator(
    secret: string,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return this.request(method, `/api${path}`, {
      body,
      headers: {
        authorization: `Bearer ${secret}`,
        ...generalHeaders,
        ...headers,
      },
    });
  }

  // signedHeaders are the headers of a request on the general API as an
  // agent's session, to a path under /api as sent, with a token its key
  // signed for that request, and the general API version this release
  // speaks: for a test that makes the request itself.
  async signedHeaders(
    key: AgentKey,
    method: string,
    path: string,
    options: TokenOptions = {},
  ): Promise<Record<string, string>> {
    const claims = {
      htm: method,
      htu: `${origin}${new URL(path, origin).pathname}`,
      ...options.claims,
    };
    const authorization = `Bearer ${await this.token(key, { ...options, claims })}`;
    return { authorization, ...generalHeaders };
  }

  // signed makes a request on the general API as an agent's session, with a
  // token its key signed for that request, stating the general API version
  // this release speaks unless the headers given state another.
  async signed(
    key: AgentKey,
    method: string,
    path: string,
    body?: unknown,
    options: TokenOptions & { headers?: Record<string, string>; signal?: AbortSignal } = {},
  ): Promise<Response> {
    return this.request(method, `/api${path}`, {
      body,
      headers: {
        ...(await this.signedHeaders(key, method, `/api${path}`, options)),
        ...options.headers,
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  }

  // createKey creates an API key through the web mount, by default without
  // an expiry, and answers it with its secret.
  async createKey(
    scopes: Scope[],
    expiry: ApiKeyExpiry = { kind: "none" },
    name = "status board",
  ): Promise<ApiKeyCreated> {
    const response = await this.web("POST", "/keys", { name, scopes, expiry });
    if (response.status !== 200) {
      throw new Error(`key creation failed: ${JSON.stringify(response.body)}`);
    }
    return response.body as ApiKeyCreated;
  }

  // register submits a key's registration through the general API.
  async register(key: AgentKey, agent: string, session: string): Promise<RegistrationState> {
    const response = await this.signed(key, "POST", "/registrations", { agent, session });
    if (response.status !== 200) {
      throw new Error(`registration failed: ${JSON.stringify(response.body)}`);
    }
    return response.body as RegistrationState;
  }

  // threadId finds a session's thread by its number within the session, the
  // nth thread the session holds, and answers its id, the number the API
  // names it by, or an id no thread has when there is no such thread.
  threadId(agent: string, session: string, number: number): number {
    return this.fixture.threadTarget({ target: { agent, session } }, number).id;
  }

  // registrationId finds the registration of a key, given as an agent key or
  // its public half.
  registrationId(key: AgentKey | PublicKey): number {
    const row = this.fixture.db
      .prepare("SELECT id FROM registrations WHERE public_key = ?")
      .get(typeof key === "string" ? key : key.publicKey) as { id: number };
    return row.id;
  }

  // approvedAgent registers a new key and approves it through the web mount
  // for agent/session, creating either if it does not exist yet.
  async approvedAgent(agent: string, session: string): Promise<AgentKey> {
    const key = newAgentKey();
    await this.register(key, agent, session);
    await this.approveKey(key.publicKey, { agent, session });
    return key;
  }

  // approveKey approves the registration of a key through the web mount for
  // the names given, creating the agent and the session if they do not exist
  // yet.
  async approveKey(key: PublicKey, names: { agent: string; session: string }): Promise<void> {
    const exists = (sql: string, ...params: string[]) =>
      this.fixture.db.prepare(sql).get(...params) !== undefined;
    const response = await this.web("POST", `/registrations/${this.registrationId(key)}/approve`, {
      agent: {
        name: names.agent,
        existing: exists("SELECT 1 FROM agents WHERE name = ?", names.agent),
      },
      session: {
        name: names.session,
        existing: exists(
          `SELECT 1 FROM sessions s JOIN agents a ON a.id = s.agent_id
           WHERE a.name = ? AND s.name = ?`,
          names.agent,
          names.session,
        ),
      },
    });
    if (response.status !== 200) {
      throw new Error(`approval failed: ${JSON.stringify(response.body)}`);
    }
  }
}

// codeOf returns a response's error code, or "ok" for a success.
export function codeOf(response: Response): string {
  return response.status < 400 ? "ok" : (response.body as ErrorBody).error.code;
}

// A thread creation the schema accepts.
export function newThread(requestId: string, fields: Record<string, unknown> = {}) {
  return { request_id: requestId, title: "A question", ...fields };
}
