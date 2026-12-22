import { ApiFailure, GeneralApi, serverSettings } from "@wayfarerlabs/agention-client";
import { sessionPath } from "@wayfarerlabs/agention-api";
import { parseArgs } from "node:util";
// esbuild copies this import into the bundle, so a built client carries the
// version it was built at.
import packageJson from "../package.json" with { type: "json" };
import { api } from "./api-command.ts";
import { type Command, emit, type Io, OutputError, tell } from "./command.ts";
import { apiKeyCredential, sessionKeyCredential } from "./credentials.ts";
import { download } from "./download.ts";
import { missed, worded } from "./failure.ts";
import { Flags, UsageError } from "./flags.ts";
import { sessions, thread, threads } from "./reads.ts";
import { ack, wait } from "./wait.ts";
import { answer, archive, decline, read, send, start } from "./writes.ts";

const commands: Readonly<Record<string, Command>> = {
  sessions,
  threads,
  thread,
  wait,
  ack,
  start,
  send,
  answer,
  decline,
  read,
  archive,
  download,
  api,
};

const usage = `Usage: agention-cli <command> [options]

Reads and answers your agents' threads on an Agention server, as you, with an
API key you create in Agention's Settings. An agent's session waits for its
messages with wait --as, and its own key.

Commands:
${Object.entries(commands)
  .map(([name, { summary }]) => `  ${name.padEnd(10)}  ${summary}`)
  .join("\n")}

Options:
  --version   Print the version
  -h, --help  Print this help, or a command's after its name

Environment:
  AGENTION_URL           The server's origin, required
  AGENTION_CONNECT       A host and port to connect to in place of the origin's,
                         such as a tunnel's
  AGENTION_API_KEY_FILE  A private file holding the API key
  AGENTION_API_KEY       The API key itself, in place of the file

Exits 0 on success, 2 when the command line is wrong, and 1 on any other failure.
`;

const exitOK = 0;
const exitFailure = 1;
const exitUsage = 2;

const helpOption = { help: { type: "boolean", short: "h" } } as const;

const isCommand = (name: string | undefined): name is string =>
  name !== undefined && Object.hasOwn(commands, name);

// run handles a command line and returns the process exit code. Data goes to
// stdout; everything else goes to stderr. No credential is ever printed.
export async function run(args: readonly string[], io: Io): Promise<number> {
  const [name, ...rest] = args;
  if ((name === "--help" || name === "-h") && isCommand(rest[0])) {
    return run([rest[0], "--help"], io);
  }
  const command = isCommand(name) ? commands[name] : undefined;
  if (command === undefined) {
    return runAlone(args, io);
  }
  const commandUsage = `Usage: agention-cli ${name} ${command.synopsis}\n\n`;
  let about: string | undefined;
  // The session the run acts as, for a command that takes --as.
  let as: string | undefined;
  try {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { ...command.options, ...helpOption },
      allowPositionals: true,
    });
    const flags = new Flags(values);
    if (flags.on("help")) {
      await emit(io, `${commandUsage}${command.summary}.\n\n${command.help}`);
      return exitOK;
    }
    if (positionals.length < (command.takes === "any" ? 1 : command.takes)) {
      throw new UsageError("an argument is missing");
    }
    if (command.takes !== "any" && positionals.length > command.takes) {
      throw new UsageError("there is an extra argument");
    }
    about = command.names?.(positionals, flags);
    as = flags.checked("as", sessionPath);
    const settings = serverSettings(io.environment);
    const credential =
      as === undefined
        ? apiKeyCredential(io.environment)
        : sessionKeyCredential(io.environment, settings.origin, as);
    await command.run({ api: new GeneralApi(settings), credential, io }, positionals, flags);
    return exitOK;
  } catch (error) {
    if (isUsageError(error)) {
      tell(io, `${(error as Error).message}\n\n${commandUsage}See agention-cli ${name} --help.`);
      return exitUsage;
    }
    return failed(io, error, about, as);
  }
}

// failed says why a run failed, unless it was told to stop, or the reader of
// its output is gone. A session whose key was refused is also sent to register,
// which alone says what the operator has to do.
function failed(io: Io, error: unknown, about?: string, as?: string): number {
  if (!io.interrupted.aborted && !(error instanceof OutputError && error.closed)) {
    const refused =
      as !== undefined &&
      error instanceof ApiFailure &&
      error.body.error.code === "unauthenticated";
    const next = refused
      ? ` The register tool's answer for ${as} says what the operator has to do, if anything; ` +
        "tell them, and run this again once it says the session is approved."
      : "";
    tell(io, `${worded(error, about)}${missed(error)}${next}`);
  }
  return exitFailure;
}

// runAlone handles a command line that names no command.
async function runAlone(args: readonly string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      options: { version: { type: "boolean" }, ...helpOption },
      allowPositionals: true,
    });
    if (positionals[0] !== undefined) {
      throw new UsageError(`there is no command ${JSON.stringify(positionals[0])}`);
    }
    if (values.help) {
      await emit(io, usage);
      return exitOK;
    }
    if (values.version) {
      await emit(io, `agention-cli ${packageJson.version}\n`);
      return exitOK;
    }
    throw new UsageError("name a command");
  } catch (error) {
    if (error instanceof OutputError) {
      return failed(io, error);
    }
    tell(io, `${(error as Error).message}\n\n${usage}`);
    return exitUsage;
  }
}

// isUsageError tells a mistake on the command line, the commands' own or
// parseArgs's, from any other failure.
function isUsageError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    error instanceof UsageError || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS_"))
  );
}
