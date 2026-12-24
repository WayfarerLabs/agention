// Test support for the component tests: a fake web API behind fetch, and
// fixtures shaped as the server answers.
import {
  type AttentionCounts,
  type AuditSettings,
  type DraftStanding,
  isEmptyNewThreadDraft,
  isEmptyThreadDraft,
  type NewThreadDraft,
  type ThreadDraft,
  type ErrorBody,
  type ErrorCode,
  type GroupsAndTags,
  invalidInputBody,
  type Message,
  newThreadDraftSave,
  type NotificationsState,
  type Participants,
  type Registration,
  type SessionState,
  type SessionSummary,
  type SettingsResult,
  statusByErrorCode,
  type ThreadCounts,
  threadDraftSave,
  type ThreadGetResult,
  type ThreadList,
  type ThreadSummary,
} from "@wayfarerlabs/agention-api";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, vi } from "vitest";
import { App } from "./App.tsx";
import { settleEntry } from "./router.tsx";
import {
  type DeviceCopy,
  type DraftKey,
  keepCopy,
  pageCopies,
  signOutMark,
} from "./drafts/device.ts";
import { holdPage } from "./drafts/pages.ts";

// copyNow gives the latest copy any page keeps of a key's draft on the
// device.
export const copyNow = (key: DraftKey): DeviceCopy | undefined => pageCopies(key)[0]?.copy;

let otherPages = 0;

// keepAs keeps a copy of a key's draft as a page other than the test's keeps
// it: one gone, as a page closed or crashed, unless open, holding its lock as
// a page open in another tab does. It gives the page's name.
export function keepAs(key: DraftKey, copy: DeviceCopy, { open = false } = {}): string {
  otherPages += 1;
  const page = `${open ? "open" : "gone"}-${otherPages}`;
  if (open) {
    holdPage(page);
  }
  keepCopy(key, page, copy, signOutMark());
  return page;
}

export interface Call {
  method: string;
  // The path below /api/web, with its query.
  path: string;
  url: URL;
  body: unknown;
  headers: Record<string, string>;
  // Whether it was sent with keepalive, to outlive its page.
  keepalive: boolean;
  // The status it was answered with, once answered.
  status?: number;
}

// An answer: body as JSON, or text as it is, such as a proxy's error page.
export interface Reply {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
}

type Handler = Reply | ((call: Call) => Reply | Promise<Reply>);

export const csrf = "csrf-token-1";

// settle lets what a page started as it went, such as a save, run its
// course, for a test that checks it sent nothing.
export const settle = () =>
  act(() => new Promise<void>((resolve) => window.setTimeout(resolve, 100)));

// A thread's heading without the number that leads it, as in
// "#4 Pick a database".
const untitled = (text: string) => text.replace(/^#\d+ /, "");

// titled matches a thread's heading by its title, after its number.
export const titled = (title: string) => (name: string) =>
  /^#\d+ /.test(name) && untitled(name) === title;

// titleOf reads a thread's title from its heading, without its number.
export const titleOf = (heading: Element) => untitled(heading.textContent ?? "");

export const emptyList: ThreadList = { threads: [], total: 0, as_of: "as-of-0" };

// The counts of a list that holds nothing.
export const noCounts: ThreadCounts = {
  status: { any: 0, open: 0, answered: 0, withdrawn: 0, none: 0 },
  settled: { any: 0, only: 0, hide: 0 },
  ask_type: { any: 0, decision: 0, review: 0, merge: 0, action: 0 },
  priority: { any: 0, urgent: 0, high: 0, normal: 0, low: 0 },
  impact: { any: 0, blocking: 0, assuming: 0 },
  overdue: { any: 0, overdue: 0 },
  effort: { any: 0, quick: 0, under_15m: 0, under_1h: 0 },
  unread: { any: 0, unread: 0 },
  draft: { any: 0, only: 0, hide: 0 },
  snoozed: { hide: 0, only: 0 },
  agent_read: { any: 0, unread: 0, stranded: 0 },
  include_archived: { hide: 0, show: 0 },
  agent: { agents: [], truncated: false },
  session: { sessions: [], truncated: false },
  topic: { topics: [], truncated: false },
  session_group: { groups: [], none: 0 },
  tag: { tags: [], truncated: false },
  pull_request: { pull_requests: [], truncated: false },
  branch: { branches: [], truncated: false },
  reset: 0,
};

// Nothing waiting on the operator.
export const noAttention: AttentionCounts = {
  unread_threads: 0,
  pending_registrations: 0,
  refused_bridges: 0,
  failing_sessions: 0,
};

// The audit log's settings at their defaults, with no warning standing.
export const noAuditWarning: AuditSettings = {
  retention_days: { value: 30, source: "default" },
  keep_days: { value: 0, source: "default" },
  oldest_event_at: null,
  warning: null,
};

export const noGroupsOrTags: GroupsAndTags = { groups: [], tags: [], truncated: false };

// No device receives notifications and no view notifies, with a recent
// sign-in. The public key is the base64url of three bytes, 4, 0 and 0.
// cspell:ignore BAAA
export const noNotifications: NotificationsState = {
  public_key: "BAAA",
  recent: true,
  devices: [],
  notifying: [],
};

// The settings of a server without voice or files.
export const noSettings: SettingsResult = { voice: null, storage: { count: 0, bytes: 0 } };

export const signedIn: SessionState = {
  signed_in: true,
  operator: { name: "operator" },
  csrf_token: csrf,
  server: { version: "0.0.0-test" },
};

export function failure(
  code: ErrorCode,
  message: string,
  details: Partial<ErrorBody["error"]> = {},
): Reply {
  return { status: statusByErrorCode[code], body: { error: { code, message, ...details } } };
}

// FakeApi answers the web API's requests from handlers registered by method
// and path (without the query), records every call, and answers anything
// unregistered as an internal error, recorded in unhandled. As fetch does, it
// stops waiting for a handler when the request is aborted.
export class FakeApi {
  readonly calls: Call[] = [];
  readonly unhandled: string[] = [];
  readonly #routes = new Map<string, Handler>();
  // The drafts the fake server keeps, as the server keeps them, by key:
  // t.<thread> or s.<agent>/<session>. Its draft routes answer from them
  // unless a test registers its own, and a write the page sends from a draft
  // ends it as the server's does.
  readonly drafts = new Map<
    string,
    { revision: number; draft?: ThreadDraft | NewThreadDraft; endedBy?: string }
  >();

  // Signed in, with an empty thread list, no sessions, nothing waiting on
  // the operator, no groups, tags or saved views, no device or view that
  // notifies, and an empty audit log with no sink, unless a test registers
  // other answers.
  constructor() {
    this.on("GET", "/session", { body: signedIn });
    this.on("GET", "/threads", { body: emptyList });
    this.on("GET", "/threads/counts", { body: noCounts });
    this.on("GET", "/sessions", { body: { agents: [] } });
    this.on("GET", "/attention", { body: noAttention });
    this.on("GET", "/groups-and-tags", { body: noGroupsOrTags });
    this.on("GET", "/saved-views", { body: { views: [] } });
    this.on("GET", "/settings", { body: noSettings });
    this.on("GET", "/notifications", { body: noNotifications });
    this.on("GET", "/audit/sinks", { body: { sinks: [] } });
    this.on("GET", "/audit/events", { body: { events: [] } });
    this.on("GET", "/audit/settings", { body: noAuditWarning });
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      this.#fetch(input, init),
    );
  }

  on(method: "GET" | "POST", pathname: string, handler: Handler): this {
    this.#routes.set(`${method} ${pathname}`, handler);
    return this;
  }

  // callsTo returns the calls made to a path, without its query.
  callsTo(method: string, pathname: string): Call[] {
    return this.calls.filter(
      (call) => call.method === method && call.url.pathname === `/api/web${pathname}`,
    );
  }

  // standing says where a key's draft stands.
  standing(key: string): DraftStanding {
    const kept = this.drafts.get(key);
    return { revision: kept?.revision ?? 0, live: kept?.draft !== undefined };
  }

  // The request ids of sends a save spent (pending_sends), as the server's.
  readonly spentSends = new Set<string>();

  // keepDraft keeps a draft as though another device saved it, at the next
  // revision, or ends it, as a discard does, or a send whose request id is
  // endedBy. As on the server, an end that names no send keeps the request id
  // of the send that ended the draft before, and a save clears it.
  keepDraft(
    key: string,
    draft: ThreadDraft | NewThreadDraft | undefined,
    endedBy?: string,
  ): DraftStanding {
    const before = this.drafts.get(key);
    const revision = (before?.revision ?? 0) + 1;
    const ended = endedBy ?? (before?.draft === undefined ? before?.endedBy : undefined);
    this.drafts.set(
      key,
      draft !== undefined
        ? { revision, draft }
        : ended !== undefined
          ? { revision, endedBy: ended }
          : { revision },
    );
    return this.standing(key);
  }

  // #draftReply answers a draft route, or undefined for any other.
  #draftReply(method: string, url: URL, body: unknown): Reply | undefined {
    const path = url.pathname.replace(/^\/api\/web/, "");
    if (method === "GET" && path === "/drafts") {
      const live = [...this.drafts]
        .filter(([, kept]) => kept.draft !== undefined)
        .map(([key]) => key);
      return {
        body: {
          threads: live.flatMap((key) => (key.startsWith("t.") ? [Number(key.slice(2))] : [])),
          sessions: live.flatMap((key) => {
            const [agent, session] = key.slice(2).split("/");
            return key.startsWith("s.") ? [{ agent, session }] : [];
          }),
          truncated: false,
        },
      };
    }
    const match = /^\/(?:t\/(\d+)|s\/([^/]+)\/([^/]+))\/draft(\/discard)?$/.exec(path);
    if (match === null) {
      return undefined;
    }
    const key = match[1] !== undefined ? `t.${match[1]}` : `s.${match[2]}/${match[3]}`;
    const kept = this.drafts.get(key);
    const standing = this.standing(key);
    if (method === "GET") {
      const known = url.searchParams.get("known");
      return {
        body:
          kept?.endedBy !== undefined
            ? { ...standing, ended_by: kept.endedBy }
            : kept?.draft === undefined || known === String(standing.revision)
              ? standing
              : { ...standing, draft: kept.draft },
      };
    }
    // A save the server's schema refuses is refused as it refuses it.
    if (match[4] === undefined) {
      const parsed = (match[1] !== undefined ? threadDraftSave : newThreadDraftSave).safeParse(
        body,
      );
      if (!parsed.success) {
        return { status: statusByErrorCode.invalid_input, body: invalidInputBody(parsed.error) };
      }
    }
    const sent = body as {
      revision: number;
      draft?: ThreadDraft | NewThreadDraft;
      pending_sends?: string[];
    };
    if (sent.revision !== standing.revision) {
      return failure("conflict", "the draft changed since this revision: read it again", {
        field: "revision",
      });
    }
    for (const requestId of sent.pending_sends ?? []) {
      this.spentSends.add(requestId);
    }
    const empty =
      sent.draft === undefined ||
      ("title" in sent.draft ? isEmptyNewThreadDraft(sent.draft) : isEmptyThreadDraft(sent.draft));
    return { body: this.keepDraft(key, match[4] !== undefined || empty ? undefined : sent.draft) };
  }

  // #endDraft ends the draft a write the page sent from it names, while it is
  // at the revision the write states, moving the key on to the next revision
  // even where no draft was live and keeping the write's request id, and
  // answers where it stands, as the server's web mount does; a write a save
  // spent, stating an older revision, it refuses.
  #endDraft(method: string, url: URL, body: unknown, reply: Reply): Reply {
    const path = url.pathname.replace(/^\/api\/web/, "");
    const match = /^\/(?:t\/(\d+)\/messages|s\/([^/]+)\/([^/]+)\/threads)$/.exec(path);
    const answer = reply.body as Record<string, unknown> | undefined;
    if (
      method !== "POST" ||
      match === null ||
      (reply.status ?? 200) >= 400 ||
      typeof answer !== "object" ||
      "draft" in answer
    ) {
      return reply;
    }
    const key = match[1] !== undefined ? `t.${match[1]}` : `s.${match[2]}/${match[3]}`;
    const { draft_revision: revision, request_id: requestId } = body as {
      draft_revision?: number;
      request_id: string;
    };
    const standing = this.standing(key);
    if (this.spentSends.has(requestId) && revision !== standing.revision) {
      return failure(
        "conflict",
        "this send's words were saved as a draft that has changed since: send again",
        {
          field: "draft_revision",
        },
      );
    }
    const ended =
      revision === standing.revision ? this.keepDraft(key, undefined, requestId) : standing;
    return { ...reply, body: { ...answer, draft: ended } };
  }

  async #fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = new URL(String(input), "https://agention.test");
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const path = url.pathname.replace(/^\/api\/web/, "") + url.search;
    const call: Call = { method, path, url, body, headers, keepalive: init.keepalive === true };
    this.calls.push(call);
    const handler = this.#routes.get(`${method} ${url.pathname.replace(/^\/api\/web/, "")}`);
    const drafted = handler === undefined ? this.#draftReply(method, url, body) : undefined;
    let reply: Reply;
    if (drafted !== undefined) {
      reply = drafted;
    } else if (handler === undefined) {
      this.unhandled.push(`${method} ${path}`);
      reply = failure("internal", "internal error");
    } else {
      // A request aborted before its answer fails as fetch's does; one
      // aborted after it is answered already.
      const aborted = new Promise<never>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
      aborted.catch(() => undefined);
      reply =
        typeof handler === "function" ? await Promise.race([handler(call), aborted]) : handler;
    }
    reply = this.#endDraft(method, url, body, reply);
    call.status = reply.status ?? 200;
    return new Response(reply.text ?? JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: {
        "content-type": reply.text === undefined ? "application/json" : "text/html",
        ...reply.headers,
      },
    });
  }
}

// FakeUpload is one request XMLHttpRequest sent, as the page uploads files:
// what it was sent, and controls a test answers it with.
export class FakeUpload {
  method = "";
  url = "";
  readonly headers: Record<string, string> = {};
  body: unknown;
  aborted = false;
  status = 0;
  responseText = "";
  readonly upload: { onprogress: ((event: { loaded: number }) => void) | null } = {
    onprogress: null,
  };
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  #responseHeaders: Record<string, string> = {};
  readonly #sent: FakeUpload[];

  constructor(sent: FakeUpload[]) {
    this.#sent = sent;
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }

  getResponseHeader(name: string): string | null {
    return this.#responseHeaders[name.toLowerCase()] ?? null;
  }

  send(body: unknown): void {
    this.body = body;
    this.#sent.push(this);
  }

  abort(): void {
    if (!this.aborted && this.status === 0) {
      this.aborted = true;
      this.onabort?.();
    }
  }

  // The query of the request's URL.
  get query(): URLSearchParams {
    return new URL(this.url, "https://agention.test").searchParams;
  }

  progress(loaded: number): void {
    this.upload.onprogress?.({ loaded });
  }

  // respond answers with reply, as the server would.
  respond(reply: Reply): void {
    this.status = reply.status ?? 200;
    this.responseText = reply.text ?? JSON.stringify(reply.body ?? {});
    this.#responseHeaders = Object.fromEntries(
      Object.entries(reply.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
    );
    this.onload?.();
  }

  // fail ends the request with no answer, as a dropped connection does.
  fail(): void {
    this.onerror?.();
  }
}

// fileDrag gives what a drag of files from the device carries, as a drag
// event's init: its files, and an item for each, telling folders apart as
// the browser does. jsdom has no DataTransfer.
export function fileDrag(files: readonly File[], folders: readonly File[] = []) {
  return {
    dataTransfer: {
      types: ["Files"],
      files,
      items: files.map((file) => ({
        kind: "file",
        getAsFile: () => file,
        webkitGetAsEntry: () => ({ isDirectory: folders.includes(file) }),
      })),
      dropEffect: "none",
    },
  };
}

// installUploads stands in for XMLHttpRequest, recording each request sent.
export function installUploads(): FakeUpload[] {
  const sent: FakeUpload[] = [];
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      constructor() {
        return new FakeUpload(sent);
      }
    },
  );
  return sent;
}

// uploadAnswer is the server's answer to an upload, by its reference.
export function uploadAnswer(
  upload: string,
  name: string,
  size: number,
  type = "image/png",
  expiresAt = "2099-01-01T00:00:00.000Z",
): Reply {
  return {
    body: { upload, name, size, type, served_type: type, expires_at: expiresAt },
  };
}

// jsdom has no modal dialogs. This stand-in opens one and closes it as
// browsers do, firing close, so a view's dialog can be driven in a test.
if (HTMLDialogElement.prototype.showModal === undefined) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (this.hasAttribute("open")) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    }
  };
}

// stubWidth stands in for the window's width, which jsdom has none of: at a
// desktop's, where a tab's list and what is open stand side by side
// (views/side-by-side.tsx), unless wide says narrower. It gives a way to
// take the page across that width, as a window resized does, or, before
// the page renders, to start it on the other side.
export function stubWidth(wide = true): (toWide: boolean) => void {
  // What follows the page's media queries.
  const followers = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return query === "(min-width: 64rem)" && wide;
    },
    addEventListener: (_: string, follow: () => void) => followers.add(follow),
    removeEventListener: (_: string, follow: () => void) => followers.delete(follow),
  }));
  return (toWide) =>
    act(() => {
      wide = toWide;
      followers.forEach((follow) => follow());
    });
}

// renderAt renders the application at a path, with state in its history
// entry, as a link that recorded state would leave it; strict renders it in
// StrictMode, as main.tsx does, which unmounts and mounts each component once
// more as it first mounts.
export function renderAt(path: string, state: unknown = null, { strict = false } = {}) {
  window.history.replaceState(state, "", path);
  settleEntry();
  return render(<App />, { reactStrictMode: strict });
}

// clickFold clicks a fold's header, then waits for the header to show the
// fold flipped. A view subscribes to the store holding its folds (device.ts)
// in a passive effect, after its render commits; a click landing between the
// two, as one can just after a find resolves, takes effect only once the view
// subscribes, not as the click returns.
export async function clickFold(header: HTMLElement) {
  const expanded = header.getAttribute("aria-expanded");
  fireEvent.click(header);
  await waitFor(() => expect(header.getAttribute("aria-expanded")).not.toBe(expanded));
}

const time = "2026-10-27T12:00:00.000Z";

// A thread, by default builder/main's thread 41, as though other sessions'
// threads came first, so its number differs from its number within the
// session.
export function threadSummary(overrides: Partial<ThreadSummary> = {}): ThreadSummary {
  const lastSeq = overrides.last_seq ?? 1;
  const unread = overrides.unread ?? 1;
  return {
    agent: "builder",
    session: "main",
    id: 41,
    title: "Choose a database",
    created_at: time,
    updated_at: time,
    last_seq: lastSeq,
    read_through: lastSeq - unread,
    unread,
    message_count: lastSeq,
    archived: false,
    open_asks: { asks: [], count: 0, blocking: false, overdue: false },
    status: "none",
    links: { pull_requests: 0, branches: 0 },
    credential_active: true,
    presence: { last_seen_at: time, quiet: false },
    stranded: false,
    ...overrides,
  };
}

// message is a message the session wrote, unless the overrides say
// otherwise, its authority its author.
export function message(seq: number, overrides: Partial<Message> = {}): Message {
  const author = overrides.author ?? { kind: "session", agent: "builder", session: "main" };
  return {
    seq,
    author,
    authority: author,
    created_at: time,
    live: true,
    ...overrides,
  };
}

// The operator's message, as the server shows it.
export function operatorMessage(seq: number, overrides: Partial<Message> = {}): Message {
  return message(seq, { author: { kind: "person", name: "operator" }, ...overrides });
}

export type Ask = NonNullable<Message["asks"]>[number];

// Ask 1, with two suggested answers, open until the overrides say otherwise.
export function ask(overrides: Partial<Ask> = {}): Ask {
  return {
    number: 1,
    question: "Which database?",
    suggestions: [
      { label: "SQLite", description: "One file." },
      { label: "Postgres", description: "" },
    ],
    multiple: false,
    type: "decision",
    impact: "blocking",
    priority: "normal",
    open: true,
    ...overrides,
  };
}

// An answer as a message carries it, to ask 1 on message 1 unless the
// overrides say otherwise.
export function answerTo(
  overrides: Partial<NonNullable<Message["answers"]>[number]> = {},
): NonNullable<Message["answers"]>[number] {
  return {
    ask: 1,
    question: "Which database?",
    ask_seq: 1,
    ask_live: true,
    declined: false,
    ...overrides,
  };
}

// participants are a thread's two parties as the server answers them: the
// agent's session, its requester, and the operator, its audience, each read
// through the sequence given.
export function participants(requester: number, audience: number): Participants {
  return [
    {
      actor: { kind: "session", agent: "builder", session: "main" },
      role: "requester",
      read_through: requester,
    },
    { actor: { kind: "person", name: "operator" }, role: "audience", read_through: audience },
  ];
}

// threadAnswer is a GET of a thread: the thread, its messages, both
// participants, the operator's marks, and no files, pull requests or
// branches.
export function threadAnswer(
  thread: ThreadSummary,
  messages: Message[],
  parties = participants(thread.last_seq, thread.last_seq - thread.unread),
  marks = { read_through: thread.last_seq - thread.unread, archived_through: 0 },
): ThreadGetResult {
  return {
    thread,
    messages,
    participants: parties,
    marks,
    files: { count: 0, bytes: 0 },
    pull_requests: { links: [], truncated: false },
    branches: { links: [], truncated: false },
  };
}

export function registration(overrides: Partial<Registration> = {}): Registration {
  return {
    id: 1,
    code: "7KQ2M-X9DPA",
    status: "pending",
    proposed_agent: "builder",
    proposed_session: "main",
    created_at: time,
    expires_at: "2026-10-27T13:00:00.000Z",
    ...overrides,
  };
}

// A session as the sessions view lists it: seen now, with one credential,
// no status and nothing to show, unless the overrides say otherwise.
export function sessionSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    session: "main",
    created_at: time,
    tags: [],
    presence: { last_seen_at: time, quiet: false },
    registrations: [{ id: 1, code: "7KQ2M-X9DPA" }],
    unread_updates: 0,
    threads: { total: 0, unread: 0, stranded: 0, settled: 0 },
    open_asks: { count: 0, blocking_count: 0 },
    problems: [],
    ...overrides,
  };
}

// Passkeys as a browser with WebAuthn's JSON helpers offers them. The
// credentials' JSON is what the page must send on, as the browser made it.
export function installPasskeys(json: Record<string, unknown>) {
  class FakePublicKeyCredential {
    static parseCreationOptionsFromJSON = vi.fn((options: unknown) => ({ parsed: options }));
    static parseRequestOptionsFromJSON = vi.fn((options: unknown) => ({ parsed: options }));
  }
  vi.stubGlobal("PublicKeyCredential", FakePublicKeyCredential);
  const credential = { toJSON: () => json };
  const credentials = {
    create: vi.fn(async () => credential),
    get: vi.fn(async () => credential),
  };
  Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
  return { FakePublicKeyCredential, credentials };
}

// signInAgainFor finds the offer to sign in again under a control held back
// for want of a recent sign-in: the button, not itself held, that is
// described by a reason the control is described by too, and that follows the
// control in the page. It gives undefined when no such offer stands.
export function signInAgainFor(control: HTMLElement): HTMLButtonElement | undefined {
  const describedBy = (element: Element) =>
    (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "");
  const reasons = describedBy(control);
  const offers = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
    (button) =>
      button !== control &&
      !button.disabled &&
      describedBy(button).some((id) => reasons.includes(id)),
  );
  expect(offers.length).toBeLessThanOrEqual(1);
  const [offer] = offers;
  if (offer !== undefined) {
    expect(control.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  return offer;
}

// Settings with voice on, through a key set in Settings, as a test serves
// them for dictation to show.
export const voiceOn = {
  voice: {
    on: true,
    base_url: "https://api.openai.com/v1",
    model: "gpt-transcribe",
    prompt: null,
    key: "set",
    key_ending: "c3dE",
    from_environment: [],
    invalid: false,
  },
};

// A recorder as a browser with MediaRecorder offers it, recording the types
// given. Each recording delivers its data on stop, as a browser's last
// dataavailable does: finalBytes of it, by default past the server's
// smallest size. refuse makes the microphone refuse to start, and failStart
// the recorder.
export function installRecorder(
  options: {
    types?: string[];
    refuse?: DOMException;
    finalBytes?: number;
    failStart?: boolean;
    // Holds the microphone from opening until it settles, as a browser's
    // prompt does.
    opened?: Promise<void>;
  } = {},
): {
  recorders: FakeMediaRecorder[];
  tracks: { stopped: boolean }[];
} {
  const types = options.types ?? ["audio/webm;codecs=opus"];
  const recorders: FakeMediaRecorder[] = [];
  const tracks: { stopped: boolean }[] = [];
  class Recorder extends FakeMediaRecorder {
    static isTypeSupported(type: string): boolean {
      return types.includes(type);
    }

    constructor(_stream: unknown, recorderOptions: MediaRecorderOptions) {
      super(recorderOptions, options.finalBytes ?? 4000);
      recorders.push(this);
    }

    override start(timeslice?: number): void {
      if (options.failStart === true) {
        throw new DOMException("the track ended", "InvalidStateError");
      }
      super.start(timeslice);
    }
  }
  vi.stubGlobal("MediaRecorder", Recorder);
  const getUserMedia = async () => {
    await options.opened;
    if (options.refuse !== undefined) {
      throw options.refuse;
    }
    const track = {
      stopped: false,
      stop() {
        this.stopped = true;
      },
    };
    tracks.push(track);
    return { getTracks: () => [track] };
  };
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia },
    configurable: true,
  });
  return { recorders, tracks };
}

export class FakeMediaRecorder {
  state: "inactive" | "recording" = "inactive";
  timeslice: number | undefined;
  readonly options: MediaRecorderOptions;
  readonly finalBytes: number;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(options: MediaRecorderOptions, finalBytes: number) {
    this.options = options;
    this.finalBytes = finalBytes;
  }

  start(timeslice?: number): void {
    this.state = "recording";
    this.timeslice = timeslice;
  }

  // emit delivers size bytes of recorded data, as each timeslice does.
  emit(size: number): void {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(size)]) });
  }

  stop(): void {
    if (this.state === "inactive") {
      return;
    }
    this.state = "inactive";
    queueMicrotask(() => {
      this.emit(this.finalBytes);
      this.onstop?.();
    });
  }
}

// Speech synthesis as a browser offers it, recording what each utterance
// says; finish ends the one speaking, as the browser does when it is done.
export function installSpeech(): {
  spoken: string[];
  cancels: () => number;
  finish(): void;
  fail(error: string): void;
} {
  const spoken: string[] = [];
  let queue: {
    text: string;
    onend: (() => void) | null;
    onerror: ((event: { error: string }) => void) | null;
  }[] = [];
  let cancels = 0;
  class Utterance {
    text: string;
    lang = "";
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", {
    speak(utterance: Utterance) {
      spoken.push(utterance.text);
      queue.push(utterance);
    },
    cancel() {
      cancels++;
      queue = [];
    },
  });
  return {
    spoken,
    cancels: () => cancels,
    finish() {
      queue.shift()?.onend?.();
    },
    // fail ends the utterance speaking with the error given, as a device
    // without voices does.
    fail(error: string) {
      queue.shift()?.onerror?.({ error });
    },
  };
}
