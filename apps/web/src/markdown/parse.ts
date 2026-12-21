import type { Root } from "mdast";
import { opensTooManyBlocks, type ParseAnswer, parseTree } from "./parser.ts";

// Parsing agents' Markdown, for everything that shows or reads it: the
// renderer, the export, and read aloud. The parser's cost grows faster than
// the text, so a long text written to be slow could hold the page for
// seconds. Short text parses on the page, at once, since its worst case is a
// moment. Longer text parses in a worker, off the page's thread, one text at
// a time; a parse that runs over its time is abandoned by stopping that
// worker, and a new one takes the next, so no long text can hold the page,
// or the parses after it for longer than that time. A text nobody waits for
// any more is dropped before it starts. A text that ran over shows as its
// text, as does one with a line that opens too many blocks, never parsed,
// and one the parser fails on.

// Text of up to this many code points parses on the page. The slowest text
// found for its length, runs of mixed emphasis delimiters such as "* _" or
// "*a_", takes the parser about 20 milliseconds at 1,500 code points and 35
// at 2,000 in Node on a desktop-class machine, so the page waits at most
// about 20 there for one text. A message's text, at most 1,000 code points
// (maxMessageText), always parses on the page.
export const pageParseLimit = 1_500;

// How long the worker may take to parse one text. Ordinary Markdown at a
// detail's bound of 20,000 code points parses in under 50 milliseconds in
// Node on a desktop-class machine, so this leaves a slow phone a hundred times
// that, while text written to be slow, which at that bound takes the parser
// seconds even there, is cut off before it holds up the parses after it for
// longer. The page itself never waits on it.
export const parseTimeLimit = 5_000;

// How long a new worker may take to load, its script's download included,
// before the texts waiting for it show as text. A slow connection's first
// load can take a while, as the diagram frame's can (diagrams.ts).
export const workerLoadLimit = 60_000;

// How many texts the worker's parses are kept for, so rendering a text again,
// such as on opening a detail once more, parses nothing. A long text holds at
// most 20,000 code points, a detail's bound, so this keeps about 200,000.
export const keptParses = 10;

// A text's parse: its tree, or no tree where the text shows as its text.
export interface Parse {
  tree: Root | undefined;
}

const asText: Parse = { tree: undefined };

function parseHere(text: string): Parse {
  try {
    return { tree: parseTree(text) };
  } catch {
    return asText;
  }
}

// parsesOnPage says whether text has at most pageParseLimit code points,
// counting no further than it must.
function parsesOnPage(text: string): boolean {
  if (text.length <= pageParseLimit) {
    return true;
  }
  if (text.length > 2 * pageParseLimit) {
    return false;
  }
  let count = 0;
  for (const _ of text) {
    if (++count > pageParseLimit) {
      return false;
    }
  }
  return true;
}

// A long text's parse in the worker: done, with its parse, or waiting to be
// parsed or under way, with whoever waits for it.
interface Entry {
  text: string;
  parse?: Parse;
  waiters: Set<(parse: Parse) => void>;
}

// Every long text's entry, the least recently used first.
const entries = new Map<string, Entry>();
// The entries waiting for the worker, in order.
const waiting: Entry[] = [];

// The worker, while there is one: whether it said it loaded, the entry it is
// parsing, and the timer that abandons the parse or the load.
interface Running {
  worker: Worker;
  ready: boolean;
  job?: Entry;
  timer: ReturnType<typeof setTimeout>;
}

let running: Running | undefined;

// touch makes an entry the most recently used.
function touch(entry: Entry): void {
  entries.delete(entry.text);
  entries.set(entry.text, entry);
}

// keep keeps an entry's parse, forgetting the least recently used done
// entries past keptParses.
function keep(entry: Entry, parse: Parse): void {
  entry.parse = parse;
  touch(entry);
  const done = [...entries.values()].filter((each) => each.parse !== undefined);
  for (const forgotten of done.slice(0, Math.max(0, done.length - keptParses))) {
    entries.delete(forgotten.text);
  }
}

// finish hands an entry's parse to whoever waits for it, and keeps it; given
// none, as when no worker could run, its text shows as text but is not kept,
// so it is parsed again when next asked for.
function finish(entry: Entry, parse: Parse | undefined): void {
  if (parse === undefined) {
    if (entries.get(entry.text) === entry) {
      entries.delete(entry.text);
    }
  } else {
    keep(entry, parse);
  }
  for (const waiter of entry.waiters) {
    waiter(parse ?? asText);
  }
  entry.waiters.clear();
}

// failWaiting shows every text waiting as text, unkept, as when no worker
// loads: the next would most likely fail as this one did.
function failWaiting(): void {
  for (const entry of waiting.splice(0)) {
    finish(entry, undefined);
  }
}

// stop stops a worker: one that ran over, failed, or did not load. The text
// it was parsing shows as text, and a new worker takes the next; the texts
// that waited for one that never loaded show as text too.
function stop(stopping: Running): void {
  if (running !== stopping) {
    return;
  }
  running = undefined;
  clearTimeout(stopping.timer);
  stopping.worker.terminate();
  const { job } = stopping;
  delete stopping.job;
  if (!stopping.ready) {
    failWaiting();
    return;
  }
  if (job !== undefined) {
    finish(job, asText);
  }
  next();
}

function start(): Running | undefined {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./parse.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return undefined;
  }
  const started: Running = {
    worker,
    ready: false,
    timer: setTimeout(() => stop(started), workerLoadLimit),
  };
  worker.addEventListener("message", (event: MessageEvent<ParseAnswer>) => {
    const answer = event.data;
    if ("ready" in answer) {
      clearTimeout(started.timer);
      started.ready = true;
      next();
    } else if (started.job !== undefined) {
      clearTimeout(started.timer);
      const { job } = started;
      delete started.job;
      finish(job, { tree: answer.tree });
      next();
    }
  });
  worker.addEventListener("error", () => stop(started));
  worker.addEventListener("messageerror", () => stop(started));
  return started;
}

// next has the worker parse the next text waiting, starting a worker where
// there is none.
function next(): void {
  if (waiting.length === 0 || running?.job !== undefined) {
    return;
  }
  running ??= start();
  if (running === undefined) {
    failWaiting();
    return;
  }
  if (!running.ready) {
    return;
  }
  const current = running;
  const job = waiting.shift() as Entry;
  current.job = job;
  current.timer = setTimeout(() => stop(current), parseTimeLimit);
  current.worker.postMessage(job.text);
}

// parseInWorker waits for a long text's parse, sharing one entry among all
// who wait for the same text. Once signal aborts, the wait gives the text as
// text at once, and a text nobody waits for any more is dropped if it has not
// started.
function parseInWorker(text: string, signal: AbortSignal | undefined): Promise<Parse> {
  if (signal?.aborted === true) {
    return Promise.resolve(asText);
  }
  let entry = entries.get(text);
  if (entry === undefined) {
    entry = { text, waiters: new Set() };
    entries.set(text, entry);
    waiting.push(entry);
  } else if (entry.parse !== undefined) {
    touch(entry);
    return Promise.resolve(entry.parse);
  }
  const waited = entry;
  const parsing = new Promise<Parse>((resolve) => {
    const done = (parse: Parse) => {
      signal?.removeEventListener("abort", leave);
      resolve(parse);
    };
    const leave = () => {
      if (!waited.waiters.delete(done)) {
        return;
      }
      resolve(asText);
      const at = waiting.indexOf(waited);
      if (waited.waiters.size === 0 && at >= 0) {
        waiting.splice(at, 1);
        entries.delete(text);
      }
    };
    waited.waiters.add(done);
    signal?.addEventListener("abort", leave, { once: true });
  });
  next();
  return parsing;
}

// parseAtHand gives a text's parse where it needs no waiting: short text,
// parsed now, text that opens too many blocks, and long text whose parse in
// the worker is done and kept. Otherwise it gives undefined.
export function parseAtHand(text: string): Parse | undefined {
  if (opensTooManyBlocks(text)) {
    return asText;
  }
  if (parsesOnPage(text)) {
    return parseHere(text);
  }
  const entry = entries.get(text);
  if (entry?.parse === undefined) {
    return undefined;
  }
  touch(entry);
  return entry.parse;
}

// parseMarkdown gives a text's parse, at once where it is at hand and
// otherwise once the worker has parsed it or given up. It never rejects; once
// signal aborts, it gives the text as text, and waits no more.
export function parseMarkdown(text: string, signal?: AbortSignal): Promise<Parse> {
  const atHand = parseAtHand(text);
  return atHand === undefined ? parseInWorker(text, signal) : Promise.resolve(atHand);
}

// forgetParses stops the worker and forgets every parse, as a page opened
// anew starts, for tests.
export function forgetParses(): void {
  if (running !== undefined) {
    clearTimeout(running.timer);
    running.worker.terminate();
    running = undefined;
  }
  waiting.length = 0;
  entries.clear();
}
