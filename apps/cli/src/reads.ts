import {
  agentsFilter,
  messageSearchFilter,
  pageLimit,
  queryNumber,
  sessionsFilter,
  type SessionsPage,
  type ThreadGetResult,
  type ThreadPage,
  threadStatus,
} from "@wayfarerlabs/agention-api";
import { call, type Command, jsonHelp, jsonOption, print } from "./command.ts";
import { type Flags, threadNumber } from "./flags.ts";
import { renderSessions, renderThread, renderThreads } from "./render.ts";

const pageOptions = { limit: { type: "string" }, cursor: { type: "string" } } as const;
const pageHelp = (
  what: string,
) => `  --limit N           The most ${what} to list, 1 to 100; by default 50
  --cursor CURSOR     Continue a list that said more follow
`;

const limitOf = (flags: Flags) => flags.checked("limit", queryNumber(pageLimit));

export const sessions: Command = {
  synopsis: "[options]",
  summary: "List your agents' sessions",
  help: `Options:\n${pageHelp("agents")}${jsonHelp}`,
  options: { ...pageOptions, ...jsonOption },
  takes: 0,
  async run(context, _args, flags) {
    const page = await call<SessionsPage>(context, {
      method: "GET",
      path: "/sessions",
      query: { limit: limitOf(flags), cursor: flags.cursor() },
    });
    await print(context, flags, page, () => renderSessions(page));
  },
};

export const threads: Command = {
  synopsis: "[options]",
  summary: "List threads, those with open asks first",
  help: `Archived and snoozed threads are left out. Filters combine; one that repeats
keeps the threads matching any of its values.

Options:
  --agent AGENT       Only this agent's threads; may repeat
  --session A/S       Only this session's threads, as agent/session; may repeat
  --status STATUS     Only threads that are open, answered, withdrawn, or none
  --unread            Only threads with messages you have not read
  --search TEXT       Only threads whose title or messages hold these words
${pageHelp("threads")}${jsonHelp}`,
  options: {
    agent: { type: "string", multiple: true },
    session: { type: "string", multiple: true },
    status: { type: "string" },
    unread: { type: "boolean" },
    search: { type: "string" },
    ...pageOptions,
    ...jsonOption,
  },
  takes: 0,
  async run(context, _args, flags) {
    const page = await call<ThreadPage>(context, {
      method: "GET",
      path: "/threads",
      query: {
        agent: flags.checked("agent", agentsFilter),
        session: flags.checked("session", sessionsFilter),
        status: flags.checked("status", threadStatus),
        unread: flags.on("unread") ? true : undefined,
        search: flags.checked("search", messageSearchFilter),
        limit: limitOf(flags),
        cursor: flags.cursor(),
      },
    });
    await print(context, flags, page, () => renderThreads(page));
  },
};

export const thread: Command = {
  synopsis: "<id> [options]",
  summary: "Show a thread with its messages",
  help: `Showing a thread does not mark it read.

Options:
  --after SEQ         Only the messages after this one
  --limit N           The most messages to show, 1 to 100; by default 50
${jsonHelp}`,
  options: { after: { type: "string" }, limit: { type: "string" }, ...jsonOption },
  takes: 1,
  names: ([id]) => `thread ${id}`,
  async run(context, [id = ""], flags) {
    const number = threadNumber(id);
    const read = await call<ThreadGetResult>(context, {
      method: "GET",
      path: `/t/${number}`,
      query: { after: flags.number("after"), limit: limitOf(flags) },
    });
    await print(context, flags, read, () => {
      const last = read.messages.at(-1)?.seq;
      const more =
        last !== undefined && last < read.thread.last_seq ? `\nMore follow: --after ${last}\n` : "";
      return renderThread(read.thread, read.messages) + more;
    });
  },
};
