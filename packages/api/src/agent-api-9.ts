import { z } from "zod";
import { sequence } from "./bounds.ts";
import { errorBody } from "./errors.ts";
import { message, threadGetResult } from "./threads.ts";

// The agent API's answers as version 9 has them, where the general API's
// answers have grown past them: a thread's read cursors in place of its
// participants, and messages without their method or authority. The agent
// API answers in these until the bridge moves to the general API and the
// agent API is no longer served, when this module is removed whole.

// How far each party has read a thread.
export const cursors = z.object({ requester: sequence, audience: sequence });
export type Cursors = z.infer<typeof cursors>;

export const cursorsResult = z.object({ cursors });

// A message as version 9 reads it.
export const message9 = message.omit({ method: true, authority: true });
export type Message9 = z.infer<typeof message9>;

// A thread read as version 9 answers it, its fields in version 9's order.
const { shape } = threadGetResult;
export const threadGetResult9 = z.object({
  thread: shape.thread,
  messages: z.array(message9),
  cursors,
  marks: shape.marks,
  files: shape.files,
  pull_requests: shape.pull_requests,
  branches: shape.branches,
});
export type ThreadGetResult9 = z.infer<typeof threadGetResult9>;

// The error shape as version 9 has it: a stale refusal's missed messages are
// version 9's.
export const errorBody9 = errorBody.extend({
  error: errorBody.shape.error.extend({ missed: z.array(message9).optional() }),
});
export type ErrorBody9 = z.infer<typeof errorBody9>;
