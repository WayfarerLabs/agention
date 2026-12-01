import {
  canonical,
  deviceNewThreadDraft,
  deviceThreadDraft,
  isEmptyNewThreadDraft,
  isEmptyThreadDraft,
  maxPendingSends,
  type NewThreadDraft,
  requestId,
  type StagedAnswer,
  type ThreadDraft,
  type WaitingWords,
} from "@wayfarerlabs/agention-api";
import { namePattern } from "@wayfarerlabs/agention-api/name-pattern";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { sessionPath, threadPath } from "../api.ts";
import { forget, keep, keys, read } from "../storage.ts";
import { forgetLegacyDrafts } from "./legacy.ts"; // Browser drafts (remove 30 days after P1 ships).

// What a browser keeps of the operator's drafts, which live on the server: a
// copy of each draft the server has not confirmed yet, such as while the
// device is offline. Each page that holds a draft keeps its own copy
// (pages.ts), so two tabs of one draft keep their words apart. Signing out
// forgets the copies, and the drafts browsers kept before the server kept any
// (legacy.ts).

// A draft's key: a thread's reply, by the thread's number, or a session's new
// thread.
export type DraftKey =
  { kind: "thread"; id: number } | { kind: "new-thread"; agent: string; session: string };

export type AnyDraft = ThreadDraft | NewThreadDraft;

export const threadKey = (id: number): DraftKey => ({ kind: "thread", id });
export const newThreadKey = (agent: string, session: string): DraftKey => ({
  kind: "new-thread",
  agent,
  session,
});

// keyName names a key in storage and among the page's own: t.<id> or
// s.<agent>/<session>.
export const keyName = (key: DraftKey): string =>
  key.kind === "thread" ? `t.${key.id}` : `s.${key.agent}/${key.session}`;

// draftPath is the web API path of a key's draft.
export const draftPath = (key: DraftKey, rest = ""): string =>
  key.kind === "thread"
    ? threadPath(key.id, `/draft${rest}`)
    : sessionPath(key.agent, key.session, `/draft${rest}`);

function keyOfName(name: string): DraftKey | undefined {
  const thread = /^t\.(\d{1,16})$/.exec(name);
  if (thread !== null) {
    const id = Number(thread[1]);
    return Number.isSafeInteger(id) && id >= 1 ? threadKey(id) : undefined;
  }
  const session = /^s\.([^/]+)\/([^/]+)$/.exec(name);
  return session !== null &&
    namePattern.test(session[1] ?? "") &&
    namePattern.test(session[2] ?? "")
    ? newThreadKey(session[1] ?? "", session[2] ?? "")
    : undefined;
}

// The schema of each kind's draft, which reads a copy back, since storage
// holds what any release, or the operator, left there: the server's shape
// without its bound on text, so a draft too large to save is still read back.
const schemaOf = (key: DraftKey) =>
  key.kind === "thread" ? deviceThreadDraft : deviceNewThreadDraft;

// A mark each sign-out of this browser changes: a page that opened before the
// latest keeps no draft, since another person may use the browser next.
const signOutKey = "agention.sign-out";

// signOutMark gives the mark of this browser's latest sign-out, which a page
// reads as it opens, and stays the same until the next.
export function signOutMark(): string | undefined {
  return read(signOutKey);
}

// Copies on the device.

// A copy of a draft the server has not confirmed: the revision it builds on,
// the draft, and when it was kept; and, after sends of its words that did
// not land as far as the page knew, as while one was on its way as it was
// kept, their request ids, the last last, which a save of the copy spends, and the
// draft as the last took it, which goes from the copy should that send prove
// to have ended the draft. maybeSaved lists the drafts of the page's saves
// that may have landed without an answer, including one still on its way as
// the copy was kept. A live draft holding one of them is the page's own, so
// the copy saves over it at its revision rather than offering it back.
export interface DeviceCopy<D extends AnyDraft = AnyDraft> {
  base: number;
  draft: D;
  at: number;
  sends?: string[];
  sent?: D;
  maybeSaved?: D[];
}

// The most saves in doubt a copy names.
export const maxMaybeSaved = 4;

const copyPrefix = "agention.draft-pending.";

// copyName is the storage name of a page's copy of a key's draft. A key's name
// never holds an @, so the page's name follows the last one.
const copyName = (key: DraftKey, page: string) => `${copyPrefix}${keyName(key)}@${page}`;

// namesOf reads the key and the page's name back from a copy's storage name.
function namesOf(name: string): { key: DraftKey; page: string } | undefined {
  const rest = name.slice(copyPrefix.length);
  const at = rest.lastIndexOf("@");
  const key = at < 0 ? undefined : keyOfName(rest.slice(0, at));
  return key === undefined || at === rest.length - 1
    ? undefined
    : { key, page: rest.slice(at + 1) };
}

const requestIds = z.array(requestId).min(1).max(maxPendingSends);

const copyListeners = new Set<() => void>();
let copyNames: ReadonlySet<string> | undefined;

function copiesChanged(): void {
  copyNames = undefined;
  for (const listener of [...copyListeners]) {
    listener();
  }
}

// Another tab's copies change this one's marks too.
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key.startsWith(copyPrefix)) {
    copiesChanged();
  }
});

// readCopy reads a page's copy of a key's draft. Anything that is not a
// valid copy, which another release may leave, counts as none.
export function readCopy(key: DraftKey, page: string): DeviceCopy | undefined {
  const value = read(copyName(key, page));
  if (value === undefined) {
    return undefined;
  }
  try {
    const copy = JSON.parse(value) as Partial<Record<keyof DeviceCopy, unknown>> | null;
    const draft = schemaOf(key).safeParse(copy?.draft);
    if (
      !draft.success ||
      typeof copy?.base !== "number" ||
      !Number.isSafeInteger(copy.base) ||
      copy.base < 0 ||
      typeof copy.at !== "number"
    ) {
      return undefined;
    }
    // The sends a copy names, and what the last took, are read where they
    // can be; a copy holding them otherwise is a copy all the same.
    const sends = requestIds.safeParse(copy.sends);
    const sent = sends.success ? schemaOf(key).safeParse(copy.sent) : undefined;
    const maybeSaved = z.array(schemaOf(key)).min(1).max(maxMaybeSaved).safeParse(copy.maybeSaved);
    return {
      base: copy.base,
      draft: draft.data,
      at: copy.at,
      ...(sends.success ? { sends: sends.data } : {}),
      ...(sent?.success === true ? { sent: sent.data } : {}),
      ...(maybeSaved.success ? { maybeSaved: maybeSaved.data } : {}),
    };
  } catch {
    return undefined;
  }
}

// sameCopy says whether the copy kept now is the one read before, so a copy
// written since, even in the same millisecond, is never replaced or
// forgotten unasked. Drafts compare by what they hold, as a copy read back
// orders its keys as the schema does, not as the page built them.
export const sameCopy = (now: DeviceCopy | undefined, before: DeviceCopy | undefined): boolean =>
  now !== undefined &&
  before !== undefined &&
  now.at === before.at &&
  now.base === before.base &&
  canonical(now.sends ?? null) === canonical(before.sends ?? null) &&
  canonical(now.sent ?? null) === canonical(before.sent ?? null) &&
  canonical(now.maybeSaved ?? null) === canonical(before.maybeSaved ?? null) &&
  canonical(now.draft) === canonical(before.draft);

// keepCopy writes a page's copy of a key's draft into that page's own place,
// unless the browser has signed out since the page read signOutMark (since).
// It says whether it wrote the copy.
export function keepCopy(
  key: DraftKey,
  page: string,
  copy: DeviceCopy,
  since: string | undefined,
): boolean {
  if (signOutMark() !== since) {
    return false;
  }
  const kept = keep(copyName(key, page), JSON.stringify(copy));
  copiesChanged();
  return kept;
}

// forgetCopy removes a page's copy only if it is still the one given, so a
// copy written since stays.
export function forgetCopy(key: DraftKey, page: string, kept: DeviceCopy): void {
  if (!sameCopy(readCopy(key, page), kept)) {
    return;
  }
  forget(copyName(key, page));
  copiesChanged();
}

// A page's copy, with the page's name.
export interface PageCopy {
  page: string;
  copy: DeviceCopy;
}

// pageCopies lists every page's copy of a key's draft, the latest first.
export function pageCopies(key: DraftKey): PageCopy[] {
  const name = keyName(key);
  return keys(copyPrefix)
    .flatMap((each) => {
      const names = namesOf(each);
      const copy =
        names === undefined || keyName(names.key) !== name ? undefined : readCopy(key, names.page);
      return names === undefined || copy === undefined ? [] : [{ page: names.page, copy }];
    })
    .sort((a, b) => b.copy.at - a.copy.at);
}

// copyKeys lists the keys that any page keeps a copy of, each once.
export function copyKeys(): DraftKey[] {
  const seen = new Map<string, DraftKey>();
  for (const name of keys(copyPrefix)) {
    const names = namesOf(name);
    if (names !== undefined) {
      seen.set(keyName(names.key), names.key);
    }
  }
  return [...seen.values()];
}

// leftAfterSend gives what a send left of a draft: each part the send took
// as it now stands goes, as the composer clears only what was sent, and each
// part changed since stays, a new draft of its own. Files, pull requests and
// branches go one by one, so one added since stays. Words waiting to be placed
// that the send carried go too: showing the messages that arrived before the
// send's answer, its own among them, can move the words it sent to wait.
export function leftAfterSend<D extends AnyDraft>(draft: D, sent: D): D {
  const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
  const unsent = <T>(now: readonly T[], took: readonly T[]) =>
    now.filter((each) => !took.some((other) => same(other, each)));
  const files = unsent<(typeof draft.files)[number]>(draft.files, sent.files);
  const links = {
    pull_requests: unsent(draft.pull_requests, sent.pull_requests),
    branches: unsent(draft.branches, sent.branches),
  };
  if ("title" in draft && "title" in sent) {
    return {
      ...draft,
      title: draft.title === sent.title ? "" : draft.title,
      text: draft.text === sent.text ? "" : draft.text,
      detail: draft.detail === sent.detail ? "" : draft.detail,
      files,
      ...links,
    };
  }
  const reply = draft as ThreadDraft;
  const took = sent as ThreadDraft;
  const { staged, ...rest } = reply;
  const left: ThreadDraft = {
    ...rest,
    text: reply.text === took.text ? "" : reply.text,
    detail: reply.detail === took.detail ? "" : reply.detail,
    settles: took.settles ? false : reply.settles,
    files: files as ThreadDraft["files"],
    ...links,
    waiting: reply.waiting.filter((words) => !carried(took, words)),
    ...(staged === undefined || same(staged, took.staged) ? {} : { staged }),
  };
  return left as D;
}

// sentWords gives the words a staged answer sends: its own words, beside its
// picks or as the whole answer, unless they are blank, and none for a
// decline, which sends only that it declines and keeps any words it had only
// to give back should the operator undo it.
export function sentWords({ answer }: StagedAnswer): string | undefined {
  return answer.declined || answer.words.trim() === "" ? undefined : answer.words;
}

// carried says whether a send of a draft carried words that wait: an
// answer's words it sent on the same ask, or the text and detail of a change
// or an edit of the same message, which a replacement always sends.
function carried(sent: ThreadDraft, words: WaitingWords): boolean {
  const alike = (a: string | undefined, b: string | undefined) =>
    (a ?? "").trim() === (b ?? "").trim();
  const { staged } = sent;
  if (words.ask !== undefined) {
    return (
      staged?.kind === "answers" &&
      staged.answers.some((each) => {
        const sentHere = sentWords(each);
        return (
          each.seq === words.seq &&
          each.ask === words.ask &&
          sentHere !== undefined &&
          alike(sentHere, words.words)
        );
      })
    );
  }
  return (
    staged?.replaces === words.seq &&
    alike(sent.text, words.words) &&
    alike(sent.detail, words.detail)
  );
}

// isEmptyDraft says whether a draft holds nothing, as a copy left by a
// discard made offline does.
export const isEmptyDraft = (draft: AnyDraft): boolean =>
  "title" in draft ? isEmptyNewThreadDraft(draft) : isEmptyThreadDraft(draft);

const heldCopyNames = (): ReadonlySet<string> => {
  copyNames ??= new Set(
    copyKeys().flatMap((key) =>
      pageCopies(key).some(({ copy }) => !isEmptyDraft(copy.draft)) ? [keyName(key)] : [],
    ),
  );
  return copyNames;
};

// useCopyNames gives the names of the keys this device keeps a copy of a
// draft holding something of, following each change.
export function useCopyNames(): ReadonlySet<string> {
  return useSyncExternalStore((listener) => {
    copyListeners.add(listener);
    return () => copyListeners.delete(listener);
  }, heldCopyNames);
}

// forgetDrafts forgets every draft this browser keeps when it signs out, then
// marks the sign-out afresh, so a page open from before keeps none again: the
// drafts go first, which leaves room for the mark.
export function forgetDrafts(): void {
  for (const key of keys(copyPrefix)) {
    forget(key);
  }
  forgetLegacyDrafts(); // Browser drafts (remove 30 days after P1 ships).
  keep(signOutKey, crypto.randomUUID());
  copiesChanged();
}
