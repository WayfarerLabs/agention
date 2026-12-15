import { afterEach, describe, expect, it, vi } from "vitest";
import { indexedDbRecord } from "./push-record.ts";

// Minimal IndexedDB harness that exercises indexedDbRecord's connection
// caching, onclose/onversionchange recovery, readwrite transaction lifecycle,
// and error handling without requiring a browser IndexedDB engine.

interface FakeRow {
  thread_id: number;
  seq: number;
  wake?: number;
  at: number;
}

class FakeDb {
  readonly objectStoreNames: DOMStringList;
  readonly stores: Map<string, Map<number, FakeRow>>;
  onclose: (() => void) | null = null;
  onversionchange: (() => void) | null = null;
  closed = false;
  failNextGet = false;

  constructor(stores: Map<string, Map<number, FakeRow>>) {
    this.stores = stores;
    this.objectStoreNames = {
      contains: (name: string) => stores.has(name),
      get length() {
        return stores.size;
      },
      item: (index: number) => [...stores.keys()][index] ?? null,
      [Symbol.iterator]: () => stores.keys(),
    } as unknown as DOMStringList;
  }

  createObjectStore(name: string): void {
    if (!this.stores.has(name)) {
      this.stores.set(name, new Map());
    }
  }

  close(): void {
    this.closed = true;
  }

  transaction(storeNames: string | string[], mode: IDBTransactionMode): IDBTransaction {
    if (this.closed) {
      throw new DOMException("database is closed", "InvalidStateError");
    }
    const allowed = new Set(Array.isArray(storeNames) ? storeNames : [storeNames]);
    let active = true;
    let pending = 0;
    let failed: DOMException | null = null;

    const tx = {
      error: null as DOMException | null,
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
      objectStore: (name: string) => {
        if (!allowed.has(name)) {
          throw new DOMException(`store ${name} not in transaction`, "NotFoundError");
        }
        const map = this.stores.get(name)!;
        const schedule = (fn: () => void) => {
          pending++;
          queueMicrotask(() => {
            active = true;
            try {
              fn();
            } finally {
              active = false;
              pending--;
              if (pending === 0) {
                queueMicrotask(() => {
                  if (pending !== 0) {
                    return;
                  }
                  if (failed !== null) {
                    tx.error = failed;
                    tx.onabort?.();
                  } else {
                    tx.oncomplete?.();
                  }
                });
              }
            }
          });
        };
        return {
          get: (key: number) => {
            if (!active) {
              throw new DOMException("transaction inactive", "TransactionInactiveError");
            }
            const req = {
              result: undefined as FakeRow | undefined,
              error: null as DOMException | null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            const shouldFail = this.failNextGet;
            this.failNextGet = false;
            schedule(() => {
              if (shouldFail) {
                const err = new DOMException("read failed", "UnknownError");
                req.error = err;
                failed = err;
                req.onerror?.();
              } else {
                req.result = map.get(key);
                req.onsuccess?.();
              }
            });
            return req as unknown as IDBRequest;
          },
          put: (value: FakeRow) => {
            if (!active || mode !== "readwrite") {
              throw new DOMException("transaction inactive", "TransactionInactiveError");
            }
            const req = {
              result: value.thread_id,
              error: null as DOMException | null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            map.set(value.thread_id, { ...value });
            schedule(() => {
              req.onsuccess?.();
            });
            return req as unknown as IDBRequest;
          },
          openCursor: () => {
            if (!active) {
              throw new DOMException("transaction inactive", "TransactionInactiveError");
            }
            const entries = [...map.entries()];
            let index = 0;
            const req = {
              result: null as IDBCursorWithValue | null,
              error: null as DOMException | null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            const step = () => {
              schedule(() => {
                if (index >= entries.length) {
                  req.result = null;
                  req.onsuccess?.();
                  return;
                }
                const [key, value] = entries[index++]!;
                req.result = {
                  value,
                  delete: () => {
                    map.delete(key);
                  },
                  continue: () => {
                    step();
                  },
                } as unknown as IDBCursorWithValue;
                req.onsuccess?.();
              });
            };
            step();
            return req as unknown as IDBRequest<IDBCursorWithValue | null>;
          },
        } as unknown as IDBObjectStore;
      },
    };
    return tx as unknown as IDBTransaction;
  }
}

function installFakeIndexedDb() {
  const stores = new Map<string, Map<number, FakeRow>>();
  const opened: FakeDb[] = [];
  let upgraded = false;
  vi.stubGlobal("indexedDB", {
    open: () => {
      const db = new FakeDb(stores);
      opened.push(db);
      const req = {
        result: db,
        error: null as DOMException | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (!upgraded) {
          upgraded = true;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  });
  return { opened, stores };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("indexedDbRecord", () => {
  it("keeps the highest sequence per thread and forgets entries older than before", async () => {
    installFakeIndexedDb();
    const record = indexedDbRecord();

    await record.keep("closed", 7, { wake: 0, seq: 3 }, 100);
    await record.keep("closed", 7, { wake: 0, seq: 2 }, 200);
    await record.keep("shown", 7, { wake: 0, seq: 4 }, 300);
    expect(await record.highest("closed", 7)).toEqual({ wake: 0, seq: 3 });
    expect(await record.highest("shown", 7)).toEqual({ wake: 0, seq: 4 });

    await record.forget(150);
    expect(await record.highest("closed", 7)).toBeUndefined();
    expect(await record.highest("shown", 7)).toEqual({ wake: 0, seq: 4 });
  });

  it("reopens after onclose or onversionchange drops the cached handle", async () => {
    const { opened } = installFakeIndexedDb();
    const record = indexedDbRecord();

    await record.keep("closed", 1, { wake: 0, seq: 5 }, 100);
    expect(opened).toHaveLength(1);

    // Browser closes the connection under storage pressure or suspension.
    const first = opened[0]!;
    first.close();
    first.onclose?.();

    expect(await record.highest("closed", 1)).toEqual({ wake: 0, seq: 5 });
    expect(opened).toHaveLength(2);

    // A version change closes the handle and drops the cached promise.
    const second = opened[1]!;
    second.onversionchange?.();
    expect(second.closed).toBe(true);

    await record.keep("closed", 1, { wake: 0, seq: 6 }, 200);
    expect(opened).toHaveLength(3);
    expect(await record.highest("closed", 1)).toEqual({ wake: 0, seq: 6 });
  });

  it("rejects keep cleanly when the read fails without leaving an unhandled rejection", async () => {
    const { opened } = installFakeIndexedDb();
    const record = indexedDbRecord();
    await record.keep("closed", 1, { wake: 0, seq: 1 }, 100);

    opened[0]!.failNextGet = true;
    await expect(record.keep("closed", 1, { wake: 0, seq: 2 }, 200)).rejects.toThrow();
    expect(await record.highest("closed", 1)).toEqual({ wake: 0, seq: 1 });
  });

  it("orders by wake count before message, a row kept before snooze reading at wake 0", async () => {
    const { stores } = installFakeIndexedDb();
    const record = indexedDbRecord();
    await record.keep("shown", 9, { wake: 0, seq: 1 }, 100);
    // A row a worker from before snooze kept, with no wake count.
    stores.get("shown")?.set(9, { thread_id: 9, seq: 5, at: 100 });
    expect(await record.highest("shown", 9)).toEqual({ wake: 0, seq: 5 });
    await record.keep("shown", 9, { wake: 1, seq: 5 }, 200);
    await record.keep("shown", 9, { wake: 0, seq: 9 }, 300);
    expect(await record.highest("shown", 9)).toEqual({ wake: 1, seq: 5 });
  });
});
