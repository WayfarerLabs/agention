import { answerParse, type ParseAnswer } from "./parser.ts";

// FakeParseWorker stands in for the parse worker (parse.worker.ts), since
// jsdom has no Worker. It says it loaded, and answers each text as the worker
// does, through the same structured clone, a moment later. While a test has
// the workers hang, it holds its answers until the test releases them, as a
// parse that runs long; while a test has them crash, it fails as it parses;
// while a test has them stall, it never says it loaded; and while a test has
// them fail, it fails to load. Each test starts with fresh ones.

type Behavior = "answer" | "hang" | "crash" | "stall" | "fail";

export interface ParseWorkers {
  // How the workers behave from now on: whether each worker started loads,
  // and how each text given is answered.
  behave(behavior: Behavior): void;
  // release gives every answer held, from the workers the page has not
  // stopped.
  release(): void;
  // How many workers the page has started.
  readonly started: number;
  // How many of them the page has stopped.
  readonly stopped: number;
  // The texts the workers were given, in order.
  readonly texts: readonly string[];
}

let behavior: Behavior = "answer";
let started = 0;
let stopped = 0;
let texts: string[] = [];
let held: (() => void)[] = [];

class FakeParseWorker extends EventTarget {
  #stopped = false;

  constructor() {
    super();
    started++;
    const loading = behavior;
    queueMicrotask(() => {
      if (loading === "fail") {
        this.dispatchEvent(new Event("error"));
      } else if (loading !== "stall") {
        this.#answer({ ready: true });
      }
    });
  }

  postMessage(text: string): void {
    texts.push(text);
    if (behavior === "crash") {
      queueMicrotask(() => {
        if (!this.#stopped) {
          this.dispatchEvent(new Event("error"));
        }
      });
      return;
    }
    const answer = answerParse(text);
    if (behavior === "hang") {
      held.push(() => this.#answer(answer));
    } else {
      queueMicrotask(() => this.#answer(answer));
    }
  }

  terminate(): void {
    if (!this.#stopped) {
      this.#stopped = true;
      stopped++;
    }
  }

  // #answer sends an answer as the worker does, no tree in place of one too
  // deep to clone.
  #answer(answer: ParseAnswer): void {
    if (this.#stopped) {
      return;
    }
    let data: ParseAnswer;
    try {
      data = structuredClone(answer);
    } catch {
      data = {};
    }
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

const parseWorkers: ParseWorkers = {
  behave: (next) => {
    behavior = next;
  },
  release: () => {
    for (const answer of held.splice(0)) {
      answer();
    }
  },
  get started() {
    return started;
  },
  get stopped() {
    return stopped;
  },
  get texts() {
    return texts;
  },
};

// installParseWorkers has the page start fake parse workers, fresh, and
// returns what they do.
export function installParseWorkers(): ParseWorkers {
  behavior = "answer";
  started = 0;
  stopped = 0;
  texts = [];
  held = [];
  Object.defineProperty(globalThis, "Worker", { value: FakeParseWorker, configurable: true });
  return parseWorkers;
}

// fakeParseWorkers gives what the page's fake parse workers do.
export const fakeParseWorkers = (): ParseWorkers => parseWorkers;
