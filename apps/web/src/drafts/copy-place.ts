import { maxPendingSends } from "@wayfarerlabs/agention-api";
import {
  type AnyDraft,
  type DeviceCopy,
  type DraftKey,
  forgetCopy,
  keepCopy,
  maxMaybeSaved,
  readCopy,
  sameCopy,
  signOutMark,
} from "./device.ts";
import { goneCopies, holdPage, newPageId, whileTaking } from "./pages.ts";
import { sameDraft, saveCopy, type ServerHeld } from "./sync.ts";

// copyOf builds the copy of a page's draft that it keeps now. It records the
// revision the draft builds on; after sends of its words that may not have
// landed, their request ids (the last one last, at most as many as a save
// spends) with the draft as the last send took it; and the drafts of the
// page's saves that may have landed without an answer.
export const copyOf = ({
  base,
  draft,
  sends,
  sent,
  maybeSaved,
}: {
  base: number;
  draft: AnyDraft;
  sends: readonly string[];
  sent: AnyDraft | undefined;
  maybeSaved: readonly AnyDraft[];
}): DeviceCopy => ({
  base,
  draft,
  at: Date.now(),
  ...(sends.length === 0 ? {} : { sends: sends.slice(-maxPendingSends) }),
  ...(sends.length === 0 || sent === undefined ? {} : { sent }),
  ...(maybeSaved.length === 0 ? {} : { maybeSaved: maybeSaved.slice(-maxMaybeSaved) }),
});

// CopyPlace is a page's own place for its copy of a key's draft on the
// device, under the page's name (pages.ts). While the page is open, it is the
// only writer of that place. Once the page has gone, it writes there only if
// the place still holds what it left, so that a copy another page has taken
// over is not written again.
export class CopyPlace {
  readonly #key: DraftKey;
  // The page's name, under which it keeps its copy.
  readonly page = newPageId();
  // The browser's sign-out mark when the page opened. Nothing is kept once
  // the browser has signed out since.
  readonly since = signOutMark();
  // The copy this page last wrote, until the server confirms it.
  #own: DeviceCopy | undefined;

  constructor(key: DraftKey) {
    this.#key = key;
  }

  // taken says whether another page has taken over this page's copy: the page
  // wrote one, and its place no longer holds it.
  get taken(): boolean {
    return this.#own !== undefined && !sameCopy(readCopy(this.#key, this.page), this.#own);
  }

  // hold holds the page's lock (holdPage) until the returned release runs.
  hold(): () => void {
    return holdPage(this.page);
  }

  // keep writes a copy in this page's place and says whether it did. Once the
  // page has gone, it writes only if the place still holds what the page left
  // there, which may be nothing.
  keep(copy: DeviceCopy, gone: boolean): boolean {
    const left = readCopy(this.#key, this.page);
    if (
      (gone && !(left === undefined && this.#own === undefined) && !sameCopy(left, this.#own)) ||
      !keepCopy(this.#key, this.page, copy, this.since)
    ) {
      return false;
    }
    this.#own = copy;
    return true;
  }

  // forget removes this page's copy once the server holds the given draft. It
  // removes the copy if it is the one this page wrote, or if it matches what
  // the server now holds and names no send that may still land, which only a
  // save spends. The retry can leave such a copy in the place of a page that
  // went.
  forget(held: AnyDraft): void {
    const stored = readCopy(this.#key, this.page);
    if (
      stored !== undefined &&
      (sameCopy(stored, this.#own) ||
        ((stored.sends ?? []).length === 0 && sameDraft(this.#key, stored.draft, held)))
    ) {
      forgetCopy(this.#key, this.page, stored);
    }
    this.#own = undefined;
  }

  // takeGone takes over the latest copy of a page that is gone, such as one a
  // reload left or one of a tab that closed or crashed, if may() still allows
  // it once the open pages are known. It holds the key's take lock throughout,
  // and checks that the copy is still there just before taking it, so two
  // pages never take the same copy. It writes the copy into this page's place
  // before removing it from the other's, so a crash between the two loses
  // nothing. A copy of an open page, in this tab or another, is never taken.
  // It returns the copy taken, if any.
  takeGone(may: () => boolean): Promise<DeviceCopy | undefined> {
    return whileTaking(this.#key, async () => {
      const [gone] = await goneCopies(this.#key, this.page);
      if (
        gone === undefined ||
        !may() ||
        !sameCopy(readCopy(this.#key, gone.page), gone.copy) ||
        !this.keep(gone.copy, false)
      ) {
        return undefined;
      }
      forgetCopy(this.#key, gone.page, gone.copy);
      return gone.copy;
    });
  }

  // saveGone saves this page's copy after the page has gone, answering with
  // what the server holds as it last found it (saveCopy).
  saveGone(csrf: string | undefined): Promise<ServerHeld> {
    return saveCopy(this.#key, this.page, csrf);
  }
}
