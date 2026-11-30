import { sessionParams, threadCreateInput, writeResult } from "@wayfarerlabs/agention-api";
import { createThread } from "../store/index.ts";
import { asVersion9 } from "./agent-api-9.ts";
import {
  listSessionThreadsOperation,
  updateSessionOperation,
  waitForSessionThreadsOperation,
} from "./general-operations.ts";
import { operation } from "./operations.ts";
import { threadOperations } from "./thread-operations.ts";

// The agent API's operations, at version 9, each on the session the agent's
// token is approved for. Each names its scope as every operation does, and
// each is within the threads:write a registration holds; the store refuses
// any other session as not_found. A session starts a thread with
// createThread, and its wait is named waitForThreads, as version 9 names
// them; the operations it shares with the general API answer as version 9
// does (agent-api-9.ts).
export const agentOperations = [
  updateSessionOperation,
  operation({
    name: "createThread",
    method: "POST",
    path: "/s/:agent/:session/threads",
    summary: "Start a thread in the session, with its first message",
    scope: "threads:write",
    params: sessionParams,
    body: threadCreateInput,
    response: writeResult,
    handler: ({ store, identity, params, body }) => createThread(store, identity, params, body),
  }),
  listSessionThreadsOperation,
  { ...waitForSessionThreadsOperation, name: "waitForThreads" },
  ...threadOperations.map(asVersion9),
];
