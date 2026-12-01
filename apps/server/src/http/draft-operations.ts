import {
  draftDiscard,
  draftKeys,
  draftKeysQuery,
  maxDraftLookup,
  maxListed,
  draftReadQuery,
  draftStanding,
  newThreadDraftRead,
  newThreadDraftSave,
  sessionParams,
  threadDraftRead,
  threadDraftSave,
  threadIdParams,
} from "@wayfarerlabs/agention-api";
import {
  discardNewThreadDraft,
  discardThreadDraft,
  listDrafts,
  readNewThreadDraft,
  readThreadDraft,
  saveNewThreadDraft,
  saveThreadDraft,
} from "../store/index.ts";
import { operation } from "./operations.ts";

// The operator's drafts as general operations: a reply's for each thread and
// a new thread's for each session (ADR 0014), under drafts:read and
// drafts:write, scopes no key holds. The authorization policy keeps each to a
// passkey's sign-in, so in practice the web UI alone reads and writes them; no
// API key or agent reaches one. Saving or discarding one
// records nothing in the audit log, since a draft changes nothing anyone else
// sees. Each store function confirms its scope inside its transaction.
export const draftOperations = [
  operation({
    name: "listDrafts",
    method: "GET",
    path: "/drafts",
    summary: "List the threads and sessions you have a live draft of, latest first",
    description:
      `At most ${maxListed} of each, saying when it left any out. Naming threads or sessions, ` +
      `it answers which of those, at most ${maxDraftLookup} of each, have a live draft, all of ` +
      "them, in no particular order.",
    scope: "drafts:read",
    query: draftKeysQuery,
    response: draftKeys,
    handler: ({ store, identity, query }) => listDrafts(store, identity, query),
  }),
  operation({
    name: "readThreadDraft",
    method: "GET",
    path: "/t/:id/draft",
    summary: "Read your draft of a reply to a thread, with its revision",
    scope: "drafts:read",
    params: threadIdParams,
    query: draftReadQuery,
    response: threadDraftRead,
    handler: ({ store, identity, params, query }) =>
      readThreadDraft(store, identity, params, query),
  }),
  operation({
    name: "saveThreadDraft",
    method: "POST",
    path: "/t/:id/draft",
    summary: "Save your draft of a reply to a thread at the revision it builds on",
    scope: "drafts:write",
    params: threadIdParams,
    body: threadDraftSave,
    response: draftStanding,
    handler: ({ store, identity, params, body }) => saveThreadDraft(store, identity, params, body),
  }),
  operation({
    name: "discardThreadDraft",
    method: "POST",
    path: "/t/:id/draft/discard",
    summary: "Discard your draft of a reply to a thread at the revision you hold",
    scope: "drafts:write",
    params: threadIdParams,
    body: draftDiscard,
    response: draftStanding,
    handler: ({ store, identity, params, body }) =>
      discardThreadDraft(store, identity, params, body),
  }),
  operation({
    name: "readNewThreadDraft",
    method: "GET",
    path: "/s/:agent/:session/draft",
    summary: "Read your draft of a new thread on a session, with its revision",
    scope: "drafts:read",
    params: sessionParams,
    query: draftReadQuery,
    response: newThreadDraftRead,
    handler: ({ store, identity, params, query }) =>
      readNewThreadDraft(store, identity, params, query),
  }),
  operation({
    name: "saveNewThreadDraft",
    method: "POST",
    path: "/s/:agent/:session/draft",
    summary: "Save your draft of a new thread on a session at the revision it builds on",
    scope: "drafts:write",
    params: sessionParams,
    body: newThreadDraftSave,
    response: draftStanding,
    handler: ({ store, identity, params, body }) =>
      saveNewThreadDraft(store, identity, params, body),
  }),
  operation({
    name: "discardNewThreadDraft",
    method: "POST",
    path: "/s/:agent/:session/draft/discard",
    summary: "Discard your draft of a new thread on a session at the revision you hold",
    scope: "drafts:write",
    params: sessionParams,
    body: draftDiscard,
    response: draftStanding,
    handler: ({ store, identity, params, body }) =>
      discardNewThreadDraft(store, identity, params, body),
  }),
];
