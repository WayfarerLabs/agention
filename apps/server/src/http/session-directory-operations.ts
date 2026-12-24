import {
  agentParams,
  colorInput,
  done,
  groupCreateInput,
  groupNameInput,
  groupOrderInput,
  groupParams,
  groupRead,
  groupsAndTags,
  sessionGroupInput,
  sessionLog,
  sessionLogMark,
  sessionLogMarkInput,
  sessionLogQuery,
  sessionNames,
  sessionNamesQuery,
  sessionParams,
  sessionSummary,
  sessionsPage,
  sessionsQuery,
  tagCreateInput,
  tagNameInput,
  tagParams,
  tagRead,
  tagsInput,
} from "@wayfarerlabs/agention-api";
import {
  createGroup,
  createTag,
  findSessionNames,
  getSession,
  listGroupsAndTags,
  listSessions,
  orderGroups,
  readSessionLog,
  recolorGroup,
  recolorTag,
  removeGroup,
  removeTag,
  renameGroup,
  renameTag,
  sessionLog as readLog,
  setAgentTags,
  setSessionGroup,
  setSessionTags,
} from "../store/index.ts";
import { operation } from "./operations.ts";

// Sessions directory, logs, groups, and tags under sessions:read and
// sessions:write.
export const sessionDirectoryOperations = [
  operation({
    name: "listSessions",
    method: "GET",
    path: "/sessions",
    summary: "List the agents with their sessions, statuses, groups and tags, in pages",
    scope: "sessions:read",
    query: sessionsQuery,
    response: sessionsPage,
    handler: ({ store, identity, query }) => listSessions(store, identity, query),
    // Version 11 added each session's problems.
    olderAnswer: [
      {
        added: 11,
        answer: (page) => ({
          ...page,
          agents: page.agents.map((agent) => ({
            ...agent,
            sessions: agent.sessions.map(({ problems: _, ...session }) => session),
          })),
        }),
      },
    ],
  }),
  operation({
    name: "findSessionNames",
    method: "GET",
    path: "/sessions/names",
    summary:
      "Find agents and sessions by part of their names, those whose names start with it first",
    description:
      "Reaches every agent and session, those the sessions view leaves out of an agent's " +
      "sessions included. The agent's name and a slash before the text narrow it to that " +
      "agent's sessions.",
    scope: "sessions:read",
    query: sessionNamesQuery,
    response: sessionNames,
    handler: ({ store, identity, query }) => findSessionNames(store, identity, query),
  }),
  operation({
    name: "getSession",
    method: "GET",
    path: "/s/:agent/:session",
    summary: "Read a session as the sessions view summarizes it, listed there or not",
    scope: "sessions:read",
    params: sessionParams,
    response: sessionSummary,
    handler: ({ store, identity, params }) => getSession(store, identity, params),
  }),
  operation({
    name: "readSessionLog",
    method: "GET",
    path: "/s/:agent/:session/updates",
    summary: "Read a page of a session's log, newest first, with how far it has been read",
    scope: "sessions:read",
    params: sessionParams,
    query: sessionLogQuery,
    response: sessionLog,
    handler: ({ store, identity, params, query }) => readLog(store, identity, params, query),
  }),
  operation({
    name: "markSessionLogRead",
    method: "POST",
    path: "/s/:agent/:session/updates/read",
    summary: "Mark a session's log read through an update",
    scope: "sessions:write",
    params: sessionParams,
    body: sessionLogMarkInput,
    response: sessionLogMark,
    handler: ({ store, identity, params, body }) => readSessionLog(store, identity, params, body),
  }),
  operation({
    name: "listGroupsAndTags",
    method: "GET",
    path: "/groups-and-tags",
    summary: "List the session groups, in the operator's order, and the tags, with their colors",
    scope: "sessions:read",
    response: groupsAndTags,
    handler: ({ store, identity }) => listGroupsAndTags(store, identity),
  }),
  operation({
    name: "createGroup",
    method: "POST",
    path: "/groups",
    summary: "Create an empty session group, last in the order, with a color",
    scope: "sessions:write",
    body: groupCreateInput,
    response: groupRead,
    handler: ({ store, identity, body }) => createGroup(store, identity, body),
  }),
  operation({
    name: "orderGroups",
    method: "POST",
    path: "/groups/order",
    summary: "Put the session groups in an order, naming every group once",
    scope: "sessions:write",
    body: groupOrderInput,
    response: done,
    handler: ({ store, identity, body }) => {
      orderGroups(store, identity, body);
      return {};
    },
  }),
  operation({
    name: "renameGroup",
    method: "POST",
    path: "/groups/:id/name",
    summary: "Rename a session group",
    scope: "sessions:write",
    params: groupParams,
    body: groupNameInput,
    response: groupRead,
    handler: ({ store, identity, params, body }) => renameGroup(store, identity, params.id, body),
  }),
  operation({
    name: "recolorGroup",
    method: "POST",
    path: "/groups/:id/color",
    summary: "Give a session group another color",
    scope: "sessions:write",
    params: groupParams,
    body: colorInput,
    response: groupRead,
    handler: ({ store, identity, params, body }) => recolorGroup(store, identity, params.id, body),
  }),
  operation({
    name: "removeGroup",
    method: "POST",
    path: "/groups/:id/remove",
    summary: "Remove a session group, leaving its sessions in none",
    scope: "sessions:write",
    params: groupParams,
    response: done,
    handler: ({ store, identity, params }) => {
      removeGroup(store, identity, params.id);
      return {};
    },
  }),
  operation({
    name: "createTag",
    method: "POST",
    path: "/tags",
    summary: "Create a tag that nothing carries yet, with a color",
    scope: "sessions:write",
    body: tagCreateInput,
    response: tagRead,
    handler: ({ store, identity, body }) => createTag(store, identity, body),
  }),
  operation({
    name: "renameTag",
    method: "POST",
    path: "/tags/:tag/name",
    summary: "Rename a tag, and so on every agent and session carrying it and in every saved view",
    scope: "sessions:write",
    params: tagParams,
    body: tagNameInput,
    response: done,
    handler: ({ store, identity, params, body }) => {
      renameTag(store, identity, params.tag, body);
      return {};
    },
  }),
  operation({
    name: "recolorTag",
    method: "POST",
    path: "/tags/:tag/color",
    summary: "Give a tag another color",
    scope: "sessions:write",
    params: tagParams,
    body: colorInput,
    response: tagRead,
    handler: ({ store, identity, params, body }) => recolorTag(store, identity, params.tag, body),
  }),
  operation({
    name: "removeTag",
    method: "POST",
    path: "/tags/:tag/remove",
    summary: "Remove a tag, taking it off every agent and session carrying it",
    scope: "sessions:write",
    params: tagParams,
    response: done,
    handler: ({ store, identity, params }) => {
      removeTag(store, identity, params.tag);
      return {};
    },
  }),
  operation({
    name: "setSessionGroup",
    method: "POST",
    path: "/s/:agent/:session/group",
    summary: "Put a session in a group, or in none",
    scope: "sessions:write",
    params: sessionParams,
    body: sessionGroupInput,
    response: done,
    handler: ({ store, identity, params, body }) => {
      setSessionGroup(store, identity, params, body);
      return {};
    },
  }),
  operation({
    name: "setSessionTags",
    method: "POST",
    path: "/s/:agent/:session/tags",
    summary: "Set a session's tags",
    scope: "sessions:write",
    params: sessionParams,
    body: tagsInput,
    response: done,
    handler: ({ store, identity, params, body }) => {
      setSessionTags(store, identity, params, body);
      return {};
    },
  }),
  operation({
    name: "setAgentTags",
    method: "POST",
    path: "/agents/:agent/tags",
    summary: "Set an agent's tags",
    scope: "sessions:write",
    params: agentParams,
    body: tagsInput,
    response: done,
    handler: ({ store, identity, params, body }) => {
      setAgentTags(store, identity, params.agent, body);
      return {};
    },
  }),
];
