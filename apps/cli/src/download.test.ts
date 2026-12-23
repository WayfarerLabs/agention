import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WriteResult } from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CliHarness, until } from "./test-harness.ts";

let harness: CliHarness;
// An empty directory to download into.
let here: string;

beforeEach(async () => {
  harness = await new CliHarness().begin();
  here = path.join(harness.directory, "here");
  mkdirSync(here);
});

afterEach(async () => {
  await harness.close();
});

// carried has a message carry a file under a name, and gives the arguments
// that name it.
async function carried(name: string): Promise<string[]> {
  const file = path.join(harness.directory, name);
  writeFileSync(file, "failed\n");
  const { thread_id: id, seq } = await harness.ok<WriteResult>([
    ...["start", "builder/main", "--title", "A file", "--attach", file],
  ]);
  return ["download", String(id), String(seq), name];
}

describe("download", () => {
  it("writes the file where it is told", async () => {
    const args = await carried("build.log");
    const built = path.join(here, "build.log");
    const ran = await harness.cli([...args, "--output", built]);
    expect(ran).toMatchObject({ code: 0, stderr: "" });
    expect(readFileSync(built, "utf8")).toBe("failed\n");
    expect(readdirSync(here)).toEqual(["build.log"]);
  });

  it("writes to standard output only when told", async () => {
    const args = await carried("build.log");
    expect(await harness.cli([...args, "--output", "-"])).toEqual({
      code: 0,
      stdout: "failed\n",
      stderr: "",
    });
  });

  it("never replaces a file, nor writes through a symlink", async () => {
    const args = await carried("build.log");
    const target = path.join(harness.directory, "precious");
    writeFileSync(target, "precious");
    const link = path.join(here, "link");
    symlinkSync(target, link);
    const dangling = path.join(here, "dangling");
    symlinkSync(path.join(here, "nothing"), dangling);
    for (const at of [target, link, dangling]) {
      expect((await harness.cli([...args, "--output", at])).code).toBe(1);
    }
    expect(readFileSync(target, "utf8")).toBe("precious");
    expect(readdirSync(here).sort()).toEqual(["dangling", "link"]);
  });

  it("leaves nothing behind when it is interrupted", async () => {
    const args = await carried("build.log");
    let release = () => {};
    const held = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
    let reached = false;
    harness.beforeRequest = () => {
      reached = true;
      return held;
    };
    const downloading = harness.running([...args, "--output", path.join(here, "build.log")]);
    await until(() => reached);
    downloading.interrupt();
    expect((await downloading.ended).code).toBe(1);
    release();
    expect(readdirSync(here)).toEqual([]);
  });

  it("leaves nothing behind when the file stops partway", async () => {
    const args = await carried("build.log");
    let sent = false;
    harness.beforeRequest = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) {
              controller.error(new Error("cut"));
            } else {
              sent = true;
              controller.enqueue(new TextEncoder().encode("fail"));
            }
          },
        }),
        { headers: { "Agention-API": "14", "Content-Length": "1000" } },
      );
    const ran = await harness.cli([...args, "--output", path.join(here, "build.log")]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(sent).toBe(true);
    expect(readdirSync(here)).toEqual([]);
  });

  it("leaves nothing behind when there is no such file", async () => {
    const args = await carried("build.log");
    const missing = [...args.slice(0, 3), "other.log", "--output", path.join(here, "other.log")];
    expect((await harness.cli(missing)).code).toBe(1);
    expect(readdirSync(here)).toEqual([]);
  });
});
