import {
  type ErrorBody,
  maxFileBytes,
  oversizedBodyStatus,
  statusByErrorCode,
  unsizedBodyStatus,
} from "@wayfarerlabs/agention-api";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SinkKind } from "../audit/actions.ts";
import { failureRecorder } from "../audit/record.ts";
import type { GivenWindows } from "../audit/settings.ts";
import { ApiError, authenticateHeader } from "../errors.ts";
import type { Store, VoiceEnvironment } from "../store/index.ts";
import { openAiCompatible, type TranscriptionProvider } from "../transcription/provider.ts";
import { agentApiRetired } from "./agent-api-retired.ts";
import { serveApiDocs } from "./api-docs.ts";
import { readClientAddress, TrustedProxies } from "./client-address.ts";
import { diagramFramePath, serveDiagramFrame } from "./diagram-frame.ts";
import { generalApi } from "./general-api.ts";
import { requireGeneralApi, stateGeneralApiVersion } from "./general-api-version.ts";
import { refusedVersions } from "./refused-versions.ts";
import type { Services } from "./operations.ts";
import { declaredOwn } from "./own-headers.ts";
import { defaultRates, RateBudgets, RateLimitedError, type Rates } from "./rates.ts";
import { isUploadRequest } from "./uploads.ts";
import { webApi } from "./web-api.ts";
import { serveWebUi } from "./web-ui.ts";

// Every request body is bounded, on every route. 2 MiB holds the largest write
// the schemas accept, about 1.9 MB with every field at its bound, ten asks and
// ten answers among them, and every character sent as an escaped surrogate
// pair. An upload's body is the file, up to maxFileBytes.
export const maxBodyBytes = 2 * 1024 * 1024;

// The content security policy of every response whose route declares none of
// its own: the UI loads only its own scripts, styles, images, media, web app
// manifest, and workers, talks only to its own origin, and cannot be framed.
// Message text is rendered inert, and this backs that up. The UI frames only
// the diagram frame, and shows the images it makes from the frame's answers
// as blob: URLs. worker-src states what script-src already implies for
// workers, so a later change to scripts cannot widen them.
export function contentSecurityPolicy(origin: string): string {
  return (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; " +
    `media-src 'self'; manifest-src 'self'; worker-src 'self'; ` +
    `frame-src ${origin}${diagramFramePath}; connect-src 'self'; ` +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
}

// securityHeaderValues are the security headers every response carries, by
// name in lower case, with their values: those the app's middleware sets,
// and those the listener's own answers carry.
export function securityHeaderValues(origin: string): ReadonlyMap<string, string> {
  return new Map([
    ["content-security-policy", contentSecurityPolicy(origin)],
    ["strict-transport-security", "max-age=31536000"],
    ["x-content-type-options", "nosniff"],
    ["x-frame-options", "DENY"],
    ["referrer-policy", "no-referrer"],
    ["cache-control", "no-store"],
  ]);
}

// securityHeaders sets the security headers on every response after its
// route has run. A route keeps a value of its own only for the headers it
// declared its own with ownHeaders; every other value is replaced.
export function securityHeaders(origin: string): MiddlewareHandler {
  const headers = securityHeaderValues(origin);
  return async (c, next) => {
    await next();
    for (const [header, value] of headers) {
      if (!(declaredOwn(c, header) && c.res.headers.has(header))) {
        c.res.headers.set(header, value);
      }
    }
  };
}

export interface AppOptions {
  store: Store;
  // The canonical origin people and agents reach the server at.
  origin: string;
  // The server's name, which the web UI shows as its title and a new passkey
  // carries as its relying party's name.
  name: string;
  // The directory holding the web UI's build; without one, a placeholder page
  // is served instead.
  webRoot: string | undefined;
  rates?: Rates;
  // Aborting it ends the long polls, for shutdown.
  shutdown?: AbortSignal;
  // Where internal errors are written; their details never reach the client.
  log?: (message: string) => void;
  // The voice settings the server's environment supplies.
  voiceEnvironment?: VoiceEnvironment;
  // The transcription provider's client; the OpenAI-compatible one unless
  // given another.
  transcription?: TranscriptionProvider;
  // Whether to serve the API's documentation under /docs/api/.
  apiDocs?: boolean;
  // The server's push public key, base64url (push/vapid.ts).
  pushPublicKey: string;
  // The kinds of the audit sinks the server delivers to; none unless given.
  auditSinks?: readonly SinkKind[];
  // The audit log's windows agention serve's options gave; none unless given.
  auditWindows?: GivenWindows;
  // The proxies whose X-Forwarded-For names the client the audit log records;
  // none unless given.
  trustedProxies?: TrustedProxies;
}

const notFoundBody: ErrorBody = { error: { code: "not_found", message: "not found" } };

function invalidBody(message: string): ErrorBody {
  return { error: { code: "invalid_input", message } };
}

// createApp builds the server's one Hono application: the web API at
// /api/web, the general API at every other path under /api but /api/agent,
// where the agent API is no longer served, the API's documentation under
// /docs/api/ when asked for, the diagram frame at /diagram-frame, and the web
// UI on every other path.
export function createApp(options: AppOptions): Hono {
  const { store, origin, name } = options;
  const host = new URL(origin).host;
  const budgets = new RateBudgets(options.rates ?? defaultRates, store.clock);
  const shutdown = options.shutdown ?? new AbortController().signal;
  const log = options.log ?? ((message: string) => process.stderr.write(`agention: ${message}\n`));
  const recordFailure = failureRecorder(store, log);
  const refused = refusedVersions({ store, origin, budgets, log });
  const app = new Hono();

  app.use(securityHeaders(origin));

  // Every answer on the general API states its version, those of the checks
  // before its routes included, so a client can tell an answer from this
  // server from one an older server gave.
  app.use(stateGeneralApiVersion);

  // Where the request came from, for the audit log alone (requestOrigin): no
  // check, credential or rate budget reads it.
  app.use(readClientAddress(options.trustedProxies ?? new TrustedProxies()));

  // The server answers only for its origin's host, so a page on another name
  // that resolves to this server cannot reach it. No forwarded host is read.
  app.use(async (c, next) => {
    if (c.req.header("host")?.toLowerCase() !== host) {
      throw new ApiError("invalid_input", `this server answers only for ${host}`);
    }
    await next();
  });

  // A bridge released before the general API is told to update its plugin,
  // before any check of its request, its version recorded for an approved
  // key's token.
  const retired = agentApiRetired(refused);
  app.all("/api/agent", retired);
  app.all("/api/agent/*", retired);

  // A body must declare its length, so its size is known before anything is
  // read and before authentication runs. Upload routes require Content-Length
  // even without Transfer-Encoding so bodyLimit never buffers an unsized stream.
  app.use("/api/*", async (c, next) => {
    if (
      c.req.header("transfer-encoding") !== undefined ||
      (isUploadRequest(c.req.method, c.req.url) && c.req.header("content-length") === undefined)
    ) {
      return c.json(invalidBody("send the body with a Content-Length"), unsizedBodyStatus);
    }
    return next();
  });
  // An upload's body is a file, and every other body a request of the API;
  // each has its own bound, chosen from the path Hono routes, as the
  // listener chooses its deadlines. With a Content-Length, the bound compares
  // the header alone and reads nothing.
  const fileLimit = bodyLimit({
    maxSize: maxFileBytes,
    onError: (c) =>
      c.json(
        invalidBody(`the file is larger than ${maxFileBytes / 1024 ** 2} MiB`),
        oversizedBodyStatus,
      ),
  });
  const requestLimit = bodyLimit({
    maxSize: maxBodyBytes,
    onError: (c) =>
      c.json(
        invalidBody(`the request body is larger than ${maxBodyBytes} bytes`),
        oversizedBodyStatus,
      ),
  });
  app.use("/api/*", (c, next) =>
    (isUploadRequest(c.req.method, c.req.url) ? fileLimit : requestLimit)(c, next),
  );
  // The general API's checks, on its paths alone, before any of its routes.
  app.use(requireGeneralApi(refused));

  const services: Services = {
    voiceEnvironment: options.voiceEnvironment ?? {},
    transcription: options.transcription ?? openAiCompatible(),
    pushPublicKey: options.pushPublicKey,
    auditSinks: options.auditSinks ?? [],
    auditWindows: options.auditWindows ?? {},
  };
  const mounted = { store, origin, budgets, recordFailure, shutdown, log, services };
  app.route("/api/web", webApi({ ...mounted, name }));
  app.route("/api", generalApi(mounted));
  app.all("/api", (c) => c.json(notFoundBody, 404));
  app.all("/api/*", (c) => c.json(notFoundBody, 404));
  if (options.apiDocs === true) {
    serveApiDocs(app);
  }
  app.all("/docs/api", (c) => c.json(notFoundBody, 404));
  app.all("/docs/api/*", (c) => c.json(notFoundBody, 404));
  serveDiagramFrame(app, options.webRoot, origin);
  serveWebUi(app, options.webRoot, name);
  app.notFound((c) => c.json(notFoundBody, 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      if (error instanceof RateLimitedError) {
        c.header("Retry-After", String(error.retryAfter));
      }
      const challenge = authenticateHeader(error);
      if (challenge !== undefined) {
        c.header("WWW-Authenticate", challenge);
      }
      return c.json(error.toBody(), statusByErrorCode[error.code]);
    }
    log(`internal error on ${c.req.method} ${c.req.path}: ${error.stack ?? String(error)}`);
    const body: ErrorBody = { error: { code: "internal", message: "internal error" } };
    return c.json(body, 500);
  });
  return app;
}
