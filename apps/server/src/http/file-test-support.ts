// Uploads and file reads through the app, as an agent's session on the
// general API or as the operator on the web mount, for the HTTP tests of
// files; general-files.test.ts calls the general API with keys itself.
import { type ErrorBody, type UploadResult } from "@wayfarerlabs/agention-api";
import { type AgentKey, type Harness, host, origin, sessionCookie } from "./test-harness.ts";

// Who calls: an agent's session, with requests its key signs on the general
// API, or the operator's browser on the web mount.
export type Caller = "session" | "web";

// prefixOf is where a caller's paths are: the web mount's, or the general API's.
const prefixOf = (caller: Caller) => (caller === "web" ? "/api/web" : "/api");

export interface Sent {
  status: number;
  headers: Headers;
  bytes: Buffer;
}

// callerHeaders are the headers a request to a path as sent authenticates
// with: the agent's token for that request, or the operator's cookie, with
// the CSRF token and origin for a change.
export async function callerHeaders(
  harness: Harness,
  caller: Caller,
  agent: AgentKey,
  method: string,
  path: string,
): Promise<Record<string, string>> {
  if (caller === "session") {
    return harness.signedHeaders(agent, method, path);
  }
  return {
    cookie: `${sessionCookie}=${harness.cookie}`,
    ...(method === "GET" || method === "HEAD" ? {} : { "x-csrf-token": harness.csrf, origin }),
  };
}

// send makes a request through the app with exactly the headers given, and
// the host, and reads its body as bytes.
export async function send(
  harness: Harness,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: Uint8Array,
): Promise<Sent> {
  const response = await harness.app.request(path, {
    method,
    headers: { host, ...headers },
    ...(body === undefined ? {} : { body: body as Uint8Array<ArrayBuffer> }),
  });
  return {
    status: response.status,
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

export const json = (sent: Sent): unknown => JSON.parse(sent.bytes.toString("utf8"));

export const codeOf = (sent: Sent): string =>
  sent.status < 400 ? "ok" : (json(sent) as ErrorBody).error.code;

// upload uploads bytes as a caller to builder/main, under a name, declaring a
// type unless it is null.
export async function upload(
  harness: Harness,
  caller: Caller,
  agent: AgentKey,
  bytes: Uint8Array,
  options: { name?: string; type?: string | null; length?: number; session?: string } = {},
): Promise<Sent> {
  const type = options.type === undefined ? "text/plain" : options.type;
  const path = `${prefixOf(caller)}/s/builder/${options.session ?? "main"}/uploads?name=${encodeURIComponent(
    options.name ?? "notes.txt",
  )}`;
  return send(
    harness,
    "POST",
    path,
    {
      ...(await callerHeaders(harness, caller, agent, "POST", path)),
      ...(type === null ? {} : { "content-type": type }),
      "content-length": String(options.length ?? bytes.length),
    },
    bytes,
  );
}

export async function uploaded(
  harness: Harness,
  caller: Caller,
  agent: AgentKey,
  bytes: Uint8Array,
  options: { name?: string; type?: string | null } = {},
): Promise<UploadResult> {
  const sent = await upload(harness, caller, agent, bytes, options);
  if (sent.status !== 200) {
    throw new Error(`upload failed: ${sent.bytes.toString()}`);
  }
  return json(sent) as UploadResult;
}

// readFile reads a file of thread 1 of builder/main as a caller.
export async function readFile(
  harness: Harness,
  caller: Caller,
  agent: AgentKey,
  seq: number,
  name: string,
  options: { file?: string | undefined; headers?: Record<string, string>; method?: string } = {},
): Promise<Sent> {
  const method = options.method ?? "GET";
  const query = options.file === undefined ? "" : `?file=${options.file}`;
  const path = `${prefixOf(caller)}/t/${harness.threadId("builder", "main", 1)}/messages/${seq}/files/${encodeURIComponent(name)}${query}`;
  return send(harness, method, path, {
    ...(await callerHeaders(harness, caller, agent, method, path)),
    ...options.headers,
  });
}
