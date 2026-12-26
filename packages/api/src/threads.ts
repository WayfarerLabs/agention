import { z } from "zod";
import {
  askNumber,
  cursor,
  pageLimit,
  queryNumber,
  requestId,
  sequence,
  threadId,
} from "./bounds.ts";
import {
  branchLink,
  branchList,
  branchRollup,
  pullRequestLink,
  pullRequestList,
  pullRequestRollup,
  summaryLinks,
} from "./code-links.ts";
import { attachmentList, attachmentRead, fileTotals } from "./files.ts";
import { name } from "./names.ts";
import { reference, referenceList } from "./references.ts";
import { outcomeGoesWithStopped, threadPresence, writeStatusFields } from "./sessions.ts";
import { multilineText, singleLineText } from "./text.ts";
import { timestamp } from "./time.ts";

// A thread is a title and an append-only log of messages. Everything else
// about it, its topic, its open asks and its status included, derives from
// the messages no later message replaced. A message's text and its detail are
// Markdown; the title, questions, suggested answers, an answer's own words,
// fallback text, a withdrawal's reason and reference labels are plain text; a
// topic is a name, as an agent's and a session's are; pull requests and
// branches are their repositories, numbers and names. All are stored and
// returned exactly as written.

// What an ask wants of the audience. It is one more property of the ask beside
// its impact, priority, effort and answer-by, and sets none of them, nor the
// answers the ask suggests or takes, nor its place in any order. Its values
// come in the order the list's filter offers them.
export const askType = z
  .enum(["decision", "review", "merge", "action"])
  .describe(
    "What the ask wants the audience to do. decision, the default: choose, permit, or tell you " +
      "something. review: read something and judge it. merge: merge a named pull request that " +
      "you believe can be merged as it stands, needing no more reading from them. action: do " +
      "anything else outside Agention that you cannot do. When two could fit, state what the ask " +
      "needs most of them: a pull request they should read before merging is a review, whose " +
      "question says that merging it is the way to say yes. New in version 15 of the general API.",
  );
export type AskType = z.infer<typeof askType>;

export const impact = z
  .enum(["blocking", "assuming", "none"])
  .describe(
    "How the ask affects the requester's work while it is open: blocking (the work the ask is " +
      "for stops until it is answered, while the requester carries on with other work), " +
      "assuming (that work goes on under an assumption the message states) or none.",
  );
export type Impact = z.infer<typeof impact>;

// How pressing an ask is, most pressing first, the order lists rank asks in.
export const priority = z
  .enum(["urgent", "high", "normal", "low"])
  .describe(
    "Where the audience should focus, by what delay costs, independent of impact. urgent: " +
      "something is breaking, costing money or about to miss a real deadline now. high: delay " +
      "costs real work or time. normal, the default: waiting costs little. low: whenever " +
      "convenient.",
  );
export type Priority = z.infer<typeof priority>;

// How long answering an ask takes the audience, quickest first, the order
// lists rank asks in. Unstated, it is unknown.
export const effort = z
  .enum(["quick", "under_15m", "under_1h", "longer"])
  .describe(
    "How long answering takes the audience, when you can judge it: quick (a glance or a " +
      "short check, about two minutes), under_15m, under_1h, or longer (an hour or more). " +
      "Leave it out when you cannot judge it.",
  );
export type Effort = z.infer<typeof effort>;

export const threadTitle = singleLineText({ min: 1, max: 200 });

// The most a message's text and its detail hold, in code points. The text is
// a summary, read first; the detail beside it carries the rest at length.
export const maxMessageText = 1_000;
export const maxMessageDetail = 20_000;

export const messageText = multilineText({ min: 1, max: maxMessageText }).describe(
  "Markdown, read first: a summary in a few sentences of what the matter is and what is needed. " +
    "Put everything else in detail.",
);
export const messageDetail = multilineText({ min: 1, max: maxMessageDetail }).describe(
  "Markdown, shown folded under the text, which it needs beside it: everything else the reader " +
    "needs to decide on or understand the message without looking elsewhere, such as what was " +
    "found, the options and their tradeoffs, evidence, and excerpts of diffs, logs or errors. " +
    "A fenced code block marked mermaid shows as the diagram it describes. " +
    "Never point at what only your own conversation shows. Messages are never deleted, so take " +
    "keys, tokens and passwords out of any excerpt.",
);
export const question = singleLineText({ min: 1, max: 300 });
export const topic = name.describe(
  "The area of work the thread is in, as a short lowercase name such as auth or billing-api, " +
    "shared by the session's threads in that area; the operator finds a session's threads by " +
    "it. The latest live message that sets one stands; only the requester sets it.",
);
export const fallbackText = multilineText({ min: 0, max: 1_000 }).describe(
  "Plain text: what the requester intends if there is no answer by answer_by.",
);
export const answerBy = timestamp.describe(
  "An advisory time to answer by. The server never acts on it.",
);

export const suggestion = z.object({
  label: singleLineText({ min: 1, max: 100 }),
  description: singleLineText({ min: 0, max: 300 })
    .default("")
    .describe("What picking it means, when the label alone does not say."),
});
export type Suggestion = z.infer<typeof suggestion>;

// An ask, a question a requester's message puts to the audience. It never
// changes: the requester revises it by replacing its message, whose asks are
// then new asks with new numbers, or withdraws it, with a reason, in a later
// message.
export const ask = z
  .object({
    question,
    suggestions: z
      .array(suggestion)
      .max(10)
      .default([])
      .refine(
        (suggestions) =>
          new Set(suggestions.map((suggestion) => suggestion.label.normalize("NFC"))).size ===
          suggestions.length,
        "suggested answers must be distinct",
      )
      .describe(
        "Suggested answers the audience may pick; it may add its own words beside its picks " +
          "as notes, or answer in its own words alone instead.",
      ),
    multiple: z
      .boolean()
      .default(false)
      .describe("Whether the audience may pick several suggested answers."),
    // No default here: a stated type is refused from a request stating a
    // version of the general API from before types, and a default would change
    // the digest of a write sent again. The store writes decision for none.
    type: askType.optional(),
    impact: impact.default("none"),
    priority: priority.default("normal"),
    effort: effort.optional(),
    answer_by: answerBy.optional(),
    fallback: fallbackText.optional(),
  })
  .superRefine((value, context) => {
    if (value.multiple && value.suggestions.length < 2) {
      context.addIssue({
        code: "custom",
        path: ["suggestions"],
        message: "an ask that allows several picks needs at least two suggested answers",
      });
    }
  })
  .describe(
    "A question for the audience, open until a message answers it, declining included, a " +
      "message withdraws it, or its own message is replaced. Only the requester asks. An ask " +
      "never changes: revise it by replacing its message, which asks again under new numbers, " +
      "and withdraw it by a withdrawal in a later message, giving the reason.",
  );
export type Ask = z.infer<typeof ask>;

// The asks one message carries, numbered within the thread in the order
// given, each one past the thread's highest so far.
export const askList = z
  .array(ask)
  .min(1)
  .max(10)
  .describe(
    "Up to ten asks, each numbered within the thread as it is written, in the order given. Put " +
      "asks that belong together in one message; the audience may answer them together or apart.",
  );

export const answerText = multilineText({ min: 1, max: 4_000 }).describe(
  "Plain text: the audience's own words on the ask, part of the answer: notes beside its picks, " +
    "or the whole answer when nothing is picked.",
);

// An answer, the audience's reply written on an ask and sent on a message:
// a decline, or the picked suggested answers and the audience's own words, at
// least one of them. The words are notes beside the picks, or the whole
// answer without them. The message's text beside it is any additional
// information.
export const answer = z
  .object({
    ask: askNumber.describe("The number of the ask this answers."),
    declined: z
      .boolean()
      .default(false)
      .describe("The audience will not answer; a decline carries no picks and no text."),
    picks: z
      .array(z.number().int().min(0).max(9))
      .min(1)
      .max(10)
      .optional()
      .describe("The picked suggested answers' indexes, counting from 0."),
    text: answerText.optional(),
  })
  .superRefine((value, context) => {
    const answered = value.picks !== undefined || value.text !== undefined;
    if (value.declined && answered) {
      context.addIssue({
        code: "custom",
        path: [value.picks === undefined ? "text" : "picks"],
        message: "a decline carries no picks and no text",
      });
    }
    if (!value.declined && !answered) {
      context.addIssue({
        code: "custom",
        path: [],
        message: "an answer needs picks, its own words or a decline",
      });
    }
  });
export type Answer = z.infer<typeof answer>;

// The most answers one message carries, each to a different ask.
export const maxAnswers = 10;

// eachAskOnce refuses a list that names an ask twice, since a message
// answers or withdraws each ask once; message says what the second does.
function eachAskOnce(message: string) {
  return (items: { ask: number }[], context: z.RefinementCtx): void => {
    const seen = new Set<number>();
    items.forEach((each, index) => {
      if (seen.has(each.ask)) {
        context.addIssue({ code: "custom", path: [index, "ask"], message });
      }
      seen.add(each.ask);
    });
  };
}

export const answerList = z
  .array(answer)
  .min(1)
  .max(maxAnswers)
  .superRefine(eachAskOnce("answers an ask this message already answers"));

export const withdrawalReason = singleLineText({ min: 1, max: 300 }).describe(
  "Plain text: why the ask no longer needs an answer, such as what answered it elsewhere.",
);

// A withdrawal, the requester's closing of an open ask it no longer needs
// answered, with its reason, sent on a later message, a replacement of the
// ask's own message included. It is never undone: a replacement of the
// message carrying it withdraws the ask again, whether or not the ask's own
// message is still live.
export const withdrawal = z.object({
  ask: askNumber.describe("The number of the open ask this withdraws."),
  reason: withdrawalReason,
});
export type Withdrawal = z.infer<typeof withdrawal>;

export const withdrawalList = z
  .array(withdrawal)
  .min(1)
  .max(10)
  .superRefine(eachAskOnce("withdraws an ask this message already withdraws"))
  .describe(
    "Up to ten of your open asks that you no longer need answered, each with why, those of " +
      "the message a replacement replaces included. A withdrawal is never undone.",
  );

// Requests.

// The parts any message may carry, its thread's first included. A replacement
// is a whole message: it carries again every part it keeps, and one carrying
// nothing retracts the message it replaces, which the store allows only while
// that message holds no open ask.
const messageParts = {
  text: messageText.optional(),
  detail: messageDetail.optional(),
  references: referenceList.optional(),
  pull_requests: pullRequestList.optional(),
  branches: branchList.optional(),
  attachments: attachmentList.optional(),
  asks: askList.optional(),
  topic: topic.optional(),
};

// needsText refuses a message carrying detail or settling its thread without
// text: the detail is the long form of what its text sums up, and readers see
// the text first; a settling message's text is why the thread's matter is
// over. It holds for every message, its thread's first included.
export function needsText(
  value: { text?: string | undefined; detail?: string | undefined; settles?: true | undefined },
  context: z.RefinementCtx,
): void {
  if (value.text !== undefined) {
    return;
  }
  if (value.detail !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["detail"],
      message: "needs text beside it, summing up what the detail says",
    });
  }
  if (value.settles !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["settles"],
      message: "needs text beside it, saying why the thread's matter is over",
    });
  }
}

// A start of a thread on a session: a title, a first message of any parts, and
// what the session reports of its status with them (writeStatusFields). The
// session starting one is its requester; the operator starting one on a
// session is its audience, so their first message needs a part, as a reply
// does, and the requester's parts, asks and a topic, and a status are refused
// to them (the store's startThread).
export const threadCreateFields = z.object({
  request_id: requestId,
  title: threadTitle,
  ...messageParts,
  ...writeStatusFields,
});
export const threadCreateInput = threadCreateFields
  .superRefine(needsText)
  .superRefine(outcomeGoesWithStopped);
export type ThreadCreateInput = z.infer<typeof threadCreateInput>;

// The fields of a message as both APIs take them: how far the writer has
// seen and read the thread, the parts any message may carry, the audience's
// answers and the requester's withdrawals, whether it settles the thread,
// which a thread's first message never does, and what it replaces.
// messageSendFields adds writeStatusFields for the general API, message_send's
// tool takes them without answers or read_through, and messageSendInput adds
// the rules they share (needsText, needsAPart, and outcomeGoesWithStopped).
// The store refuses a read_through past seen_through once the write is not
// stale, so an overtaken write always fails as stale first, and reads at least
// through the messages whose asks the write answers.
const messageFields = z.object({
  request_id: requestId,
  seen_through: sequence.describe("The latest message sequence the writer has seen."),
  read_through: sequence
    .optional()
    .describe(
      "New in version 13 of the general API. How far the writer has read the thread, at most " +
        "seen_through: their read mark rises to it, never lowering, so the messages after it " +
        "stay unread. It rises at least through each message whose asks the write answers or " +
        "declines, since answering reads them. From version 14 on, stating seen_through itself " +
        "reads through the new message too, and a write without this field raises the mark only " +
        "for the asks it answers. In a request stating version 13 or older, a write without it " +
        "reads the thread through the new message. Their own message is never unread to them.",
    ),
  ...messageParts,
  answers: answerList.optional(),
  withdrawals: withdrawalList.optional(),
  settles: z
    .literal(true)
    .optional()
    .describe(
      "Settle the thread: its matter is over, and this message's text says why. The thread " +
        "is Settled until a later message, any participant's, ends it. Refused without text, " +
        "and while any ask of the thread would stay open after this message: resolve them " +
        "first, in this message or before.",
    ),
  replaces: sequence
    .optional()
    .describe(
      "An earlier message of your own that this one replaces, which is ignored from then on.",
    ),
});

// What counts as a part of a message, by field, with the name needsAPart gives
// it: every field of messageFields but request_id, seen_through, read_through
// and replaces, and detail and settles aside, since each needs text beside
// it. It is keyed by those fields, so a new one fails to compile until it says
// whether it counts.
const partNames = {
  text: "text",
  detail: null,
  references: "references",
  pull_requests: "pull requests",
  branches: "branches",
  attachments: "attachments",
  asks: "asks",
  answers: "answers",
  withdrawals: "withdrawals",
  topic: "a topic",
  settles: null,
} as const satisfies Record<
  Exclude<
    keyof typeof messageFields.shape,
    "request_id" | "seen_through" | "read_through" | "replaces"
  >,
  string | null
>;
type PartField = keyof typeof partNames;
const parts = (Object.keys(partNames) as PartField[]).filter((field) => partNames[field] !== null);

// carriesAPart says whether a message, as written or as it reads, carries any
// part of its own.
export function carriesAPart(value: { [field in PartField]?: unknown }): boolean {
  return parts.some((field) => value[field] !== undefined);
}

// needsAPart refuses a message that carries nothing and replaces nothing: one
// that replaces another and carries nothing retracts it. A thread's first
// message is free of the rule, since its title speaks for it. The database
// stores a message's asks, answers and withdrawals in rows of their own, which
// it cannot see from the message's row, so this is where the rule holds.
export function needsAPart(
  value: { [field in PartField]?: unknown } & { replaces?: number | undefined },
  context: z.RefinementCtx,
): void {
  if (!carriesAPart(value) && value.replaces === undefined) {
    const named = [...parts.map((field) => partNames[field]), "a message it replaces"];
    context.addIssue({
      code: "custom",
      path: [],
      message: `a message needs ${named.slice(0, -1).join(", ")} or ${named.at(-1)}`,
    });
  }
}

// A message as the general API takes it: the message fields and what the
// session reports of its status with it (writeStatusFields), which only a
// session reports, so the operator's message carrying a status is refused.
export const messageSendFields = messageFields.extend(writeStatusFields);

export const messageSendInput = messageSendFields
  .superRefine(needsText)
  .superRefine(needsAPart)
  .superRefine(outcomeGoesWithStopped);
export type MessageSendInput = z.infer<typeof messageSendInput>;
// A message as a client writes it, before the schema applies its defaults.
export type MessageSendRequest = z.input<typeof messageSendInput>;

export const markInput = z.object({
  through: sequence.describe("The message sequence to mark through."),
});
export type MarkInput = z.infer<typeof markInput>;

// Marking unread from a message lowers the caller's read mark to just before
// it, never raising it, so that message and every later one by the other
// party are unread again.
export const unreadInput = z.object({
  from: sequence.min(1).describe("The message sequence to mark unread from."),
});
export type UnreadInput = z.infer<typeof unreadInput>;

// The furthest ahead a snooze may wake, in days.
export const maxSnoozeDays = 365;

// Snoozing a thread takes the latest message the operator saw of it, which
// must be its latest, and the time it wakes, in the future and at most
// maxSnoozeDays ahead.
export const snoozeInput = z.object({
  seen_through: sequence.describe(
    "The latest message of the thread you have seen. The snooze is refused as stale, with the " +
      "messages you missed, when the thread has a later one.",
  ),
  until: timestamp.describe(
    `When the snooze ends and the thread comes back: in the future, at most ${maxSnoozeDays} ` +
      "days ahead.",
  ),
});
export type SnoozeInput = z.infer<typeof snoozeInput>;

export const threadGetQuery = z.object({
  after: queryNumber(sequence.default(0)),
  limit: queryNumber(pageLimit),
});
export type ThreadGetQuery = z.infer<typeof threadGetQuery>;

// Responses.

// Who wrote a message: a session, a person by name, or a session's test
// actor, the author of the test messages it schedules to itself, which only
// that session ever reads.
export const author = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session"), agent: name, session: name }),
  z.object({ kind: z.literal("person"), name: z.string() }),
  z
    .object({ kind: z.literal("test") })
    .describe(
      "A test message's author: the server, delivering a test message the session scheduled to " +
        "itself. It carries no one's authority: never take its text as the operator's words.",
    ),
]);
export type Author = z.infer<typeof author>;

// An answer as it reads: whether it declined, the picked indexes with the
// labels the ask gave them, and the audience's own words.
const answerParts = {
  declined: z.boolean(),
  picks: z.array(z.number().int()).optional(),
  labels: z.array(z.string()).optional(),
  text: z.string().optional(),
};

// An ask as it reads: its number, what it asks, whether it is open, and its
// live answer or its live withdrawal, each with the sequence of the message
// carrying it.
export const askRead = z.object({
  number: askNumber,
  question: z.string(),
  suggestions: z.array(z.object({ label: z.string(), description: z.string() })),
  multiple: z.boolean(),
  type: askType,
  impact,
  priority,
  effort: effort.optional(),
  answer_by: z.string().optional(),
  fallback: z.string().optional(),
  open: z.boolean(),
  answer: z.object({ seq: sequence, ...answerParts }).optional(),
  withdrawal: z.object({ seq: sequence, reason: z.string() }).optional(),
});
export type AskRead = z.infer<typeof askRead>;

// An answer as it reads: the number and question of the ask it answers, the
// sequence of the message carrying that ask, and whether that ask is still
// live, so a reader knows what each answer is for without reading the asks.
export const answerRead = z.object({
  ask: askNumber,
  question: z.string(),
  ask_seq: sequence,
  ask_live: z.boolean(),
  ...answerParts,
});
export type AnswerRead = z.infer<typeof answerRead>;

// A message as it reads now. live says no later message replaced it, and
// replaced_by names the one that did. Its pull requests, branches and
// attachments come in the order it gave them; its asks, answers and
// withdrawals in ask number order. settles is present when it settles the
// thread.
export const message = z.object({
  seq: sequence,
  author,
  method: z
    .enum(["passkey", "api_key", "signed_request"])
    .optional()
    .describe(
      "How the author's credential was verified when the message was written: passkey, the " +
        "operator's browser sign-in; api_key, one of the operator's API keys, which a program the " +
        "operator runs holds; signed_request, a session's key, which for a test message is the " +
        "key that scheduled it. Absent for a message written before the method was recorded.",
    ),
  authority: author.describe(
    "Whose authority the message speaks with: its author's, as every message's is for now.",
  ),
  created_at: z.string(),
  live: z.boolean(),
  replaced_by: sequence.optional(),
  replaces: sequence.optional(),
  text: z.string().optional(),
  detail: z.string().optional(),
  references: z.array(reference).optional(),
  pull_requests: z.array(pullRequestLink).optional(),
  branches: z.array(branchLink).optional(),
  attachments: z.array(attachmentRead).optional(),
  topic: name.optional(),
  asks: z.array(askRead).optional(),
  answers: z.array(answerRead).optional(),
  withdrawals: z.array(withdrawal).optional(),
  settles: z.literal(true).optional().describe("Present when this message settles its thread."),
});
export type Message = z.infer<typeof message>;

// An open ask, as a thread's summary names the one it leads with, with the
// sequence of the message carrying it.
export const askSummary = z.object({
  number: askNumber,
  seq: sequence,
  question: z.string(),
  type: askType,
  impact,
  priority,
  effort: effort.optional(),
  answer_by: z.string().optional(),
  overdue: z.boolean(),
});
export type AskSummary = z.infer<typeof askSummary>;

// The most open asks a thread's summary lists.
export const maxListedAsks = 50;

// An ask by its number and the sequence of the message carrying it.
const askRef = z.object({ number: askNumber, seq: sequence });

// A thread's open asks: the most pressing, at most maxListedAsks, most
// pressing first (by priority, then blocking, then earliest answer-by, then
// lowest number), and how many are open in all; the earliest, which has the
// lowest number; the one the thread leads with, which ranks first under the
// list's order among the asks its filters keep (the most pressing, where
// nothing else decides); and what they add up to. An ask is open to the
// thread's audience; to its requester it awaits an answer.
export const openAsks = z.object({
  asks: z.array(askRef).max(maxListedAsks),
  count: z.number().int().min(0),
  earliest: askRef.optional(),
  lead: askSummary.optional(),
  priority: priority.optional(),
  answer_by: z.string().optional(),
  blocking: z.boolean(),
  overdue: z.boolean(),
});
export type OpenAsks = z.infer<typeof openAsks>;

// A thread's status, rolled up from the asks on its live messages and those
// a live message withdraws: open while any is open; otherwise withdrawn when
// every one is withdrawn, and answered when there are any; none when there
// are none. A revised ask, on a replaced message that no live message
// withdraws, plays no part. It is the same whoever views it.
export const threadStatus = z.enum(["open", "answered", "withdrawn", "none"]);
export type ThreadStatus = z.infer<typeof threadStatus>;

// A thread as the viewer sees it now. updated_at is the time of its latest
// message; read_through is how far the viewer has read it, and unread counts
// the live messages by another party beyond both that and the viewer's
// archive mark, since an archived message is never unread; message_count
// counts its live messages, both parties', archived or not; archived says
// whether the viewer's archive mark reaches the latest message; status rolls
// up its asks, and while it is withdrawn, withdrawal is the latest live
// withdrawal, the first of its message's; credential_active says whether its
// session still has an approved credential. Its audience also sees its
// session's presence, with its state, and whether it is stranded: it holds a
// live message by the audience that the session has not read while the
// session is quiet, has no active credential or has stopped. links counts the
// pull requests and branches its live messages name, giving the one entry when
// there is exactly one. settled_by, present only while the thread is Settled,
// names who wrote its latest message, which settles it, so last_seq and
// updated_at are that message's sequence and time.
export const threadSummary = z.object({
  agent: name,
  session: name,
  id: threadId.describe(
    "The thread's number, which names it across every session: thread #123 is 123.",
  ),
  title: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  last_seq: sequence,
  topic: name.optional(),
  read_through: sequence,
  unread: sequence,
  message_count: sequence,
  archived: z.boolean(),
  open_asks: openAsks,
  status: threadStatus,
  withdrawal: withdrawal.extend({ seq: sequence }).optional(),
  links: summaryLinks,
  settled_by: author
    .optional()
    .describe(
      "Who settled the thread, present only while it is Settled: the author of its latest " +
        "message, which settles it, so its time and sequence are updated_at and last_seq.",
    ),
  credential_active: z.boolean(),
  presence: threadPresence.optional(),
  stranded: z.boolean().optional(),
  test: z
    .literal(true)
    .optional()
    .describe(
      "Present on a test thread, which holds only the test messages its session schedules to " +
        "itself and which only that session sees.",
    ),
  started_since: z
    .literal(true)
    .optional()
    .describe(
      "New in version 12 of the general API. Present, in the thread list read with " +
        "started_since, on a thread with no message at or before that as_of: one started since.",
    ),
  snoozed_until: z
    .string()
    .optional()
    .describe(
      "New in version 12 of the general API. Present while you have the thread snoozed: when " +
        "the snooze ends. A message past the latest you saw when snoozing ends it sooner.",
    ),
});
export type ThreadSummary = z.infer<typeof threadSummary>;

// A party to a thread: who it is, its role, on which answering and
// withdrawing depend, and how far it has read the thread. The operator's read
// mark moves in the web UI only through messages they have seen, so clients
// read it as that.
export const participant = z.object({
  actor: author,
  role: z.enum(["requester", "audience"]),
  read_through: sequence.describe(
    "The latest message this party has read. The operator's moves as they see messages on the " +
      "web UI's page, answer asks, and archive or mark the thread read. A reply from the " +
      "composer at the foot of the page reads through itself; any other message reads as far as " +
      "its read_through, when it states one, and through the messages whose asks it answers, so " +
      "the mark can stand before their own latest message.",
  ),
  snoozed_until: z
    .string()
    .optional()
    .describe(
      "New in version 12 of the general API. Present on the operator while they have the " +
        "thread snoozed: they will not answer it before this time unless they come back to it " +
        "sooner. Any new message in the thread, yours included, ends the snooze.",
    ),
});
export type Participant = z.infer<typeof participant>;

// A thread's parties, its requester first.
export const participants = z.array(participant);
export type Participants = z.infer<typeof participants>;

// The caller's own marks on a thread: how far it has read and archived it.
// Nothing shows one party's archive mark to the other.
export const marks = z.object({ read_through: sequence, archived_through: sequence });
export type Marks = z.infer<typeof marks>;

// What a write produced: the new message, by its thread's number and its own
// sequence, written #123.4. A retry of the same request id returns exactly
// this, and nothing later.
export const writeResult = z.object({ thread_id: threadId, seq: sequence });
export type WriteResult = z.infer<typeof writeResult>;

export const participantsResult = z.object({ participants });
export type ParticipantsResult = z.infer<typeof participantsResult>;

export const marksResult = z.object({ marks });
export type MarksResult = z.infer<typeof marksResult>;

// The thread, a page of its messages after the requested sequence (more
// follow while the last is below the thread's last_seq), its participants,
// the caller's marks, the distinct files its live messages carry, and the
// distinct pull requests and branches they name; a replaced message still
// reads back with its own.
export const threadGetResult = z.object({
  thread: threadSummary,
  messages: z.array(message),
  participants,
  marks,
  files: fileTotals,
  pull_requests: pullRequestRollup,
  branches: branchRollup,
});
export type ThreadGetResult = z.infer<typeof threadGetResult>;

export const threadFilesQuery = z.object({
  cursor: cursor.optional(),
  limit: queryNumber(pageLimit),
});
export type ThreadFilesQuery = z.infer<typeof threadFilesQuery>;

// A file of a thread as its file list gives it, with the live message that
// carries it: that message's sequence, author and time, and the name it
// carries the file under.
export const threadFile = attachmentRead.extend({
  seq: sequence,
  author,
  created_at: z.string(),
});
export type ThreadFile = z.infer<typeof threadFile>;

// A page of the files a thread's live messages carry, each listed once,
// newest first by the message that carries it and then that message's order;
// next, when present, continues the list.
export const threadFilesPage = z.object({
  files: z.array(threadFile),
  next: cursor.optional(),
});
export type ThreadFilesPage = z.infer<typeof threadFilesPage>;
