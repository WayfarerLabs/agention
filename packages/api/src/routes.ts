import { z } from "zod";
import { queryNumber, sequence, threadId } from "./bounds.ts";
import { apiKeyId } from "./api-keys.ts";
import { fileRef } from "./files.ts";
import { groupId, tagName } from "./groups-and-tags.ts";
import { name } from "./names.ts";
import { passkeyId } from "./passkeys.ts";
import { registrationId } from "./registrations.ts";
import { savedViewId } from "./saved-views.ts";

// What the routes share: the parameters their paths carry, each read from the
// path's text, and the answer of a change that has nothing to report.

export const sessionParams = z.object({ agent: name, session: name });
export type SessionParams = z.infer<typeof sessionParams>;

// A thread, by its number across the system.
export const threadIdParams = z.object({ id: queryNumber(threadId) });
export type ThreadIdParams = z.infer<typeof threadIdParams>;

// An upload of a session, by its reference.
export const uploadParams = sessionParams.extend({ upload: fileRef });

// A file a thread's message carries, by the name it carries the file under,
// compared as names are.
export const fileParams = threadIdParams.extend({
  seq: queryNumber(sequence),
  name: z.string(),
});

export const agentParams = z.object({ agent: name });
export const registrationParams = z.object({ id: queryNumber(registrationId) });
export const groupParams = z.object({ id: queryNumber(groupId) });
export const tagParams = z.object({ tag: tagName });
export const savedViewParams = z.object({ id: queryNumber(savedViewId) });
export const passkeyParams = z.object({ id: queryNumber(passkeyId) });
export const apiKeyParams = z.object({ id: queryNumber(apiKeyId) });

// The answer of a change that has nothing to report beyond its success.
export const done = z.object({});
export type Done = z.infer<typeof done>;
