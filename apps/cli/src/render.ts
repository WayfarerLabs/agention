import {
  type AskRead,
  type Author,
  type Message,
  type SessionsPage,
  shortForm,
  type ThreadPage,
  type ThreadSummary,
} from "@wayfarerlabs/agention-api";
import { block } from "./text.ts";

// The text the commands print. It is free to change: a program reads --json.

const lines = (...parts: (string | undefined | false)[]): string =>
  parts.map((part) => (typeof part === "string" ? `${part}\n` : "")).join("");

const joined = (parts: (string | undefined | false)[], separator = ", "): string =>
  parts.filter((part) => typeof part === "string" && part !== "").join(separator);

const counted = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;

function authorName(author: Author): string {
  switch (author.kind) {
    case "session":
      return `${author.agent}/${author.session}`;
    case "person":
      return author.name;
    case "test":
      return "test";
  }
}

export function renderSessions(page: SessionsPage): string {
  const rows = page.agents.flatMap(({ agent, sessions, truncated }) => [
    ...sessions.map(({ session, status, presence, threads, open_asks: asks }) =>
      joined(
        [
          `${agent}/${session}`,
          status === undefined ? "no status" : joined([status.state, status.outcome], " "),
          presence.quiet && "quiet",
          asks.count > 0 && counted(asks.count, "open ask"),
          threads.unread > 0 && counted(threads.unread, "unread thread"),
          joined([status?.title, status?.note], ": "),
        ],
        "  ",
      ),
    ),
    ...(truncated ? [`${agent}/...  more sessions than one answer lists`] : []),
  ]);
  return lines(
    ...(rows.length === 0 ? ["No sessions."] : rows),
    page.next !== undefined && `More follow: --cursor ${page.next}`,
  );
}

export function renderThreads(page: ThreadPage): string {
  const rows = page.threads.map((thread) =>
    joined(
      [
        `#${thread.id}`,
        standing(thread),
        thread.unread > 0 && counted(thread.unread, "unread message"),
        `${thread.agent}/${thread.session}`,
        thread.updated_at,
        thread.title,
      ],
      "  ",
    ),
  );
  return lines(
    ...(rows.length === 0 ? ["No threads."] : rows),
    page.next !== undefined && `More follow: --cursor ${page.next}`,
  );
}

const standing = (thread: ThreadSummary) =>
  thread.settled_by !== undefined
    ? "settled"
    : thread.status === "none"
      ? "no asks"
      : thread.status;

// renderThread heads a thread's messages with its title, and with the latest
// message, which a write states as seen, followed by a note when one is given.
export function renderThread(
  thread: ThreadSummary,
  messages: readonly Message[],
  note?: string,
): string {
  return lines(
    `#${thread.id} ${thread.title}`,
    joined([
      `${thread.agent}/${thread.session}`,
      standing(thread),
      `latest message ${thread.last_seq}`,
      note,
    ]),
    ...messages.map((message) => `\n${renderMessage(thread.id, message)}`),
  );
}

// renderMessage names a message by its thread as well when the thread is given.
export function renderMessage(thread: number | undefined, message: Message): string {
  const { text, detail, asks, answers, withdrawals, attachments, references } = message;
  return joined(
    [
      joined([
        `${thread === undefined ? "Message " : `#${thread}.`}${message.seq} ${authorName(message.author)}`,
        message.created_at,
        message.replaces !== undefined && `replaces message ${message.replaces}`,
        !message.live && `replaced by message ${message.replaced_by}`,
        message.settles && "settles the thread",
      ]),
      text !== undefined && block(text, "  "),
      detail !== undefined && `  Detail:\n${block(detail, "    ")}`,
      ...(asks ?? []).map(renderAsk),
      ...(answers ?? []).map(
        (answer) =>
          `  Answers ask ${answer.ask}: ${answer.question}\n${renderAnswer(answer, "    ")}`,
      ),
      ...(withdrawals ?? []).map((each) => `  Withdraws ask ${each.ask}: ${each.reason}`),
      ...(attachments ?? []).map(
        (file) => `  File: ${file.name} (${file.type}, ${file.size} bytes)`,
      ),
      ...(references ?? []).map(
        (each) =>
          `  See: ${joined(
            [
              each.label,
              each.identifier,
              each.url,
              each.thread_id !== undefined && `#${each.thread_id}`,
            ],
            " ",
          )}`,
      ),
      ...[...(message.pull_requests ?? []), ...(message.branches ?? [])].map(
        (each) => `  About: ${shortForm(each)}`,
      ),
    ],
    "\n",
  );
}

function renderAsk(ask: AskRead): string {
  const state = ask.open
    ? "open"
    : ask.answer !== undefined
      ? "answered"
      : ask.withdrawal !== undefined
        ? "withdrawn"
        : "closed";
  return joined(
    [
      `  Ask ${ask.number} (${joined([
        state,
        ask.type,
        ask.priority !== "normal" && ask.priority,
        ask.impact !== "none" && ask.impact,
        ask.multiple && "several picks allowed",
        ask.answer_by !== undefined && `answer by ${ask.answer_by}`,
      ])}): ${ask.question}`,
      // Numbered from 0, as the API and answer --pick number them.
      ...ask.suggestions.map(
        ({ label, description }, pick) => `    ${pick}. ${joined([label, description], ": ")}`,
      ),
      ask.fallback !== undefined &&
        ask.fallback !== "" &&
        `    Without an answer:\n${block(ask.fallback, "      ")}`,
      ask.answer !== undefined &&
        `    Answered in message ${ask.answer.seq}:\n${renderAnswer(ask.answer, "      ")}`,
      ask.withdrawal !== undefined && `    Withdrawn: ${ask.withdrawal.reason}`,
    ],
    "\n",
  );
}

function renderAnswer(
  answer: { declined: boolean; labels?: string[] | undefined; text?: string | undefined },
  indent: string,
): string {
  return joined(
    [
      answer.declined && `${indent}Declined`,
      ...(answer.labels ?? []).map((label) => `${indent}Picked: ${label}`),
      answer.text !== undefined && block(answer.text, indent),
    ],
    "\n",
  );
}
