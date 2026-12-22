import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  ClientError,
  GeneralApi,
  type ServerEnvironment,
  serverSettings,
  type ServerSettings,
} from "@wayfarerlabs/agention-client";
import { homedir } from "node:os";
import path from "node:path";
import packageJson from "../package.json" with { type: "json" };
import { bridgeErrorOf, settingProblem } from "./errors.ts";
import { Session, type SessionEnvironment } from "./session.ts";
import { StatusReminder } from "./status-reminder.ts";
import { type Connection, registerTools } from "./tools.ts";

// The variables the bridge reads: how to reach the server, and the names of
// the session an agent host runs, which register's arguments override.
export interface BridgeEnvironment extends ServerEnvironment, SessionEnvironment {}

export interface BridgeOptions {
  environment: BridgeEnvironment;
  // The home directory, under which the session's key lives.
  home: string;
  // The clock tokens are minted and the status reminder is timed by, in Unix
  // milliseconds, which tests replace.
  clock?: () => number;
}

// The skill's first rule, which the bridge gives every agent host when it
// connects, so the agent has it before the plugin's skill loads. Codex shows
// only the first 250 characters until the agent loads the tools, so it stays
// within that.
export const instructions =
  "Ask your user every question, decision or approval in Agention, and never wait at your " +
  "terminal for an answer: no question tool that waits (AskUserQuestion, request_user_input), " +
  "no ending your turn to wait. Load the agention skill first.";

// createBridge builds the bridge's MCP server for one agent session. A setting
// the bridge cannot work with does not stop it: every tool answers with what
// the operator must change, so the agent can tell them.
export function createBridge(options: BridgeOptions): McpServer {
  const server = new McpServer(
    { name: "agention", version: packageJson.version },
    { capabilities: { tools: {} }, instructions },
  );
  registerTools(server, connect(options));
  return server;
}

function connect(options: BridgeOptions): Connection {
  const { environment, home } = options;
  // The key file's path appears in messages, so a home no file system would
  // take is refused before it can make one long.
  if (home === "" || !path.isAbsolute(home) || Buffer.byteLength(home) > 4096) {
    return {
      problem: settingProblem(
        "HOME is not an absolute directory of at most 4,096 bytes, under which the bridge keeps " +
          "the session's key",
        "set HOME to an absolute directory of at most 4,096 bytes",
      ),
    };
  }
  let settings: ServerSettings;
  try {
    settings = serverSettings(environment);
  } catch (error) {
    if (error instanceof ClientError) {
      return { problem: bridgeErrorOf(error) };
    }
    throw error;
  }
  const clock = options.clock ?? Date.now;
  const api = new GeneralApi(settings);
  return {
    api,
    session: new Session({ api, home, environment, clock }),
    home,
    statusReminder: new StatusReminder(clock),
  };
}

// serveStdio runs the bridge for the agent host that started this process,
// on its standard input and output, and resolves once the host closes them.
// It serves the protocol revisions hosts negotiate with initialize.
export async function serveStdio(): Promise<void> {
  const server = createBridge({ environment: process.env, home: homedir() });
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
  });
  await server.connect(new StdioServerTransport());
  await closed;
}
