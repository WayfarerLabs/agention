import react from "@vitejs/plugin-react";
import { type PackageNotice, packageNotices } from "@wayfarerlabs/agention-build";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const parseWorker = path.resolve(import.meta.dirname, "src/markdown/parse.worker.ts");

// The license notices of the npm packages the parse worker includes, which
// its build finds and the page's build writes to
// dist/.vite/parse-worker-notices.json. The server package ships them with
// the web UI's, as it does the notices the diagram frame's and the service
// worker's passes record (build-frame.ts), since the notices Vite writes
// cover only the page's own bundle.
let workerNotices: PackageNotice[] | undefined;

function findWorkerNotices(): Plugin {
  return {
    name: "find-parse-worker-notices",
    // Every chunk of the worker's build counts, so splitting the worker's
    // code cannot leave a package out.
    generateBundle(_, bundle) {
      workerNotices = packageNotices(
        Object.values(bundle).flatMap((chunk) => (chunk.type === "chunk" ? chunk.moduleIds : [])),
        parseWorker,
      );
    },
  };
}

function writeWorkerNotices(): Plugin {
  return {
    name: "write-parse-worker-notices",
    apply: "build",
    generateBundle() {
      if (workerNotices === undefined) {
        this.error("the parse worker was not built, so its license notices are unknown");
      }
      this.emitFile({
        type: "asset",
        fileName: ".vite/parse-worker-notices.json",
        source: JSON.stringify(workerNotices),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), writeWorkerNotices()],
  // The server package ships this build, so its license notices list the npm
  // packages the build includes, from this file.
  build: { license: { fileName: ".vite/license.json" } },
  // The Markdown parse worker (src/markdown/parse.ts) is a module worker, as
  // the page starts it, built into assets/ beside the page's script.
  worker: { format: "es", plugins: () => [findWorkerNotices()] },
  // A browser's build of decode-named-character-reference decodes character
  // references through the DOM, which the parse worker has none of; its
  // build for everything else holds its own table of them. Vite builds the
  // worker with the page's export conditions, so it would take the browser's
  // build, not the package's own build for workers, without this. The page
  // takes the same build, so text parsed on the page and in the worker
  // decodes alike. The web UI pins the package itself, at the parser's
  // version (CONTRIBUTING.md "Dependencies").
  resolve: {
    alias: {
      "decode-named-character-reference": fileURLToPath(
        import.meta.resolve("decode-named-character-reference"),
      ),
    },
  },
  // Component tests run in jsdom; the browser tests in e2e/ run in Playwright.
  // Under machine load a component test can run past Vitest's default 5
  // seconds; a test that hangs still fails, at 30.
  test: {
    environment: "jsdom",
    testTimeout: 30_000,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test-setup.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
