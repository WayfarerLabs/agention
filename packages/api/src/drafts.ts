import { z } from "zod";
import {
  askNumber,
  maxListed,
  queryList,
  queryNumber,
  requestId,
  sequence,
  threadId,
} from "./bounds.ts";
import { branchLink, maxLinks, namesAny, pullRequestLink } from "./code-links.ts";
import { fileName, fileRef, maxAttachments } from "./files.ts";
import { maxReferences, reference } from "./references.ts";
import { sessionParams } from "./routes.ts";
import { multilineText } from "./text.ts";
import { sessionPath } from "./thread-lists.ts";
import { outcomeGoesWithStopped } from "./sessions.ts";
import {
  maxAnswers,
  messageSendFields,
  needsAPart,
  needsText,
  threadCreateFields,
  writeResult,
} from "./threads.ts";
import { timestamp } from "./time.ts";

// The operator's drafts: everything they write in the web UI and have not
// sent, kept by the server so every device has it. A thread has one draft,
// and each session one for a new thread. Only the web UI reads and writes
// them: the authorization policy keeps their operations to a passkey's
// sign-in, so an agent learns nothing of one, and an API key only filters
// the thread list by them.
//
// A draft is saved whole at a revision, the revision it builds on, which the
// server raises on every save, discard and send, and never gives twice for
// one draft, so a page holding an older copy never overwrites a newer one
// unseen: its save is refused, and it reads the newer one.

// The most a draft holds, in bytes of its JSON, as the server stores it. The
// largest reply the composer can send takes about 990,000, every field at its
// bound in the characters that take the most there: the boxes' and answers'
// words in control characters, which JSON writes as six-byte escapes, and the
// labels, the parts a replacement keeps, the pull requests and branches it
// names, URLs included, those a replacement loaded, and its files in
// four-byte characters. The rest is room for text pasted over a box's bound
// while the operator trims it, and for words waiting to be placed, which have
// no bound of their own: a draft that outgrows it is refused by the server and
// kept on the device, where the operator places or removes them. It is half
// the request body limit, so a save always fits.
export const maxDraftBytes = 1024 * 1024;

// draftBytes measures a draft as the server stores it.
export function draftBytes(draft: unknown): number {
  return new TextEncoder().encode(JSON.stringify(draft)).length;
}

// Text a draft holds: what the composer holds, which it never cuts, so not
// held to a message's bounds, only to valid Unicode without NUL. A code point
// is at least a byte, so this bound never binds before the draft's own.
const draftText = multilineText({ min: 0, max: maxDraftBytes });

const size = sequence;

// A file of a draft: one the operator added whose upload finished, as the
// upload answered it, or one of the message a staged replacement replaces, by
// its name there. Files still uploading are the page's alone.
export const uploadedDraftFile = z.object({
  kind: z.literal("uploaded"),
  upload: fileRef,
  name: fileName,
  size,
  type: z.string().max(127),
  expires_at: timestamp,
});
export type UploadedDraftFile = z.infer<typeof uploadedDraftFile>;
export const keptDraftFile = z.object({ kind: z.literal("kept"), name: fileName, size });
export const draftFile = z.discriminatedUnion("kind", [uploadedDraftFile, keptDraftFile]);
export type DraftFile = z.infer<typeof draftFile>;

// The parts of a message the composer has no box for, its references, which
// a replacement carries again from the message it replaces, bounded as a
// message's are.
export const keptParts = z.object({
  references: z.array(reference).max(maxReferences).optional(),
});
export type KeptParts = z.infer<typeof keptParts>;

// The pull requests and branches a staged replacement loaded from the
// message it replaces into the draft's lists, by their identity alone
// (linkKey), so that removing or ending the replacement takes those out and
// leaves the ones the operator added, as it does the files it kept. Absent,
// it loaded none.
export const loadedLinks = z.object({
  pull_requests: z.array(pullRequestLink.omit({ url: true })).max(maxLinks),
  branches: z.array(branchLink.omit({ url: true })).max(maxLinks),
});
export type LoadedLinks = z.infer<typeof loadedLinks>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// linksIntoLists reads a reply's draft saved before pull requests and
// branches joined drafts (#220 released alone): a change or an edit kept the
// replaced message's whole in what it keeps and sent them from there, and
// the draft had no lists. They move into the draft's lists, from which the
// composer sends them now, as the replacement's loaded links.
function linksIntoLists(draft: unknown): unknown {
  if (
    !isRecord(draft) ||
    !isRecord(draft.staged) ||
    !isRecord(draft.staged.kept) ||
    draft.staged.loaded !== undefined ||
    draft.pull_requests !== undefined ||
    draft.branches !== undefined
  ) {
    return draft;
  }
  const { pull_requests: pullRequests, branches, ...kept } = draft.staged.kept;
  if (pullRequests === undefined && branches === undefined) {
    return draft;
  }
  const withoutUrl = (items: unknown): unknown =>
    Array.isArray(items)
      ? items.map((item) => {
          if (!isRecord(item)) {
            return item;
          }
          const { url: _, ...rest } = item;
          return rest;
        })
      : items;
  return {
    ...draft,
    pull_requests: draft.pull_requests ?? pullRequests,
    branches: draft.branches ?? branches,
    staged: {
      ...draft.staged,
      kept,
      loaded: {
        pull_requests: pullRequests === undefined ? [] : withoutUrl(pullRequests),
        branches: branches === undefined ? [] : withoutUrl(branches),
      },
    },
  };
}

// draftShapes builds a draft's schemas around the text it holds: the
// server's, bounded, and the device's copy, unbounded, so a draft too large to
// save stays readable where the device keeps it.
function draftShapes(text: z.ZodType<string>) {
  // An answer as the operator writes it on an ask's card: the suggested
  // answers picked, whether Other is checked instead, the words in its Notes
  // field, which are notes beside picks and the whole answer with Other or on
  // an ask without suggested answers, and whether it declines the ask instead.
  const answerDraft = z.object({
    picks: z.array(z.number().int().min(0).max(9)).max(10),
    other: z.boolean(),
    words: text,
    declined: z.boolean(),
  });
  // An answer staged on one ask's card: the ask's number, the message
  // carrying it, and its suggested answers' labels, to say what is staged.
  const stagedAnswer = z.object({
    ask: askNumber,
    seq: sequence,
    labels: z.array(text).max(10),
    answer: answerDraft,
  });
  // What the composer sends besides its text: answers written on asks'
  // cards, which change the answers of an earlier message when they replace
  // it, with the asks whose answers stay with it since their requester
  // revised them; or an edit of one of the operator's own messages.
  const stagedAnswers = z.object({
    kind: z.literal("answers"),
    answers: z.array(stagedAnswer).min(1).max(maxAnswers),
    replaces: sequence.optional(),
    kept: keptParts.optional(),
    loaded: loadedLinks.optional(),
    dropped: z.array(askNumber).max(maxAnswers).optional(),
  });
  const stagedEdit = z.object({
    kind: z.literal("edit"),
    replaces: sequence,
    kept: keptParts,
    loaded: loadedLinks.optional(),
  });
  const staged = z.discriminatedUnion("kind", [stagedAnswers, stagedEdit]);
  // The pull requests and branches a draft's message names, each list in
  // the order the operator added them, at most as many as a message names.
  // Drafts saved before pull requests and branches joined them (#220
  // released alone) read as naming none, but for those an edit or a change
  // kept (linksIntoLists).
  const links = {
    pull_requests: z.array(pullRequestLink).max(maxLinks).default([]),
    branches: z.array(branchLink).max(maxLinks).default([]),
  };
  // Words the operator wrote for an ask or a message that changed since,
  // kept until they place or remove them: an answer's notes or Other words,
  // for the ask they answered on the message carrying it (seq and ask), or a
  // change's or an edit's text and detail, for the message it was to replace
  // (seq).
  const waitingWords = z.object({
    seq: sequence,
    ask: askNumber.optional(),
    words: text,
    detail: text.optional(),
  });
  // A reply's draft: the message box, the Details box and whether it shows,
  // whether it settles the thread, the message it was written against, and
  // the thread's latest message as the page showed the messages through it
  // then, when that was later; what is staged, its files, its pull requests
  // and branches, and the words waiting for the operator to place them.
  // Those words came after the first drafts were kept, so a draft without
  // them reads as having none. The draft's own bound holds how many there
  // are, as it holds its text.
  //
  // A page that opened at an early message, without the messages after the
  // newest it loaded, showed those it loaded as they stood at the thread's
  // latest then, which can already know of later ones, as a replaced message
  // names what replaced it. Writing there is against the newest message
  // shown (basis) as the page showed it (basis_as_of), so every page that
  // opens the draft shows the thread as that page did.
  const threadDraft = z.preprocess(
    linksIntoLists,
    z
      .object({
        text,
        detail: text,
        details_open: z.boolean(),
        settles: z.boolean(),
        basis: sequence,
        basis_as_of: sequence.optional(),
        staged: staged.optional(),
        files: z.array(draftFile).max(maxAttachments),
        ...links,
        waiting: z.array(waitingWords).default([]),
      })
      .refine((draft) => draft.basis_as_of === undefined || draft.basis_as_of > draft.basis, {
        path: ["basis_as_of"],
        message: "must be after basis",
      }),
  );
  // A new thread's draft, one for each session: its title, its first
  // message's text and detail, its files, and its pull requests and
  // branches.
  const newThreadDraft = z.object({
    title: text,
    text,
    detail: text,
    files: z.array(uploadedDraftFile).max(maxAttachments),
    ...links,
  });
  return {
    answerDraft,
    stagedAnswer,
    stagedAnswers,
    stagedEdit,
    staged,
    waitingWords,
    threadDraft,
    newThreadDraft,
  };
}

const shapes = draftShapes(draftText);
export const answerDraft = shapes.answerDraft;
export type AnswerDraft = z.infer<typeof answerDraft>;
export const stagedAnswer = shapes.stagedAnswer;
export type StagedAnswer = z.infer<typeof stagedAnswer>;
export const stagedAnswers = shapes.stagedAnswers;
export type StagedAnswers = z.infer<typeof stagedAnswers>;
export const stagedEdit = shapes.stagedEdit;
export type StagedEdit = z.infer<typeof stagedEdit>;
export const staged = shapes.staged;
export type Staged = z.infer<typeof staged>;
export const waitingWords = shapes.waitingWords;
export type WaitingWords = z.infer<typeof waitingWords>;
export const threadDraft = shapes.threadDraft;
export type ThreadDraft = z.infer<typeof threadDraft>;
export const newThreadDraft = shapes.newThreadDraft;
export type NewThreadDraft = z.infer<typeof newThreadDraft>;

// The same drafts as the web UI's copy on the device reads them: the same
// shape with no bound on their text, so a draft the server refuses as too
// large is still read back from where the device kept it.
const deviceShapes = draftShapes(z.string());
export const deviceThreadDraft = deviceShapes.threadDraft;
export const deviceNewThreadDraft = deviceShapes.newThreadDraft;

const blank = (text: string) => text.trim() === "";

// isEmptyThreadDraft says whether a reply's draft holds nothing: an empty
// draft is no draft. Whether Details shows and the message it was written
// against say how it shows, not what it holds.
export function isEmptyThreadDraft(draft: ThreadDraft): boolean {
  return (
    blank(draft.text) &&
    blank(draft.detail) &&
    draft.staged === undefined &&
    draft.files.length === 0 &&
    !namesAny(draft) &&
    draft.waiting.length === 0 &&
    !draft.settles
  );
}

export function isEmptyNewThreadDraft(draft: NewThreadDraft): boolean {
  return (
    blank(draft.title) &&
    blank(draft.text) &&
    blank(draft.detail) &&
    draft.files.length === 0 &&
    !namesAny(draft)
  );
}

// The JSON of a value with its objects' keys in order, so two values holding
// the same compare equal however they were built.
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, each: unknown) =>
    each !== null && typeof each === "object" && !Array.isArray(each)
      ? Object.fromEntries(
          Object.entries(each)
            .filter(([, inner]) => inner !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : each,
  );
}

// sameThreadDraft says whether two reply drafts hold the same, whatever
// message each was written against, as of when, and whether Details shows.
export function sameThreadDraft(a: ThreadDraft, b: ThreadDraft): boolean {
  const held = ({ basis: _, basis_as_of: ___, details_open: __, ...rest }: ThreadDraft) =>
    canonical(rest);
  return held(a) === held(b);
}

export function sameNewThreadDraft(a: NewThreadDraft, b: NewThreadDraft): boolean {
  return canonical(a) === canonical(b);
}

// Where a draft stands: its revision, 0 for one never written, and whether a
// draft is live at it, which an ended one, sent, discarded or emptied, is not.
export const draftStanding = z.object({ revision: sequence, live: z.boolean() });
export type DraftStanding = z.infer<typeof draftStanding>;

// A draft as read: where it stands; the draft itself while one is live,
// unless the read named the revision it already knows; and, while it stays
// ended by a write that sent it, that write's request id, so a page that went
// before the send's answer knows its own send ended the draft, rather than a
// discard or another send.
const draftRead = draftStanding.extend({
  ended_by: requestId
    .optional()
    .describe("The request id of the write that sent and ended the draft, while it stays ended."),
});
export const threadDraftRead = draftRead.extend({ draft: threadDraft.optional() });
export type ThreadDraftRead = z.infer<typeof threadDraftRead>;
export const newThreadDraftRead = draftRead.extend({ draft: newThreadDraft.optional() });
export type NewThreadDraftRead = z.infer<typeof newThreadDraftRead>;

// A read's query: the revision the reader already holds, which leaves the
// draft out of the answer while it is still current.
export const draftReadQuery = z.object({ known: queryNumber(sequence).optional() });
export type DraftReadQuery = z.infer<typeof draftReadQuery>;

// Saving a draft whole, at the revision it builds on; an empty one ends it.
// A save of words sends took that did not land, as far as the page knows,
// names those sends' request ids, since one whose answer was lost may land
// yet: once the save lands, each lands only stating the draft's current
// revision, so the words are never both sent and a draft.
export const maxPendingSends = 16;
const pendingSends = z
  .array(requestId)
  .max(maxPendingSends)
  .optional()
  .describe("The request ids of sends of these words that did not land, as far as the page knows.");
export const threadDraftSave = z.object({
  revision: sequence,
  draft: threadDraft,
  pending_sends: pendingSends,
});
export type ThreadDraftSave = z.infer<typeof threadDraftSave>;
export const newThreadDraftSave = z.object({
  revision: sequence,
  draft: newThreadDraft,
  pending_sends: pendingSends,
});
export type NewThreadDraftSave = z.infer<typeof newThreadDraftSave>;

// Discarding a draft, at the revision the page holds.
export const draftDiscard = z.object({ revision: sequence });
export type DraftDiscard = z.infer<typeof draftDiscard>;

// The keys of the operator's live drafts, latest first: the threads and the
// sessions with a new thread's draft, at most maxListed of each, saying when
// it left any out.
export const draftKeys = z.object({
  threads: z.array(threadId).max(maxListed),
  sessions: z.array(sessionParams).max(maxListed),
  truncated: z.boolean(),
});
export type DraftKeys = z.infer<typeof draftKeys>;

// The most threads, and the most sessions, one lookup names: the largest
// page of the thread list (pageLimit).
export const maxDraftLookup = 100;

// A lookup in place of the whole list: which of the threads and sessions
// named have a live draft, so the lists mark the rows they show whatever the
// newest maxListed leave out. Naming either, the answer holds only those
// named, all of them, in no particular order, and never says it left any out.
export const draftKeysQuery = z.object({
  thread: queryList(
    z
      .array(queryNumber(threadId))
      .min(1)
      .max(maxDraftLookup)
      .refine((ids) => new Set(ids).size === ids.length, "names a thread twice"),
  )
    .optional()
    .describe("Only these threads, by number."),
  session: queryList(
    z
      .array(sessionPath)
      .min(1)
      .max(maxDraftLookup)
      .refine((paths) => new Set(paths).size === paths.length, "names a session twice"),
  )
    .optional()
    .describe("Only these sessions' new threads, each written agent/session."),
});
export type DraftKeysQuery = z.infer<typeof draftKeysQuery>;

// The web UI's writes, which state the revision of the draft they were
// written from, so sending ends it while it is still that revision, and
// answer where the draft stands after them. They take what the general API's
// sendMessage and startThread take, and the revision. No API key reaches them:
// the general API's own inputs have no such field, so a program's send never
// ends a draft.
const draftRevision = sequence.describe("The revision of the draft this was written from.");

export const webMessageSendInput = messageSendFields
  .extend({ draft_revision: draftRevision.optional() })
  .superRefine(needsText)
  .superRefine(needsAPart)
  .superRefine(outcomeGoesWithStopped);
export type WebMessageSendInput = z.infer<typeof webMessageSendInput>;
export type WebMessageSendRequest = z.input<typeof webMessageSendInput>;

export const webThreadStartInput = threadCreateFields
  .extend({ draft_revision: draftRevision.optional() })
  .superRefine(needsText)
  .superRefine(outcomeGoesWithStopped);
export type WebThreadStartInput = z.infer<typeof webThreadStartInput>;

export const webWriteResult = writeResult.extend({ draft: draftStanding });
export type WebWriteResult = z.infer<typeof webWriteResult>;
