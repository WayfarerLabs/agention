import {
  answer as answerSchema,
  answerText,
  askNumber,
  messageDetail,
  messageText,
  sessionPath as sessionPathSchema,
  threadTitle,
  type WriteResult,
} from "@wayfarerlabs/agention-api";
import { ApiFailure, mayHaveLanded } from "@wayfarerlabs/agention-client";
import { attached, checkFiles, sessionPathOf } from "./attach.ts";
import { call, type Command, type Context, jsonHelp, jsonOption, print, tell } from "./command.ts";
import { type Flags, threadNumber, UsageError } from "./flags.ts";

const writeOptions = { "request-id": { type: "string" }, ...jsonOption } as const;
const requestIdHelp = `  --request-id ID     Name this write, so repeating it with the same ID lands once;
                      by default a new one, printed if it is ever needed
`;
const seenOption = { "seen-through": { type: "string" } } as const;
const seenHelp = `  --seen-through SEQ  The latest message you have seen, required; the write is
                      refused, showing what you missed, if others came since
`;
const partOptions = {
  text: { type: "string" },
  detail: { type: "string" },
  attach: { type: "string", multiple: true },
} as const;
const partHelp = `  --text TEXT         The message, in Markdown, or - to read standard input
  --detail TEXT       More, shown folded under the text, or - likewise
  --attach FILE       Attach a file; may repeat
`;

// write sends a message once, and never again by itself: when it may have
// landed, or its answer could not be printed, it says how to repeat it.
async function write(
  context: Context,
  flags: Flags,
  path: string,
  requestId: string,
  body: Record<string, unknown>,
): Promise<void> {
  const { io } = context;
  const repeat = `Repeat the same command with --request-id ${requestId}, which never writes it twice.`;
  let written: WriteResult;
  try {
    written = await call<WriteResult>(context, {
      method: "POST",
      path,
      body: { request_id: requestId, ...body },
    });
  } catch (error) {
    if (mayHaveLanded(error)) {
      // A file attached again is a new upload, so the same command repeated is
      // another write to the server, which refuses it.
      const refused =
        body.attachments === undefined
          ? ""
          : " If that is refused as request_id_conflict, the first one landed.";
      tell(io, `The write may have landed. ${repeat}${refused}`);
    } else if (
      flags.text("request-id") !== undefined &&
      error instanceof ApiFailure &&
      error.body.error.code === "request_id_conflict"
    ) {
      tell(
        io,
        `A write already used the request id ${requestId}, so the earlier one probably landed; ` +
          "check the thread before writing again.",
      );
    }
    throw error;
  }
  const name = `#${written.thread_id}.${written.seq}`;
  try {
    await print(context, flags, written, () => `Wrote ${name}.\n`);
  } catch (error) {
    tell(io, `The write landed as ${name}, with the request id ${requestId}.`);
    throw error;
  }
}

// partsOf reads a message's text and files from the options, refusing a
// message the API would before standard input is read or a file is sent.
async function partsOf(
  context: Context,
  flags: Flags,
  sessionPath: () => Promise<string>,
): Promise<Record<string, unknown>> {
  const files = flags.all("attach");
  if (flags.text("text") === undefined) {
    if (flags.text("detail") !== undefined) {
      throw new UsageError("--detail needs --text beside it, summing it up");
    }
    if (files.length === 0) {
      throw new UsageError("a message needs --text or --attach");
    }
  }
  checkFiles(files);
  const words = await flags.written(context.io, { text: messageText, detail: messageDetail });
  return { ...words, ...(await attached(context, files, sessionPath)) };
}

const namesThread = ([id]: string[]) => `thread ${id}`;

export const start: Command = {
  synopsis: "<agent>/<session> --title TITLE [options]",
  summary: "Start a thread on a session",
  help: `Needs text or a file beside the title.

Options:
  --title TITLE       The thread's title, required
${partHelp}${requestIdHelp}${jsonHelp}`,
  options: { title: { type: "string" }, ...partOptions, ...writeOptions },
  takes: 1,
  names: ([session]) => `session ${session}`,
  async run(context, [session = ""], flags) {
    if (!sessionPathSchema.safeParse(session).success) {
      throw new UsageError("a session is named agent/session");
    }
    flags.required("title");
    const title = flags.checked("title", threadTitle);
    const requestId = flags.requestId();
    const path = `/s/${session}`;
    await write(context, flags, `${path}/threads`, requestId, {
      title,
      ...(await partsOf(context, flags, () => Promise.resolve(path))),
    });
  },
};

export const send: Command = {
  synopsis: "<id> --seen-through SEQ [options]",
  summary: "Send a message to a thread",
  help: `Needs text or a file. Sending marks nothing read and acknowledges nothing.

Options:
${seenHelp}${partHelp}${requestIdHelp}${jsonHelp}`,
  options: { ...seenOption, ...partOptions, ...writeOptions },
  takes: 1,
  names: namesThread,
  async run(context, [id = ""], flags) {
    const thread = threadNumber(id);
    const seen = flags.requiredNumber("seen-through");
    const requestId = flags.requestId();
    await write(context, flags, `/t/${thread}/messages`, requestId, {
      seen_through: seen,
      ...(await partsOf(context, flags, () => sessionPathOf(context, thread))),
    });
  },
};

const askOption = { ask: { type: "string" } } as const;
const askHelp = `  --ask N             The ask's number, required
`;

export const answer: Command = {
  synopsis: "<id> --ask N --seen-through SEQ (--pick N | --text TEXT)... [options]",
  summary: "Answer one of a thread's asks",
  help: `Answers with suggested answers, by the number thread and wait show, with your
own words, or with both. Answering marks the thread read through the ask, and
acknowledges nothing.

Options:
${askHelp}${seenHelp}  --pick N            A suggested answer, counting from 0; may repeat
  --text TEXT         Your own words, in plain text, or - to read standard input
${requestIdHelp}${jsonHelp}`,
  options: {
    ...askOption,
    ...seenOption,
    pick: { type: "string", multiple: true },
    text: { type: "string" },
    ...writeOptions,
  },
  takes: 1,
  names: namesThread,
  async run(context, [id = ""], flags) {
    const thread = threadNumber(id);
    const ask = flags.requiredNumber("ask", askNumber);
    const seen = flags.requiredNumber("seen-through");
    const picks = flags.numbers("pick", answerSchema.shape.picks);
    if (picks === undefined && flags.text("text") === undefined) {
      throw new UsageError("an answer needs --pick or --text; decline declines an ask");
    }
    const requestId = flags.requestId();
    const words = await flags.written(context.io, { text: answerText });
    await write(context, flags, `/t/${thread}/messages`, requestId, {
      seen_through: seen,
      answers: [{ ask, ...(picks === undefined ? {} : { picks }), ...words }],
    });
  },
};

export const decline: Command = {
  synopsis: "<id> --ask N --seen-through SEQ [options]",
  summary: "Decline one of a thread's asks",
  help: `Declining marks the thread read through the ask, and acknowledges nothing.

Options:
${askHelp}${seenHelp}${requestIdHelp}${jsonHelp}`,
  options: { ...askOption, ...seenOption, ...writeOptions },
  takes: 1,
  names: namesThread,
  async run(context, [id = ""], flags) {
    const thread = threadNumber(id);
    const ask = flags.requiredNumber("ask", askNumber);
    const seen = flags.requiredNumber("seen-through");
    await write(context, flags, `/t/${thread}/messages`, flags.requestId(), {
      seen_through: seen,
      answers: [{ ask, declined: true }],
    });
  },
};

// mark makes a command that moves one of the operator's marks on a thread.
function mark(
  operation: "read" | "archive",
  summary: string,
  help: string,
  marked: string,
): Command {
  return {
    synopsis: "<id> --through SEQ [options]",
    summary,
    help: `${help} Repeating it is safe.

Options:
  --through SEQ       The latest message to mark, required, so that one you have
                      not seen stays unread
${jsonHelp}`,
    options: { through: { type: "string" }, ...jsonOption },
    takes: 1,
    names: namesThread,
    async run(context, [id = ""], flags) {
      const thread = threadNumber(id);
      const through = flags.requiredNumber("through");
      const answer = await call(context, {
        method: "POST",
        path: `/t/${thread}/${operation}`,
        body: { through },
      });
      await print(context, flags, answer, () => `#${thread} is ${marked} through ${through}.\n`);
    },
  };
}

export const read = mark(
  "read",
  "Mark a thread read, as you",
  "Marks a thread's messages read by you, as reading them in the web UI does: the\n" +
    "agent sees it, and the thread's notifications close. It does not acknowledge\n" +
    "them for this API key, whose waits print them until ack does.",
  "read",
);
export const archive = mark(
  "archive",
  "Archive a thread",
  "Archives a thread, which a later message brings back. A thread holding an ask\n" +
    "open to you cannot be archived.",
  "archived",
);
