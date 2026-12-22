import { generalApi, generalApiHeader } from "@wayfarerlabs/agention-api";
import { AnswerTooLargeError, GeneralApi, maxAnswerBytes } from "@wayfarerlabs/agention-client";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { afterEach, describe, expect, it } from "vitest";
import { answerThatFits } from "./fit.ts";
import { certificate } from "./test-harness.ts";

// Pages asked of a server that stands in for Agention's, whose answers are
// larger than the client reads.

const credential = () => "Bearer unused";

let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
});

// serve starts a stand-in server and answers with an API to reach it.
async function serve(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  server = createServer({ cert: certificate.cert, key: certificate.key }, handler);
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return new GeneralApi({ origin: `https://localhost:${port}` });
}

describe("answerThatFits", () => {
  it("shrinks a paginated request when a multi-message page exceeds maxAnswerBytes", async () => {
    const requestedLimits: number[] = [];
    const api = await serve((request, response) => {
      const limit = Number(
        new URL(request.url ?? "/", "https://localhost").searchParams.get("limit"),
      );
      requestedLimits.push(limit);
      if (limit > 10) {
        response.writeHead(200, {
          "content-type": "application/json",
          "content-length": String(maxAnswerBytes + 1),
          [generalApiHeader]: String(generalApi.version),
        });
        response.flushHeaders();
        return;
      }
      const body = JSON.stringify({
        messages: Array.from({ length: limit }, (_, index) => ({ seq: index + 1, text: "ok" })),
      });
      response.writeHead(200, {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
        [generalApiHeader]: String(generalApi.version),
      });
      response.end(body);
    });
    const result = (await answerThatFits(100, "messages", (pageSize) =>
      api.request(credential, {
        method: "GET",
        path: "/t/1",
        query: { after: 0, limit: pageSize },
      }),
    )) as { messages: { seq: number; text: string }[] };
    expect(requestedLimits).toEqual([100, 50, 25, 12, 6]);
    expect(result.messages).toHaveLength(6);
  });

  it("fails with AnswerTooLargeError when even a one-item page exceeds maxAnswerBytes", async () => {
    const requestedLimits: number[] = [];
    const api = await serve((request, response) => {
      const limit = Number(
        new URL(request.url ?? "/", "https://localhost").searchParams.get("limit"),
      );
      requestedLimits.push(limit);
      response.writeHead(200, {
        "content-type": "application/json",
        "content-length": String(maxAnswerBytes + 1),
        [generalApiHeader]: String(generalApi.version),
      });
      response.flushHeaders();
    });
    await expect(
      answerThatFits(4, "messages", (pageSize) =>
        api.request(credential, {
          method: "GET",
          path: "/t/1",
          query: { after: 0, limit: pageSize },
        }),
      ),
    ).rejects.toBeInstanceOf(AnswerTooLargeError);
    expect(requestedLimits).toEqual([4, 2, 1]);
  });
});
