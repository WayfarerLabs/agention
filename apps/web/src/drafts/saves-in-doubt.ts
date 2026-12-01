import type { DraftStanding } from "@wayfarerlabs/agention-api";
import { ApiFailure, PageFailure } from "../api.ts";
import { type AnyDraft, type DraftKey, maxMaybeSaved } from "./device.ts";
import { type DraftRead, readDraft, sameDraft, saveDraft, sentFrom } from "./sync.ts";

// SavesInDoubt holds the drafts of a page's saves that may have landed though
// no answer said so: a save whose answer was lost, or the keepalive save sent
// as the page went, which a page kept in the back-forward cache outlives.
// While any is held, the page's base is in doubt, so a send or a discard
// fences it with an answered write before stating it (fenceBase, and the
// discard itself), and a read finding one of them is the page's own save. The
// list is bounded; a send's fence also knows its own words (fenceBase).
export class SavesInDoubt {
  readonly #key: DraftKey;
  #drafts: AnyDraft[] = [];

  constructor(key: DraftKey) {
    this.#key = key;
  }

  get any(): boolean {
    return this.#drafts.length > 0;
  }

  // list gives the drafts in doubt, with the draft of the save on its way, if
  // any, last.
  list(sending?: AnyDraft): AnyDraft[] {
    return sending === undefined ? this.#drafts : [...this.#drafts, sending];
  }

  // add records a save that may have landed unanswered.
  add(draft: AnyDraft): void {
    this.#drafts = [...this.#drafts, draft].slice(-maxMaybeSaved);
  }

  // clear forgets them all, once an answered write has moved the key past
  // them or found where they stand.
  clear(): void {
    this.#drafts = [];
  }

  // restore takes the saves in doubt that a copy taken over names.
  restore(drafts: readonly AnyDraft[] | undefined): void {
    this.#drafts = [...(drafts ?? [])];
  }

  // own says whether a read holds one of the drafts in doubt, which puts the
  // page's base at the read's revision. Only a read past the base the saves
  // stated can: one at that base may have left before a save landed, and its
  // draft may match one in doubt that changed only what a match leaves out.
  own(read: DraftRead, base: number): boolean {
    const theirs = read.draft;
    return (
      read.revision > base &&
      read.live &&
      theirs !== undefined &&
      this.#drafts.some((draft) => sameDraft(this.#key, draft, theirs))
    );
  }
}

// noAnswer is the failure a send stopped for want of an answer gives.
export const noAnswer = () =>
  new ApiFailure("network", "Agention did not answer. Check the connection and send again.");

// SentBefore stops a send of words an earlier send of the page's, one whose
// answer was lost or one on its way as a page went, is found to have sent
// already, so they never go twice.
export class SentBefore extends PageFailure {
  constructor() {
    super("An earlier send of these words went through, so they were not sent again.");
  }
}

// PageWent stops a send its page went before issuing, as browser Back took
// it elsewhere while the send waited, or whose copy another page took.
export class PageWent extends PageFailure {
  constructor() {
    super("Another page took over this draft before the send went, so nothing was sent.");
  }
}

// changedElsewhere stops a send while an earlier send of the page's may yet
// land and the draft changed elsewhere, until the operator chooses.
export const changedElsewhere = () =>
  new PageFailure("The draft changed elsewhere. Choose which to keep, then send again.");

// changedMeanwhile stops a send whose earlier send could not be spent as the
// draft kept moving on with the page's own words; the page has met the latest.
export const changedMeanwhile = () =>
  new PageFailure("The draft changed as this was sent. Send again.");

// How a fence went: it saved, at the standing given; it was refused and the
// read after it found the draft at revision, the page's own words or not; or
// the send must stop, with the failure given.
export type Fenced =
  | { kind: "saved"; standing: DraftStanding }
  | { kind: "read"; read: DraftRead; own: boolean }
  | { kind: "stopped"; failure: unknown };

// fenceBase settles a base in doubt before a send states it. It saves the
// words the send sends at the page's base, spending the sends given, which
// moves the key on past every save the page sent before at that base, so none
// of them lands after it. If that save is refused, the server has moved on,
// and a read says where: a live draft holding one of the saves in doubt, or
// exactly the words being sent, is the page's own, however many saves ago it
// wrote them, and its revision becomes the base; any other draft is another
// page's, newer, which the send meets as any. An unanswered fence is itself a
// save that may have landed, and the send stops. Every answered outcome
// settles the doubt.
export async function fenceBase(
  key: DraftKey,
  base: number,
  words: AnyDraft,
  csrf: string | undefined,
  spending: readonly string[],
  doubts: SavesInDoubt,
): Promise<Fenced> {
  const outcome = await saveDraft(key, base, words, csrf, spending);
  if (outcome.kind === "saved") {
    doubts.clear();
    return { kind: "saved", standing: outcome.standing };
  }
  if (outcome.kind === "conflict") {
    let read: DraftRead;
    try {
      read = await readDraft(key);
    } catch {
      return { kind: "stopped", failure: noAnswer() };
    }
    const own =
      doubts.own(read, base) ||
      (read.live && read.draft !== undefined && sameDraft(key, read.draft, words));
    doubts.clear();
    return { kind: "read", read, own };
  }
  if (outcome.kind === "failed") {
    doubts.add(words);
    return { kind: "stopped", failure: noAnswer() };
  }
  // Refused otherwise, as a draft over the bound, which no message the page
  // can send reaches, or a thread gone, which the send would find too.
  return { kind: "stopped", failure: outcome.failure };
}

// What a page owes before a send states its base: its saves in doubt there,
// and its sends of words that may yet land, the last of which took sent.
export interface Owed {
  base: number;
  sends: readonly string[];
  sent: AnyDraft | undefined;
}

// How settling what a page owed went: a fence saved, spending every send
// owed, at the standing given; the page's own words were found at revision,
// nothing owed, which becomes the base; nothing is owed and the send goes,
// meeting any newer draft; or the send stops, with the failure given, after
// the read given, which the page meets.
export type Settled =
  | { kind: "saved"; standing: DraftStanding }
  | { kind: "own"; revision: number }
  | { kind: "go"; learned: number }
  | { kind: "stopped"; failure: unknown; read?: DraftRead };

// settleOwed settles what a page owes before a send with the request id
// given states its base (fenceBase). A read after a refused fence finding the
// last send owed ended the draft means it landed: the send stops
// (SentBefore), the page then settling as that send landed, unless this send
// is that one again, which the server answers as the same write. Finding the
// page's own words newer, it fences there once more, while sends are owed,
// and finding them newer again stops (changedMeanwhile), the page meeting
// the latest read;
// finding another draft while one is, it stops (changedElsewhere), since the
// send owed could not be spent without saving over that draft.
export async function settleOwed(
  key: DraftKey,
  owed: Owed,
  words: AnyDraft,
  csrf: string | undefined,
  requestId: string,
  doubts: SavesInDoubt,
): Promise<Settled> {
  let { base } = owed;
  let last: DraftRead | undefined;
  for (let tries = 0; tries < 2; tries++) {
    const fenced = await fenceBase(key, base, words, csrf, owed.sends, doubts);
    if (fenced.kind !== "read") {
      return fenced;
    }
    const { read, own } = fenced;
    last = read;
    if (owed.sends.length > 0 && sentFrom({ sends: [...owed.sends], sent: owed.sent }, read)) {
      return owed.sends.at(-1) === requestId
        ? { kind: "go", learned: read.revision }
        : { kind: "stopped", failure: new SentBefore(), read };
    }
    if (owed.sends.length === 0) {
      return own
        ? { kind: "own", revision: read.revision }
        : { kind: "go", learned: read.revision };
    }
    if (!own) {
      return { kind: "stopped", failure: changedElsewhere(), read };
    }
    base = read.revision;
  }
  return {
    kind: "stopped",
    failure: changedMeanwhile(),
    ...(last === undefined ? {} : { read: last }),
  };
}
