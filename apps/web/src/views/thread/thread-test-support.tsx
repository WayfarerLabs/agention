// Test support for the thread page's component tests: a thread served from
// state a test can change, as the server pages it and marks it read.
import type {
  Message,
  ThreadActionInput,
  ThreadGetResult,
  ThreadSummary,
  WriteResult,
} from "@wayfarerlabs/agention-api";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect } from "vitest";
import {
  type Call,
  failure,
  FakeApi,
  message,
  operatorMessage,
  participants,
  renderAt,
  type Reply,
  threadAnswer,
  threadSummary,
} from "../../test-support.tsx";
import { mine } from "./Messages.tsx";
import { finishedChoice, moveOnChoice } from "./finishing.ts";

// The thread the page serves, thread 41, as though other sessions' threads
// came first, so its number differs from its number within the session.
export const path = "/t/41";

// Where the page archives the thread, reading it too, as the list acts on
// threads.
export const actionsPath = "/threads/actions";

export interface State {
  thread: ThreadSummary;
  messages: Message[];
  // How far the agent has read.
  requester?: number;
  // How far the operator has read, once the page has moved it, since their
  // own messages after it leave the thread's unread count short of saying
  // so; until then the unread count gives it, as the messages after it
  // (cursorOf). A test that marks the thread unread as another tab does sets
  // both.
  read?: number | undefined;
  // How far the operator has archived.
  archived?: number;
  // The thread's roll-up of pull requests and branches, by default none.
  rollup?: Pick<ThreadGetResult, "pull_requests" | "branches">;
}

export const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

// cursorOf is how far the operator has read the thread.
const cursorOf = (state: State) => state.read ?? state.thread.last_seq - state.thread.unread;

// readTo moves the operator's read mark to cursor, as the server does, and
// counts unread the agent's live messages after it, never the operator's own.
function readTo(state: State, cursor: number): void {
  const unread = state.messages.filter((m) => m.seq > cursor && m.live && !mine(m)).length;
  state.thread = { ...state.thread, unread };
  state.read = cursor;
}

// written answers a write as landed at seq.
export const written = (seq: number): Reply => ({
  body: { thread_id: 41, seq } satisfies WriteResult,
});

// The composer's Send row, which a test puts on screen (show) as an operator
// writing at the composer has it, so the Send strip stays hidden.
export const sendRow = () =>
  within(screen.getByRole("region", { name: "Reply" }))
    .getByRole("button", { name: "Send" })
    .closest(".actions") as HTMLElement;

// The Send strip, while it shows.
export const sendStrip = () => screen.queryByRole("region", { name: "Answers to send" });

// The composer's message box, whatever it is labelled.
export const textBox = () =>
  within(screen.getByRole("region", { name: "Reply" })).getByRole<HTMLTextAreaElement>("textbox", {
    name: /^(Message|Additional information)$/,
  });

// The composer's Details box, once it shows, and the line that opens it while
// it is folded.
export const detailsBox = () =>
  within(screen.getByRole("region", { name: "Reply" })).getByRole<HTMLTextAreaElement>("textbox", {
    name: "Details",
  });
export const detailsFold = () =>
  within(screen.getByRole("region", { name: "Reply" })).queryByRole<HTMLButtonElement>("button", {
    name: "Details",
  });
// openDetails opens the composer's Details box, unless it shows already.
export function openDetails(): HTMLTextAreaElement {
  const fold = detailsFold();
  if (fold !== null) {
    fireEvent.click(fold);
  }
  return detailsBox();
}

// detailOf finds the line that folds a message's detail.
export const detailOf = (seq: number) =>
  screen.getByRole<HTMLButtonElement>("button", { name: `Details of message ${seq}` });

// optionsButton finds the button of a message's options menu.
export const optionsButton = (seq: number) =>
  screen.getByRole<HTMLButtonElement>("button", { name: `Options for message ${seq}` });

// optionsMenu opens a message's options menu, unless it is open already.
export function optionsMenu(seq: number): HTMLElement {
  const button = optionsButton(seq);
  if (button.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(button);
  }
  const menu = document.getElementById(button.getAttribute("aria-controls") ?? "");
  if (menu === null) {
    throw new Error(`the options of message ${seq} did not open`);
  }
  return menu;
}

// The names of the controls that finish a thread, which go on to say where
// they go once done, as "Archive all, then the list" does.
export const archiveAllName = /^Archive all(,|$)/;
export const markUnreadName = /^Mark unread from here(,|$)/;
export const archiveThroughName = /^Archive through here(,|$)/;

// option finds an option of a message, opening its menu.
export const option = (seq: number, name: string | RegExp) =>
  within(optionsMenu(seq)).getByRole<HTMLButtonElement>("button", { name });

// optionNames lists the options of a message, opening its menu.
export const optionNames = (seq: number) =>
  within(optionsMenu(seq))
    .getAllByRole("button")
    .map((button) => button.textContent);

// shownMessages lists the numbered messages shown, by default in the log.
export const shownMessages = (
  within: HTMLElement = screen.getByRole("region", { name: "Messages" }),
) =>
  Array.from(within.querySelectorAll("p"))
    .map((element) => /^Message (\d+)$/.exec(element.textContent ?? "")?.[1])
    .filter((text) => text !== undefined)
    .map(Number);

// ThreadPageTest serves one thread, builder/main #41, to the thread page,
// which stays open after sending, to show what sending did, and goes back to
// the list once finished, unless a test chooses otherwise.
export class ThreadPageTest {
  readonly api = new FakeApi();

  constructor() {
    window.localStorage.setItem(moveOnChoice, "false");
    window.localStorage.setItem(finishedChoice, "list");
  }

  // serve answers the thread's GET from state, paging the messages as the
  // server does, marking it read by moving the operator's cursor forward, and
  // archiving it by moving their archive mark.
  serve(state: State): State {
    this.api.on("GET", path, (call) => this.threadReply(state, call));
    this.api.on("POST", `${path}/read`, (call) => {
      const { through } = call.body as { through: number };
      const cursor = Math.max(cursorOf(state), through);
      readTo(state, cursor);
      return { body: { participants: participants(state.thread.last_seq, cursor) } };
    });
    this.api.on("POST", actionsPath, (call) => {
      const { action, threads } = call.body as ThreadActionInput;
      const [{ through } = { through: 0 }] = threads;
      if (action !== "read_and_archive") {
        throw new Error(`the thread page acts on threads only to archive and read: ${action}`);
      }
      // The archive mark carries on over the operator's own messages right
      // after it, and the thread is archived once it reaches the latest; the
      // read mark rises through the message archived through.
      const next = state.messages.find((m) => m.seq > through && !mine(m));
      const carried = next === undefined ? state.thread.last_seq : next.seq - 1;
      state.archived = Math.max(state.archived ?? 0, carried);
      readTo(state, Math.max(cursorOf(state), through));
      state.thread = { ...state.thread, archived: state.archived === state.thread.last_seq };
      return { body: { acted: [{ thread_id: 41 }], declined: [], kept: [] } };
    });
    return state;
  }

  threadReply(state: State, call: Call): Reply {
    const after = Number(call.url.searchParams.get("after") ?? "0");
    const limit = Number(call.url.searchParams.get("limit") ?? "50");
    const messages = state.messages.filter((m) => m.seq > after).slice(0, limit);
    const answer = threadAnswer(
      state.thread,
      messages,
      participants(state.requester ?? state.thread.last_seq, cursorOf(state)),
    );
    return {
      body: {
        ...answer,
        ...state.rollup,
        marks: { read_through: cursorOf(state), archived_through: state.archived ?? 0 },
      },
    };
  }

  // serveWrites answers writes as the server does: a write that has not seen
  // the latest message is stale, with up to 50 of the messages it missed, and
  // any other lands as the next message, which reads the thread through
  // read_through, or without one through itself, keeping the thread archived
  // for the operator when it was. The server reads on through the messages
  // whose asks a write answers, which this leaves out: the page's tests
  // check what a write states, not the server's rule.
  serveWrites(state: State): void {
    this.api.on("POST", `${path}/messages`, (call) => {
      const body = call.body as { seen_through: number; read_through?: number; text?: string };
      if (body.seen_through < state.thread.last_seq) {
        const missed = state.messages.filter((m) => m.seq > body.seen_through).slice(0, 50);
        return failure("stale", "other messages landed after the latest one you saw", {
          missed,
        });
      }
      const seq = state.thread.last_seq + 1;
      const cursor = Math.max(cursorOf(state), body.read_through ?? seq);
      if (state.archived === state.thread.last_seq) {
        state.archived = seq;
      }
      state.thread = {
        ...state.thread,
        last_seq: seq,
        message_count: state.thread.message_count + 1,
      };
      state.messages = [
        ...state.messages,
        operatorMessage(seq, body.text === undefined ? {} : { text: body.text }),
      ];
      readTo(state, cursor);
      return written(seq);
    });
  }

  writes(): Call[] {
    return this.api.callsTo("POST", `${path}/messages`);
  }

  bodies(): Record<string, unknown>[] {
    return this.writes().map((call) => call.body as Record<string, unknown>);
  }

  seenThrough(): number[] {
    return this.bodies().map((body) => body.seen_through as number);
  }

  // archives lists the page's requests to archive the thread, each as the
  // message it archives through, which it reads through too, in the same
  // request: the page never archives alone, nor reads beside it.
  archives(): Call[] {
    expect(this.api.callsTo("POST", `${path}/archive`)).toEqual([]);
    return this.api.callsTo("POST", actionsPath).map((call) => {
      const { action, threads } = call.body as ThreadActionInput;
      expect(action).toBe("read_and_archive");
      expect(threads.map((each) => each.thread_id)).toEqual([41]);
      return { ...call, body: { through: threads[0]?.through } };
    });
  }

  // reads lists what each mark read was through.
  reads(): number[] {
    return this.api
      .callsTo("POST", `${path}/read`)
      .map((call) => (call.body as { through: number }).through);
  }

  // open opens the thread, in StrictMode where strict says, as main.tsx
  // renders it.
  async open(state: State, historyState: unknown = null, { strict = false } = {}): Promise<State> {
    this.serve(state);
    renderAt(path, historyState, { strict });
    await screen.findByRole("heading", { level: 1 });
    return state;
  }

  // openLog opens a thread of numbered messages from the agent.
  openLog(overrides: Partial<ThreadSummary> & { last_seq: number }): Promise<State> {
    return this.open({
      thread: threadSummary(overrides),
      messages: range(1, overrides.last_seq).map((seq) => message(seq, { text: `Message ${seq}` })),
    });
  }

  // openWith opens a thread of the given messages, which the operator has
  // read unless the overrides say otherwise.
  openWith(
    messages: Message[],
    overrides: Partial<ThreadSummary> = {},
    options: { strict?: boolean } = {},
  ): Promise<State> {
    return this.open(
      {
        thread: threadSummary({
          last_seq: messages.at(-1)?.seq ?? 1,
          unread: 0,
          ...overrides,
        }),
        messages,
      },
      null,
      options,
    );
  }
}
