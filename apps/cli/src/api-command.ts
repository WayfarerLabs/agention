import { detailOf, mayHaveLanded } from "@wayfarerlabs/agention-client";
import { readFileSync } from "node:fs";
import { call, type Command, emit, type Io, tell } from "./command.ts";
import { readAll, UsageError } from "./flags.ts";
import { json } from "./text.ts";

export const api: Command = {
  synopsis: "<method> <path> [options]",
  summary: "Call any JSON operation of the general API that a key may call",
  help: `Prints the answer's JSON. The path is an operation's in the API reference, with
its query, such as '/threads/counts?status=open'; an /api before it is optional.
Operations that take or answer a file's bytes have commands of their own:
download, and --attach.

Options:
  --data JSON         A POST's body: JSON, @FILE to read a file, or - to read
                      standard input
`,
  options: { data: { type: "string" } },
  takes: 2,
  names: ([, path]) => String(path),
  async run(context, [given = "", path = ""], flags) {
    const method = given.toUpperCase();
    if (method !== "GET" && method !== "POST") {
      throw new UsageError("the method is GET or POST, all the general API uses");
    }
    const data = flags.text("data");
    if (data !== undefined && method === "GET") {
      throw new UsageError("--data goes with POST");
    }
    const to = operationPath(path);
    const body = data === undefined ? undefined : await bodyOf(context.io, data);
    let answer: unknown;
    try {
      answer = await call(context, { method, path: to, body });
    } catch (error) {
      if (method === "POST" && mayHaveLanded(error)) {
        tell(
          context.io,
          "The call may have taken effect. Repeating a write with the same request_id in its " +
            "body is safe; otherwise check before repeating it.",
        );
      }
      throw error;
    }
    await emit(context.io, json(answer));
  },
};

// operationPath gives a general API path below /api, with its query, or
// refuses one that would take the key anywhere else: one with dot segments,
// which a server on the way may resolve even when they are encoded, one that
// ends up outside /api/, or the web UI's own mount below it.
export function operationPath(given: string): string {
  const refused = new UsageError(
    "the path is one of the general API's, such as /threads, without . or .. segments",
  );
  let segments: string[];
  let url: URL;
  try {
    segments = decodeURIComponent(given.split("?")[0] as string).split(/[/\\]/);
    url = new URL(given.startsWith("/api/") ? given : `/api${given}`, "https://agention.invalid");
  } catch {
    throw refused;
  }
  if (!given.startsWith("/") || segments.some((each) => each === "." || each === "..")) {
    throw refused;
  }
  if (!url.pathname.startsWith("/api/") || /^\/api\/+web(\/|$)/i.test(decodeURI(url.pathname))) {
    throw refused;
  }
  return url.pathname.slice("/api".length) + url.search;
}

async function bodyOf(io: Io, data: string): Promise<unknown> {
  let text = data;
  if (data === "-") {
    text = await readAll(io);
  } else if (data.startsWith("@")) {
    try {
      text = readFileSync(data.slice(1), "utf8");
    } catch (error) {
      throw new Error(`${data.slice(1)} cannot be read (${detailOf(error)})`);
    }
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError("--data is not JSON");
  }
}
