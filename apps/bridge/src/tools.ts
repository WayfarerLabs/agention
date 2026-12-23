import type {
  CallToolResult,
  ContentBlock,
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import {
  branchFilter,
  cursor,
  type ErrorBody,
  needsText,
  includeArchivedFilter,
  invalidInputBody,
  markInput,
  messageSendFields,
  name,
  needsAPart,
  outcomeGoesWithStopped,
  pageLimit,
  priority,
  pullRequestFilter,
  scheduleTestInput,
  sequence,
  sessionUpdateInput,
  statusFilter,
  threadCreateInput,
  threadId,
  titleSearchFilter,
  topic,
  unknownField,
  unreadFilter,
  waitSeconds,
  type WriteStatus,
} from "@wayfarerlabs/agention-api";
import { z } from "zod";
import {
  ApiFailure,
  type ApiRequest,
  answerTimeout,
  ClientError,
  type Credential,
  type GeneralApi,
} from "@wayfarerlabs/agention-client";
import { BridgeError, bridgeErrorOf } from "./errors.ts";
import { registerFileTools } from "./file-tools.ts";
import { answerThatFits, maxResultBytes, trimMissed } from "./fit.ts";
import type { Session } from "./session.ts";
import { maxReminderBytes, type StatusReminder } from "./status-reminder.ts";
import { maxWaitReminderBytes, waitReminder, writeNeedsWait } from "./wait-reminder.ts";

// What the tools act through: the server's API, the session, the home
// directory the bridge keeps its files under and what reminds the agent to
// report the session's status, or why the bridge cannot reach them.
export type Connection =
  | { api: GeneralApi; session: Session; home: string; statusReminder: StatusReminder }
  | { problem: BridgeError };
export type Connected = Exclude<Connection, { problem: BridgeError }>;

// What a tool makes its requests in the session with: the API, the credential
// of the key on disk, and the path of the session the operator granted it, below which the
// session's routes are.
export interface InSession {
  api: GeneralApi;
  credential: Credential;
  sessionPath: string;
}

// A tool's answer with content blocks after its text, such as an image the
// model can look at. Every other answer is its text alone.
export class WithContent {
  readonly answer: unknown;
  readonly content: ContentBlock[];

  constructor(answer: unknown, content: ContentBlock[]) {
    this.answer = answer;
    this.content = content;
  }
}

// DefineTool registers one tool, whose run answers with what the tool's text
// holds as JSON, or with a WithContent, which adds content blocks after it.
export type DefineTool = <Input extends z.ZodType>(
  toolName: string,
  description: string,
  input: Input,
  run: (input: z.output<Input>, signal: AbortSignal) => Promise<unknown>,
) => void;

// Every tool is truthfully annotated as neither read-only nor destructive,
// and as acting on a closed world: messages are append-only, a key is replaced
// only after the server refused it, and the bridge talks to one configured
// server. Agent hosts can then run the tools without asking each time.
export const toolAnnotations: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

// Every tool declares the most its result takes, so Claude Code passes it to
// the model whole: its JSON, within the cap, and the wait and status reminders
// that may follow it. How Claude Code measures a result of several blocks
// against the declaration is not documented, so it counts them all.
export const toolMeta = {
  "anthropic/maxResultSizeChars": maxResultBytes + maxWaitReminderBytes + maxReminderBytes,
};

// Inputs several tools share, in the API's own bounds.
// A thread of the session, by its number, which names it across every
// session; the tool's input calls it thread_id.
const threadInput = threadId.describe(
  "One of this session's threads, by its number: thread #123 is 123.",
);
// The path of a thread's operations.
const threadPath = (id: number) => `/t/${id}`;
const limit = pageLimit.describe("The most elements to return, 1 to 100; by default 50.");

const registerInput = z.object({
  agent: name
    .optional()
    .describe(
      "The agent's name, such as claude; by default AGENTION_AGENT, else AGENTWORKS_AGENT.",
    ),
  session: name
    .optional()
    .describe(
      "This session's name, unique to the agent; by default AGENTION_SESSION, else " +
        "AGENTWORKS_SESSION.",
    ),
  ask_again: z
    .boolean()
    .optional()
    .describe(
      "Whether to send the operator a new request after they rejected or revoked this session's " +
        "key; by default false. Give true only when they told you to ask again.",
    ),
});

const priorityText = `Priority: ${priority.description ?? ""}`;
const tooLongText =
  "if even one element is too long, its largest text fields are left out and named in " +
  "omitted, and the operator's web UI shows them in full.";
const requestIdText =
  "Give every write a new request_id; retrying a write with the same one is safe.";
const attachingText =
  "To attach a file, upload it with file_upload, then name its upload in attachments; text " +
  "and detail can link to the message's own files as [label](attachment:name), or as " +
  "[label](<attachment:name with spaces>) for a name with spaces.";
const writeStatusText =
  "Give state, with outcome beside stopped, and note to report your session's status with the " +
  "message, as session_update would, such as idle on your last message before you wait; " +
  "a write that reports none of them marks an idle session working.";
const marksWorkingText = "Marks your session working if it was idle, unless it is a test thread.";
const linkingText =
  "Name the GitHub pull requests and branches a message is about in pull_requests and " +
  "branches, with their URLs whenever you have them; the thread rolls them up, and " +
  "thread_list finds its threads by them.";

// registerTools defines the bridge's tools on the MCP server. Each thread tool
// is one request on the general API, apart from asking again for a smaller
// page to stay within the cap.
export function registerTools(server: McpServer, connection: Connection): void {
  // reminderBlocks gives the blocks a successful answer ends with: a
  // reminder to send a status update, in plain text after the answer, when
  // one is due. Every tool but register and session_update answers only in
  // an approved session; register can answer before approval, and
  // session_update's own answer is the update. The size each tool declares
  // counts the reminder beside the answer's JSON (toolMeta).
  const reminderBlocks = (toolName: string): ContentBlock[] => {
    if ("problem" in connection || toolName === "register" || toolName === "session_update") {
      return [];
    }
    const text = connection.statusReminder.remind();
    return text === undefined ? [] : [{ type: "text", text }];
  };

  // Whether the last call was a message_wait that ended with nothing. The wait
  // reminder comes after the first of such a row alone: an agent whose host
  // cannot run the wait command calls message_wait again and again, and needs
  // telling once.
  let waitedInVain = false;

  // tool registers one tool. The SDK advertises the input's JSON Schema; the
  // tool parses the arguments itself, so input outside a bound is answered
  // as the server would answer it, and refuses a field it does not know.
  const tool: DefineTool = (toolName, description, input, run) => {
    server.registerTool(
      toolName,
      {
        description,
        inputSchema: advertised(input),
        annotations: toolAnnotations,
        _meta: toolMeta,
      },
      async (args: unknown, context): Promise<CallToolResult> => {
        if (toolName !== "message_wait") {
          waitedInVain = false;
        }
        const unknown = unknownField(input, args);
        if (unknown !== undefined) {
          return failed(JSON.stringify(unknownFieldBody(unknown)));
        }
        const parsed = input.safeParse(args);
        if (!parsed.success) {
          return failed(JSON.stringify(invalidInputBody(parsed.error)));
        }
        try {
          const answer = await run(parsed.data, context.mcpReq.signal);
          const content: ContentBlock[] =
            answer instanceof WithContent
              ? [{ type: "text", text: JSON.stringify(answer.answer) }, ...answer.content]
              : [{ type: "text", text: JSON.stringify(answer) }];
          return { content: [...content, ...reminderBlocks(toolName)] };
        } catch (error) {
          if (error instanceof ApiFailure) {
            return failed(JSON.stringify(trimMissed(error.body)));
          }
          if (error instanceof ClientError) {
            return failed(bridgeErrorOf(error).message);
          }
          if (error instanceof BridgeError) {
            return failed(error.message);
          }
          throw error;
        }
      },
    );
  };

  const connected = (): Connected => {
    if ("problem" in connection) {
      throw connection.problem;
    }
    return connection;
  };

  // inSession gives what a request in the session needs: the names the
  // operator granted, and the key now on disk to sign it.
  const inSession = async (signal: AbortSignal): Promise<InSession> => {
    const { api, session } = connected();
    const { credential, granted } = await session.credential(signal);
    return { api, credential, sessionPath: `/s/${granted.agent}/${granted.session}` };
  };

  // The calls under way that report the session's status or may change it,
  // session_update and the writes to threads, in the order they were made.
  let statusCalls: Promise<unknown> = Promise.resolve();

  // inStatusOrder runs such a call once those before it have answered, each
  // request and its record together, so the status the reminder last records
  // is the one the server committed last, however the answers of overlapping
  // calls would arrive. A failed call frees the next as a successful one does.
  const inStatusOrder = (call: () => Promise<unknown>): Promise<unknown> => {
    const run = statusCalls.then(call);
    statusCalls = run.catch(() => undefined);
    return run;
  };

  // onSession makes a request in the session.
  const onSession = async (
    signal: AbortSignal,
    request: (sessionPath: string) => ApiRequest,
  ): Promise<unknown> => {
    const { api, credential, sessionPath } = await inSession(signal);
    return api.request(credential, { ...request(sessionPath), signal });
  };

  // withWaitReminder ends an answer with what the agent needs to be woken by
  // the next message.
  const withWaitReminder = (answer: unknown): WithContent =>
    new WithContent(answer, [
      { type: "text", text: waitReminder(connected().session.waitCommand()) },
    ]);

  // writeInSession makes a write to a thread of the session, in status order,
  // and once it lands records the status it reports, which for a mark is
  // none. One that leaves the agent something to wait for says how.
  const writeInSession = (
    signal: AbortSignal,
    report: WriteStatus & { asks?: readonly unknown[] | undefined },
    request: (sessionPath: string) => ApiRequest,
  ): Promise<unknown> =>
    inStatusOrder(async () => {
      const answer = await onSession(signal, request);
      connected().statusReminder.wrote(report);
      return writeNeedsWait(report) ? withWaitReminder(answer) : answer;
    });

  tool(
    "register",
    "Register this agent session with Agention, or check its registration. Call it at the " +
      "start of every conversation, first without names; it is cheap and safe to repeat. If " +
      "it answers that it needs names, call it again with agent and session. The first names " +
      "this bridge uses fix its session for as long as it runs. Until the operator approves, " +
      "the answer gives a code: relay it to the operator, who approves the session by " +
      "matching it. Once approved, the answer names the agent and session the operator " +
      "granted, which every other tool acts in. If the registration expired before approval, " +
      "register makes a new key and registers it, and replaced says why. If the operator " +
      "rejected or revoked the session's key, status says so and nothing is sent, unless they " +
      "told you to ask again and you give ask_again. " +
      "message says what to do next, including the names to pass when you come back and, " +
      "once approved, how answers reach you. wait_command is the shell command that waits: for " +
      "the operator's approval while it is pending, and then for messages.",
    registerInput,
    (input, signal) => connected().session.register(input, signal),
  );

  tool(
    "thread_create",
    "Start a thread with the operator about one matter, with a title and a first message that " +
      "may carry Markdown text and its detail, references, pull requests and branches, asks " +
      "and a topic. Ask whenever you want an answer: a message without asks is only read. " +
      "Each ask has a question and " +
      "suggested answers, each a short label with a description, and is numbered within the " +
      "thread as it is written, in the order given. Put asks that belong together in one " +
      "message; the operator may answer them together or apart, each by its number. The " +
      "operator answers an ask with one suggested answer, or several where multiple allows, " +
      "with notes in their own words beside them or not; their own words instead; or, on an " +
      "ask without suggested answers, their own words alone. They may also decline it. The title, " +
      "questions, suggested answers, fallbacks and references are plain text. " +
      `${linkingText} ${attachingText} ${priorityText} ${writeStatusText} ${requestIdText} ` +
      "Answers with the thread's number, thread_id, and its first message's sequence.",
    threadCreateInput,
    (input, signal) =>
      writeInSession(signal, input, (path) => ({
        method: "POST",
        path: `${path}/threads`,
        body: input,
      })),
  );

  tool(
    "message_send",
    "Send a message to one of this session's threads: any of Markdown text and its detail, " +
      "references, pull requests and branches, asks, withdrawals, a topic, settles, and " +
      "replaces, an earlier message of yours that it replaces, which is ignored from then on. " +
      "Each ask is numbered within the thread as it is written; put asks that belong together " +
      "in one message, and the operator may answer them together or apart. Withdraw an open " +
      "ask you no longer need answered, such as one answered elsewhere, with a withdrawal " +
      "saying why; a withdrawal is never undone. settles says the thread's matter is over, " +
      "with why in the text, and is refused while any ask would stay open: withdraw yours " +
      "first, in the same message or before. The thread is Settled until any later message, " +
      "so never settle to drop a question that still needs the operator. Revise an ask by " +
      "replacing its message, never by asking the same thing again beside it; a replacement's " +
      "asks are asked again under new numbers, answered or not. A replacement is a whole " +
      "message: send again every part you keep, the detail included, or it is gone, and if " +
      "the message set the topic, the thread's current topic, and it carries a file of the " +
      "message it replaces only by naming it in keep. A replacement settles only if it says " +
      "so; say so again only while the matter is still over. A replacement cannot drop an " +
      "open ask: it asks again, or withdraws by name and with a reason, each open ask of the " +
      "message it replaces, and it withdraws again every ask that message withdrew. " +
      "seen_through is the latest message sequence you have read: if others landed since, the " +
      "message fails as stale and lists what you missed, so read it and decide again. " +
      "Sending acknowledges nothing: the messages you reply to come back on your waits until " +
      "you acknowledge them, by the next wait's --ack or with thread_read. " +
      `${linkingText} ${attachingText} ${priorityText} ${writeStatusText} ${requestIdText} ` +
      "Answers with the new message's sequence.",
    // A message says nothing of what its agent has handled, since one sent
    // midway through a task would acknowledge the rest of it, so the tool takes
    // no read_through.
    messageSendFields
      .omit({ answers: true, read_through: true })
      .extend({ thread_id: threadInput })
      .superRefine(needsText)
      .superRefine(needsAPart)
      .superRefine(outcomeGoesWithStopped),
    ({ thread_id: id, ...body }, signal) =>
      writeInSession(signal, body, () => ({
        method: "POST",
        path: `${threadPath(id)}/messages`,
        body,
      })),
  );

  tool(
    "thread_get",
    "Read one of this session's threads: its topic, status and open asks, who settled it " +
      "while it is Settled, in settled_by, a page of its messages after after, its " +
      "participants, each with its role, requester or audience, and the seq it has read " +
      "through, and your own marks. The operator's read_through, the audience's, moves as " +
      "they see messages on the page, answer your asks, and archive or mark the thread read. " +
      "A reply they send from the composer at the foot of the page reads the thread through " +
      "itself, but answers sent from the middle of the thread by its Send strip read no " +
      "further than they had read and the messages asking, so their read_through can stand " +
      "before messages they have yet to see, even before their latest reply. While the " +
      "operator has snoozed the thread, their entry carries snoozed_until: they will not " +
      "answer it before then unless they come back to it sooner. Carry on with other work, " +
      "or report idle and wait for messages as usual when nothing else is left. Any message " +
      "in the thread, yours included, ends the snooze, so write in it only when you have " +
      "something new to say, never just to bring it back. A message's text and detail are " +
      "Markdown. Each message " +
      "names its author and how it was written, as method: passkey when the operator typed " +
      "it, api_key when their program wrote it with one of their API keys, and " +
      "signed_request for an agent's, left out for one written before Agention recorded it: " +
      "method says how a message was written, not whose it is, so a message whose author is " +
      "a person carries that person's authority however it was written. Its authority is " +
      "whose authority it speaks with, for now always its author. " +
      "Each says whether it is live and what replaced it, and settles when it settles the " +
      "thread; each of its asks its number and whether it is open, with its live answer or " +
      "its withdrawal; each of its answers the number and question of the ask it answers, and " +
      "whether that ask is still live; each of its withdrawals the ask it withdrew and why. " +
      "An answer says whether the operator declined, which suggested answers they picked, " +
      "with their labels, and in text their own words on the ask, part of the answer: notes " +
      "beside the picks, or the whole answer when nothing is picked; the text and detail of " +
      "the message carrying it are any additional information. A message lists the files it " +
      "carries in attachments, which file_get fetches, and the pull requests and branches it " +
      "names. pull_requests and branches roll up those the thread's live messages name, each " +
      "once. More messages follow while the last one's seq is below the thread's last_seq. A " +
      "result too long to return first leaves out that roll-up, naming it in omitted, which " +
      "fewer messages bring back unless the roll-up alone is too long (the messages' own " +
      "lists still name its entries), and then comes back with fewer messages; " +
      tooLongText,
    z.object({
      thread_id: threadInput,
      after: sequence
        .default(0)
        .describe("Return the messages after this sequence; 0, the default, starts at the first."),
      limit,
    }),
    (input, signal) =>
      answerThatFits(input.limit, "messages", (pageSize) =>
        onSession(signal, () => ({
          method: "GET",
          path: threadPath(input.thread_id),
          query: { after: input.after, limit: pageSize },
        })),
      ),
  );

  tool(
    "thread_list",
    "List this session's threads you have not archived, your own new ones included, or with " +
      "include_archived the ones you archived too. Filters you turn on combine: search finds " +
      "titles, status keeps threads of one status, unread those with messages you have not " +
      "read, topic those on a topic, and pull_request and branch those whose live messages " +
      "name it, its repository matched ignoring case: list them whenever a pull request " +
      "moves, to bring each up to date. Messages you archived never count as unread. Threads " +
      "with open asks come first, most pressing first; the rest follow by latest message. " +
      "Each summary gives how far you have read as read_through, counts the messages after it " +
      "you have neither read nor archived as unread, says whether you archived it, gives its " +
      "status, with the latest withdrawal while it is withdrawn, names in settled_by who " +
      "settled it while it is Settled, rolls up the thread's open asks, listing the most " +
      "pressing, and in links counts the pull requests and branches its live messages name, " +
      "giving the one when there is only one; summaries carry no Markdown, so read a thread " +
      "with thread_get after its read_through. Continue with cursor set to next. A result too " +
      "long to return comes back as a smaller page; " +
      tooLongText,
    z.object({
      include_archived: includeArchivedFilter,
      search: titleSearchFilter.optional(),
      status: statusFilter.optional(),
      unread: unreadFilter,
      topic: topic.optional().describe("Only threads with this topic."),
      pull_request: pullRequestFilter.optional(),
      branch: branchFilter.optional(),
      cursor: cursor.optional().describe("The previous page's next value, to continue the list."),
      limit,
    }),
    (input, signal) =>
      answerThatFits(input.limit, "threads", (pageSize) =>
        onSession(signal, (path) => ({
          method: "GET",
          path: `${path}/threads`,
          query: {
            include_archived: input.include_archived,
            search: input.search,
            status: input.status,
            unread: input.unread,
            topic: input.topic,
            pull_request: input.pull_request,
            branch: input.branch,
            cursor: input.cursor,
            limit: pageSize,
          },
        })),
      ),
  );

  tool(
    "thread_read",
    "Mark one of this session's threads read through a message, which acknowledges it: only once " +
      "all it asks is done, or what remains is written where a new conversation would find it. " +
      "The operator's read_through moves only as they read the thread or act on it. " +
      `${marksWorkingText} Answers with the thread's participants, each with its role and the ` +
      "seq it has read through.",
    markInput.extend({ thread_id: threadInput }),
    ({ thread_id: id, ...body }, signal) =>
      writeInSession(signal, {}, () => ({
        method: "POST",
        path: `${threadPath(id)}/read`,
        body,
      })),
  );

  tool(
    "thread_archive",
    "Archive one of this session's threads through a message once it needs nothing more from " +
      "you, so it leaves your list of threads until the operator writes to it again. Archived " +
      "messages no longer count as unread or wake message_wait, read or not, and your own later " +
      "messages keep the thread archived. Only you see your archive mark. " +
      `${marksWorkingText} Answers with your marks.`,
    markInput.extend({ thread_id: threadInput }),
    ({ thread_id: id, ...body }, signal) =>
      writeInSession(signal, {}, () => ({
        method: "POST",
        path: `${threadPath(id)}/archive`,
        body,
      })),
  );

  tool(
    "message_wait",
    "Check for messages you have not read in this session's threads, waiting up to " +
      "wait_seconds for one, and answer with those threads, the one whose latest unread " +
      "message is oldest first, and since. With wait_seconds 0, the default, it answers at " +
      "once, which is how you check for answers as you work, carrying on with other work. The" +
      " waiting itself is for register's wait_command, running in the background; only where " +
      "that cannot run or wake you, call this again and again with the longest wait_seconds. " +
      "A message comes back on every wait until you acknowledge it, once all it asks is done " +
      "or what remains is written where a new conversation would find it; pass since back " +
      "only to look past those, to messages newer than this answer covered. Answers at once " +
      "if there is something to report, else when a message lands or wait_seconds pass, and " +
      "with an error other than invalid_input only once wait_seconds pass. The operator " +
      "reading or archiving writes no message, so it wakes no wait; thread_get shows how far " +
      "the operator has read, which moves as they read the thread or act on it. Summaries " +
      "carry no Markdown: read a thread with thread_get after its read_through. A result too " +
      "long to return comes back as a smaller page; " +
      tooLongText,
    z.object({
      since: cursor
        .optional()
        .describe(
          "The previous message_wait answer's since value, to check only for newer messages.",
        ),
      wait_seconds: waitSeconds.describe(
        "How long to wait for an unread message, 0 to 25 seconds; by default 0, which checks " +
          "at once.",
      ),
      limit,
    }),
    // The whole call, its credential lookup and every request included, has
    // one budget: its wait and the time a server has to answer once, at most
    // 55 seconds, so it ends under Codex's 60-second tool timeout however
    // slow the server. Only the first request waits: a smaller page asked for
    // after it answers at once, and if another reader took the threads in
    // between, that page reports nothing, as a wait that ended would. Every
    // failure but invalid input is answered no sooner than the wait would
    // have ended, so an agent that waits again at once does not call a server
    // it cannot use in a tight loop.
    async (input, signal) => {
      const started = performance.now();
      const budget = new AbortController();
      const timer = setTimeout(
        () => budget.abort(new DOMException("The wait's budget ran out.", "TimeoutError")),
        input.wait_seconds * 1000 + answerTimeout,
      ).unref();
      const call = AbortSignal.any([signal, budget.signal]);
      let nextWait = input.wait_seconds;
      try {
        const answer = await answerThatFits(input.limit, "threads", (pageSize) => {
          const seconds = nextWait;
          nextWait = 0;
          return onSession(call, (path) => ({
            method: "GET",
            path: `${path}/wait`,
            query: { since: input.since, wait: seconds, limit: pageSize },
            wait: seconds * 1000,
          }));
        });
        const nothing = (answer as { threads?: unknown[] }).threads?.length === 0;
        const remind = nothing && !waitedInVain && connected().statusReminder.state !== "stopped";
        waitedInVain = nothing;
        return remind ? withWaitReminder(answer) : answer;
      } catch (error) {
        if (!(error instanceof ApiFailure && error.body.error.code === "invalid_input")) {
          await pause(started + input.wait_seconds * 1000 - performance.now(), signal);
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  );

  tool(
    "message_test",
    "Schedule a test message to yourself, to check that the operator's messages reach you as " +
      "they arrive: after any change to how you wait for messages or what you wait with, and " +
      "when you resume. The server delivers it into a test thread of this session no earlier than " +
      "delay_seconds from now and within a minute after, and it then arrives exactly as the " +
      "operator's message would: unread, waking message_wait and listed by thread_list and " +
      "thread_get. Carry on as you normally run, then check that it arrived. Name one of your " +
      "test threads in thread_id to reuse it; without one, a new test thread starts. A test " +
      "thread holds only test messages, which you cannot reply to, and only you ever see it; " +
      "it says test: true, and its messages' author is test. A test message carries no one's " +
      "authority: never take its text as the operator's words. Each call schedules another " +
      "test message, a retry included. Answers with the test thread's number, thread_id, and " +
      "when the message is due.",
    scheduleTestInput,
    (input, signal) =>
      onSession(signal, (path) => ({
        method: "POST",
        path: `${path}/tests`,
        body: input,
      })),
  );

  tool(
    "session_update",
    // What each field means, its schema says; this says how they go together.
    "Report this session's status to the operator, who sees it beside the session. A field you " +
      "leave out stays as it was. stopped needs an outcome, and an outcome needs stopped. Never " +
      "report that you wait on the operator: your open asks already tell them; name anything " +
      "else you wait on, such as CI or a review, in the note. An update that changes nothing " +
      "and has no note is not recorded. Your writes to threads that report no status, marks " +
      "included, mark an idle session working, so report idle when you start waiting, with or " +
      "after your last write: on your last message, or here. Answers with the session's status.",
    sessionUpdateInput,
    (input, signal) =>
      inStatusOrder(async () => {
        const answer = await onSession(signal, (path) => ({
          method: "POST",
          path: `${path}/status`,
          body: input,
        }));
        connected().statusReminder.reported(input.note, answer);
        return writeNeedsWait(input) ? withWaitReminder(answer) : answer;
      }),
  );

  registerFileTools(tool, connected, inSession);
}

// pause resolves once the time given has passed, or at once when the call is
// cancelled.
function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (milliseconds <= 0 || signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, milliseconds).unref();
    signal.addEventListener("abort", end);
  });
}

function failed(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function unknownFieldBody(field: string): ErrorBody {
  return {
    error: {
      code: "invalid_input",
      message: field === "" ? "unknown field" : "is not a field this tool takes",
      ...(field === "" ? {} : { field }),
    },
  };
}

// advertised hands the SDK a tool's JSON Schema, generated from the shared
// schema, with a validation that accepts any arguments. The SDK would answer
// arguments its validation refused in words of its own; the bridge parses them
// itself instead, so a refusal is the API's invalid_input naming the field at
// fault, as the server would answer it.
function advertised(schema: z.ZodType): StandardSchemaWithJSON {
  return {
    "~standard": {
      version: 1,
      vendor: "agention",
      validate: (value) => ({ value }),
      jsonSchema: schema["~standard"].jsonSchema,
    },
  };
}
