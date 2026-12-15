import type { Kept, PushRecord } from "./closes.ts";
import { atOrBefore, type Pair } from "./push-data.ts";

// What the service worker keeps of its pushes, in an IndexedDB database of its
// own, which outlives the worker between pushes and a restart of the browser:
// for each thread, in one store each, the highest pair, wake count and
// message, a close of it named and the highest pair of it the worker showed,
// each with when that highest one arrived, by the device's clock. It holds
// thread numbers, wake counts and sequences, never a title or text. A device
// whose site data is cleared loses it, as it loses its subscription with it.

const databaseName = "agention-service-worker";
const stores: Record<Kept, string> = { closed: "closes", shown: "shown" };

// A pair kept of a thread, as a store holds it, keyed by its thread. A row a
// worker from before snooze kept has no wake, which reads as 0.
interface KeptRow {
  thread_id: number;
  seq: number;
  wake?: number;
  at: number;
}

const pairOf = (row: KeptRow): Pair => ({ wake: row.wake ?? 0, seq: row.seq });

// requested resolves with a request's result once it succeeds.
const requested = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("an IndexedDB request failed"));
  });

// committed resolves once a transaction has committed.
const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("a transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("a transaction aborted"));
  });

// openRecord opens the worker's database, making its stores the first time.
function openRecord(): Promise<IDBDatabase> {
  const request = indexedDB.open(databaseName, 1);
  request.onupgradeneeded = () => {
    for (const store of Object.values(stores)) {
      if (!request.result.objectStoreNames.contains(store)) {
        request.result.createObjectStore(store, { keyPath: "thread_id" });
      }
    }
  };
  return requested(request);
}

// indexedDbRecord is the worker's record in IndexedDB, opened at its first use
// and kept open for the worker's life; a failure to open, a browser closing
// the handle, or a version change drops the cached handle so the next use
// opens it again.
export function indexedDbRecord(): PushRecord {
  let opening: Promise<IDBDatabase> | undefined;
  const database = () => {
    if (opening === undefined) {
      const current = openRecord().then(
        (db) => {
          const reset = () => {
            if (opening === current) {
              opening = undefined;
            }
          };
          db.onclose = reset;
          db.onversionchange = () => {
            db.close();
            reset();
          };
          return db;
        },
        (error: unknown) => {
          if (opening === current) {
            opening = undefined;
          }
          throw error;
        },
      );
      opening = current;
    }
    return opening;
  };
  return {
    async keep(kind, threadId, pair, at) {
      const transaction = (await database()).transaction(stores[kind], "readwrite");
      const done = committed(transaction);
      const store = transaction.objectStore(stores[kind]);
      const get = store.get(threadId);
      get.onsuccess = () => {
        const kept = get.result as KeptRow | undefined;
        // A lower pair leaves the row, its time included, so the time is
        // always that of the highest pair, which forgetting goes by.
        if (kept === undefined || atOrBefore(pairOf(kept), pair)) {
          store.put({ thread_id: threadId, seq: pair.seq, wake: pair.wake, at } satisfies KeptRow);
        }
      };
      await done;
    },
    async highest(kind, threadId) {
      const transaction = (await database()).transaction(stores[kind], "readonly");
      const kept = (await requested(transaction.objectStore(stores[kind]).get(threadId))) as
        KeptRow | undefined;
      return kept === undefined ? undefined : pairOf(kept);
    },
    async forget(before) {
      const transaction = (await database()).transaction(Object.values(stores), "readwrite");
      const done = committed(transaction);
      for (const store of Object.values(stores)) {
        const cursor = transaction.objectStore(store).openCursor();
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (at === null) {
            return;
          }
          if ((at.value as KeptRow).at < before) {
            at.delete();
          }
          at.continue();
        };
      }
      await done;
    },
  };
}
