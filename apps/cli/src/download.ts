import { fileName } from "@wayfarerlabs/agention-api";
import { ApiFailure, ClientError, detailOf } from "@wayfarerlabs/agention-client";
import { once } from "node:events";
import { createWriteStream, openSync, rmSync, type WriteStream } from "node:fs";
import { Writable } from "node:stream";
import { type Command, emit, tell } from "./command.ts";
import { threadNumber, UsageError, wholeNumber } from "./flags.ts";
import { shown } from "./text.ts";

export const download: Command = {
  synopsis: "<id> <seq> <name> [options]",
  summary: "Download a file a message carries",
  help: `Names the file by its thread, its message, and its name there, as thread shows
them, and writes it to the current directory under that name. It never replaces
a file.

Options:
  --output PATH       Write it there instead, or to standard output with -;
                      required for a name that starts with a dot
`,
  options: { output: { type: "string" } },
  takes: 3,
  names: ([id, seq, name]) => `the file ${name} of message ${seq} of thread ${id}`,
  async run({ api, credential, io }, [id = "", seq = "", name = ""], flags) {
    const thread = threadNumber(id);
    if (wholeNumber("the message", seq) === 0) {
      throw new UsageError("messages count from 1");
    }
    if (!fileName.safeParse(name).success) {
      throw new UsageError("no message carries a file under this name");
    }
    const request = {
      path: `/t/${thread}/messages/${Number(seq)}/files/${encodeURIComponent(name)}`,
      signal: io.interrupted,
    };
    const output = flags.text("output");
    if (output === "") {
      throw new UsageError("--output is empty");
    }
    if (output === "-") {
      // Standard output stays open for whatever else the process does.
      const into = new Writable({
        write: (chunk: Buffer, _encoding, done) => void emit(io, chunk).then(() => done(), done),
      });
      await api.download(credential, request, into);
      return;
    }
    // Agents choose files' names, so one that would be hidden here, or be
    // read by a program as its settings, needs a path of the caller's own.
    if (output === undefined && name.startsWith(".")) {
      throw new UsageError("--output is required for a name that starts with a dot");
    }
    const at = output ?? name;
    let fd: number;
    try {
      // Fails when anything is there already, a symlink included.
      fd = openSync(at, "wx");
    } catch (error) {
      throw detailOf(error) === "EEXIST"
        ? new Error(`${at} already exists; name another path with --output`)
        : unwritable(at, error);
    }
    const into = createWriteStream(at, { fd });
    let size: number;
    try {
      ({ size } = await api.download(credential, request, into));
    } catch (error) {
      if (!(await discard(into, at))) {
        tell(io, `An incomplete file is left at ${at}.`);
      }
      throw error instanceof ApiFailure || error instanceof ClientError
        ? error
        : unwritable(at, error);
    }
    await emit(io, shown(`Wrote ${at}, ${size} bytes.\n`));
  },
};

// discard closes a file begun and removes it, and says whether it could.
async function discard(into: WriteStream, at: string): Promise<boolean> {
  into.destroy();
  if (!into.closed) {
    await once(into, "close").catch(() => undefined);
  }
  try {
    rmSync(at, { force: true });
    return true;
  } catch {
    return false;
  }
}

const unwritable = (at: string, error: unknown) =>
  new Error(`${at} cannot be written (${detailOf(error)})`);
