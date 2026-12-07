import type { ApiFailure } from "../api.ts";
import type { AnyDraft } from "./device.ts";

// What a page holding a draft shows of it (DraftHolder): the draft, how it
// stands, what changed it other than the page's typing, and the operation
// ending it on its way, if any.

// How the page's draft stands: being read as the page opens; saved, the
// server holding what the page shows; saving; kept on this device only, with
// why; or in conflict with the draft the server holds, with that draft, or
// none when it ended, and its revision.
export type DraftStatus =
  | { kind: "loading" }
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "pending"; why: "offline" | "refused"; failure: unknown }
  | { kind: "conflict"; theirs: AnyDraft | undefined; revision: number };

// What changed the page's draft other than its own typing, which the page
// says: the draft loaded from another device, or ended there.
export type DraftNotice = "loaded" | "ended" | undefined;

// An operation ending the draft, on its way: a send, or a discard.
export type DraftOperation = "send" | "discard";

export interface DraftState<D extends AnyDraft> {
  draft: D;
  status: DraftStatus;
  notice: DraftNotice;
  // The operation on its way, if any, which the page's controls for the
  // other wait on (DraftHolder.forSend, DraftHolder.discard).
  operation?: DraftOperation | undefined;
}

// What the page hears of its draft other than what it changes itself: the
// draft replaced, by one loaded or discarded, which brings its own files, the
// operator's discard emptying the files still uploading too; and uploads no
// draft holds any longer, once the server holds a draft without them, which
// the page removes. The page's drop handler is the outlet's one, the last
// given, and runs after the page goes as well, for a discard, save, or send
// that lands after it: it only asks the server to remove them, touching no
// state of the page's.
export interface DraftEvents<D extends AnyDraft> {
  replaced?(to: D, discarded: boolean): void;
  dropped?(uploads: readonly string[]): void;
}

// pendingTooLarge says whether a draft is kept on the device only because it
// is too large to save.
export function pendingTooLarge(status: DraftStatus): boolean {
  return (
    status.kind === "pending" &&
    status.why === "refused" &&
    (status.failure as ApiFailure | undefined)?.field === "draft"
  );
}
