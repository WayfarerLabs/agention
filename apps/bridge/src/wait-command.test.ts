import { bundle } from "@wayfarerlabs/agention-build";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { BridgeHarness, certificate } from "./test-harness.ts";

// The command register gives an agent to wait with, run as the agent's host
// would run it, in a shell, in a project that has the command line client built
// from this tree installed, which npx runs in place of a published one of the
// same version.

const cli = path.join("..", "cli");
// npm reaches no registry, and says nothing of its own releases.
const npmQuiet = { npm_config_offline: "true", npm_config_update_notifier: "false" };

// The directory of the packed client, and the project it is installed in.
let packed: string;
let project: string;
let harness: BridgeHarness;

beforeAll(async () => {
  packed = mkdtempSync(path.join(tmpdir(), "agention-cli-"));
  mkdirSync(path.join(packed, "dist"));
  await bundle(path.join(cli, "src", "main.ts"), path.join(packed, "dist", "agention-cli.js"));
  copyFileSync(path.join(cli, "package.json"), path.join(packed, "package.json"));
  const env = { PATH: process.env.PATH, HOME: packed, TMPDIR: packed, ...npmQuiet };
  const npm = (args: string[], cwd: string) => execFileSync("npm", args, { cwd, env });
  const [{ filename }] = JSON.parse(npm(["pack", "--json"], packed).toString()) as [
    { filename: string },
  ];
  project = path.join(packed, "project");
  mkdirSync(project);
  writeFileSync(path.join(project, "package.json"), "{}");
  npm(["install", path.join(packed, filename)], project);
}, 120_000);

afterAll(() => rmSync(packed, { recursive: true, force: true }));

beforeEach(async () => {
  harness = await new BridgeHarness({ otherThreads: 0 }).start();
  // The client signs with the real clock.
  harness.server.fixture.now = Date.now();
  harness.server.signIn();
});

afterEach(async () => {
  await harness.close();
});

// shell runs a command as a host's shell would, with the home and server the
// bridge has, and an API key's variable that must play no part.
async function shell(command: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const authority = path.join(harness.home, "authority.pem");
  writeFileSync(authority, certificate.cert);
  const child = spawn("sh", ["-c", command], {
    cwd: project,
    env: {
      PATH: process.env.PATH,
      HOME: harness.home,
      TMPDIR: harness.home,
      AGENTION_URL: harness.origin,
      AGENTION_API_KEY: "not a key",
      NODE_EXTRA_CA_CERTS: authority,
      ...npmQuiet,
    },
  });
  const printed = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk: Buffer) => (printed.stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (printed.stderr += chunk.toString()));
  const [code] = (await once(child, "close")) as [number | null];
  return { code: code ?? -1, ...printed };
}

it("waits as the session, whatever names the operator granted, and goes on by what it prints", async () => {
  const bridge = await harness.bridge();
  const pending = await bridge.ok("register");
  await harness.approve(harness.keyOnDisk(), { agent: "reviewer", session: "nightly" });
  const { wait_command: command } = await bridge.ok("register");
  // The command given while pending ends for an approval that came first.
  expect(await shell(pending.wait_command as string)).toMatchObject({ code: 0, stderr: "" });
  const { thread_id: id } = await bridge.ok("thread_create", { request_id: "r1", title: "Go?" });
  const names = { agent: "reviewer", session: "nightly" };
  await harness.operatorWrites(1, { text: "Go." }, names);

  const first = await shell(command as string);
  expect(first).toMatchObject({ code: 0, stderr: "" });
  expect(first.stdout).toContain("Go.");
  const next = first.stdout.trimEnd().split("\n").at(-1)?.trim();
  expect(next).toBe(`${String(command)} --ack ${String(id)}:2`);

  await harness.operatorWrites(1, { text: "Then stop." }, names);
  const second = await shell(next as string);
  expect(second).toMatchObject({ code: 0, stderr: "" });
  expect(second.stdout).toContain("Then stop.");
  // What was acknowledged is read, and what was only printed is not.
  expect((await bridge.ok("message_wait")).threads).toMatchObject([
    { id, read_through: 2, unread: 1 },
  ]);
});
