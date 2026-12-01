import { type DraftKey, keyName, type PageCopy, pageCopies } from "./device.ts";

// Every page that holds a draft keeps its own copy of it on the device
// (device.ts), under its own name, and no other page writes that copy. So two
// tabs of one draft never overwrite each other's words.
//
// A page gets its name when its draft's holder starts and keeps it for the
// holder's life. A reload or a new tab is a new page, and it takes over the
// copy that the old page left. A page restored from the back-forward cache is
// the same page, with the same name.
//
// While a page is open it holds a Web Lock named for it. The browser releases
// the lock when the page closes, reloads, or crashes, so no heartbeat is
// needed. A copy whose page holds no lock belongs to a page that is gone, and
// another page of the same draft, or the retry, takes it over (DraftHolder,
// retryCopies). A copy whose page is open, in any tab, is left alone.

// newPageId names a page.
export const newPageId = (): string => crypto.randomUUID();

const pagePrefix = "agention.draft-page.";
const takePrefix = "agention.draft-take.";

const lockManager = (): LockManager | undefined =>
  (navigator as { locks?: LockManager | undefined }).locks;

// holdPage holds the page's lock until the returned release runs, or until the
// browser lets the lock go as the page goes. A page restored from the
// back-forward cache asks for its lock again in case the browser let it go
// meanwhile. If the lock is still held, the second request just waits, and
// the release lets both go.
export function holdPage(page: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const ask = () => {
    try {
      lockManager()
        ?.request(`${pagePrefix}${page}`, () => held)
        .catch(() => undefined);
    } catch {
      // Without the lock, other pages count this page's copy as gone.
    }
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) {
      ask();
    }
  };
  ask();
  window.addEventListener("pageshow", restored);
  return () => {
    window.removeEventListener("pageshow", restored);
    release();
  };
}

// openPages lists the pages open on this device, in any tab: those holding
// their lock or waiting for it. It gives an empty list where the browser has
// no Web Locks, which every browser the web UI supports has.
async function openPages(): Promise<ReadonlySet<string>> {
  try {
    const { held = [], pending = [] } = (await lockManager()?.query()) ?? {};
    return new Set(
      [...held, ...pending].flatMap(({ name }) =>
        name?.startsWith(pagePrefix) === true ? [name.slice(pagePrefix.length)] : [],
      ),
    );
  } catch {
    return new Set();
  }
}

// goneCopies lists the copies of a key's draft whose pages are gone, the
// latest first, leaving out the asking page's own.
export async function goneCopies(key: DraftKey, asking?: string): Promise<PageCopy[]> {
  const open = await openPages();
  return pageCopies(key).filter(({ page }) => page !== asking && !open.has(page));
}

// whileTaking runs take while holding the key's take lock, so that only one
// page at a time, in any tab, takes over a copy of that key or turns an old
// browser draft into one, and none takes a gone copy while it is being saved
// (saveCopy). Two pages that open together would otherwise both take the
// same copy.
export async function whileTaking<T>(key: DraftKey, take: () => Promise<T> | T): Promise<T> {
  const locks = lockManager();
  if (locks === undefined) {
    return take();
  }
  return (await locks.request(`${takePrefix}${keyName(key)}`, async () => await take())) as T;
}

// The page of this tab that holds each key, with the function that has it
// take over a gone page's copy. The retry hands a key's gone copies to its
// page rather than saving them itself. When two pages of this tab hold one
// key, the last to start is the one asked.
type Take = () => Promise<unknown>;
const owners = new Map<string, Take>();

// own records a page of this tab as holding a key until the returned release
// runs.
export function own(key: DraftKey, take: Take): () => void {
  const name = keyName(key);
  owners.set(name, take);
  return () => {
    if (owners.get(name) === take) {
      owners.delete(name);
    }
  };
}

// ownerOf gives the take function of the page of this tab that holds a key,
// if any page does.
export const ownerOf = (key: DraftKey): Take | undefined => owners.get(keyName(key));
