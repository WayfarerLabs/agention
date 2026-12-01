import {
  done,
  fileParams,
  fileReadQuery,
  markInput,
  marksResult,
  participantsResult,
  threadGetQuery,
  sessionParams,
  threadFilesPage,
  threadFilesQuery,
  threadGetResult,
  threadIdParams,
  unreadInput,
  uploadParams,
  uploadQuery,
  uploadResult,
} from "@wayfarerlabs/agention-api";
import {
  archiveThread,
  getThread,
  listThreadFiles,
  markRead,
  markUnread,
  removeUpload,
  type Store,
  type ThreadTarget,
} from "../store/index.ts";
import type { Identity } from "../identity.ts";
import { fileBytes, serveFile } from "./files.ts";
import { type DescribedSchema, operation } from "./operations.ts";
import { receiveUpload, uploadBytes } from "./uploads.ts";

// How a mount writes a message to a thread: the schema it takes the message
// with, the answer it gives, and the store's write.
export interface SendDeclaration<B, R> {
  body: DescribedSchema<B>;
  response: DescribedSchema<R>;
  write(store: Store, identity: Identity, target: ThreadTarget, body: B): R;
}

// The operations on one thread, by its number across the system, and on a
// session's uploads, which every mount shares, so the role, message and file
// checks have one handler each. An agent's registration holds threads:write
// over its own session, so the scopes these require check the same way on
// every mount. A message may carry its session's status, which the store takes
// only from the session itself. Each mount gives how it sends a message, since
// only the web mount's ends the draft it was written from (web-operations.ts).
export const threadOperationsWith = <B, R>(send: SendDeclaration<B, R>) => [
  operation({
    name: "getThread",
    method: "GET",
    path: "/t/:id",
    summary: "Read a thread with a page of its messages",
    scope: "threads:read",
    params: threadIdParams,
    query: threadGetQuery,
    response: threadGetResult,
    handler: ({ store, identity, params, query }) => getThread(store, identity, params, query),
  }),
  operation({
    name: "sendMessage",
    method: "POST",
    path: "/t/:id/messages",
    summary: "Write a message in a thread: asks, answers, withdrawals, text and references",
    scope: "threads:write",
    params: threadIdParams,
    body: send.body,
    response: send.response,
    handler: ({ store, identity, params, body }) => send.write(store, identity, params, body),
  }),
  operation({
    name: "markRead",
    method: "POST",
    path: "/t/:id/read",
    summary: "Mark a thread read through a message",
    scope: "threads:write",
    params: threadIdParams,
    body: markInput,
    response: participantsResult,
    handler: ({ store, identity, params, body }) => markRead(store, identity, params, body),
  }),
  operation({
    name: "markUnread",
    method: "POST",
    path: "/t/:id/unread",
    summary: "Mark a thread unread from a message on",
    scope: "threads:write",
    params: threadIdParams,
    body: unreadInput,
    response: participantsResult,
    handler: ({ store, identity, params, body }) => markUnread(store, identity, params, body),
  }),
  operation({
    name: "archiveThread",
    method: "POST",
    path: "/t/:id/archive",
    summary: "Archive a thread through a message",
    scope: "threads:write",
    params: threadIdParams,
    body: markInput,
    response: marksResult,
    handler: ({ store, identity, params, body }) => archiveThread(store, identity, params, body),
  }),
  operation({
    name: "uploadFile",
    method: "POST",
    path: "/s/:agent/:session/uploads",
    summary:
      "Upload a file to attach to a message in the session, which stays pending, yours " +
      "alone, until a message names it",
    scope: "threads:write",
    params: sessionParams,
    query: uploadQuery,
    body: uploadBytes,
    response: uploadResult,
    handler: ({ store, identity, params, query, request, log }) =>
      receiveUpload({ store, identity, target: params, name: query.name, request, log }),
  }),
  operation({
    name: "removeUpload",
    method: "POST",
    path: "/s/:agent/:session/uploads/:upload/remove",
    summary: "Remove one of your pending uploads, which no message has named yet",
    scope: "threads:write",
    params: uploadParams,
    response: done,
    handler: ({ store, identity, params }) => {
      removeUpload(store, identity, params, params.upload);
      return {};
    },
  }),
  operation({
    name: "listThreadFiles",
    method: "GET",
    path: "/t/:id/files",
    summary: "List the files a thread's live messages carry, each with its message, in pages",
    scope: "threads:read",
    params: threadIdParams,
    query: threadFilesQuery,
    response: threadFilesPage,
    handler: ({ store, identity, params, query }) =>
      listThreadFiles(store, identity, params, query),
  }),
  operation({
    name: "readFile",
    method: "GET",
    path: "/t/:id/messages/:seq/files/:name",
    summary:
      "Read a file a message carries, by the name it carries it under, whole or a range; " +
      "HEAD answers as GET does, without the bytes",
    scope: "threads:read",
    params: fileParams,
    query: fileReadQuery,
    response: fileBytes,
    handler: ({ store, identity, params, query, request, log, dropConnection, refused }) =>
      serveFile({
        store,
        identity,
        target: { ...params, ref: query.file },
        request,
        log,
        dropConnection,
        refused,
      }),
  }),
];
