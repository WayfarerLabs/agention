import {
  type DraftStanding,
  type NewThreadDraft,
  type NewThreadDraftRead,
  sameNewThreadDraft,
  sameThreadDraft,
  type ThreadDraft,
  type ThreadDraftRead,
} from "@wayfarerlabs/agention-api";
import { ApiFailure, query, request } from "../api.ts";
import {
  type AnyDraft,
  copyKeys,
  type DeviceCopy,
  type DraftKey,
  draftPath,
  forgetCopy,
  keepCopy,
  isEmptyDraft,
  leftAfterSend,
  maxMaybeSaved,
  readCopy,
  sameCopy,
  signOutMark,
  threadKey,
} from "./device.ts";
import { forgetLegacy, legacyCopy, legacyIds } from "./legacy.ts"; // Browser drafts (remove 30 days after P1 ships).
import { goneCopies, newPageId, ownerOf, whileTaking } from "./pages.ts";

// The drafts' requests, for the whole app, and the retry of every copy the
// device keeps, whatever page is open. Saves are quiet: a save changes
// nothing the counts or the list hold, and the list's marks of a draft that
// starts follow on their next read. A discard tells the page a change landed,
// as any other write does. The server's revision check orders every race
// between saves, so they need no queue of their own.

export type DraftRead = (ThreadDraftRead | NewThreadDraftRead) & { draft?: AnyDraft };

// How a save or a discard went: it landed, at the standing it answered; it
// was refused, the draft having changed since its revision; the server
// refused it otherwise, as too large; or it got no answer.
type SaveOutcome =
  | { kind: "saved"; standing: DraftStanding }
  | { kind: "conflict" }
  | { kind: "refused"; failure: ApiFailure }
  | { kind: "failed"; failure: unknown };

// sameDraft says whether two drafts of one key hold the same.
export const sameDraft = (key: DraftKey, a: AnyDraft, b: AnyDraft): boolean =>
  key.kind === "thread"
    ? sameThreadDraft(a as ThreadDraft, b as ThreadDraft)
    : sameNewThreadDraft(a as NewThreadDraft, b as NewThreadDraft);

function outcomeOf(failure: unknown): SaveOutcome {
  if (failure instanceof ApiFailure) {
    if (failure.code === "conflict") {
      return { kind: "conflict" };
    }
    if (
      failure.code !== "network" &&
      failure.code !== "unexpected" &&
      failure.code !== "internal"
    ) {
      return { kind: "refused", failure };
    }
  }
  return { kind: "failed", failure };
}

// readDraft reads a key's draft, leaving it out of the answer while it is
// still at the revision the reader knows.
export async function readDraft(key: DraftKey, known?: number): Promise<DraftRead> {
  return request<DraftRead>(
    "GET",
    `${draftPath(key)}${known === undefined ? "" : query({ known })}`,
  );
}

// saveBody is a save's body: the draft at the revision it builds on, spending
// the sends of its words that did not land as far as the page knows, if any.
const saveBody = (revision: number, draft: AnyDraft, sends: readonly string[] | undefined) => ({
  revision,
  draft,
  ...(sends === undefined || sends.length === 0 ? {} : { pending_sends: sends }),
});

// saveDraft saves a key's draft at the revision it builds on (saveBody).
export async function saveDraft(
  key: DraftKey,
  revision: number,
  draft: AnyDraft,
  csrf: string | undefined,
  sends?: readonly string[],
): Promise<SaveOutcome> {
  try {
    const standing = await request<DraftStanding>("POST", draftPath(key), {
      csrf,
      body: saveBody(revision, draft, sends),
      quiet: true,
    });
    return { kind: "saved", standing };
  } catch (failure) {
    return outcomeOf(failure);
  }
}

// discardDraft ends a key's draft at the revision the page holds.
export async function discardDraft(
  key: DraftKey,
  revision: number,
  csrf: string | undefined,
): Promise<SaveOutcome> {
  try {
    const standing = await request<DraftStanding>("POST", draftPath(key, "/discard"), {
      csrf,
      body: { revision },
    });
    return { kind: "saved", standing };
  } catch (failure) {
    return outcomeOf(failure);
  }
}

// saveOnLeaving sends a key's draft as the page goes, with keepalive, so it
// may land after the page is gone; its answer is never read. The copy on the
// device stays, which the next comparison finds the same as what landed and
// drops. A browser refuses a keepalive body over 64 KiB, which leaves the
// copy to the next retry.
export function saveOnLeaving(
  key: DraftKey,
  revision: number,
  draft: AnyDraft,
  csrf: string | undefined,
  sends?: readonly string[],
): void {
  if (csrf === undefined) {
    return;
  }
  const body = JSON.stringify(saveBody(revision, draft, sends));
  try {
    void fetch(`/api/web${draftPath(key)}`, {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-csrf-token": csrf,
      },
      body,
    }).catch(() => undefined);
  } catch {
    // A browser that refuses the request keeps the copy on the device.
  }
}

// saveCopy saves the copy a page that went keeps of a key's draft at the
// revision it builds on, once a read finds the server still on that
// revision: a page that went sent its save as it went, which may have landed,
// and a save on that revision would only be refused. Found the same as the
// server's, or confirmed, the copy goes, unless it changed meanwhile; found
// changed elsewhere, it stays for the key's page to offer the choice, even
// where that draft has since ended, so words sent or discarded never come
// back unasked; not found, it goes, since the operator holds no such thread
// or session; failing otherwise, it stays for the next retry. It holds the
// key's take lock throughout, as taking a copy over does (CopyPlace.takeGone),
// so no page takes a copy while its save is on its way, to send from the
// revision that save is moving on from. It answers with what the server
// holds as it last found it (ServerHeld), or nothing where it read nothing,
// found no such thread or session, or lost a save's answer, so the page that
// went can remove the uploads it took out of its draft once no saved draft
// names them.
export function saveCopy(
  key: DraftKey,
  page: string,
  csrf: string | undefined,
): Promise<ServerHeld> {
  return whileTaking(key, () => saveTaken(key, page, csrf));
}

// ServerHeld is the draft a key's server held when last found, the draft
// itself absent where none was live, or undefined where that is not known.
export type ServerHeld = { draft: AnyDraft | undefined } | undefined;

async function saveTaken(
  key: DraftKey,
  page: string,
  csrf: string | undefined,
): Promise<ServerHeld> {
  const copy = readCopy(key, page);
  if (copy === undefined) {
    return undefined;
  }
  let held = copy;
  let found: ServerHeld;
  const settle = () => forgetCopy(key, page, held);
  // toSave reads the server's draft and gives the copy worth saving, if any:
  // the copy goes when the two hold the same and it names no sends, or the
  // key is not found; a copy kept as its send went, which the send ended
  // (sentFrom), keeps only what the send did not take, on the revision the
  // send left; and saving is worth it only while the server is still on the
  // copy's revision, holds the copy's words, or holds one of the copy's own
  // saves in doubt (which the copy then saves over), so a copy whose draft
  // ended otherwise stays for its page to offer the choice. A save spends the
  // sends the copy names, so none of them lands later stating the copy's
  // revision, which would leave its words both sent and a draft.
  const toSave = async (): Promise<DeviceCopy | undefined> => {
    let read: DraftRead;
    try {
      read = await readDraft(key);
    } catch (failure) {
      if (failure instanceof ApiFailure && failure.code === "not_found") {
        settle();
      }
      return undefined;
    }
    found = { draft: read.live ? read.draft : undefined };
    if (sentFrom(held, read)) {
      const left = leftAfterSend(held.draft, held.sent);
      if (isEmptyDraft(left)) {
        settle();
        return undefined;
      }
      const earlier = held.sends.slice(0, -1);
      const next: DeviceCopy = {
        base: read.revision,
        draft: left,
        at: Date.now(),
        ...(earlier.length === 0 ? {} : { sends: earlier }),
      };
      if (!sameCopy(readCopy(key, page), held) || !keepCopy(key, page, next, signOutMark())) {
        return undefined;
      }
      held = next;
      return next;
    }
    // The server holding the copy's words needs no save, unless the copy names
    // sends a save must spend, which it saves on the server's revision.
    if (read.draft !== undefined && sameDraft(key, read.draft, held.draft)) {
      if ((held.sends ?? []).length === 0) {
        settle();
        return undefined;
      }
      return { ...held, base: read.revision };
    }
    // A live draft holding one of the page's saves that may have landed
    // unanswered is the page's own, so the copy saves over it at its
    // revision, as an emptied copy ends it.
    const theirs = read.draft;
    if (
      read.live &&
      theirs !== undefined &&
      read.revision !== held.base &&
      (held.maybeSaved ?? []).some((draft) => sameDraft(key, draft, theirs))
    ) {
      // The copy keeps naming those saves, so a page that takes it before it
      // saves still knows the live draft is its own.
      const next: DeviceCopy = { ...held, base: read.revision, at: Date.now() };
      if (!sameCopy(readCopy(key, page), held) || !keepCopy(key, page, next, signOutMark())) {
        return undefined;
      }
      held = next;
      return next;
    }
    return read.revision === held.base ? held : undefined;
  };
  const saving = await toSave();
  if (saving === undefined) {
    return found;
  }
  const outcome = await saveDraft(key, saving.base, saving.draft, csrf, saving.sends);
  if (outcome.kind === "saved") {
    settle();
    return { draft: saving.draft };
  } else if (outcome.kind === "refused" && outcome.failure.code === "not_found") {
    settle();
  } else if (outcome.kind === "refused") {
    // Refused, the save changed nothing, so the read still stands.
    return found;
  } else if (outcome.kind === "conflict") {
    // The server moved past the first read, so only the next one counts.
    found = undefined;
    await toSave();
    return found;
  } else if (outcome.kind === "failed" && sameCopy(readCopy(key, page), held)) {
    // A save with no answer may have landed all the same, so the copy names
    // it among its saves in doubt, as a page's own copy does.
    const maybeSaved = [...(held.maybeSaved ?? []), saving.draft].slice(-maxMaybeSaved);
    keepCopy(key, page, { ...held, at: Date.now(), maybeSaved }, signOutMark());
  }
  return undefined;
}

// spentRefusal says whether a send was refused because a save kept its words
// as the draft, which has changed since: its request id can land no more
// but stating the revision the draft is at now, so the page reads the draft
// again, and a send of the words goes as a new write.
export const spentRefusal = (failure: unknown): boolean =>
  failure instanceof ApiFailure &&
  failure.code === "conflict" &&
  failure.field === "draft_revision";

// sentFrom says whether the last send a copy names, which took what it
// holds as sent, landed: the draft ended with that write's request id, which
// no discard or other send gives.
export const sentFrom = <T extends { sends?: string[] | undefined; sent?: AnyDraft | undefined }>(
  copy: T,
  read: DraftRead,
): copy is T & { sends: string[]; sent: AnyDraft } =>
  copy.sent !== undefined &&
  copy.sends !== undefined &&
  !read.live &&
  read.ended_by !== undefined &&
  read.ended_by === copy.sends.at(-1);

// Browser drafts (remove 30 days after P1 ships): moveLegacy turns the draft
// that a browser kept of a thread before the server kept drafts into a copy
// on revision 0 left by a page that is gone, under the thread's take lock so
// two tabs never both turn it. The server takes such a copy without asking
// only where the thread never had a draft; otherwise the thread's page offers
// it. It says whether it moved a draft.
export function moveLegacy(id: number): Promise<boolean> {
  const key = threadKey(id);
  return whileTaking(key, () => {
    const kept = legacyCopy(id);
    if (kept === undefined || !keepCopy(key, newPageId(), kept, signOutMark())) {
      return false;
    }
    forgetLegacy(id);
    return true;
  });
}

// How long after each retry the app retries once more, in milliseconds. The
// second retry hands over a copy that a page of this tab was too busy to take
// the first time, such as while it was opening.
export const retryAgain = 5_000;

// retryCopies takes care of every copy left by a page that is gone (pages.ts),
// and of every draft a browser kept before the server kept drafts. If a page
// of this tab holds the key, the retry hands the key to that page, which
// takes over the latest copy as it would on opening (DraftHolder). Otherwise
// the retry saves the copies itself, the latest first, so the server takes
// the latest without asking where it can, and the rest wait for the key's
// next page to offer them. Copies of open pages, in any tab, are left alone.
export async function retryCopies(csrf: string | undefined): Promise<void> {
  for (const id of legacyIds()) {
    await moveLegacy(id); // Browser drafts (remove 30 days after P1 ships).
  }
  await Promise.all(
    copyKeys().map(async (key) => {
      const take = ownerOf(key);
      if (take !== undefined) {
        await take();
        return;
      }
      for (const { page } of await goneCopies(key)) {
        await saveCopy(key, page, csrf);
      }
    }),
  );
}
