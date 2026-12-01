import { type DraftKeys, maxDraftLookup } from "@wayfarerlabs/agention-api";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { changeLanded, request } from "../api.ts";
import { useResource } from "../data.ts";
import { type DraftKey, keyName, newThreadKey, threadKey, useCopyNames } from "./device.ts";

// Which threads and sessions have a draft, which the lists mark: those whose
// draft the server keeps, and those this device keeps a copy of the server
// has not confirmed. The Threads and Sessions tabs read the one answer for
// all their rows, as views refresh, and at once after a change the page makes
// lands, such as a discard; a draft a save starts is marked on the next read.
// The answer names the newest drafts only; when it leaves any out, the rows
// shown that it does not name are looked up, a page of each kind at a time,
// so every row shown is marked whatever the number of drafts.

interface Marks {
  // The names (keyName) of the keys with a draft on the server.
  names: ReadonlySet<string>;
  // Records a row's key as shown until the returned release runs.
  show: (key: DraftKey) => () => void;
}

const Context = createContext<Marks>({ names: new Set(), show: () => () => {} });

// namesOf names the keys an answer lists.
const namesOf = (keys: DraftKeys | undefined): string[] => [
  ...(keys?.threads ?? []).map((id) => keyName(threadKey(id))),
  ...(keys?.sessions ?? []).map(({ agent, session }) => keyName(newThreadKey(agent, session))),
];

// lookUp asks which of the keys have a draft, a page of each kind at a time.
async function lookUp(keys: readonly DraftKey[]): Promise<string[]> {
  const threads = keys.flatMap((key) => (key.kind === "thread" ? [`thread=${key.id}`] : []));
  const sessions = keys.flatMap((key) =>
    key.kind === "new-thread"
      ? [`session=${encodeURIComponent(`${key.agent}/${key.session}`)}`]
      : [],
  );
  const pages: string[][] = [];
  for (let at = 0; at < Math.max(threads.length, sessions.length); at += maxDraftLookup) {
    pages.push([
      ...threads.slice(at, at + maxDraftLookup),
      ...sessions.slice(at, at + maxDraftLookup),
    ]);
  }
  const answers = await Promise.all(
    pages.map((page) => request<DraftKeys>("GET", `/drafts?${page.join("&")}`)),
  );
  return answers.flatMap(namesOf);
}

export function DraftMarksProvider({ children }: { children: ReactNode }) {
  const keys = useResource(() => request<DraftKeys>("GET", "/drafts"));
  const { refresh } = keys;
  useEffect(() => {
    window.addEventListener(changeLanded, refresh);
    return () => window.removeEventListener(changeLanded, refresh);
  }, [refresh]);
  const listed = useMemo(() => new Set(namesOf(keys.data)), [keys.data]);
  // The keys of the rows shown, by name, with how many rows show each, and a
  // count that moves as a key first shows, so one that shows after a lookup
  // is looked up too.
  const shown = useRef(new Map<string, { key: DraftKey; rows: number }>());
  const [newlyShown, setNewlyShown] = useState(0);
  const show = useCallback((key: DraftKey) => {
    const name = keyName(key);
    const held = shown.current.get(name);
    shown.current.set(name, { key, rows: (held?.rows ?? 0) + 1 });
    if (held === undefined) {
      setNewlyShown((count) => count + 1);
    }
    return () => {
      const now = shown.current.get(name);
      if (now !== undefined && now.rows > 1) {
        shown.current.set(name, { ...now, rows: now.rows - 1 });
      } else {
        shown.current.delete(name);
      }
    };
  }, []);
  const [found, setFound] = useState<ReadonlySet<string>>(new Set());
  const truncated = keys.data?.truncated === true;
  useEffect(() => {
    const asked = truncated
      ? [...shown.current.values()].map(({ key }) => key).filter((key) => !listed.has(keyName(key)))
      : [];
    if (asked.length === 0) {
      setFound((current) => (current.size === 0 ? current : new Set()));
      return;
    }
    let current = true;
    lookUp(asked).then(
      (names) => {
        if (current) {
          setFound(new Set(names));
        }
      },
      // A lookup that fails leaves the marks it found until the next read.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [truncated, listed, newlyShown]);
  const marks = useMemo(
    () => ({ names: found.size === 0 ? listed : new Set([...listed, ...found]), show }),
    [listed, found, show],
  );
  return <Context.Provider value={marks}>{children}</Context.Provider>;
}

// useDraftMark says whether the key a row shows has a draft, on the server or
// on this device, recording the key as shown while the row is there.
export function useDraftMark(key: DraftKey): boolean {
  const { names, show } = useContext(Context);
  const device = useCopyNames();
  const name = keyName(key);
  const latest = useRef(key);
  latest.current = key;
  useEffect(() => show(latest.current), [show, name]);
  return names.has(name) || device.has(name);
}
