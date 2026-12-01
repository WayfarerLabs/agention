import { sessionThreadParams } from "@wayfarerlabs/agention-api";
import type { Hono, MiddlewareHandler } from "hono";
import { findThreadId } from "../store/old-format.ts";
import type { Store } from "../store/store.ts";
import { parse } from "./input.ts";
import type { IdentityEnv } from "./operations.ts";

// The old format: a thread named by its session and its number within it, as
// everything from before threads were numbered across the system names it.
// The first release more than 30 days after the one that numbered threads
// across the system removes this module and every reader of it
// (agention#218).

// addOldThreadLookup adds the web mount's lookup of a thread's number by its
// session and its number within it, GET /s/:agent/:session/threads/:number/id,
// for the web UI's old addresses, notifications an older service worker
// shows, and drafts kept under their old keys. It is the web UI's own, which
// no API key reaches: admitBrowser authenticates the browser session and
// admits it to the route before it reads its input.
export function addOldThreadLookup(
  api: Hono<IdentityEnv>,
  store: Store,
  admitBrowser: MiddlewareHandler<IdentityEnv>,
): void {
  api.get("/s/:agent/:session/threads/:number/id", admitBrowser, (c) =>
    c.json(findThreadId(store, c.var.identity, parse(sessionThreadParams, c.req.param()))),
  );
}
