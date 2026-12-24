// The client run against a real Agention server over TLS, in this process,
// with an API key of its operator's, for the client's tests.
import type { Message, Scope, ThreadSummary, WriteResult } from "@wayfarerlabs/agention-api";
import { KeyFile } from "@wayfarerlabs/agention-client";
import { TestServer } from "@wayfarerlabs/agention-client/test-server";
import type { AgentKey } from "@wayfarerlabs/agention/src/http/test-harness.ts";
import { deliverDueTests } from "@wayfarerlabs/agention/src/store/test-messages.ts";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run } from "./cli.ts";

export const agent = "builder";
export const session = "main";

// What a run printed and how it exited.
export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

// A run still going, with what it has printed so far, and what interrupts it
// as a signal would.
export interface Running {
  readonly stdout: string;
  readonly stderr: string;
  interrupt(): void;
  ended: Promise<Ran>;
}

export interface RunOptions {
  environment?: NodeJS.ProcessEnv;
  // What standard input holds, or what gives it once it is read.
  stdin?: string | (() => string);
  // The code of the error standard output fails every write with.
  unwritable?: string;
}

export class CliHarness extends TestServer {
  // An empty directory for a test's files.
  readonly directory = realpathSync(mkdtempSync(path.join(tmpdir(), "agention-cli-")));
  secret = "";
  keyId = 0;
  #agentKey: AgentKey | undefined;
  #requests = 0;

  // begin starts the server, with an approved session and an API key.
  async begin(scopes: Scope[] = ["sessions:read", "threads:read", "threads:write"]): Promise<this> {
    await this.start();
    this.#agentKey = await this.server.approvedAgent(agent, session);
    const { key, secret } = await this.server.createKey(scopes);
    this.secret = secret;
    this.keyId = key.id;
    return this;
  }

  // running starts the client with its arguments, as a shell would, with this
  // test's directory as its home.
  running(args: string[], options: RunOptions = {}): Running {
    const printed = { stdout: "", stderr: "" };
    const { unwritable } = options;
    const output = (to: "stdout" | "stderr") => ({
      write: (chunk: string | Uint8Array, done?: (error?: Error | null) => void) => {
        if (to === "stdout" && unwritable !== undefined) {
          done?.(Object.assign(new Error("unwritable"), { code: unwritable }));
          return;
        }
        printed[to] += Buffer.from(chunk).toString();
        done?.();
      },
    });
    const interrupted = new AbortController();
    const ended = run(args, {
      stdin: (async function* () {
        yield typeof options.stdin === "function" ? options.stdin() : (options.stdin ?? "");
      })(),
      stdout: output("stdout"),
      stderr: output("stderr"),
      environment: {
        AGENTION_URL: this.origin,
        AGENTION_API_KEY: this.secret,
        HOME: this.directory,
        ...options.environment,
      },
      interrupted: interrupted.signal,
    }).then((code) => ({ code, ...printed }));
    return {
      get stdout() {
        return printed.stdout;
      },
      get stderr() {
        return printed.stderr;
      },
      interrupt: () => interrupted.abort(),
      ended,
    };
  }

  cli(args: string[], options: RunOptions = {}): Promise<Ran> {
    return this.running(args, options).ended;
  }

  // ok runs a command that must succeed and returns its JSON.
  async ok<T>(args: string[], options: RunOptions = {}): Promise<T> {
    const asJson = args[0] === "api" ? args : [...args, "--json"];
    const ran = await this.cli(asJson, options);
    if (ran.code !== 0) {
      throw new Error(`agention-cli ${args.join(" ")} failed: ${ran.stderr}`);
    }
    return JSON.parse(ran.stdout) as T;
  }

  // agentStarts starts a thread as the agent and returns its number.
  async agentStarts(fields: Record<string, unknown> = {}): Promise<number> {
    const written = await this.#agentWrites(`/s/${agent}/${session}/threads`, {
      title: "Which region?",
      ...fields,
    });
    return written.thread_id;
  }

  // agentSends sends a message to a thread as the agent, having seen all of
  // it, and returns its sequence.
  async agentSends(thread: number, fields: Record<string, unknown>): Promise<number> {
    const { last_seq: seen } = (await this.asOperator(thread)).thread;
    const written = await this.#agentWrites(`/t/${thread}/messages`, {
      seen_through: seen,
      ...fields,
    });
    return written.seq;
  }

  // keepKey puts a session's key where the bridge would keep it for the names
  // it proposed, by default the approved agent's, and gives the file's path.
  // The client signs with the real clock, so the server's is set to it.
  keepKey(key = this.#agentKey as AgentKey, names = { agent, session }): string {
    this.server.fixture.now = Date.now();
    this.server.signIn();
    const file = new KeyFile(this.directory, this.origin, names).path;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, key.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    return file;
  }

  // decide has the operator reject or revoke the session's registration.
  async decide(decision: "reject" | "revoke", key = this.#agentKey as AgentKey): Promise<void> {
    const id = this.server.registrationId(key.publicKey);
    const { status } = await this.server.web("POST", `/registrations/${id}/${decision}`);
    if (status !== 200) {
      throw new Error(`the operator's ${decision} answered ${status}`);
    }
  }

  // testArrives schedules a test message as the agent, delivers it, as the
  // server's delivery pass would, and answers its thread.
  async testArrives(text: string): Promise<number> {
    this.server.fixture.now += 1000;
    const response = await this.server.signed(
      this.#agentKey as AgentKey,
      "POST",
      `/s/${agent}/${session}/tests`,
      { delay_seconds: 0, text },
    );
    if (response.status !== 200) {
      throw new Error(`the agent's write failed: ${JSON.stringify(response.body)}`);
    }
    const { thread_id: thread } = response.body as { thread_id: number };
    if (deliverDueTests(this.server.fixture.store, () => undefined) !== 1) {
      throw new Error("the test message was not delivered");
    }
    return thread;
  }

  // operatorSends sends a message to a thread as the operator, in the web UI.
  async operatorSends(thread: number, text: string): Promise<void> {
    const { last_seq: seen } = (await this.asOperator(thread)).thread;
    const { status } = await this.server.web("POST", `/t/${thread}/messages`, {
      request_id: `operator-${thread}-${seen}`,
      seen_through: seen,
      text,
    });
    if (status !== 200) {
      throw new Error(`the operator's write answered ${status}`);
    }
  }

  // asOperator reads a thread as the web UI does.
  async asOperator(thread: number): Promise<{ thread: ThreadSummary; messages: Message[] }> {
    const { body } = await this.server.web("GET", `/t/${thread}`);
    return body as { thread: ThreadSummary; messages: Message[] };
  }

  async revokeKey(): Promise<void> {
    const { status } = await this.server.web("POST", `/keys/${this.keyId}/revoke`);
    if (status !== 200) {
      throw new Error(`revoking the key answered ${status}`);
    }
  }

  async #agentWrites(to: string, body: Record<string, unknown>): Promise<WriteResult> {
    this.#requests++;
    // The server's clock stands still, so no rate budget refills by itself.
    this.server.fixture.now += 1000;
    const response = await this.server.signed(this.#agentKey as AgentKey, "POST", to, {
      request_id: `agent-${this.#requests}`,
      ...body,
    });
    if (response.status !== 200) {
      throw new Error(`the agent's write failed: ${JSON.stringify(response.body)}`);
    }
    return response.body as WriteResult;
  }

  override async close(): Promise<void> {
    await super.close();
    rmSync(this.directory, { recursive: true, force: true });
  }
}

// until waits for a condition to hold.
export async function until(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
