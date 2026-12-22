import { type ChildProcess, spawn, type StdioOptions } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { certificate } from "@wayfarerlabs/agention-client/test-server";
import type { WriteResult } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { CliHarness, type Ran, until } from "./test-harness.ts";

// The client run as a shell runs it: its own process, started from source,
// configured only by its environment and its directory.

let harness: CliHarness;

beforeEach(async () => {
  harness = await new CliHarness().begin();
});

afterEach(async () => {
  await harness.close();
});

// started starts the client in its own process.
function started(
  args: string[],
  stdio: StdioOptions = "pipe",
  cwd = harness.directory,
): ChildProcess {
  const authority = path.join(harness.directory, "authority.pem");
  writeFileSync(authority, certificate.cert);
  return spawn(process.execPath, [fileURLToPath(new URL("main.ts", import.meta.url)), ...args], {
    cwd,
    stdio,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: harness.directory,
      TMPDIR: tmpdir(),
      AGENTION_URL: harness.origin,
      AGENTION_API_KEY: harness.secret,
      NODE_EXTRA_CA_CERTS: authority,
    },
  });
}

async function processRun(args: string[], cwd?: string): Promise<Ran> {
  const child = started(args, "pipe", cwd);
  const printed = { stdout: "", stderr: "" };
  child.stdout?.on("data", (chunk: Buffer) => (printed.stdout += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (printed.stderr += chunk.toString()));
  const [code] = (await once(child, "close")) as [number | null];
  return { code: code ?? -1, ...printed };
}

describe("agention-cli", () => {
  it("prints its version", async () => {
    expect(await processRun(["--version"])).toEqual({
      code: 0,
      stdout: `agention-cli ${packageJson.version}\n`,
      stderr: "",
    });
  });

  it("answers, and exits with the run's code", async () => {
    const ran = await processRun(["wait", "--json", "--timeout", "0"]);
    expect(ran).toEqual({ code: 0, stdout: '{"threads":[],"more":false}\n', stderr: "" });
    expect((await processRun(["thread", "999"])).code).toBe(1);
    expect((await processRun(["thread"])).code).toBe(2);
  });

  it("downloads into the current directory under the file's own name", async () => {
    const file = path.join(harness.directory, "build.log");
    writeFileSync(file, "failed\n");
    const here = path.join(harness.directory, "here");
    mkdirSync(here);
    const { thread_id: id } = await harness.ok<WriteResult>([
      ...["start", "builder/main", "--title", "A file", "--attach", file],
    ]);
    const args = ["download", String(id), "1", "build.log"];
    expect((await processRun(args, here)).code).toBe(0);
    expect(readFileSync(path.join(here, "build.log"), "utf8")).toBe("failed\n");
    const again = await processRun([...args, "--output", "-"], here);
    expect(again).toEqual({ code: 0, stdout: "failed\n", stderr: "" });
  });

  it("asks for a path for a file named as a dotfile", async () => {
    const file = path.join(harness.directory, ".npmrc");
    writeFileSync(file, "registry=https://elsewhere.example");
    const here = path.join(harness.directory, "here");
    mkdirSync(here);
    const { thread_id: id } = await harness.ok<WriteResult>([
      ...["start", "builder/main", "--title", "A file", "--attach", file],
    ]);
    const ran = await processRun(["download", String(id), "1", ".npmrc"], here);
    expect(ran).toMatchObject({ code: 2, stdout: "" });
    expect(readdirSync(here)).toEqual([]);
  });

  it("ends by the signal that interrupts it", async () => {
    const child = started(["wait"]);
    let polled = 0;
    harness.beforeRequest = () => void polled++;
    await until(() => polled === 2);
    const ended = once(child, "exit");
    child.kill("SIGTERM");
    expect(await ended).toEqual([null, "SIGTERM"]);
  });

  it("says in one line that its output cannot be written", async () => {
    const full = openSync("/dev/full", "w");
    try {
      const child = started(["wait", "--timeout", "0"], ["ignore", full, "pipe"]);
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      expect(await once(child, "close")).toEqual([1, null]);
      expect(stderr).toContain("ENOSPC");
      expect(stderr.trimEnd().split("\n")).toHaveLength(1);
    } finally {
      closeSync(full);
    }
  });
});
