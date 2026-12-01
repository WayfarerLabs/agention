import type { AnyDraft } from "./device.ts";
import type { DraftEvents, DraftState } from "./draft-state.ts";

// uploadsOf lists the uploads that a draft holds.
export const uploadsOf = (draft: AnyDraft): string[] =>
  draft.files.flatMap((file) => (file.kind === "uploaded" ? [file.upload] : []));

// DraftOutlet is what a page sees of the draft that a DraftHolder holds: the
// state, which React reads through snapshot and subscribe, and the events in
// DraftEvents. It also tracks the uploads the page removed. Each one goes from
// the server only once the server holds a draft without it.
export class DraftOutlet<D extends AnyDraft> {
  state: DraftState<D>;
  readonly removing = new Set<string>();
  readonly #listeners = new Set<() => void>();
  readonly #events = new Set<DraftEvents<D>>();

  constructor(state: DraftState<D>) {
    this.state = state;
  }

  snapshot = (): DraftState<D> => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  listen(events: DraftEvents<D>): () => void {
    this.#events.add(events);
    return () => this.#events.delete(events);
  }

  set(change: Partial<DraftState<D>>): void {
    this.state = { ...this.state, ...change };
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }

  replaced(to: D, discarded = false): void {
    for (const each of [...this.#events]) {
      each.replaced?.(to, discarded);
    }
  }

  dropped(uploads: readonly string[]): void {
    if (uploads.length > 0) {
      for (const each of [...this.#events]) {
        each.dropped?.(uploads);
      }
    }
  }

  // held records the draft that the server holds now. The removed uploads it
  // does not hold are dropped. Those it still holds, as a save started before
  // their removal may, wait for the next draft the server holds.
  held(draft: AnyDraft): void {
    const kept = new Set(uploadsOf(draft));
    const gone = [...this.removing].filter((upload) => !kept.has(upload));
    for (const upload of gone) {
      this.removing.delete(upload);
    }
    this.dropped(gone);
  }
}
