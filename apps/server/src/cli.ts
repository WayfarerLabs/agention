// esbuild copies this import into the bundle, so a built server carries the
// version it was built at.
import packageJson from "../package.json" with { type: "json" };
import {
  auditRetentionDays,
  canonicalOrigin,
  name,
  quoted,
  refusedSinkFix,
} from "@wayfarerlabs/agention-api";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, type ParseArgsConfig } from "node:util";
import type { SinkKind } from "./audit/actions.ts";
import {
  forgetSink,
  holdsAnyCursor,
  sinkKinds,
  SkipEventError,
  skipEvent,
} from "./audit/cursors.ts";
import { AuditDispatcher } from "./audit/dispatcher.ts";
import { auditFlags, givenWindows, openSinks } from "./audit/serve-options.ts";
import { savedRetentionDays } from "./audit/settings.ts";
import { issuePasskeyLink, passkeyLinkLifetime } from "./auth/passkey-links.ts";
import { UsageError, wholeNumberFlag } from "./cli-flags.ts";
import { BackupError, backupDatabase } from "./database/backup.ts";
import { Database, DatabaseOpenError } from "./database/database.ts";
import { createApp, securityHeaderValues } from "./http/app.ts";
import { TrustedProxies } from "./http/client-address.ts";
import { grantable } from "./http/general-operations.ts";
import { ListenerConfigError, listen, planListener } from "./http/listener.ts";
import { PushSender } from "./push/sender.ts";
import { settlePushKey } from "./push/vapid.ts";
import {
  createStore,
  deliverTestsRegularly,
  findOperator,
  serverName,
  storedName,
  storeName,
  sweepRegularly,
  wakeSnoozesRegularly,
} from "./store/index.ts";
import { readVoiceEnvironment, VoiceEnvironmentError } from "./transcription/environment.ts";

const usage = `Usage: agention <command> [options]

Commands:
  serve         Run the server
  passkey-link  Print a one-use link that registers the operator's passkeys
  backup        Write a consistent copy of the server's database
  audit         Manage the audit log's sinks
  version       Print the Agention version

Run agention <command> --help for a command's options.

Options:
  -h, --help  Print this help
`;

const serveUsage = `Usage: agention serve --data DIR --origin URL [options]

Options:
  --data DIR                The data directory, private to this user
  --origin URL              The HTTPS origin people and agents reach the server
                            at
  --listen ADDR             The IP address and port to listen on (default
                            127.0.0.1:8080)
  --tls-cert FILE           The TLS certificate chain, in PEM; needs --tls-key
  --tls-key FILE            The TLS private key, in PEM; needs --tls-cert
  --allow-plain-http        Allow plain HTTP on a non-loopback address
  --trusted-proxy ADDR      A proxy in front of the server, by IP address or
                            range, such as 127.0.0.1 or 10.0.0.0/8, whose
                            X-Forwarded-For names the client the audit log
                            records; repeat it for each (default none)
  --quiet-minutes N         Minutes, 1 to 10080, after which a session not seen
                            is quiet (default 15)
  --name NAME               The server's name, 1 to 40 characters, which its
                            web UI shows as its title and its passkeys carry;
                            set by the first start that serves (default
                            Agention), and never changed after
  --api-docs                Serve the API's documentation, without sign-in, at
                            /docs/api/ and its OpenAPI document at
                            /docs/api/openapi.json
  --audit-stdout            Write each audit event to standard output as a JSON
                            line; the server writes nothing else there
  --audit-dir DIR           Write audit events to DIR/audit.jsonl, renamed for
                            its UTC day to audit-YYYY-MM-DD.jsonl at the first
                            write of a later day; DIR is made with mode 0700,
                            or refused if any other user has access to it
  --audit-group NAME        Make DIR 0750 and its files 0640 in group NAME, for
                            a collector that runs as its own user; needs
                            --audit-dir, and this user in the group
  --audit-keep-days N       The renamed audit files to keep, 1 to 3650, or 0
                            to keep every one (default 0); needs --audit-dir
  --audit-otlp URL          Send audit events as OTLP/HTTP JSON to URL, the
                            full logs URL, such as a collector's
                            https://otel.example:4318/v1/logs; plain http only
                            to localhost or an IP address on your own
                            network; secrets go in the headers, never the URL
  --audit-retention-days N  Days, 1 to 36500, after which an audit event every
                            sink has received is removed, or 0 to keep events
                            forever; with no sink, only once the web UI has
                            warned of it for 5 days. Left out, the value saved
                            in Settings, else 30
  -h, --help                Print this help

Environment, read once at start, each optional; each supplies one field of
Settings' voice exactly as entering it there would, and Settings show it as
set by the server's environment:
  AGENTION_TRANSCRIPTION_URL    The transcription provider's base URL
  AGENTION_TRANSCRIPTION_MODEL  The provider's model
  AGENTION_TRANSCRIPTION_KEY    The provider's key; needs
                                AGENTION_TRANSCRIPTION_URL

Also read once at start, for --audit-otlp:
  AGENTION_AUDIT_OTLP_HEADERS   Headers sent with each request, such as a
                                vendor's key, as name=value pairs separated by
                                commas, each value percent-encoded
`;

const passkeyLinkUsage = `Usage: agention passkey-link --data DIR --origin URL [--operator-name NAME]

The first link creates the operator; using each later one replaces the
operator's passkeys, signs out their browsers, ends their devices'
notifications, and revokes their API keys. Issuing one revokes every unused
link.
To add a passkey beside the others, use Settings in the web UI instead.

Options:
  --data DIR            The server's data directory
  --origin URL          The server's HTTPS origin, as given to agention serve
  --operator-name NAME  The operator's name, for the link that creates them
                        (default operator)
  -h, --help            Print this help
`;

const backupUsage = `Usage: agention backup --data DIR FILE

Writes a consistent copy of the database in the data directory to FILE,
whether the server is running or not, and checks it. It never changes what
the database holds; SQLite may leave an empty -wal and a -shm file beside a
database no server has open. FILE must not exist, nor be a file SQLite keeps
beside the database, and its directory must belong to this user
with mode 0700, since the copy holds the instance's key and the passkeys'
records. The copy is created with mode 0600.

To restore a copy, stop the server, move agention.db and its -wal and -shm
files out of the data directory, copy the backup in as agention.db with
mode 0600, and start the server.

Options:
  --data DIR  The server's data directory
  -h, --help  Print this help
`;

const auditUsage = `Usage: agention audit <command> [options]

Commands:
  forget-sink  Remove an audit sink's cursor, so retention no longer waits for it
  skip-event   Move a paused audit sink past the one event its destination
               refused

Run agention audit <command> --help for a command's options.
`;

const forgetSinkUsage = `Usage: agention audit forget-sink --data DIR KIND

Removes the cursor of the audit sink of kind KIND (stdout, file, or otlp)
and records that it did in the audit log. A sink's cursor stays when agention
serve stops being given its option, and keeps every event it has not
delivered from retention, so run this for a sink that is gone for good. A
sink still configured starts again from the oldest event kept at the next
start of agention serve. It works whether or not the server is running.

Once the last cursor is forgotten, the retention window saved in Settings,
or else the default of 30 days, removes events past it that no sink
received, once the web UI has warned of them for 5 days, unless agention
serve is given --audit-retention-days; forget-sink then says so on standard
error, unless the window is 0. To keep them longer, lengthen the window in
Settings or set up a sink before forgetting the last one.

Options:
  --data DIR  The server's data directory
  -h, --help  Print this help
`;

const skipEventUsage = `Usage: agention audit skip-event --data DIR KIND

Moves a paused audit sink of kind KIND (otlp, the one kind that pauses) past
the single event its destination refused, so the sink sends it no more, and
records the skip in the audit log, naming the event. A server started since
the refusal may already have that event in flight, so the destination can
still receive it. Use it when a destination refuses one event for good, which
restarting cannot get past.

It acts only on the event agention serve's pause message names, as
"agention audit skip-event --data DIR otlp", which it does when the refused
request held that one event alone and the refusal can be about its content or
size (a 400, 413, or 422); the sink halves a request of several events such
a refusal answers until it holds the one refused. For a sink not paused, or
paused by a refusal that names no single event, it changes nothing; correct
the destination or the sink's options instead. The sink stays paused until the
next start of agention serve, which resumes it from the event after. It works
whether or not the server is running.

Options:
  --data DIR  The server's data directory
  -h, --help  Print this help
`;

// Usage errors exit with a different code than failures, so scripts can tell a
// mistyped command from one that ran and failed.
const exitOK = 0;
const exitFailure = 1;
const exitUsage = 2;

// Where a command writes: its callback, when given, runs once the text has
// been handed to the stream, as the audit log's stdout sink waits for. A
// stream that can fail, as a pipe can, reports its errors to its listener.
export interface Output {
  write(text: string, callback?: (error?: Error | null) => void): unknown;
  on?(event: "error", listener: (error: Error) => void): unknown;
}

export interface Io {
  stdout: Output;
  stderr: Output;
  // Aborts when the process is asked to stop, which ends agention serve.
  stop: AbortSignal;
  // The process's environment, which agention serve reads its voice
  // settings and the OTLP audit sink's headers from.
  env: Readonly<Record<string, string | undefined>>;
}

// The web UI's build, which the server package carries beside the directory
// holding this module: dist/ once built, src/ when run from source.
const webDirectory = fileURLToPath(new URL("../web/", import.meta.url));

const isHelp = (arg: string | undefined) => arg === "-h" || arg === "--help";

type Command = (args: string[], io: Io) => Promise<number>;

// Each command, with its help text.
const commands = new Map<string, [string, Command]>([
  ["serve", [serveUsage, serve]],
  ["passkey-link", [passkeyLinkUsage, passkeyLink]],
  ["backup", [backupUsage, backup]],
  ["audit", [auditUsage, audit]],
  ["version", [usage, version]],
]);

// run dispatches a command line and returns the process exit code. Data goes
// to stdout; diagnostics go to stderr.
export async function run(args: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = args;
  if (command === undefined) {
    io.stderr.write(usage);
    return exitUsage;
  }
  if (isHelp(command)) {
    io.stdout.write(usage);
    return exitOK;
  }
  const entry = commands.get(command);
  if (entry === undefined) {
    io.stderr.write(`agention: unknown command ${JSON.stringify(command)}\n\n${usage}`);
    return exitUsage;
  }
  const [help, handler] = entry;
  if (isHelp(rest[0])) {
    io.stdout.write(help);
    return exitOK;
  }
  try {
    return await handler(rest, io);
  } catch (error) {
    if (
      error instanceof UsageError ||
      error instanceof ListenerConfigError ||
      error instanceof VoiceEnvironmentError
    ) {
      io.stderr.write(`agention ${command}: ${error.message}\n`);
      return exitUsage;
    }
    if (error instanceof DatabaseOpenError) {
      io.stderr.write(`agention ${command}: ${error.message} (${error.reason})\n`);
      return exitFailure;
    }
    if (error instanceof BackupError || error instanceof SkipEventError) {
      io.stderr.write(`agention ${command}: ${error.message}\n`);
      return exitFailure;
    }
    // SQLite's busy or locked, primary codes 5 and 6, once the busy timeout
    // has passed, as a server's long write can hold the database.
    const sqlite = (error as { errcode?: unknown } | null)?.errcode;
    if (typeof sqlite === "number" && [5, 6].includes(sqlite & 0xff)) {
      io.stderr.write(`agention ${command}: the database stayed busy or locked; try again\n`);
      return exitFailure;
    }
    throw error;
  }
}

function parse<T extends NonNullable<ParseArgsConfig["options"]>>(args: string[], options: T) {
  return parseWithPositionals(args, options, 0).values;
}

// parseWithPositionals reads options and exactly the number of positional
// arguments given.
function parseWithPositionals<T extends NonNullable<ParseArgsConfig["options"]>>(
  args: string[],
  options: T,
  count: number,
) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, strict: true, allowPositionals: count > 0 });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (parsed.positionals.length > count) {
    throw new UsageError(`unexpected argument ${JSON.stringify(parsed.positionals[count])}`);
  }
  return parsed;
}

function required(value: string | undefined, flag: string): string {
  if (value === undefined || value === "") {
    throw new UsageError(`${flag} is required`);
  }
  return value;
}

function originFlag(value: string | undefined): string {
  try {
    return canonicalOrigin(required(value, "--origin"));
  } catch (error) {
    throw new UsageError(`--origin: ${(error as Error).message}`);
  }
}

const databaseFile = (data: string) => path.join(data, "agention.db");

// serverLog writes what the server logs, the database's open and the routes'
// failures among it, to stderr, a line each, under the prefix every line of
// the server's own carries.
const serverLog = (io: Io) => (message: string) => io.stderr.write(`agention: ${message}\n`);

// The bounds of --quiet-minutes: a minute, since last seen is kept to the
// minute, up to a week.
const quietMinutes = { min: 1, max: 10_080 };

// quietAfterFlag reads --quiet-minutes as the time in milliseconds after
// which a session not seen is quiet.
function quietAfterFlag(value: string | undefined): number | undefined {
  const minutes = wholeNumberFlag("--quiet-minutes", value, quietMinutes);
  return minutes === undefined ? undefined : minutes * 60_000;
}

// nameFlag reads --name, the server's name, which the first start to serve
// stores and every later one may leave out or repeat.
function nameFlag(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const named = serverName.safeParse(value);
  if (!named.success) {
    throw new UsageError(`--name ${named.error.issues[0]?.message ?? "is not a name"}`);
  }
  return named.data;
}

// renamed refuses a start whose name differs from the one the server keeps.
function renamed(kept: string): UsageError {
  return new UsageError(
    `--name: this server is named ${quoted(kept)}, and a server's name never changes; ` +
      "leave --name out or give that name",
  );
}

async function version(args: string[], io: Io): Promise<number> {
  if (args.length > 0) {
    throw new UsageError(`unexpected argument ${JSON.stringify(args[0])}`);
  }
  io.stdout.write(`agention ${packageJson.version}\n`);
  return exitOK;
}

// agention serve's options, as it parses them.
export const serveOptions = {
  data: { type: "string" },
  origin: { type: "string" },
  listen: { type: "string", default: "127.0.0.1:8080" },
  "tls-cert": { type: "string" },
  "tls-key": { type: "string" },
  "allow-plain-http": { type: "boolean", default: false },
  "trusted-proxy": { type: "string", multiple: true },
  "quiet-minutes": { type: "string" },
  name: { type: "string" },
  "api-docs": { type: "boolean", default: false },
  "audit-stdout": { type: "boolean", default: false },
  "audit-dir": { type: "string" },
  "audit-group": { type: "string" },
  "audit-keep-days": { type: "string" },
  "audit-otlp": { type: "string" },
  "audit-retention-days": { type: "string" },
} as const satisfies NonNullable<ParseArgsConfig["options"]>;

async function serve(args: string[], io: Io): Promise<number> {
  const flags = parse(args, serveOptions);
  const data = required(flags.data, "--data");
  const origin = originFlag(flags.origin);
  const quietAfter = quietAfterFlag(flags["quiet-minutes"]);
  const auditOptions = auditFlags(flags, io.env);
  const auditWindows = givenWindows(auditOptions);
  const givenName = nameFlag(flags.name);
  const trustedProxies = new TrustedProxies(flags["trusted-proxy"]);
  const voiceEnvironment = readVoiceEnvironment(io.env);
  const plan = planListener({
    listen: flags.listen,
    tlsCert: flags["tls-cert"],
    tlsKey: flags["tls-key"],
    allowPlainHttp: flags["allow-plain-http"],
  });
  let tls: { cert: Buffer; key: Buffer } | undefined;
  if (plan.tls !== undefined) {
    try {
      tls = { cert: readFileSync(plan.tls.certFile), key: readFileSync(plan.tls.keyFile) };
    } catch (error) {
      io.stderr.write(`agention serve: cannot read the TLS files: ${(error as Error).message}\n`);
      return exitFailure;
    }
  }

  // The audit sinks are opened first, so a directory the private-file rule
  // refuses stops the start before the database is touched.
  const sinks = openSinks(auditOptions, io.stdout);
  if (typeof sinks === "string") {
    io.stderr.write(`agention serve: ${sinks}\n`);
    return exitFailure;
  }
  const log = serverLog(io);
  let db: Database;
  try {
    db = Database.open(databaseFile(data), { log });
  } catch (error) {
    await Promise.all(sinks.map((sink) => sink.close()));
    throw error;
  }
  // Stopping ends the long polls, so the listener drains within its grace.
  // Shutdown stops the sender only after that, so a request that clears a
  // mark while it drains still has its close sent, and the wake pass stops
  // just before it, so no wake commits a notified mark the sender would
  // then not send.
  const stopping = new AbortController();
  const shutdown = new AbortController();
  let sweeps: ReturnType<typeof sweepRegularly> | undefined;
  let deliveries: ReturnType<typeof deliverTestsRegularly> | undefined;
  let wakes: ReturnType<typeof wakeSnoozesRegularly> | undefined;
  // Agents' messages are checked for notifications, and notifications and
  // closes sent, once the sender exists, which it does before the server
  // listens.
  let sender: PushSender | undefined;
  const store = createStore(db, {
    ...(quietAfter === undefined ? {} : { quietAfter }),
    afterAgentMessage: (message) => sender?.afterAgentMessage(message),
    afterNotifiedCleared: (cleared) => sender?.afterNotifiedCleared(cleared),
    grantableScopes: grantable,
  });
  const dispatcher = new AuditDispatcher(store, sinks, { log });
  let started = false;
  try {
    // The server's name is the stored one or, on a new database, the one
    // given, Agention without one. A later start may repeat it but never
    // change it.
    const stored = storedName(db);
    if (stored !== undefined && givenName !== undefined && givenName !== stored) {
      throw renamed(stored);
    }
    const name = stored ?? givenName ?? "Agention";
    // The push key is made by the first start that finds none, and kept.
    const pushKey = settlePushKey(db);
    sender = new PushSender({ store, key: pushKey, log, shutdown: shutdown.signal });
    // Each sink has its cursor before the first prune, so a sink new to the
    // database receives every event retained when it starts.
    dispatcher.start();
    started = true;
    // Before the server listens, no upload is arriving, so the first sweep
    // removes every one a crash or a failed abort left unfinished.
    sweeps = sweepRegularly(store, log, { auditWindows });
    await sweeps.first;
    // Test messages that fell due while the server was down are delivered
    // now, and the rest as they fall due.
    deliveries = deliverTestsRegularly(store, log);
    const app = createApp({
      store,
      origin,
      name,
      webRoot: webDirectory,
      voiceEnvironment,
      shutdown: stopping.signal,
      log,
      apiDocs: flags["api-docs"],
      pushPublicKey: pushKey.publicKey,
      auditSinks: sinks.map((sink) => sink.kind),
      auditWindows,
      trustedProxies,
    });
    let listening;
    try {
      listening = await listen(app, plan.address, tls, () => securityHeaderValues(origin));
    } catch (error) {
      io.stderr.write(
        `agention serve: cannot listen on ${flags.listen}: ${(error as Error).message}\n`,
      );
      return exitFailure;
    }
    try {
      // The name is stored only once the server is listening, so a start that
      // fails before serving leaves it unset. Of starts racing to serve a new
      // database, the first to store its name keeps it; one with the same name
      // serves too, and one with another stops.
      const kept = storeName(db, name);
      if (kept !== name) {
        // A start that gave another name is refused for it; one that gave
        // none made no usage error, and fails.
        if (givenName !== undefined) {
          throw renamed(kept);
        }
        io.stderr.write(
          `agention serve: this server is named ${quoted(kept)} by a start that served first; ` +
            "start it again\n",
        );
        return exitFailure;
      }
      // Snoozes that fell due while the server was down end now, and the rest
      // as they fall due, each one still in effect notifying as its check
      // decides, through the sender: only once the server serves, so a start
      // that fails before serving ends none.
      wakes = wakeSnoozesRegularly(store, log, sender.afterWake);
      const { host, port } = listening.address;
      const scheme = tls === undefined ? "http" : "https";
      io.stderr.write(
        `agention: serving ${origin} on ${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}\n`,
      );
      if (!io.stop.aborted) {
        await new Promise((resolve) => io.stop.addEventListener("abort", resolve, { once: true }));
      }
      io.stderr.write("agention: shutting down\n");
    } finally {
      stopping.abort();
      try {
        await listening.close();
      } finally {
        wakes?.stop();
        shutdown.abort();
      }
    }
    return exitOK;
  } finally {
    // The loops stop first, then the test messages' deliveries, the wake
    // pass, the sweep, and the database, whatever went wrong before, and the
    // sinks last: a file sink waits for its write under way, which a stalled
    // disk may hold until the service manager ends the process, by when the
    // database is closed and the undelivered events wait in it.
    try {
      if (started) {
        await dispatcher.stop();
      }
    } finally {
      try {
        deliveries?.stop();
        wakes?.stop();
        await sweeps?.stop();
      } finally {
        db.close();
        await Promise.all(sinks.map((sink) => sink.close()));
      }
    }
  }
}

async function passkeyLink(args: string[], io: Io): Promise<number> {
  const flags = parse(args, {
    data: { type: "string" },
    origin: { type: "string" },
    "operator-name": { type: "string" },
  });
  const data = required(flags.data, "--data");
  const origin = originFlag(flags.origin);
  const operatorName = flags["operator-name"] ?? "operator";
  const named = name.safeParse(operatorName);
  if (!named.success) {
    throw new UsageError(`--operator-name ${named.error.issues[0]?.message ?? "is not a name"}`);
  }
  // agention serve creates the database; a link in a database it never opens
  // would be no use.
  if (!existsSync(databaseFile(data))) {
    io.stderr.write(
      `agention passkey-link: ${data} holds no Agention database; start agention serve ` +
        "with it first, or check --data\n",
    );
    return exitFailure;
  }
  const db = Database.open(databaseFile(data), { log: serverLog(io) });
  try {
    const operator = findOperator(db);
    if (operator !== undefined && flags["operator-name"] !== undefined) {
      throw new UsageError(
        `the operator already exists as ${operator.name}; --operator-name applies only to the first link`,
      );
    }
    const token = issuePasskeyLink(createStore(db), operatorName);
    io.stdout.write(`${origin}/link#token=${token}\n`);
    io.stderr.write(
      `Open this link within ${passkeyLinkLifetime / 60_000} minutes; it works once. ` +
        (operator === undefined
          ? `It creates the operator, named ${operatorName}, with a passkey.\n`
          : `It replaces ${operator.name}'s passkeys, signs out their browsers, ends their devices' ` +
            "notifications, and revokes their API keys.\n") +
        "Anyone with the link can register a passkey, so keep it private.\n",
    );
    return exitOK;
  } finally {
    db.close();
  }
}

async function backup(args: string[], io: Io): Promise<number> {
  const { values: flags, positionals } = parseWithPositionals(
    args,
    { data: { type: "string" } },
    1,
  );
  const data = required(flags.data, "--data");
  const [file] = positionals;
  if (file === undefined || file === "") {
    throw new UsageError("name the FILE to write the backup to");
  }
  const result = await backupDatabase(databaseFile(data), file);
  io.stdout.write(
    `${result.file}: ${result.bytes} bytes, schema version ${result.schemaVersion}\n`,
  );
  return exitOK;
}

// The audit command's own commands, each with its help text.
const auditCommands = new Map<string, [string, Command]>([
  ["forget-sink", [forgetSinkUsage, forgetSinkCommand]],
  ["skip-event", [skipEventUsage, skipEventCommand]],
]);

async function audit(args: string[], io: Io): Promise<number> {
  const [command, ...rest] = args;
  if (command === undefined) {
    io.stderr.write(auditUsage);
    return exitUsage;
  }
  if (isHelp(command)) {
    io.stdout.write(auditUsage);
    return exitOK;
  }
  const entry = auditCommands.get(command);
  if (entry === undefined) {
    io.stderr.write(`agention audit: unknown command ${JSON.stringify(command)}\n\n${auditUsage}`);
    return exitUsage;
  }
  const [help, handler] = entry;
  if (isHelp(rest[0])) {
    io.stdout.write(help);
    return exitOK;
  }
  return handler(rest, io);
}

// openSinkDatabase reads an audit command's --data and KIND, naming what it
// does to the sink in a usage error, and opens the database, or answers
// undefined, having said so, when the directory holds none.
function openSinkDatabase(
  command: string,
  doing: string,
  args: string[],
  io: Io,
): { db: Database; sink: SinkKind } | undefined {
  const { values: flags, positionals } = parseWithPositionals(
    args,
    { data: { type: "string" } },
    1,
  );
  const data = required(flags.data, "--data");
  const [kind] = positionals;
  const sink = sinkKinds.find((each) => each === kind);
  if (sink === undefined) {
    throw new UsageError(
      `name the KIND of sink to ${doing}: ${sinkKinds.slice(0, -1).join(", ")}, or ${sinkKinds.at(-1)}`,
    );
  }
  if (!existsSync(databaseFile(data))) {
    io.stderr.write(
      `agention audit ${command}: ${data} holds no Agention database; check --data\n`,
    );
    return undefined;
  }
  return { db: Database.open(databaseFile(data), { log: serverLog(io) }), sink };
}

async function forgetSinkCommand(args: string[], io: Io): Promise<number> {
  const opened = openSinkDatabase("forget-sink", "forget", args, io);
  if (opened === undefined) {
    return exitFailure;
  }
  const { db, sink } = opened;
  try {
    const delivered = forgetSink(createStore(db), sink);
    if (delivered === undefined) {
      throw new UsageError(`the ${sink} sink has no cursor to forget; nothing was changed`);
    }
    io.stdout.write(
      `Forgot the ${sink} sink's cursor, which had delivered through sequence ${delivered}.\n`,
    );
    // With no cursor left, the window saved in Settings, else the default,
    // now removes events delivered nowhere, unless serve's option sets
    // another.
    const saved = savedRetentionDays(db);
    if (saved !== 0 && !holdsAnyCursor(db)) {
      const applies =
        saved === null
          ? `default of ${auditRetentionDays.default} days now applies`
          : saved === 1
            ? "1 day saved in Settings now applies"
            : `${saved} days saved in Settings now apply`;
      io.stderr.write(
        `No sink keeps a cursor now. Unless agention serve is given --audit-retention-days, the ` +
          `${applies} to events no sink receives: the database removes each once it is older ` +
          "and the web UI has warned of it for 5 days. To keep them longer, lengthen the window " +
          "in Settings, Audit log, or set up a sink.\n",
      );
    }
    return exitOK;
  } finally {
    db.close();
  }
}

async function skipEventCommand(args: string[], io: Io): Promise<number> {
  const opened = openSinkDatabase("skip-event", "move past its refused event", args, io);
  if (opened === undefined) {
    return exitFailure;
  }
  const { db, sink } = opened;
  try {
    const skip = skipEvent(createStore(db), sink);
    switch (skip.outcome) {
      case "skipped":
        io.stdout.write(
          `Moved the ${sink} sink past sequence ${skip.seq} (event ${skip.uid}), which its ` +
            "destination refused, so it may not reach the destination. The next start of " +
            "agention serve resumes the sink from the event after.\n",
        );
        return exitOK;
      case "skipped_already":
        throw new UsageError(
          `the ${sink} sink is already past sequence ${skip.seq}, the event its destination ` +
            "refused; the next start of agention serve resumes it; nothing was changed",
        );
      case "no_single_event":
        throw new UsageError(
          `the ${sink} sink is paused by an HTTP ${skip.status} that named no single event to ` +
            `skip: ${refusedSinkFix(skip.status)}; nothing was changed`,
        );
      case "not_paused":
        throw new UsageError(
          `the ${sink} sink is not paused, so no event to skip; nothing was changed`,
        );
    }
  } finally {
    db.close();
  }
}
