import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSession } from "../session.tsx";
import type { AnyDraft, DraftKey } from "./device.ts";
import type { DraftState } from "./draft-state.ts";
import { DraftHolder } from "./holder.ts";

// useDraft holds a key's draft for the page showing it, from the page's
// first render to its last: a page holds one key for its whole life. ready
// says whether the page may show it: its first read answered, or the wait
// for it passed.
export function useDraft<D extends AnyDraft>(
  key: DraftKey,
  empty: () => D,
): DraftState<D> & { ready: boolean; holder: DraftHolder<D> } {
  const { csrf } = useSession();
  const latest = useRef(csrf);
  latest.current = csrf;
  const [holder] = useState(() => new DraftHolder<D>(key, () => latest.current, empty));
  useEffect(() => {
    holder.start();
    return () => holder.stop();
  }, [holder]);
  const state = useSyncExternalStore(holder.subscribe, holder.snapshot);
  return { ...state, ready: state.status.kind !== "loading", holder };
}
