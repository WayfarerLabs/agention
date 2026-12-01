import {
  webMessageSendInput,
  webThreadStartInput,
  webWriteResult,
} from "@wayfarerlabs/agention-api";
import { sendDraftedMessage, startDraftedThread } from "../store/index.ts";
import { generalOperationsFor } from "./general-operations.ts";

// The general API's operations as the web mount serves them to the browser
// session: the same, but for sending and starting, which state the revision
// of the draft they were written from, end it, and answer where it stands.
// The revision is taken off the message, so it is no part of the write. The
// policy decides who may call each, under the general API's names.
export const webOperations = generalOperationsFor({
  send: {
    body: webMessageSendInput,
    response: webWriteResult,
    write: (store, identity, target, { draft_revision: revision, ...message }) =>
      sendDraftedMessage(store, identity, target, message, { revision }),
  },
  start: {
    body: webThreadStartInput,
    response: webWriteResult,
    write: (store, identity, target, { draft_revision: revision, ...start }) =>
      startDraftedThread(store, identity, target, start, { revision }),
  },
});
