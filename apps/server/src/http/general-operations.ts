import {
  approveInput,
  attentionCounts,
  bulkArchiveResult,
  bulkMarkInput,
  bulkReadResult,
  done,
  matchingThreadActionInput,
  messageSendInput,
  operatorWaitQuery,
  operatorWaitResult,
  registrationParams,
  registrationResult,
  registrationsPage,
  registrationsQuery,
  registrationState,
  registrationSubmitInput,
  savedView,
  savedViewCreateInput,
  savedViewList,
  savedViewNameInput,
  savedViewParams,
  savedViewViewInput,
  scheduledTest,
  scheduleTestInput,
  type Scope,
  sessionParams,
  sessionStatus,
  sessionThreadsQuery,
  sessionUpdateInput,
  threadActionInput,
  threadActionResult,
  threadCounts,
  threadCreateInput,
  threadFilters,
  threadIdParams,
  threadList,
  threadNeighbors,
  threadPage,
  threadsQuery,
  threadNeighborsQuery,
  waitQuery,
  waitResult,
  writeResult,
} from "@wayfarerlabs/agention-api";
import type { Identity } from "../identity.ts";
import { grantableScopes, rules } from "../policy.ts";
import {
  actOnMatchingThreads,
  actOnThreads,
  approveRegistration,
  bulkArchive,
  bulkRead,
  countAttention,
  countThreads,
  createSavedView,
  createThread,
  findThreadNeighbors,
  listRegistrations,
  listSavedViews,
  listSessionThreads,
  listThreads,
  maxOperatorWaits,
  rejectRegistration,
  removeSavedView,
  renameSavedView,
  replaceSavedView,
  revokeRegistration,
  scheduleTest,
  sendMessage,
  type SessionTarget,
  startThread,
  type Store,
  updateSession,
  waitForEverySession,
  waitForThreads,
} from "../store/index.ts";
import { auditOperations } from "./audit-operations.ts";
import { draftOperations } from "./draft-operations.ts";
import { type Declaration, type DescribedSchema, type Operation, operation } from "./operations.ts";
import { RateLimitedError } from "./rates.ts";
import { sessionDirectoryOperations } from "./session-directory-operations.ts";
import { settingsOperations } from "./settings-operations.ts";
import { type SendDeclaration, threadOperationsWith } from "./thread-operations.ts";

// How soon a wait refused for want of a place may try again, in
// milliseconds: a held wait answers within its own wait, and a client polling
// in a loop frees its place between waits.
const operatorWaitRetry = 1000;

// The session's own operations, which only the session reaches: reporting
// its status, its own list of threads, its own wait, and its scheduled tests.
const updateSessionOperation = operation({
  name: "updateSession",
  method: "POST",
  path: "/s/:agent/:session/status",
  summary: "Report the session's status: its state, title, goal, progress and a note",
  scope: "threads:write",
  params: sessionParams,
  body: sessionUpdateInput,
  response: sessionStatus,
  handler: ({ store, identity, params, body }) => updateSession(store, identity, params, body),
});

const listSessionThreadsOperation = operation({
  name: "listSessionThreads",
  method: "GET",
  path: "/s/:agent/:session/threads",
  summary: "List the session's threads, filtered and in pages",
  scope: "threads:read",
  params: sessionParams,
  query: sessionThreadsQuery,
  response: threadPage,
  handler: ({ store, identity, params, query }) =>
    listSessionThreads(store, identity, params, query),
});

// The long poll ends when a message it reports commits, the credential is
// revoked, the client disconnects, the server shuts down or the wait ends.
const waitForSessionThreadsOperation = operation({
  name: "waitForSessionThreads",
  method: "GET",
  path: "/s/:agent/:session/wait",
  summary: "Wait for messages from others on the session's threads since a cursor",
  scope: "threads:read",
  params: sessionParams,
  query: waitQuery,
  response: waitResult,
  handler: ({ store, identity, params, query, signal }) =>
    waitForThreads(store, identity, params, query, signal),
});

// A test message the session schedules to itself, which the server delivers
// once it is due, so the session can check that messages reach it the way the
// operator's do.
const scheduleTestOperation = operation({
  name: "scheduleTest",
  method: "POST",
  path: "/s/:agent/:session/tests",
  summary: "Schedule a test message to the session itself, delivered into a test thread",
  description:
    "New in version 11 of the general API. The server delivers the message no earlier than " +
    "due_at and within a minute after it, into the test thread named, or a new one, as a " +
    "message whose author is a test, which carries no one's authority. Only the session ever " +
    "sees a test thread.",
  scope: "threads:write",
  params: sessionParams,
  body: scheduleTestInput,
  response: scheduledTest,
  handler: ({ store, identity, params, body }) => scheduleTest(store, identity, params, body),
});

export const sessionOperations = [
  updateSessionOperation,
  listSessionThreadsOperation,
  waitForSessionThreadsOperation,
  scheduleTestOperation,
];

// GeneralOperation is an operation of the general API, which always names the
// one scope it requires.
export type GeneralOperation = Operation & { scope: Scope };

// How a mount writes messages: sending one to a thread, and starting a thread
// with one.
interface MessageWrites<SB, SR, TB, TR> {
  send: SendDeclaration<SB, SR>;
  start: {
    body: DescribedSchema<TB>;
    response: DescribedSchema<TR>;
    write(store: Store, identity: Identity, target: SessionTarget, body: TB): TR;
  };
}

// generalOperationsFor gives the general API's operations, every one a client
// may call, each requiring its scope, with the mount's own writes of messages.
// The web mount serves them to the browser session, which holds every scope,
// with writes that end the draft they were written from (web-operations.ts);
// everything else is one declaration on both.
export const generalOperationsFor = <SB, SR, TB, TR>(
  writes: MessageWrites<SB, SR, TB, TR>,
): readonly GeneralOperation[] => [
  // threads:read and threads:write
  operation({
    name: "listThreads",
    method: "GET",
    path: "/threads",
    summary: "List the threads of every session, filtered, sorted, grouped and in pages",
    scope: "threads:read",
    query: threadsQuery,
    response: threadList,
    handler: ({ store, identity, query }) => listThreads(store, identity, query),
  }),
  operation({
    name: "countThreads",
    method: "GET",
    path: "/threads/counts",
    summary: "Count the threads each filter of the thread list would keep",
    scope: "threads:read",
    query: threadFilters,
    response: threadCounts,
    handler: ({ store, identity, query }) => countThreads(store, identity, query),
    // Version 12 added the counts of the snoozed filter.
    olderAnswer: { added: 12, answer: ({ snoozed: _, ...counts }) => counts },
  }),
  operation({
    name: "findThreadNeighbors",
    method: "GET",
    path: "/t/:id/neighbors",
    summary:
      "Find the threads just above and below a thread in the thread list, filtered, sorted " +
      "and grouped, with the thread at its own place though the filters would leave it out, " +
      "skipping the groups a device folds",
    scope: "threads:read",
    params: threadIdParams,
    query: threadNeighborsQuery,
    response: threadNeighbors,
    handler: ({ store, identity, params, query }) =>
      findThreadNeighbors(store, identity, params, query),
  }),
  // What waits on the operator, as the web UI's navigation counts it.
  operation({
    name: "countAttention",
    method: "GET",
    path: "/attention",
    summary:
      "Count what waits on you: the threads holding a message you have not read, and, with " +
      "sessions:read, the registrations waiting for approval",
    scope: "threads:read",
    response: attentionCounts,
    handler: ({ store, identity }) => countAttention(store, identity),
    olderAnswer: { added: 11, answer: ({ failing_sessions: _, ...counts }) => counts },
  }),
  // The operator's long poll, the agent's waitForThreads across every
  // session. It ends when a message it reports commits, the credential is
  // revoked or expires, the client disconnects, the server shuts down or the
  // wait ends.
  operation({
    name: "waitForThreads",
    method: "GET",
    path: "/wait",
    summary: "Wait for messages you have not read, in any session, since a cursor",
    description:
      `One credential, an API key or a browser session, holds at most ${maxOperatorWaits} ` +
      "of these waits at once. Another is refused at once as rate_limited (429), with " +
      "Retry-After; the waits already held go on. A wait of 0 answers at once and counts " +
      "toward none.",
    scope: "threads:read",
    query: operatorWaitQuery,
    response: operatorWaitResult,
    handler: async ({ store, identity, query, signal }) => {
      // A wait of 0 answers at once, holding nothing.
      if (query.wait === 0) {
        return waitForEverySession(store, identity, query, signal);
      }
      const release = store.operatorWaits.take(identity.credential);
      if (release === undefined) {
        throw new RateLimitedError(
          operatorWaitRetry,
          `this credential holds ${maxOperatorWaits} waits already`,
        );
      }
      try {
        return await waitForEverySession(store, identity, query, signal);
      } finally {
        release();
      }
    },
  }),
  ...threadOperationsWith(writes.send),
  // A session starts a thread with the operator, its requester; the operator
  // starts one on a session, which stays the requester, so the operator writes
  // what the session reads as their words and replies to.
  operation({
    name: "startThread",
    method: "POST",
    path: "/s/:agent/:session/threads",
    summary:
      "Start a thread with its first message: a session starts one with the operator, and the " +
      "operator one with a session, writing neither asks, a topic nor a status",
    description:
      "A session's first message may carry nothing, its title speaking for it; the operator's " +
      "needs text, references, pull requests, branches, or attachments, as a reply needs a " +
      "part. Detail needs text beside it.",
    scope: "threads:write",
    params: sessionParams,
    body: writes.start.body,
    response: writes.start.response,
    handler: ({ store, identity, params, body }) =>
      writes.start.write(store, identity, params, body),
  }),
  ...sessionOperations,
  operation({
    name: "bulkRead",
    method: "POST",
    path: "/reads",
    summary: "Mark several threads read, each through a message",
    scope: "threads:write",
    body: bulkMarkInput,
    response: bulkReadResult,
    handler: ({ store, identity, body }) => bulkRead(store, identity, body),
  }),
  operation({
    name: "bulkArchive",
    method: "POST",
    path: "/archives",
    summary: "Archive several threads, each through a message",
    scope: "threads:write",
    body: bulkMarkInput,
    response: bulkArchiveResult,
    handler: ({ store, identity, body }) => bulkArchive(store, identity, body),
  }),
  operation({
    name: "actOnThreads",
    method: "POST",
    path: "/threads/actions",
    summary:
      "Mark several threads read or unread, or archive them, declining their open asks first " +
      "if asked, each through a message",
    scope: "threads:write",
    body: threadActionInput,
    response: threadActionResult,
    handler: ({ store, identity, body }) => actOnThreads(store, identity, body),
  }),
  operation({
    name: "actOnMatchingThreads",
    method: "POST",
    path: "/threads/actions/matching",
    summary:
      "Mark every thread the thread list's filters keep read or unread, or archive them, " +
      "declining their open asks first if asked",
    scope: "threads:write",
    body: matchingThreadActionInput,
    response: threadActionResult,
    handler: ({ store, identity, body }) => actOnMatchingThreads(store, identity, body),
  }),

  ...sessionDirectoryOperations,

  // saved-views:read and saved-views:write
  operation({
    name: "listSavedViews",
    method: "GET",
    path: "/saved-views",
    summary: "List the saved views, by name, each with its thread list",
    scope: "saved-views:read",
    response: savedViewList,
    handler: ({ store, identity }) => listSavedViews(store, identity),
  }),
  operation({
    name: "createSavedView",
    method: "POST",
    path: "/saved-views",
    summary: "Save a thread list as a view, under a name no view has",
    scope: "saved-views:write",
    body: savedViewCreateInput,
    response: savedView,
    handler: ({ store, identity, body }) => createSavedView(store, identity, body),
  }),
  operation({
    name: "renameSavedView",
    method: "POST",
    path: "/saved-views/:id/name",
    summary: "Rename a saved view",
    scope: "saved-views:write",
    params: savedViewParams,
    body: savedViewNameInput,
    response: savedView,
    handler: ({ store, identity, params, body }) =>
      renameSavedView(store, identity, params.id, body),
  }),
  operation({
    name: "replaceSavedView",
    method: "POST",
    path: "/saved-views/:id/view",
    summary: "Put another thread list in place of a saved view's",
    scope: "saved-views:write",
    params: savedViewParams,
    body: savedViewViewInput,
    response: savedView,
    handler: ({ store, identity, params, body }) =>
      replaceSavedView(store, identity, params.id, body),
  }),
  operation({
    name: "removeSavedView",
    method: "POST",
    path: "/saved-views/:id/remove",
    summary: "Remove a saved view, leaving every list and thread as it was",
    scope: "saved-views:write",
    params: savedViewParams,
    response: done,
    handler: ({ store, identity, params }) => {
      removeSavedView(store, identity, params.id);
      return {};
    },
  }),

  // sessions:read and sessions:approve
  operation({
    name: "listRegistrations",
    method: "GET",
    path: "/registrations",
    summary: "List agents' registrations, newest first, in pages",
    scope: "sessions:read",
    query: registrationsQuery,
    response: registrationsPage,
    handler: ({ store, identity, query }) => listRegistrations(store, identity, query),
  }),
  operation({
    name: "approveRegistration",
    method: "POST",
    path: "/registrations/:id/approve",
    summary:
      "Approve a pending registration for a new or existing session, which its key then acts " +
      "for, with the session's group and tags if given; approving onto an existing session " +
      "grants the key that session's whole history",
    scope: "sessions:approve",
    params: registrationParams,
    body: approveInput,
    response: registrationResult,
    handler: ({ store, identity, params, body }) =>
      approveRegistration(store, identity, params.id, body),
  }),
  operation({
    name: "rejectRegistration",
    method: "POST",
    path: "/registrations/:id/reject",
    summary: "Reject a pending registration",
    scope: "sessions:approve",
    params: registrationParams,
    response: registrationResult,
    handler: ({ store, identity, params }) => rejectRegistration(store, identity, params.id),
  }),
  operation({
    name: "revokeRegistration",
    method: "POST",
    path: "/registrations/:id/revoke",
    summary: "Revoke an approved registration, whose key then acts for no session",
    scope: "sessions:approve",
    params: registrationParams,
    response: registrationResult,
    handler: ({ store, identity, params }) => revokeRegistration(store, identity, params.id),
  }),

  ...settingsOperations,
  ...draftOperations,
  ...auditOperations,
];

// The general API's operations: every one a client may call. Being in this
// list is what puts an operation on the general API, so one left out is simply
// not there, and the authorization policy decides which actors and methods may
// call each. Its sends and starts never end a draft: their inputs have no field
// for one.
export const generalOperations = generalOperationsFor({
  send: { body: messageSendInput, response: writeResult, write: sendMessage },
  start: {
    body: threadCreateInput,
    response: writeResult,
    write: (store, identity, params, body) =>
      identity.actorType === "session"
        ? createThread(store, identity, params, body)
        : startThread(store, identity, params, body),
  },
});

// The scopes a key may hold, which agention serve gives the store.
export const grantable: readonly Scope[] = grantableScopes(generalOperations, rules.general);

// Registration is the one route a key the operator has not approved may call,
// so it authenticates in its own way, against the key its token carries, and
// its route is built by hand from this declaration (registration.ts).
export const registration = {
  name: "register",
  method: "POST",
  path: "/registrations",
  summary: "Submit the session key's registration, or read its state once submitted",
  body: registrationSubmitInput,
  response: registrationState,
} as const satisfies Declaration;
