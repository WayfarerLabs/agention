import {
  type ErrorBody,
  generalApi,
  generalApiHeader,
  generalApiVersion,
  maxFileBytes,
} from "@wayfarerlabs/agention-api";
import { SignJWT } from "jose";
import packageJson from "../package.json" with { type: "json" };
import type { FileHandle } from "node:fs/promises";
import type { ClientRequest, IncomingMessage, OutgoingHttpHeaders } from "node:http";
import { Agent, request as httpsRequest, type RequestOptions } from "node:https";
import { type Duplex, type Readable, Transform, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TLSSocket } from "node:tls";
import { type ConnectAddress, formatAddress } from "./connect-address.ts";
import {
  AnswerTooLargeError,
  ApiFailure,
  BridgeError,
  detailOf,
  operatorProblem,
  settingProblem,
} from "./errors.ts";
import type { SessionKey } from "./key-file.ts";

// How long a token the bridge mints stays valid. The server accepts a token
// until it expires and refuses one expiring more than five minutes ahead of
// its clock, so the agent machine's clock may be up to 120 seconds behind the
// server's or 180 seconds ahead.
export const tokenLifetimeSeconds = 120;

// How long the server has to answer, beyond any time the request asks it to
// wait.
export const answerTimeout = 30_000;

// How long a connection has to open, its TLS handshake included.
export const connectTimeout = 10_000;

// How long a file's bytes may stop moving, sent or received, before the
// bridge gives up on the transfer. A file's transfer has no total deadline,
// so a large file on a slow link finishes.
export const transferIdle = 30_000;

// The slowest rate, in bytes a second, at which the bytes of an upload the
// bridge has written are taken to reach the server. Writing ends once the
// local socket's buffers and those on the way, a proxy's or a tunnel's, have
// taken the bytes, which may be megabytes the server has still to receive.
// So an upload's answer has answerTimeout and the file's size at this rate.
export const uploadDrainFloor = 64 * 1024;

// The most bytes one non-file HTTP answer may take, bounding bridge memory if
// AGENTION_URL points elsewhere or a large multi-message page exceeds it;
// paginated reads (answerThatFits) retry with a smaller page size when hit.
export const maxAnswerBytes = 32 * 1024 * 1024;

// uploadAnswerTimeout is how long an upload's answer has to arrive once its
// bytes are written.
function uploadAnswerTimeout(size: number): number {
  return answerTimeout + Math.ceil((size / uploadDrainFloor) * 1000);
}

// requestToken mints the token for one request: a compact JWS signed with
// the session's key, naming the key, made for the general API at the server's
// origin and for this request alone, its method as htm and its URL without
// the query as htu, the path exactly as the request sends it, for two
// minutes.
export async function requestToken(
  key: SessionKey,
  origin: string,
  method: string,
  url: URL,
  now: number,
): Promise<string> {
  return new SignJWT({ htm: method, htu: `${origin}${url.pathname}` })
    .setProtectedHeader({ alg: "EdDSA", kid: key.publicKey })
    .setAudience(`${origin}/api/`)
    .setExpirationTime(Math.floor(now / 1000) + tokenLifetimeSeconds)
    .sign(key.privateKey);
}

export interface ApiRequest {
  method: "GET" | "POST";
  // The path below /api.
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  // How long the server may wait before answering, in milliseconds.
  wait?: number;
  // Aborts the request, such as when the host cancels the tool call. Aborting
  // it with a TimeoutError reports that the server did not answer in time.
  signal?: AbortSignal;
}

// An upload: a file's bytes, sent as the body of a POST from the start of an
// open file, with its declared type.
export interface UploadRequest {
  path: string;
  query?: ApiRequest["query"];
  file: FileHandle;
  // How many bytes to send: the file's size when it was opened. A file that
  // has grown since sends only these; one that has shrunk fails the upload.
  size: number;
  type: string;
  signal?: AbortSignal;
}

// A download: a GET whose successful answer is a file's bytes.
export interface DownloadRequest {
  path: string;
  query?: ApiRequest["query"];
  signal?: AbortSignal;
}

// A successful answer in Agention's JSON: its body, and the general API
// version the server stated on it, at least the bridge's own.
export interface Answered {
  body: unknown;
  serverVersion: bigint;
}

// What a download wrote: its size, and the type the server served it as.
export interface Downloaded {
  size: number;
  servedType: string;
}

export interface GeneralApiOptions {
  // The server's canonical origin.
  origin: string;
  // Where the bridge opens its connections when that is not the origin's own
  // host and port, as AGENTION_CONNECT sets it, such as a tunnel's port.
  connectAddress?: ConnectAddress | undefined;
  clock: () => number;
}

// GeneralApi makes requests on the server's general API, each signed by a
// token minted for it and stating the general API version the bridge speaks.
// Requests go only to the origin: a redirect is answered as an error, never
// followed, and nothing the bridge writes includes a token. Every body states
// its length, so Node never sends one chunked: a JSON body is sent whole, as
// a string, and a file's bytes stream with the length its upload declares.
export class GeneralApi {
  readonly origin: string;
  readonly #connectAddress: ConnectAddress | undefined;
  readonly #agent: OriginAgent;
  readonly #clock: () => number;

  constructor(options: GeneralApiOptions) {
    this.origin = options.origin;
    this.#connectAddress = options.connectAddress;
    const { hostname, port } = new URL(options.origin);
    this.#agent = new OriginAgent(
      hostname,
      options.connectAddress ?? { host: hostname, port: Number(port || 443) },
    );
    this.#clock = options.clock;
  }

  // request returns the body of a successful answer, failing as answered
  // does.
  async request(key: SessionKey, request: ApiRequest): Promise<unknown> {
    return (await this.answered(key, request)).body;
  }

  // answered returns a successful answer's body and the version its server
  // stated. It throws ApiFailure for an answer in the API's error shape, and
  // BridgeError when the server cannot be reached, is older than the bridge or
  // answers with something else.
  async answered(key: SessionKey, request: ApiRequest): Promise<Answered> {
    const url = this.#url(request.path, request.query);
    const sent = request.body === undefined ? undefined : JSON.stringify(request.body);
    const headers = await this.#headers(
      key,
      request.method,
      url,
      sent === undefined ? {} : { "content-type": "application/json" },
    );
    const watchdog = new Watchdog();
    const signals = [watchdog.signal, ...(request.signal === undefined ? [] : [request.signal])];
    let answer: Answer;
    try {
      watchdog.arm(answerTimeout + (request.wait ?? 0), "answer");
      answer = await this.#send(
        url,
        { method: request.method, headers, signal: AbortSignal.any(signals) },
        (outgoing) => outgoing.end(sent),
        (response) => this.#answerOf(response),
      );
    } catch (error) {
      if (error instanceof BridgeError) {
        throw error;
      }
      throw this.#unreachable(error, request.signal, watchdog.expired);
    } finally {
      watchdog.stop();
    }
    return this.#answer(answer);
  }

  // upload sends a file's bytes and returns the body of a successful answer,
  // failing as request does. The bytes stream under the transfer's idle
  // limit, and its answer then has uploadAnswerTimeout to arrive.
  async upload(key: SessionKey, upload: UploadRequest): Promise<unknown> {
    const url = this.#url(upload.path, upload.query);
    const headers = await this.#headers(key, "POST", url, {
      "content-type": upload.type,
      "content-length": String(upload.size),
    });
    const watchdog = new Watchdog();
    const signals = [watchdog.signal, ...(upload.signal === undefined ? [] : [upload.signal])];
    let changed = false;
    let requestEnded = false;
    let readFailure: unknown;
    let source: Readable | undefined;
    const sent = (): void => watchdog.arm(uploadAnswerTimeout(upload.size), "answer");
    const send = (outgoing: ClientRequest): void => {
      watchdog.arm(transferIdle, "stalled");
      if (upload.size === 0) {
        outgoing.end();
        sent();
        return;
      }
      let read = 0;
      const counted = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          read += chunk.length;
          watchdog.arm(transferIdle, "stalled");
          done(null, chunk);
        },
        flush(done) {
          // The file ended before the size it had when it was opened.
          changed = read < upload.size;
          done(changed ? new Error("the file shrank while it was read") : null);
        },
      });
      const stream = upload.file.createReadStream({
        start: 0,
        end: upload.size - 1,
        autoClose: false,
      });
      source = stream;
      const markEnded = () => {
        requestEnded = true;
      };
      outgoing.once("error", markEnded);
      outgoing.once("close", markEnded);
      stream.once("error", (error) => {
        if (!requestEnded) {
          readFailure = error;
        }
      });
      pipeline(stream, counted, outgoing).then(sent, () => undefined);
    };
    let answer: Answer;
    try {
      answer = await this.#send(
        url,
        { method: "POST", headers, signal: AbortSignal.any(signals) },
        send,
        (response) => this.#answerOf(response),
      );
    } catch (error) {
      if (changed) {
        throw new BridgeError(
          "The file changed while it was read, so nothing was uploaded; call file_upload again " +
            "once it stops changing.",
        );
      }
      if (error instanceof BridgeError) {
        throw error;
      }
      if (readFailure !== undefined) {
        throw new BridgeError(
          `The file could not be read (${detailOf(readFailure)}); check that it is still ` +
            "readable and try again.",
        );
      }
      throw this.#unreachable(error, upload.signal, watchdog.expired);
    } finally {
      watchdog.stop();
      // Consumes the caller's FileHandle by closing the underlying read stream.
      source?.destroy();
    }
    return this.#answer(answer).body;
  }

  // download writes the bytes of a successful answer into a stream and
  // returns their size and served type, failing as request does. The bytes
  // stream under the transfer's idle limit.
  async download(key: SessionKey, request: DownloadRequest, into: Writable): Promise<Downloaded> {
    const url = this.#url(request.path, request.query);
    const headers = await this.#headers(key, "GET", url, { accept: "*/*" });
    const watchdog = new Watchdog();
    const signals = [watchdog.signal, ...(request.signal === undefined ? [] : [request.signal])];
    let receiving = false;
    // A failure to write what arrives is the caller's to word. Whichever
    // stream fails first is where the failure is, since the others then fail
    // with it.
    let responseFailed = false;
    let writeFailure: unknown;
    into.once("error", (error) => {
      if (!responseFailed) {
        writeFailure = error;
      }
    });
    const receive = async (response: IncomingMessage): Promise<Answer | Downloaded> => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        return this.#answerOf(response);
      }
      try {
        this.#requireVersion(versionOf(response));
      } catch (error) {
        response.destroy();
        throw error;
      }
      // Agention's server states a file's length, which Node then holds the
      // body to, and serves none larger than a file may be. Nothing of an
      // answer that does otherwise is written, so a server at the wrong
      // origin cannot fill the disk.
      const stated = response.headers["content-length"];
      const statedBytes = stated !== undefined && /^\d+$/.test(stated) ? Number(stated) : undefined;
      if (statedBytes === undefined || statedBytes > maxFileBytes) {
        response.destroy();
        throw operatorProblem(
          `The server at ${this.origin} answered with a file ` +
            `${statedBytes === undefined ? "without stating a valid length" : "larger than a file may be"}, ` +
            "which an Agention server never does",
          "check that AGENTION_URL is the Agention server's origin and that nothing on the way " +
            `changes its answers, ${restartAfterURL}`,
        );
      }
      receiving = true;
      response.once("error", () => (responseFailed = true));
      watchdog.arm(transferIdle, "stalled");
      let received = 0;
      const counted = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          watchdog.arm(transferIdle, "stalled");
          done(null, chunk);
        },
      });
      await pipeline(response, counted, into);
      return { size: received, servedType: response.headers["content-type"] ?? "" };
    };
    let result: Answer | Downloaded;
    try {
      watchdog.arm(answerTimeout, "answer");
      result = await this.#send(
        url,
        { method: "GET", headers, signal: AbortSignal.any(signals) },
        (outgoing) => outgoing.end(),
        receive,
      );
    } catch (error) {
      if (error instanceof BridgeError || writeFailure !== undefined) {
        throw writeFailure ?? error;
      }
      const cancelled = request.signal?.aborted === true;
      if (receiving && watchdog.expired === undefined && !cancelled) {
        throw new BridgeError(
          `The file stopped arriving from the Agention server at ${this.origin} before it ` +
            `finished (${detailOf(error)}); try again, and tell the operator at your terminal ` +
            "if it keeps happening.",
        );
      }
      throw this.#unreachable(error, request.signal, watchdog.expired);
    } finally {
      watchdog.stop();
    }
    if ("text" in result) {
      return this.#failure(result, parsedJson(result.text));
    }
    return result;
  }

  // url is a path below /api on the origin, with its query.
  #url(path: string, query: ApiRequest["query"]): URL {
    const url = new URL(`/api${path}`, this.origin);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(name, String(value));
      }
    }
    return url;
  }

  // headers are a request's headers: a token minted for it, the general API
  // version, and those given.
  async #headers(
    key: SessionKey,
    method: string,
    url: URL,
    given: OutgoingHttpHeaders,
  ): Promise<OutgoingHttpHeaders> {
    const token = await requestToken(key, this.origin, method, url, this.#clock());
    return {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      [generalApiHeader]: String(generalApi.version),
      ...given,
    };
  }

  // answer reads an answer that is not a file's bytes: a successful one in
  // Agention's JSON, or the failure it describes.
  #answer(answer: Answer): Answered {
    const body = parsedJson(answer.text);
    if (answer.status >= 200 && answer.status < 300 && body !== undefined) {
      return { body, serverVersion: this.#requireVersion(answer.version) };
    }
    return this.#failure(answer, body);
  }

  // failure throws what an answer that is not a success means.
  #failure({ status, version }: Answer, body: unknown): never {
    if (status >= 300 && status < 400) {
      throw settingProblem(
        `The server at ${this.origin} redirected the bridge's request, and the bridge sends its ` +
          "requests to that origin alone",
        "set AGENTION_URL to the Agention server's own origin",
      );
    }
    if (isErrorBody(body)) {
      this.#requireVersion(version);
      throw new ApiFailure(body);
    }
    // Agention answers its own failures in its JSON, so a server error
    // without it comes from a proxy, such as tailscale serve while the server
    // behind it is stopped, or one AGENTION_URL names by mistake.
    if (status >= 500) {
      throw operatorProblem(
        `The server at ${this.origin} answered ${status} without Agention's JSON, as a proxy ` +
          "does when the server behind it is not running",
        `check that the Agention server is running and that AGENTION_URL is its origin, ` +
          restartAfterURL,
      );
    }
    throw settingProblem(
      `The server at ${this.origin} answered ${status} with something other than Agention's JSON`,
      "set AGENTION_URL to the Agention server's origin",
    );
  }

  // requireVersion refuses an answer in Agention's JSON from a server that
  // states an older general API version than the bridge's, or none, as every
  // server from before the general API does, before anything uses the answer:
  // such a server does not serve what the bridge asks for, or ignores what it
  // does not know of a request, so a field the bridge sent could go missing
  // without a word. A newer server's answers are used: it serves this
  // bridge's version, or refuses it in words of its own. It returns the
  // version accepted.
  #requireVersion(version: string | undefined): bigint {
    const stated = generalApiVersion.safeParse(version);
    if (stated.success && stated.data >= generalApi.version) {
      return stated.data;
    }
    throw operatorProblem(
      `The Agention server at ${this.origin} is older than this bridge, ` +
        `${packageJson.version}, and does not serve its version of the general API`,
      `upgrade the server to ${packageJson.version} or later, or pin the Agention plugin to ` +
        "the server's release and restart this session, resuming it to keep this conversation",
    );
  }

  // send makes one request through the origin's agent, which never follows a
  // redirect: write sends its body, and read reads the answer once it
  // arrives. A request whose signal has already aborted is never made: Node
  // would still open a connection for it and hand that connection, unused
  // and still opening, to the agent to keep alive. While a host name with
  // several addresses is still being tried, that connection can hold the
  // process open until it idles out, so a bridge whose host has gone would
  // not exit.
  #send<T>(
    url: URL,
    options: { method: string; headers: OutgoingHttpHeaders; signal: AbortSignal },
    write: (outgoing: ClientRequest) => void,
    read: (response: IncomingMessage) => Promise<T>,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      options.signal.throwIfAborted();
      const outgoing = httpsRequest(url, { ...options, agent: this.#agent }, (response) => {
        read(response).then(resolve, reject);
      });
      outgoing.on("error", reject);
      write(outgoing);
    });
  }

  // unreachable says why a request got no answer: the call was cancelled, a
  // limit ran out (the time to answer, or a transfer's idle limit), or the
  // server could not be reached.
  #unreachable(
    error: unknown,
    cancel: AbortSignal | undefined,
    expired: Limit | undefined,
  ): BridgeError {
    const timedOut =
      expired === "answer" || (cancel?.reason as Error | undefined)?.name === "TimeoutError";
    if (cancel?.aborted && !timedOut) {
      return new BridgeError(
        "The tool call was cancelled; call the tool again if you still need it.",
      );
    }
    if (expired === "stalled") {
      return new BridgeError(
        `The transfer stalled for ${transferIdle / 1000} seconds; try again, and tell the ` +
          "operator at your terminal if it keeps happening.",
      );
    }
    if (timedOut) {
      return new BridgeError(
        `Try again later, since the Agention server at ${this.origin} did not answer in time, ` +
          "and tell the operator at your terminal if it keeps happening.",
      );
    }
    const failure = error as { message?: unknown };
    const detail = detailOf(error);
    // Where the bridge connects, when AGENTION_CONNECT sets it.
    const through =
      this.#connectAddress === undefined
        ? ""
        : ` through ${formatAddress(this.#connectAddress)}, the address in AGENTION_CONNECT`;
    if (untrustedCertificate.has(detail)) {
      return settingProblem(
        `Node does not trust the certificate of the Agention server at ${this.origin}` +
          `${through} (${detail})`,
        "set NODE_EXTRA_CA_CERTS to a file with the certificate of the authority that issued it",
      );
    }
    if (this.#connectAddress !== undefined) {
      const problem = `The Agention server at ${this.origin} cannot be reached${through} (${detail})`;
      // A TLS handshake answered in plain text fails with OpenSSL's "wrong
      // version number": the address leads to a plain-text listener, such as
      // the server's own port behind a proxy that holds its certificate.
      if (/wrong version number/.test(String(failure.message))) {
        const { hostname, port } = new URL(this.origin);
        return operatorProblem(
          `${problem}: the address answers without TLS`,
          `make the tunnel or other forward lead to ${hostname}:${port || 443}, ` +
            "the server's HTTPS origin, not to the port the server itself listens on",
        );
      }
      return operatorProblem(
        problem,
        "check that the tunnel or other forward at that address is up and reaches the server, " +
          `and that AGENTION_CONNECT names it, ${restartAfter("AGENTION_CONNECT")}`,
      );
    }
    return operatorProblem(
      `The Agention server at ${this.origin} cannot be reached (${detail})`,
      `check that it is running and that AGENTION_URL is its origin, ${restartAfterURL}`,
    );
  }

  // answerOf reads a non-file response body up to maxAnswerBytes so a
  // misconfigured origin, proxy, or oversized page cannot exhaust bridge
  // memory. Paginated reads catch AnswerTooLargeError to shrink the page.
  async #answerOf(response: IncomingMessage): Promise<Answer> {
    const tooLarge = () =>
      new AnswerTooLargeError(
        operatorProblem(
          `The server at ${this.origin} answered with a body larger than ` +
            `${maxAnswerBytes / 1024 ** 2} MiB`,
          "check that AGENTION_URL is the Agention server's origin and that nothing on the way " +
            `changes its answers, ${restartAfterURL}`,
        ).message,
      );
    const stated = response.headers["content-length"];
    if (stated !== undefined && /^\d+$/.test(stated) && Number(stated) > maxAnswerBytes) {
      response.destroy();
      throw tooLarge();
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response) {
      const piece = chunk as Buffer;
      total += piece.length;
      if (total > maxAnswerBytes) {
        response.destroy();
        throw tooLarge();
      }
      chunks.push(piece);
    }
    return {
      status: response.statusCode ?? 0,
      version: versionOf(response),
      text: Buffer.concat(chunks, total).toString("utf8"),
    };
  }
}

// An answer that is not a file's bytes: its status, the general API version
// it states, if any, and its body.
interface Answer {
  status: number;
  version: string | undefined;
  text: string;
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function versionOf(response: IncomingMessage): string | undefined {
  const stated = response.headers[generalApiHeader.toLowerCase()];
  return typeof stated === "string" ? stated : undefined;
}

// The limits a request runs under: the time its answer has to arrive, and
// the time a transfer's bytes may stop moving.
type Limit = "answer" | "stalled";

// Watchdog aborts its signal once the limit it was last armed with runs out,
// and says which limit that was. A transfer re-arms it as its bytes move. Its
// timer never holds the process open, so a bridge whose host has gone exits
// even while a call waits. Once stopped, late re-arms from tearing-down
// streams are ignored.
class Watchdog {
  readonly #controller = new AbortController();
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;
  expired: Limit | undefined;

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  arm(milliseconds: number, limit: Limit): void {
    if (this.#stopped) {
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.expired = limit;
      this.#controller.abort(new DOMException(`The ${limit} limit ran out.`, "TimeoutError"));
    }, milliseconds).unref();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }
}

// A changed setting takes effect once the session restarts.
const restartAfter = (setting: string) => `restarting the session after changing ${setting}`;
const restartAfterURL = restartAfter("AGENTION_URL");

// OriginAgent is the HTTPS agent for requests to the origin. It opens each
// connection at the connect address, which is the origin's own host and port
// unless AGENTION_CONNECT names another, and checks the server's certificate
// against the origin's host name there too, so a listener at that address
// without the server's certificate never receives a request.
class OriginAgent extends Agent {
  readonly #servername: string;
  readonly #address: ConnectAddress;

  constructor(servername: string, address: ConnectAddress) {
    // Node's global agent's settings: connections are kept alive, the one
    // used last is used next, and one idle for 5 seconds closes.
    super({ keepAlive: true, scheduling: "lifo", timeout: 5000 });
    this.#servername = servername;
    this.#address = address;
  }

  override createConnection(
    options: RequestOptions,
    callback?: (error: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    const socket = super.createConnection(
      {
        ...options,
        host: this.#address.host,
        port: this.#address.port,
        servername: this.#servername,
      },
      callback,
    ) as TLSSocket;
    // A connection that does not open in time fails, as one refused does,
    // rather than holding the request until the server's time to answer
    // runs out.
    const timer = setTimeout(
      () => socket.destroy(Object.assign(new Error("ETIMEDOUT"), { code: "ETIMEDOUT" })),
      connectTimeout,
    ).unref();
    const stop = () => clearTimeout(timer);
    socket.once("secureConnect", stop).once("close", stop);
    return socket;
  }
}

// The TLS errors of a certificate whose authority Node does not trust.
const untrustedCertificate = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

// isErrorBody checks only what the bridge relies on, so an error a newer
// server adds reaches the agent as the server wrote it.
function isErrorBody(value: unknown): value is ErrorBody {
  const error = (value as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return typeof error?.code === "string" && typeof error.message === "string";
}
