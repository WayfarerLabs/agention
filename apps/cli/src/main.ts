#!/usr/bin/env node
// The Node version is checked before the rest of the client loads, so an
// older Node says what the client needs instead of failing on something it
// lacks.
import { nodeVersionProblem } from "@wayfarerlabs/agention-client/node-version";

const problem = nodeVersionProblem("agention-cli", process.versions.node);
if (problem === undefined) {
  const { run } = await import("./cli.ts");
  // A failed write to standard output is reported to whoever made it, and
  // there is no one to tell of one to standard error.
  process.stdout.on("error", () => undefined);
  process.stderr.on("error", () => undefined);
  // A signal has the run end what it is doing, and then ends the process as
  // it would have without this; a second one ends it at once.
  const interrupted = new AbortController();
  let signalled: NodeJS.Signals | undefined;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      signalled = signal;
      interrupted.abort();
    });
  }
  process.exitCode = await run(process.argv.slice(2), {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    environment: process.env,
    interrupted: interrupted.signal,
  });
  if (signalled !== undefined) {
    process.removeAllListeners(signalled);
    process.kill(process.pid, signalled);
  }
} else {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
