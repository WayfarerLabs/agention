// FakeLocks stands in for the browser's Web Locks (navigator.locks), which
// jsdom lacks. Locks are exclusive: a request for a name someone holds waits
// until it is free. A lock is held from when it is granted until its
// callback's promise settles, or until a test drops it, as a browser releases
// a page's locks when the page closes, reloads, or crashes without its own
// release running. Each test starts with a fresh one.
interface Lock {
  name: string;
}

interface Request {
  name: string;
  grant: (lock: Lock) => void;
}

export class FakeLocks {
  readonly #held: Lock[] = [];
  readonly #pending: Request[] = [];

  request<T>(name: string, callback: () => Promise<T> | T): Promise<T> {
    return new Promise<Lock>((grant) => {
      this.#pending.push({ name, grant });
      this.#grant();
    }).then((lock) =>
      Promise.resolve()
        .then(callback)
        .finally(() => this.#let(lock)),
    );
  }

  query(): Promise<{ held: { name: string }[]; pending: { name: string }[] }> {
    return Promise.resolve({
      held: this.#held.map(({ name }) => ({ name })),
      pending: this.#pending.map(({ name }) => ({ name })),
    });
  }

  // names lists the locks held, the earliest granted first.
  get names(): string[] {
    return this.#held.map(({ name }) => name);
  }

  // drop releases a lock as a browser does for a page that went without its
  // release running.
  drop(name: string): void {
    for (const lock of this.#held.filter((each) => each.name === name)) {
      this.#let(lock);
    }
  }

  #let(lock: Lock): void {
    const at = this.#held.indexOf(lock);
    if (at >= 0) {
      this.#held.splice(at, 1);
      this.#grant();
    }
  }

  // #grant grants every waiting request whose name is free, in order. It
  // marks a granted name as held at once, so a later request for the same
  // name keeps waiting.
  #grant(): void {
    for (const request of [...this.#pending]) {
      if (!this.#held.some(({ name }) => name === request.name)) {
        this.#pending.splice(this.#pending.indexOf(request), 1);
        const lock = { name: request.name };
        this.#held.push(lock);
        request.grant(lock);
      }
    }
  }
}

let current = new FakeLocks();

// installLocks gives the browser a fresh FakeLocks and returns it.
export function installLocks(): FakeLocks {
  current = new FakeLocks();
  Object.defineProperty(navigator, "locks", { value: current, configurable: true });
  return current;
}

// fakeLocks gives the FakeLocks the browser has now.
export const fakeLocks = (): FakeLocks => current;
