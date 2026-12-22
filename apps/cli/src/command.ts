import {
  type ApiRequest,
  type Credential,
  detailOf,
  type GeneralApi,
} from "@wayfarerlabs/agention-client";
import type { ParseArgsOptionsConfig } from "node:util";
import type { Flags } from "./flags.ts";
import { json, redacted, shown } from "./text.ts";

// Where a command writes: a string or bytes, calling done once they are
// taken or cannot be, as a Node stream does.
export interface Output {
  write(chunk: string | Uint8Array, done?: (error?: Error | null) => void): unknown;
}

// What a run of the client works with, which tests replace. interrupted
// aborts when the run is told to stop, so it ends its requests and removes
// what it left half done.
export interface Io {
  stdin: AsyncIterable<Uint8Array | string>;
  stdout: Output;
  stderr: Output;
  environment: NodeJS.ProcessEnv;
  interrupted: AbortSignal;
}

// What a command acts through: the server's API, the credential it calls
// with, and where it reads and writes.
export interface Context {
  api: GeneralApi;
  credential: Credential;
  io: Io;
}

// A command: what follows its name on the command line, one line on what it
// does, its help, its options beside --help, how many arguments it takes,
// what "not found" is about when the server answers so, and what runs it.
export interface Command {
  synopsis: string;
  summary: string;
  help: string;
  options: ParseArgsOptionsConfig;
  takes: number | "any";
  names?: (args: string[], flags: Flags) => string | undefined;
  run(context: Context, args: string[], flags: Flags): Promise<void>;
}

export const jsonOption = { json: { type: "boolean" } } as const;
export const jsonHelp = "  --json              Print the API's own JSON\n";

// call makes a request, which ends when the run is interrupted, or sooner by
// a signal of the request's own.
export async function call<T>({ api, credential, io }: Context, request: ApiRequest): Promise<T> {
  const signals = [io.interrupted, ...(request.signal === undefined ? [] : [request.signal])];
  return (await api.request(credential, { ...request, signal: AbortSignal.any(signals) })) as T;
}

// Standard output did not take what was written to it. closed says that its
// reader is gone, as head's is once it has read enough.
export class OutputError extends Error {
  readonly closed: boolean;

  constructor(error: unknown) {
    super(`standard output cannot be written (${detailOf(error)})`);
    this.closed = detailOf(error) === "EPIPE";
  }
}

// emit writes to standard output and resolves once it is taken.
export function emit(io: Io, chunk: string | Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      io.stdout.write(chunk, (error) => (error ? reject(new OutputError(error)) : resolve()));
    } catch (error) {
      reject(new OutputError(error));
    }
  });
}

// print writes an answer: as JSON with --json, else as the text given.
export function print(
  { io }: Context,
  flags: Flags,
  answer: unknown,
  text: () => string,
): Promise<void> {
  return emit(io, flags.on("json") ? json(answer) : shown(text()));
}

// tell writes a line about the run itself to standard error.
export function tell(io: Io, message: string): void {
  io.stderr.write(`agention-cli: ${shown(redacted(message))}\n`);
}
