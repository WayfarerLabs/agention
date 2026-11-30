// The browser's storage of this origin, which a browser may refuse: reading
// gives nothing, and keeping or forgetting does nothing, where it does.

// read reads the value kept under key, if any.
export function read(key: string): string | undefined {
  try {
    return window.localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

// keep keeps a value, saying whether the browser kept it.
export function keep(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    // Storage refused.
    return false;
  }
}

// forget forgets the value kept under key.
export function forget(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage refused: there is nothing kept to forget.
  }
}

// keys lists the keys the browser holds that start with prefix.
export function keys(prefix: string): string[] {
  const found: string[] = [];
  try {
    const { localStorage } = window;
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix) === true) {
        found.push(key);
      }
    }
  } catch {
    // Storage refused: it holds nothing.
  }
  return found;
}
