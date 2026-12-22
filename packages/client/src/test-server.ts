// A real Agention server over TLS, run in this process from apps/server, for
// the tests of the programs that call its general API.
import { generalApi, generalApiHeader } from "@wayfarerlabs/agention-api";
import { createApp, securityHeaderValues } from "@wayfarerlabs/agention/src/http/app.ts";
import { type Listening, listen } from "@wayfarerlabs/agention/src/http/listener.ts";
import { defaultRates } from "@wayfarerlabs/agention/src/http/rates.ts";
import {
  type TestCertificate,
  testCertificate,
} from "@wayfarerlabs/agention/src/http/test-certificate.ts";
import { Harness } from "@wayfarerlabs/agention/src/http/test-harness.ts";
import { Hono } from "hono";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

// The server's certificate, made once for the test file, which this process
// trusts the way NODE_EXTRA_CA_CERTS makes a program trust a private authority.
export const certificate = testCertificate();
setDefaultCACertificates([...getCACertificates("default"), certificate.cert]);

// serverJson answers a request in place of the server, as this release's
// server would: with the JSON given, stating the general API version it
// speaks.
export function serverJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { [generalApiHeader]: String(generalApi.version) },
  });
}

export class TestServer {
  // The operator's side: the server's store, with a signed-in browser, which
  // starts with another session's threads unless options.otherThreads says
  // otherwise (the server's Fixture).
  readonly server: Harness;
  readonly logged: string[] = [];
  // Runs before the server handles each request on the TLS listener, which
  // waits for it; a response it returns answers the request instead.
  beforeRequest: ((request: Request) => Response | void | Promise<Response | void>) | undefined;
  // Runs once the server has answered each request on the TLS listener,
  // before the answer goes out, which waits for it.
  afterAnswer: ((request: Request) => void | Promise<void>) | undefined;
  #listening: Listening | undefined;
  #listen: (port: number) => Promise<Listening> = () => {
    throw new Error("the server has not started");
  };
  #origin = "";

  constructor(options: { otherThreads?: number } = {}) {
    this.server = new Harness(
      options.otherThreads === undefined ? {} : { otherThreads: options.otherThreads },
    );
  }

  // threadId finds a session's thread by its number within the session, the
  // nth thread the session holds, and answers its id, the number its tools
  // name it by, as the server's Harness.threadId does. It throws when there
  // is no such thread.
  threadId(agent: string, session: string, number: number): number {
    return this.server.threadId(agent, session, number);
  }

  // start runs the server on 127.0.0.1 with the certificate for localhost, at
  // https://localhost and the port it listens on, unless options give another
  // certificate and origin. That origin names the port the listener is given,
  // so the server's app is made once it listens, behind a front that hands it
  // each request.
  async start(options: { origin?: string; certificate?: TestCertificate } = {}): Promise<this> {
    const tls = options.certificate ?? certificate;
    let app: Hono | undefined;
    const front = new Hono().all("*", async (c) => {
      const answer = await this.beforeRequest?.(c.req.raw);
      if (answer !== undefined) {
        return answer;
      }
      if (app === undefined) {
        throw new Error("the server is not ready");
      }
      const response = await app.fetch(c.req.raw, c.env);
      await this.afterAnswer?.(c.req.raw);
      return response;
    });
    this.#listen = (port) =>
      listen(
        front,
        { host: "127.0.0.1", port },
        { cert: Buffer.from(tls.cert), key: Buffer.from(tls.key) },
        () => securityHeaderValues(this.#origin),
      );
    this.#listening = await this.#listen(0);
    this.#origin = options.origin ?? `https://localhost:${this.#listening.address.port}`;
    app = createApp({
      store: this.server.fixture.store,
      origin: this.#origin,
      name: "Agention",
      webRoot: undefined,
      // The fixture's clock stands still, so no budget refills; these tests
      // are not about budgets.
      rates: { ...defaultRates, key: { burst: 10_000, interval: 1000 } },
      shutdown: this.server.shutdown.signal,
      log: (message) => this.logged.push(message),
      pushPublicKey: this.server.pushKey.publicKey,
    });
    return this;
  }

  get origin(): string {
    return this.#origin;
  }

  // The port the server listens on, on 127.0.0.1.
  get port(): number {
    return this.#listening?.address.port ?? 0;
  }

  // stop closes the listener once what it is answering ends, as when the
  // server stops, keeping its store.
  async stop(): Promise<void> {
    await this.#listening?.close();
  }

  // resume listens at the same port again.
  async resume(): Promise<void> {
    this.#listening = await this.#listen(this.port);
  }

  async close(): Promise<void> {
    // Shutting down ends the long polls, so the listener can close.
    this.server.shutdown.abort();
    await this.#listening?.close();
    this.server.close();
  }
}
