import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { forget, keys, read } from "../storage.ts";
import type { DeviceCopy } from "./device.ts";

// Browser drafts (remove 30 days after P1 ships): the drafts browsers kept of
// a reply, under its thread's number, before the server kept drafts, which go
// to the server as copies on revision 0. A page from before then can stay open
// and keep writing them, so this reader stays for the first release more than
// 30 days after the one that moved drafts to the server, which removes this
// file whole, with each line marked as this one is.

// A thread's draft as a browser kept it then: the composer's text and
// details, the message it was started from, whether it left the rest of the
// composer behind, which it did not keep, and when it was kept.
export interface KeptDraft {
  text: string;
  detail: string;
  basis: number;
  leftBehind: boolean;
  kept: number;
}

// Every such draft's key starts with draftPrefix, and a thread's is draftKey.
// Old format (agention#218): exported for the draft move alone, then private.
export const draftPrefix = "agention.draft.";
export const draftKey = (id: number): string => `${draftPrefix}${id}`;

// A kept draft lasted 30 days since it was last kept; one older counts as
// none.
const draftDays = 30;
const dayMs = 24 * 60 * 60 * 1000;

// parseDraft reads a kept draft. What is not one, or was kept too long ago or
// after now, counts as none: another release, another clock or the operator
// may have left it.
// Old format (agention#218): exported for the draft move alone, then private.
export function parseDraft(value: string | undefined, now: number): KeptDraft | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    const draft = JSON.parse(value) as Partial<Record<keyof KeptDraft, unknown>> | null;
    if (
      typeof draft?.text !== "string" ||
      typeof draft.detail !== "string" ||
      typeof draft.basis !== "number" ||
      !Number.isSafeInteger(draft.basis) ||
      draft.basis < 0 ||
      typeof draft.leftBehind !== "boolean" ||
      typeof draft.kept !== "number" ||
      !Number.isFinite(draft.kept) ||
      draft.kept > now ||
      now - draft.kept > draftDays * dayMs
    ) {
      return undefined;
    }
    return {
      text: draft.text,
      detail: draft.detail,
      basis: draft.basis,
      leftBehind: draft.leftBehind,
      kept: draft.kept,
    };
  } catch {
    return undefined;
  }
}

// legacyCopy reads the draft a browser kept of a thread before the server
// kept drafts, as a reply's draft of its text and details, built on no
// revision of the server's.
export function legacyCopy(id: number): DeviceCopy<ThreadDraft> | undefined {
  const kept = parseDraft(read(draftKey(id)), Date.now());
  if (kept === undefined) {
    return undefined;
  }
  return {
    base: 0,
    at: kept.kept,
    draft: {
      text: kept.text,
      detail: kept.detail,
      details_open: kept.detail.trim() !== "",
      settles: false,
      basis: kept.basis,
      files: [],
      pull_requests: [],
      branches: [],
      waiting: [],
    },
  };
}

export function forgetLegacy(id: number): void {
  forget(draftKey(id));
}

// legacyIds lists the threads browsers kept drafts of before the server did,
// by their numbers.
export function legacyIds(): number[] {
  return keys(draftPrefix).flatMap((key) => {
    const rest = key.slice(draftPrefix.length);
    const id = Number(rest);
    return /^\d{1,16}$/.test(rest) && Number.isSafeInteger(id) && id >= 1 ? [id] : [];
  });
}

// forgetLegacyDrafts forgets every such draft, the moved and the not yet
// moved alike, as the browser signs out.
export function forgetLegacyDrafts(): void {
  for (const key of keys(draftPrefix)) {
    forget(key);
  }
}
