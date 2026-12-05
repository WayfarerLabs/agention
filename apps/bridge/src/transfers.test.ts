import { generalApi, generalApiHeader, maxFileBytes } from "@wayfarerlabs/agention-api";
import { Deadlines } from "@wayfarerlabs/agention/src/http/deadlines.ts";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GeneralApi,
  answerTimeout,
  maxAnswerBytes,
  transferIdle,
  uploadDrainFloor,
} from "./general-api.ts";
import { AnswerTooLargeError, ApiFailure, BridgeError } from "./errors.ts";
import { answerThatFits } from "./fit.ts";
import type { SessionKey } from "./key-file.ts";
import { certificate } from "./test-harness.ts";

// Requests and transfers against servers that stand in for Agention's, as
// far as an answer or a file's body goes: one that never answers, one that
// stops reading an upload, one that takes an upload's bytes long before it
// answers, one that stops sending a download, and one whose listener cuts off
// an upload with its 408.

const { privateKey } = generateKeyPairSync("ed25519");
const key: SessionKey = { privateKey, publicKey: "unused" as SessionKey["publicKey"] };

let directory: string;
let server: Server | undefined;
let file: FileHandle | undefined;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "agention-transfers-"));
});

afterEach(async () => {
  vi.useRealTimers();
  await file?.close();
  file = undefined;
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
  rmSync(directory, { recursive: true, force: true });
});

// serve starts a stand-in server and answers with an API to reach it.
async function serve(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  server = createServer({ cert: certificate.cert, key: certificate.key }, handler);
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return new GeneralApi({ origin: `https://localhost:${port}`, clock: Date.now });
}

// sparseFile opens a file of a size that reads as zeros.
async function sparseFile(size: number): Promise<{ handle: FileHandle; size: number }> {
  const at = path.join(directory, "upload.bin");
  writeFileSync(at, "");
  truncateSync(at, size);
  file = await open(at, "r");
  return { handle: file, size };
}

const upload = (api: GeneralApi, handle: FileHandle, size: number) =>
  api.upload(key, {
    path: "/s/builder/main/uploads",
    query: { name: "upload.bin" },
    file: handle,
    size,
    type: "application/octet-stream",
  });

// until waits in real time, which the faked timers leave alone, until a
// condition holds.
async function until(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await delay(10);
  }
}

// tracked says whether a promise has settled, without waiting for it.
function tracked<T>(promise: Promise<T>): { promise: Promise<T>; settled: () => boolean } {
  let done = false;
  const settle = () => {
    done = true;
  };
  promise.then(settle, settle);
  return { promise, settled: () => done };
}

describe("a request", () => {
  it("fails once the server has not answered in its time and the wait's", async () => {
    let asked = false;
    const api = await serve(() => (asked = true));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = tracked(
      api.request(key, { method: "GET", path: "/s/builder/main/wait", wait: 20_000 }),
    );
    await until(() => asked);
    await vi.advanceTimersByTimeAsync(answerTimeout + 20_000 - 1);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call.promise).rejects.toBeInstanceOf(BridgeError);
  });

  // A connection Node opens for a request cancelled before it starts goes to
  // the agent unused, where it can hold the process open: a bridge whose host
  // closed its input while a call was starting would not exit. So such a
  // request opens no connection at all.
  it("opens no connection for a call cancelled before it starts", async () => {
    await serve(() => undefined);
    const { port } = server?.address() as { port: number };
    const opened: (number | undefined)[] = [];
    server?.on("connection", (socket: Socket) => opened.push(socket.remotePort));
    // At an IP address, so a connection the call opened would connect at
    // once, with no lookup first.
    const api = new GeneralApi({
      origin: `https://localhost:${port}`,
      connectAddress: { host: "127.0.0.1", port },
      clock: Date.now,
    });
    const call = api.request(key, {
      method: "GET",
      path: "/s/builder/main/threads",
      signal: AbortSignal.abort(),
    });
    await expect(call).rejects.toBeInstanceOf(BridgeError);
    // A connection opened once the call has failed reaches the server after
    // any the call opened.
    const probe = connect(port, "127.0.0.1");
    await once(probe, "connect");
    const probePort = probe.localPort;
    await until(() => opened.includes(probePort));
    probe.destroy();
    expect(opened).toEqual([probePort]);
  });

  it("refuses a JSON answer whose Content-Length exceeds maxAnswerBytes", async () => {
    const api = await serve((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/json",
        "content-length": String(maxAnswerBytes + 1),
        [generalApiHeader]: String(generalApi.version),
      });
      response.flushHeaders();
    });
    await expect(
      api.request(key, { method: "GET", path: "/s/builder/main/threads" }),
    ).rejects.toBeInstanceOf(BridgeError);
  });

  it("refuses a chunked JSON answer that streams past maxAnswerBytes", async () => {
    const piece = Buffer.alloc(1024 * 1024, 0x20);
    const api = await serve((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/json",
        [generalApiHeader]: String(generalApi.version),
      });
      let sent = 0;
      const pump = () => {
        while (!response.destroyed && sent <= maxAnswerBytes + piece.length) {
          sent += piece.length;
          if (!response.write(piece)) {
            response.once("drain", pump);
            return;
          }
        }
        if (!response.destroyed) {
          response.end();
        }
      };
      pump();
    });
    await expect(
      api.request(key, { method: "GET", path: "/s/builder/main/threads" }),
    ).rejects.toBeInstanceOf(AnswerTooLargeError);
  });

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
      api.request(key, { method: "GET", path: "/t/1", query: { after: 0, limit: pageSize } }),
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
        api.request(key, { method: "GET", path: "/t/1", query: { after: 0, limit: pageSize } }),
      ),
    ).rejects.toBeInstanceOf(AnswerTooLargeError);
    expect(requestedLimits).toEqual([4, 2, 1]);
  });
});

describe("an upload", () => {
  it("is abandoned once its bytes stop moving for the idle limit", async () => {
    let received = 0;
    // Reads a little of the body, then nothing more and never answers.
    const api = await serve((request) => {
      request.once("data", (chunk: Buffer) => {
        received += chunk.length;
        request.pause();
      });
    });
    const { handle, size } = await sparseFile(maxFileBytes);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = tracked(upload(api, handle, size));
    // In real time, until the socket's buffers are full and nothing moves.
    await until(() => received > 0);
    await delay(500);
    await vi.advanceTimersByTimeAsync(transferIdle - 1);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call.promise).rejects.toBeInstanceOf(BridgeError);
  });

  it("has no total deadline while its bytes keep moving", async () => {
    let request: IncomingMessage | undefined;
    let received = 0;
    let readTo = 0;
    // Reads the body only as far as the test says, then answers once it ends.
    const api = await serve((incoming, response) => {
      request = incoming;
      incoming.pause();
      incoming.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received >= readTo) {
          incoming.pause();
        }
      });
      incoming.on("end", () => {
        response.writeHead(200, { [generalApiHeader]: String(generalApi.version) });
        response.end(JSON.stringify({ stored: received }));
      });
    });
    // readSome reads 16 MiB, in real time, and lets the bridge send more in
    // their place.
    const { handle, size } = await sparseFile(maxFileBytes);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = tracked(upload(api, handle, size));
    const readSome = async () => {
      await until(() => request !== undefined);
      readTo = received + 16 * 1024 * 1024;
      request?.resume();
      await until(() => received >= readTo || call.settled());
      await delay(200);
    };
    for (let i = 0; i < 3; i++) {
      await readSome();
      await vi.advanceTimersByTimeAsync(transferIdle - 1000);
    }
    expect(call.settled()).toBe(false);
    readTo = Infinity;
    request?.resume();
    expect(await call.promise).toEqual({ stored: size });
  });

  it("has its answer's time and the file's size at the drain floor once its bytes are written", async () => {
    let received = 0;
    let ended = false;
    // Takes the body as fast as it comes, as the buffers on a slow link do
    // before the server behind them has read it, and never answers.
    const api = await serve((request) => {
      request.on("data", (chunk: Buffer) => (received += chunk.length));
      request.on("end", () => (ended = true));
    });
    const { handle, size } = await sparseFile(4 * 1024 * 1024);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const call = tracked(upload(api, handle, size));
    // In real time, until every byte is written and taken.
    await until(() => ended);
    await delay(200);
    expect(received).toBe(size);
    // 30 seconds, and 64 more for 4 MiB at 64 KiB a second.
    const limit = answerTimeout + (size / uploadDrainFloor) * 1000;
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call.promise).rejects.toBeInstanceOf(BridgeError);
  });

  it("is cut off by the server's listener with a 408 that reads as the server's own refusal", async () => {
    // The listener's own deadlines, here with an idle limit of a fifth of a
    // second, before a route that never reads the body.
    const deadlines = new Deadlines({
      limits: { bodyIdle: 200, request: 60_000 },
      securityHeaders: () => new Map([["x-content-type-options", "nosniff"]]),
    });
    const api = await serve((request, response) => deadlines.track(request, response));
    deadlines.start();
    try {
      const { handle, size } = await sparseFile(maxFileBytes);
      const failure = await upload(api, handle, size).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ApiFailure);
      expect((failure as ApiFailure).body.error.code).toBe("invalid_input");
    } finally {
      deadlines.stop();
    }
  });

  it("destroys the file read stream when the server refuses early", async () => {
    const api = await serve((_request, response) => {
      response.writeHead(401, {
        "content-type": "application/json",
        [generalApiHeader]: String(generalApi.version),
      });
      response.end(JSON.stringify({ error: { code: "unauthenticated", message: "refused" } }));
    });
    let pushed = false;
    const stream = new Readable({
      read() {
        if (!pushed) {
          pushed = true;
          // Push a first chunk so Node flushes the request headers, then leave
          // the rest of the body open until the early refusal tears it down.
          this.push(Buffer.alloc(16));
        }
      },
    });
    const fakeHandle = { createReadStream: () => stream } as unknown as FileHandle;
    await expect(upload(api, fakeHandle, 1024)).rejects.toBeInstanceOf(ApiFailure);
    expect(stream.destroyed).toBe(true);
  });

  it("reports a local file read error without claiming the server is unreachable", async () => {
    const api = await serve((request) => {
      request.resume();
    });
    const ioError = Object.assign(new Error("input/output error"), { code: "EIO" });
    const stream = new Readable({
      read() {
        queueMicrotask(() => this.destroy(ioError));
      },
    });
    const fakeHandle = { createReadStream: () => stream } as unknown as FileHandle;
    const failure = await upload(api, fakeHandle, 1024).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BridgeError);
    expect((failure as BridgeError).message).toContain("EIO");
    expect((failure as BridgeError).message).not.toContain(api.origin);
  });

  it("reports a dropped early response as a server failure rather than a file read error", async () => {
    const api = await serve((_request, response) => {
      response.writeHead(413, {
        "content-type": "application/json",
        "content-length": "256",
        [generalApiHeader]: String(generalApi.version),
      });
      response.write('{"error":', () => setTimeout(() => response.socket?.destroy(), 50));
    });
    let pushed = false;
    const stream = new Readable({
      read() {
        if (!pushed) {
          pushed = true;
          this.push(Buffer.alloc(16));
        }
      },
    });
    const fakeHandle = { createReadStream: () => stream } as unknown as FileHandle;
    const failure = await upload(api, fakeHandle, 1024).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BridgeError);
    expect((failure as BridgeError).message).toContain(api.origin);
    expect((failure as BridgeError).message).not.toContain("ERR_STREAM_PREMATURE_CLOSE");
    expect(stream.destroyed).toBe(true);
  });
});

describe("a download", () => {
  // answerSlowly answers 200 with a body of the length given, sending a byte
  // each time the test calls send.
  async function answerSlowly(length: number) {
    let response: ServerResponse | undefined;
    const api = await serve((_, answer) => {
      answer.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-length": String(length),
        [generalApiHeader]: String(generalApi.version),
      });
      answer.flushHeaders();
      response = answer;
    });
    const send = async () => {
      await until(() => response !== undefined);
      response?.write("x");
      await delay(100);
    };
    return { api, send };
  }

  const download = (api: GeneralApi, into: Writable) =>
    api.download(key, { path: "/t/1/messages/1/files/a.txt" }, into);

  it("is abandoned once its bytes stop arriving for the idle limit", async () => {
    const { api, send } = await answerSlowly(10);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const into = new PassThrough();
    into.resume();
    const call = tracked(download(api, into));
    await send();
    await vi.advanceTimersByTimeAsync(transferIdle - 1);
    expect(call.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call.promise).rejects.toBeInstanceOf(BridgeError);
  });

  it("has no total deadline while its bytes keep arriving", async () => {
    const { api, send } = await answerSlowly(4);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const into = new PassThrough();
    const chunks: Buffer[] = [];
    into.on("data", (chunk: Buffer) => chunks.push(chunk));
    const call = tracked(download(api, into));
    for (let i = 0; i < 4; i++) {
      await send();
      await vi.advanceTimersByTimeAsync(transferIdle - 1000);
    }
    expect(await call.promise).toEqual({ size: 4, servedType: "text/plain; charset=utf-8" });
    expect(Buffer.concat(chunks).toString()).toBe("xxxx");
  });

  it("fails when its body ends short of the length the answer states", async () => {
    const api = await serve((_, answer) => {
      answer.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-length": "10",
        [generalApiHeader]: String(generalApi.version),
      });
      // Once the bridge has the answer's start, the connection ends.
      answer.write("short", () => setTimeout(() => answer.socket?.destroy(), 100));
    });
    const into = new PassThrough();
    into.resume();
    await expect(download(api, into)).rejects.toBeInstanceOf(BridgeError);
  });

  it.each([
    ["is over the limit on a file", String(maxFileBytes + 1)],
    ["is not stated", undefined],
  ])("is refused before any of it is written when its length %s", async (_, length) => {
    const api = await serve((_request, answer) => {
      answer.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        ...(length === undefined ? {} : { "content-length": length }),
        [generalApiHeader]: String(generalApi.version),
      });
      answer.end("bytes");
    });
    const into = new PassThrough();
    const chunks: Buffer[] = [];
    into.on("data", (chunk: Buffer) => chunks.push(chunk));
    await expect(download(api, into)).rejects.toBeInstanceOf(BridgeError);
    expect(chunks).toEqual([]);
  });

  it("destroys a 2xx download response whose server version is missing", async () => {
    let closed = false;
    const api = await serve((_request, answer) => {
      answer.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-length": String(1024 * 1024),
      });
      answer.flushHeaders();
      answer.on("close", () => {
        closed = true;
      });
    });
    const into = new PassThrough();
    await expect(download(api, into)).rejects.toBeInstanceOf(BridgeError);
    await until(() => closed);
    expect(closed).toBe(true);
  });

  it("leaves a failure to write what arrives to its caller", async () => {
    const { api, send } = await answerSlowly(4);
    const full = Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    const into = new Writable({ write: (_chunk, _encoding, done) => done(full) });
    const refused = expect(download(api, into)).rejects.toBe(full);
    await send();
    await refused;
  });
});
