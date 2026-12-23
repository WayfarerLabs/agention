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

// operationPath gives a general API path below /api, with its query, or refuses
// one that would take the key anywhere else. It allows only what goes out as it
// was given: no fragment, control character, backslash in the path, or space at
// the end, which a URL drops or changes. Then it judges the path's segments as
// a server on the way might read them, decoded and split at either slash: none
// may climb, and the first may not be the web UI's own mount.
export function operationPath(given: string): string {
  const refused = new UsageError(
    "the path is one of the general API's, such as /threads, without . or .. segments, a " +
      "backslash, a fragment, or a space at the end",
  );
  const below = given.replace(/^\/api(?=[/?]|$)/, "");
  const asked = below.split("?")[0] as string;
  if (!given.startsWith("/") || /[\p{Cc}#]| $/u.test(given) || asked.includes("\\")) {
    throw refused;
  }
  let segments: string[];
  try {
    segments = decodeURIComponent(asked)
      .split(/[/\\]/)
      .filter((each) => each !== "");
  } catch {
    throw refused;
  }
  const climbs = segments.some((each) => each === "." || each === "..");
  if (climbs || segments[0] === undefined || segments[0].toLowerCase() === "web") {
    throw refused;
  }
  return below;
}

async function bodyOf(io: Io, data: string): Promise<unknown> {
  if (data === "@") {
    throw new UsageError("--data @ names no file");
  }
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
