import {
  type Cursors,
  cursorsResult,
  type Message,
  type Message9,
  type Participants,
  type Scope,
  threadGetResult9,
} from "@wayfarerlabs/agention-api";
import { ApiError } from "../errors.ts";
import type { Operation } from "./operations.ts";

// The agent API answers as version 9 until the bridge moves to the general
// API and the agent API is no longer served, when this module is removed
// whole. It shapes the general answers of the operations it shares with the
// general API down to version 9: a thread's participants as both parties'
// cursors, and messages without their method or authority, those a stale
// refusal carries included.

// cursorsOf reads both parties' read marks from a thread's participants.
export function cursorsOf(participants: Participants): Cursors {
  const of = (role: "requester" | "audience") =>
    participants.find((each) => each.role === role)?.read_through ?? 0;
  return { requester: of("requester"), audience: of("audience") };
}

// message9 leaves out what version 9's messages do not carry.
export function message9({
  method: _method,
  authority: _authority,
  ...rest
}: Message9 & Partial<Pick<Message, "method" | "authority">>): Message9 {
  return rest;
}

// shapeRefusal shapes a stale refusal's missed messages to version 9.
function shapeRefusal(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.missed === undefined) {
    return error;
  }
  return new ApiError(error.code, error.message, {
    field: error.field,
    missed: error.missed.map(message9),
    refusal: error.refusal,
  });
}

// asVersion9 gives a shared operation as the agent API declares and answers
// it at version 9: those whose answers have grown past version 9 with version
// 9's response schema and handler, the rest as they are.
export function asVersion9(each: Operation & { scope: Scope }): Operation & { scope: Scope } {
  switch (each.name) {
    case "getThread":
      return {
        ...each,
        response: threadGetResult9,
        handler: async (input) => {
          const { participants, messages, ...rest } = (await each.handler(input)) as {
            participants: Participants;
            messages: Message[];
          };
          return { ...rest, messages: messages.map(message9), cursors: cursorsOf(participants) };
        },
      };
    case "markRead":
    case "markUnread":
      return {
        ...each,
        response: cursorsResult,
        handler: async (input) => {
          const { participants } = (await each.handler(input)) as { participants: Participants };
          return { cursors: cursorsOf(participants) };
        },
      };
    case "sendMessage":
      return {
        ...each,
        handler: async (input) => {
          try {
            return await each.handler(input);
          } catch (error) {
            throw shapeRefusal(error);
          }
        },
      };
    default:
      return each;
  }
}
