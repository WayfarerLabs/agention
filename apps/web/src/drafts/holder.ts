import { type DraftStanding, maxPendingSends } from "@wayfarerlabs/agention-api";
import { changeLanded } from "../api.ts";
import { DraftOutlet, uploadsOf } from "./draft-outlet.ts";
import type { DraftEvents, DraftNotice, DraftOperation, DraftState } from "./draft-state.ts";
import { CopyPlace, copyOf } from "./copy-place.ts";
import {
  type AnyDraft,
  type DraftKey,
  isEmptyDraft,
  leftAfterSend,
  maxMaybeSaved,
} from "./device.ts";
import { followPage } from "./page-events.ts";
import { own } from "./pages.ts";
import { PageWent, SavesInDoubt, settleOwed } from "./saves-in-doubt.ts";
import {
  discardDraft,
  type DraftRead,
  readDraft,
  sameDraft,
  saveDraft,
  moveLegacy, // Browser drafts (remove 30 days after P1 ships).
  saveOnLeaving,
  sentFrom,
} from "./sync.ts";

// A draft as a page holds it, whether a thread's composer or the sheet that
// starts a thread: the page's copy, which every change saves about a second
// after it, at the revision it builds on. The server refuses a save at a
// revision that is no longer current, as when another device or tab saved
// since, and the page then meets the server's draft in one comparison, which
// a refresh, a copy kept on the device, and a send's answer meet it in too:
// the same draft merges; an empty page loads the server's; a page with
// nothing unsaved empties when the draft ended elsewhere, since its words were
// sent or discarded there; anything else is a conflict, which keeps the
// page's words, on the device too, until the operator loads the other draft
// or keeps theirs. Whatever the server has not confirmed is kept on the
// device, following each change, and written at once as the page is hidden
// or goes, in a conflict too.
//
// The holder reads the server's draft on its own interval rather than through
// useResource, since it must not meet a read while one of its saves, or a
// send, is on its way: that save's answer, or the send's, says where the draft
// stands instead.

// How soon a change saves after the last one, and how soon the device's copy
// follows a change, in milliseconds.
export const saveDelay = 1_000;
export const copyDelay = 250;
// How long a page waits for the server's draft before it shows its own, as
// offline, in milliseconds.
export const readWait = 3_000;

// DraftHolder holds one key's draft for a page, from start to stop.
export class DraftHolder<D extends AnyDraft> {
  readonly #key: DraftKey;
  readonly #csrf: () => string | undefined;
  readonly #empty: () => D;
  // The page's own place for its copy on the device (CopyPlace).
  readonly #place: CopyPlace;
  // What the page sees of the draft (DraftOutlet).
  readonly #out: DraftOutlet<D>;
  readonly snapshot: () => DraftState<D>;
  readonly subscribe: (listener: () => void) => () => void;
  // The revision the page's draft builds on, the server's as it last
  // learned; whether a draft was live there; and how many changes the page has
  // made, and had made when the server last held what it shows.
  #base = 0;
  #live = false;
  #changes = 0;
  #confirmed = 0;
  // Whether the server's draft has been read since the page opened.
  #hasRead = false;
  // The save on its way, and the changes and the draft it carries.
  #saving: Promise<void> | undefined;
  #sending: { changes: number; draft: AnyDraft } | undefined;
  // The operation ending the draft on its way, a send from forSend until
  // sent or resumed, or a discard until its answer: one at a time, a send
  // waiting for a discard on its way and a discard refused while a send is,
  // so each states the revision the other left; nothing saves meanwhile.
  // Its end settles done, which a send waiting on it awaits.
  #operation: { kind: DraftOperation; done: Promise<void>; end: () => void } | undefined;
  // The send on its way: its write's request id, and the draft as it took
  // it, which a copy kept meanwhile records.
  #send: { id: string; took: D } | undefined;
  // The sends of the page's words that did not land, as far as it knows: one
  // refused or failed, its answer lost or not, or a copy kept as one was on
  // its way, by request id, the last last, with what the last took. One whose
  // answer was lost may yet land, so each save spends them all, after which
  // none can (pending_sends); and a read showing the last ended the draft
  // takes what it sent from the page's words (sentFrom).
  #notLanded: string[] = [];
  #notLandedTook: D | undefined;
  // Whether a read came while a discard was on its way, which no read meets,
  // so the page reads again after its answer.
  #readWhileDiscarding = false;
  // The page's saves that may have landed without an answer (SavesInDoubt).
  readonly #doubts: SavesInDoubt;
  // The greatest revision the page has learned, from a read, a save's or a
  // send's answer, or an offer, so an older answer arriving late is passed
  // over rather than undoing what the page knows since.
  #learned = 0;
  #saveTimer: number | undefined;
  #copyTimer: number | undefined;
  #stopped = false;
  // How often the page handed its words off: going, or restored to find
  // another page took its copy (#restored).
  #handoffs = 0;
  readonly #cleanups: (() => void)[] = [];

  constructor(key: DraftKey, csrf: () => string | undefined, empty: () => D) {
    this.#key = key;
    this.#csrf = csrf;
    this.#empty = empty;
    this.#place = new CopyPlace(key);
    this.#doubts = new SavesInDoubt(key);
    this.#out = new DraftOutlet<D>({
      draft: empty(),
      status: { kind: "loading" },
      notice: undefined,
    });
    this.snapshot = this.#out.snapshot;
    this.subscribe = this.#out.subscribe;
  }

  // listen follows what the page hears of its draft (DraftEvents).
  listen(events: DraftEvents<D>): () => void {
    return this.#out.listen(events);
  }

  get #state(): DraftState<D> {
    return this.#out.state;
  }

  // Whether the page may show its draft: its first read answered, or the
  // wait for it passed.
  get #ready(): boolean {
    return this.#state.status.kind !== "loading";
  }

  get #conflict(): boolean {
    return this.#state.status.kind === "conflict";
  }

  // #dirty says whether the page holds changes the server has not confirmed.
  // A send of its words that may yet land is one, until a save spends it or a
  // read shows it landed, even where the server holds the very words, or
  // none: landing later, at an older revision, it would leave them both sent
  // and a draft. Otherwise an empty draft is no change while no draft can be
  // live. One is live, or may be: the server said so, or a save of the
  // page's words may have made it live, its answer lost or still on its way.
  // Then emptying the words is a change that must end that draft, through a
  // hide, a departure, or a reopening.
  get #dirty(): boolean {
    return (
      this.#notLanded.length > 0 ||
      (this.#changes !== this.#confirmed && !(isEmptyDraft(this.#state.draft) && !this.#mayBeLive))
    );
  }

  get #mayBeLive(): boolean {
    return this.#live || this.#inDoubt.some((draft) => !isEmptyDraft(draft));
  }

  // #inDoubt lists the drafts of the page's saves that may have landed
  // without an answer: those recorded as such, and the one on its way.
  get #inDoubt(): AnyDraft[] {
    return this.#doubts.list(this.#sending?.draft);
  }

  // start opens the draft. The page first takes over the latest copy left by
  // a page that is gone, such as the one a reload left, and then reads the
  // server's draft, which settles what it shows.
  start(): void {
    this.#stopped = false;
    this.#cleanups.push(
      this.#place.hold(),
      own(this.#key, async () => (await this.#takeGone()) && this.#fetch()),
    );
    const waited = window.setTimeout(() => {
      if (!this.#ready) {
        this.#out.set({ status: { kind: "pending", why: "offline", failure: undefined } });
      }
    }, readWait);
    this.#cleanups.push(() => window.clearTimeout(waited));
    void this.#takeGone()
      .then(() => this.#fetch())
      .then(() => window.clearTimeout(waited));
    this.#cleanups.push(
      followPage({
        poll: () => {
          if (document.visibilityState === "visible" && this.#ready) {
            void this.#fetch({ known: true });
          }
        },
        hide: () => this.#hide(),
        leave: () => this.#leave(),
        online: () => {
          if (this.#state.status.kind === "pending") {
            if (this.#dirty) {
              this.#scheduleSave(0);
            } else {
              void this.#fetch({ onFailure: true });
            }
          }
        },
        restored: () => this.#restored(),
      }),
    );
  }

  // #restored runs when the page comes back from the back-forward cache. If
  // another page took this page's copy while it was away, that page now holds
  // the words, so this page drops its unsaved changes and loads the server's
  // draft as though it had just opened, rather than writing its copy again.
  #restored(): void {
    if (!this.#dirty || !this.#place.taken) {
      return;
    }
    this.#handoffs += 1;
    this.#place.forget(this.#state.draft);
    this.#confirmed = this.#changes;
    this.#notLanded = [];
    this.#notLandedTook = undefined;
    this.#doubts.clear();
    this.#hasRead = false;
    void this.#fetch();
  }

  // claimLegacy takes up a thread's draft that a browser kept before the
  // server kept drafts. moveDrafts may have moved one under the thread's
  // number since the page opened, so the thread page calls this once the
  // thread has loaded. The draft becomes a copy that a page gone left, and
  // this page takes it as it takes any such copy (#takeGone).
  // Browser drafts (remove 30 days after P1 ships).
  claimLegacy(): void {
    if (this.#key.kind !== "thread") {
      return;
    }
    const id = this.#key.id;
    void (async () => {
      if ((await moveLegacy(id)) && (await this.#takeGone())) {
        await this.#fetch();
      }
    })();
  }

  // stop closes the draft as the page goes: what the server has not
  // confirmed is kept on the device, and its save goes on without the page,
  // unless the page is in conflict, whose copy waits for the operator's
  // choice, or a send of it is on its way.
  stop(): void {
    this.#handoffs += 1;
    // The words it holds as it goes are kept as an open page keeps them
    // (#keepCopy) before it counts as gone.
    const dirty = this.#dirty;
    if (dirty) {
      this.#keepCopy();
    }
    this.#stopped = true;
    this.#clearTimers();
    const release = this.#cleanups.splice(0);
    const saving = this.#saving ?? Promise.resolve();
    for (const each of release) {
      each();
    }
    if (dirty && !this.#holding) {
      void saving.then(() => this.#saveGone());
    }
  }

  // #saveGone saves the copy of a page that went (CopyPlace.saveGone), and
  // drops what the page removed from its draft once the server is found
  // holding no draft that names it, as a live page's save does.
  #saveGone(): void {
    void this.#place.saveGone(this.#csrf()).then((found) => {
      if (found !== undefined) {
        this.#out.held(found.draft ?? this.#empty());
      }
    });
  }

  // Whether the page holds its saves: in a conflict, until the operator
  // chooses; while a send or a discard is on its way, whose answer says where
  // the draft stands. #save, stop's save without the page, and the keepalive
  // save as the page goes each check it; #hide's check is defensive, sparing
  // a #save that would only return.
  get #holding(): boolean {
    return this.#conflict || this.#operation !== undefined;
  }

  // #begin starts an operation ending the draft, and #end ends it, letting a
  // send waiting on it go.
  #begin(kind: DraftOperation): void {
    let end = () => {};
    const done = new Promise<void>((resolve) => (end = resolve));
    this.#operation = { kind, done, end };
    this.#out.set({ operation: kind });
  }

  #end(kind: DraftOperation): void {
    const operation = this.#operation;
    if (operation?.kind !== kind) {
      return;
    }
    this.#operation = undefined;
    this.#out.set({ operation: undefined });
    operation.end();
  }

  #clearTimers(): void {
    window.clearTimeout(this.#saveTimer);
    window.clearTimeout(this.#copyTimer);
    this.#saveTimer = undefined;
    this.#copyTimer = undefined;
  }

  // #hide keeps the copy at once as the page is hidden, which it may never
  // come back from, and saves now, as any save, so the page adopts the
  // answer should it stay open.
  #hide(): void {
    if (!this.#dirty) {
      return;
    }
    this.#keepCopy();
    if (this.#ready && !this.#holding) {
      void this.#save();
    }
  }

  // #leave keeps the copy at once as the page goes, and sends the save with
  // keepalive, unless the save on its way already carries every change.
  #leave(): void {
    if (!this.#dirty) {
      return;
    }
    const carried = this.#saving !== undefined && this.#sending?.changes === this.#changes;
    const saving = this.#ready && !this.#holding && !carried;
    // The keepalive save may land unanswered, so the copy names it.
    if (saving) {
      this.#doubts.add(this.#state.draft);
    }
    this.#keepCopy();
    if (saving) {
      saveOnLeaving(this.#key, this.#base, this.#state.draft, this.#csrf(), this.#notLanded);
    }
  }

  // #keepCopy writes the page's draft to its copy on the device, and is the
  // only way the page writes it. The copy also names the sends of its words
  // that may not have landed, the one on its way last, and what the last one
  // took, so whoever next opens the copy can tell what a send that landed
  // took (leftAfterSend), and a save spends the rest. Once the page has gone,
  // as when an answer it waited for arrives later, it writes only if its
  // place still holds what it left there, so a copy another page has taken
  // over is not written again. It says whether it wrote the copy.
  #keepCopy(): boolean {
    window.clearTimeout(this.#copyTimer);
    this.#copyTimer = undefined;
    const send = this.#send;
    const sends =
      send === undefined
        ? this.#notLanded
        : [...this.#notLanded.filter((id) => id !== send.id), send.id];
    const sent = send?.took ?? this.#notLandedTook;
    const copy = copyOf({
      base: this.#base,
      draft: this.#state.draft,
      sends,
      sent,
      maybeSaved: this.#inDoubt,
    });
    return this.#place.keep(copy, this.#stopped);
  }

  // #forgetCopy removes the page's copy once the server holds the draft
  // (CopyPlace.forget).
  #forgetCopy(held: AnyDraft): void {
    window.clearTimeout(this.#copyTimer);
    this.#copyTimer = undefined;
    this.#place.forget(held);
  }

  // #takeGone takes over the latest copy of a page that is gone
  // (CopyPlace.takeGone), but only while this page has nothing the server has
  // not confirmed. The copy becomes this page's own and shows, and the page's
  // next read meets it with the server's draft as the page's own words. Open
  // pages never take each other's copies, so two open tabs meet on the server
  // as two devices do. It says whether it took a copy.
  async #takeGone(): Promise<boolean> {
    const copy = this.#mayTake ? await this.#place.takeGone(() => this.#mayTake) : undefined;
    if (copy === undefined) {
      return false;
    }
    this.#notLanded = copy.sends ?? [];
    this.#notLandedTook = copy.sent as D | undefined;
    this.#doubts.restore(copy.maybeSaved);
    // An empty copy taken over ends whatever is live at its base, as the
    // retry would, and nothing is live there unless the page that kept it
    // emptied it.
    this.#live ||= isEmptyDraft(copy.draft);
    this.#base = copy.base;
    this.#changes += 1;
    this.#out.set({
      draft: copy.draft as D,
      ...(this.#ready ? { status: { kind: "saving" } } : {}),
    });
    this.#out.replaced(copy.draft as D);
    return true;
  }

  // #mayTake says whether the page may take over a gone page's copy. The page
  // must be open, with no unconfirmed change, no conflict, operation, or save
  // in progress, and no send of its words that may still land, since a save
  // of the taken copy would not spend that send. A page with no unconfirmed
  // change has no save in doubt either (SavesInDoubt).
  get #mayTake(): boolean {
    return (
      !this.#stopped &&
      !this.#dirty &&
      !this.#holding &&
      this.#saving === undefined &&
      this.#notLanded.length === 0
    );
  }

  #learn(revision: number): void {
    this.#learned = Math.max(this.#learned, revision);
  }

  // change changes the page's draft; it saves soon, and is kept on the
  // device meanwhile.
  change(update: (current: D) => D): void {
    const next = update(this.#state.draft);
    if (next === this.#state.draft) {
      return;
    }
    this.#changes += 1;
    this.#out.set({ draft: next, notice: undefined });
    // A page gone still hears what its send's answer clears, which settles
    // the copy then (sent), and keeps nothing on a timer.
    if (this.#stopped) {
      return;
    }
    window.clearTimeout(this.#copyTimer);
    this.#copyTimer = window.setTimeout(() => this.#keepCopy(), copyDelay);
    if (!this.#conflict && this.#ready) {
      this.#out.set({ status: { kind: "saving" } });
      this.#scheduleSave(saveDelay);
    }
  }

  // keepUnsent takes what a send or start that landed submitted from the
  // draft, part by part, as it now stands: each part still as submitted
  // goes, and each changed since stays, the next draft (leftAfterSend). The
  // thread page and the new-thread sheet both settle a landed send by it,
  // never emptying the draft after the wait.
  keepUnsent(submitted: D): void {
    this.change((current) => leftAfterSend(current, submitted));
  }

  // removeWhenSaved removes an upload the page dropped from its draft once
  // the server holds the draft without it, so no draft this page saves names
  // an upload it removed.
  removeWhenSaved(upload: string): void {
    this.#out.removing.add(upload);
  }

  #scheduleSave(delay: number): void {
    window.clearTimeout(this.#saveTimer);
    this.#saveTimer = window.setTimeout(() => void this.#save(), delay);
  }

  async #save(): Promise<void> {
    window.clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    // Two callers waiting on one save both find another under way after it
    // and wait for that too, so only one saves at the page's base.
    while (this.#saving !== undefined) {
      await this.#saving;
    }
    if (
      this.#stopped ||
      (this.#changes === this.#confirmed && this.#notLanded.length === 0) ||
      this.#holding
    ) {
      return;
    }
    const draft = this.#state.draft;
    const changes = this.#changes;
    // An empty draft needs no save while no draft can be live. Where a save
    // of the page's may have landed unanswered, the empty save ends it, or
    // moves the key on past it.
    if (isEmptyDraft(draft) && !this.#mayBeLive && this.#notLanded.length === 0) {
      this.#confirm(changes, draft);
      return;
    }
    this.#keepCopy();
    const spending = this.#notLanded;
    const saving = (async () => {
      this.#sending = { changes, draft };
      const outcome = await saveDraft(this.#key, this.#base, draft, this.#csrf(), spending);
      this.#sending = undefined;
      if (outcome.kind === "saved") {
        this.#settled(spending);
        this.#doubts.clear();
        const started = outcome.standing.live && !this.#live;
        this.#learn(outcome.standing.revision);
        this.#base = outcome.standing.revision;
        this.#live = outcome.standing.live;
        this.#confirm(changes, draft);
        // A save that starts a draft tells the page a change landed, so the
        // marks read again as the copy that marked it goes.
        if (started) {
          window.dispatchEvent(new Event(changeLanded));
        }
      } else if (outcome.kind === "conflict") {
        await this.#fetch({ during: true, onFailure: true });
      } else {
        // A save with no answer may have landed all the same.
        if (outcome.kind === "failed") {
          this.#doubts.add(draft);
        }
        this.#out.set({
          status: {
            kind: "pending",
            why: outcome.kind === "refused" ? "refused" : "offline",
            failure: outcome.failure,
          },
        });
      }
    })();
    this.#saving = saving;
    await saving;
    if (this.#saving === saving) {
      this.#saving = undefined;
    }
  }

  // #fence settles what the page owes before a send states its base
  // (settleOwed), and gives the failure that stops the send, if any.
  async #fence(words: D, requestId: string): Promise<unknown> {
    const spending = this.#notLanded;
    const owed = { base: this.#base, sends: spending, sent: this.#notLandedTook };
    const settled = await settleOwed(this.#key, owed, words, this.#csrf(), requestId, this.#doubts);
    if (settled.kind === "saved") {
      this.#settled(spending);
      this.#learn(settled.standing.revision);
      this.#base = settled.standing.revision;
      this.#live = settled.standing.live;
    } else if (settled.kind === "own") {
      this.#learn(settled.revision);
      this.#base = settled.revision;
      this.#live = true;
    } else if (settled.kind === "go") {
      this.#learn(settled.learned);
    } else if (settled.read !== undefined) {
      this.#meet(settled.read);
    }
    return settled.kind === "stopped" ? settled.failure : undefined;
  }

  // #confirm records that the server holds the draft as it stood after the
  // given change, the copy going once nothing changed since and nothing is
  // owed; what is still owed saves after owedDelay.
  #confirm(changes: number, draft: AnyDraft, owedDelay = saveDelay): void {
    this.#confirmed = changes;
    this.#out.held(draft);
    // A send that may yet land still needs a save to spend it, which the
    // page's copy names meanwhile.
    if (this.#dirty) {
      if (this.#stopped) {
        if (this.#keepCopy() && !this.#holding) {
          this.#saveGone();
        }
        return;
      }
      this.#out.set({ status: { kind: "saving" } });
      this.#keepCopy();
      this.#scheduleSave(owedDelay);
    } else {
      this.#forgetCopy(draft);
      this.#out.set({ status: { kind: "saved" } });
    }
  }

  // #fetch reads the server's draft and meets it, unless a save or a send is
  // under way, whose answer meets it instead: from that save itself (during).
  // While a discard is on its way no read is met, but for the one the
  // discard itself asks for once refused (ofDiscard). It reports whether the
  // read matched one of this page's own saves in doubt.
  async #fetch({
    known = false,
    during = false,
    ofDiscard = false,
    onFailure = false,
  } = {}): Promise<boolean> {
    const startedLearned = this.#learned;
    const startedChanges = this.#changes;
    let read: DraftRead;
    try {
      read = await readDraft(this.#key, known ? this.#base : undefined);
    } catch (failure) {
      const stillWaiting =
        onFailure &&
        (this.#state.status.kind === "saving" || this.#state.status.kind === "pending") &&
        (during || this.#saving === undefined) &&
        (ofDiscard || this.#operation === undefined) &&
        this.#learned === startedLearned &&
        this.#changes === startedChanges;
      if (!this.#stopped && (!this.#ready || stillWaiting)) {
        this.#out.set({ status: { kind: "pending", why: "offline", failure } });
        if (this.#dirty) {
          this.#keepCopy();
        }
      }
      return false;
    }
    // An answer older than what the page has learned since it was asked, as
    // when a save, a send, or a discard answered first, says nothing new.
    if (read.revision < this.#learned) {
      return false;
    }
    if (this.#operation?.kind === "discard" && !ofDiscard) {
      this.#readWhileDiscarding = true;
      return false;
    }
    if (
      !this.#stopped &&
      (during || ofDiscard || (this.#saving === undefined && this.#operation === undefined))
    ) {
      return this.#meet(read);
    }
    return false;
  }

  // #meet compares the page's draft with the server's, returning true when it
  // recovered one of this page's own saves in doubt.
  #meet(read: DraftRead): boolean {
    const first = !this.#hasRead;
    this.#hasRead = true;
    this.#learn(read.revision);
    const { status } = this.#state;
    // The last send the page did not know to have landed was sent when the draft
    // ended with its write's request id (sentFrom): what the send took is
    // gone from the draft, and what the page changed besides is a new draft
    // on that revision. Ended by anything else, as a discard elsewhere, the
    // page's words meet the read as any others, which offers the choice.
    // A read holding one of the page's saves that may have landed unanswered
    // is the page's own: its base moves there, and what it holds since saves
    // over it, rather than meeting its own words as another device's.
    // A read at the page's own base may have left before such a save
    // landed, so it settles nothing. The saves in doubt also say whether a
    // newer draft may be the page's own, though none it remembers holds it.
    const doubted = this.#doubts.list();
    // Whether the page held anything of its own as the read came, before the
    // read settled its doubts.
    const unconfirmed = this.#dirty;
    const own = this.#doubts.own(read, this.#base);
    // In a conflict the base stays where it was, so the saves in doubt stay
    // too, until the operator's choice settles them.
    if ((own || read.revision > this.#base) && status.kind !== "conflict") {
      this.#doubts.clear();
    }
    if (own && status.kind !== "conflict") {
      this.#base = read.revision;
      this.#live = true;
      if (sameDraft(this.#key, read.draft as AnyDraft, this.#state.draft)) {
        this.#adopt(read, this.#state.draft, undefined, []);
      } else if (this.#saveTimer === undefined) {
        this.#out.set({ status: { kind: "saving" } });
        this.#scheduleSave(0);
      }
      return true;
    }
    const notLanded = { sends: this.#notLanded, sent: this.#notLandedTook };
    if (sentFrom(notLanded, read)) {
      this.#settled(notLanded.sends.slice(-1));
      const left = leftAfterSend(this.#state.draft, notLanded.sent as D);
      if (isEmptyDraft(left)) {
        this.#adopt(read, this.#empty(), undefined, []);
        return false;
      }
      this.#base = read.revision;
      this.#live = false;
      this.#changes += 1;
      this.#out.set({ draft: left, status: { kind: "saving" } });
      this.#out.replaced(left);
      this.#keepCopy();
      this.#scheduleSave(0);
      return false;
    }
    // The first read of a page holding nothing of its own is simply what it
    // opens with, which replaces what a page that showed meanwhile shows.
    if (first && !unconfirmed) {
      this.#adopt(read, (read.draft as D | undefined) ?? this.#empty(), undefined, []);
      return false;
    }
    if (status.kind === "conflict") {
      if (read.revision !== status.revision) {
        this.#out.set({ status: { ...status, theirs: read.draft, revision: read.revision } });
      }
      return false;
    }
    if (read.revision === this.#base) {
      this.#live = read.live;
      if (!this.#dirty) {
        // Nothing to save: an empty copy taken over found no draft to end.
        this.#forgetCopy(this.#state.draft);
        this.#out.set({ status: { kind: "saved" } });
      } else if (this.#saveTimer === undefined) {
        this.#out.set({ status: { kind: "saving" } });
        this.#scheduleSave(first ? 0 : saveDelay);
      }
      return false;
    }
    const mine = this.#state.draft;
    const theirs = read.draft as D | undefined;
    if (read.live && theirs !== undefined && sameDraft(this.#key, theirs, mine)) {
      this.#adopt(read, mine, undefined, []);
    } else if (
      isEmptyDraft(mine) &&
      !(unconfirmed && read.live && doubted.length >= maxMaybeSaved)
    ) {
      this.#adopt(read, theirs ?? this.#empty(), read.live ? "loaded" : undefined, []);
    } else if (!this.#dirty && !read.live) {
      this.#adopt(read, this.#empty(), "ended", []);
    } else {
      // An end not yet made, meeting a newer draft that may be one of the
      // page's own saves, which the bounded list of saves in doubt may have
      // let go of, is a choice, which those saves keep across a reopening.
      // Only words the server has not confirmed need a copy. A page in
      // conflict with no change of its own shows words the server already
      // held, and a copy of them would later be offered back as new.
      if (isEmptyDraft(mine)) {
        this.#doubts.restore(doubted);
      }
      if (this.#dirty) {
        this.#keepCopy();
      }
      this.#out.set({ status: { kind: "conflict", theirs, revision: read.revision } });
    }
    return false;
  }

  // #adopt takes the server's draft, or what the page holds when the two are
  // the same, at the server's revision, removing the uploads given, which no
  // draft holds any longer. The page hears of it when the draft changed.
  #adopt(
    read: DraftStanding,
    draft: D,
    notice: DraftNotice,
    removing: readonly string[],
    discarded = false,
  ): void {
    const before = this.#state.draft;
    this.#learn(read.revision);
    this.#base = read.revision;
    this.#live = read.live;
    this.#changes += 1;
    this.#out.set({ draft, notice });
    if (draft !== before) {
      this.#out.replaced(draft, discarded);
    }
    // A send still owed after taking the server's draft is spent at once, so
    // the window it may land in stays as short as it can.
    this.#confirm(this.#changes, draft, 0);
    this.#out.dropped(removing);
  }

  // load takes the draft the server holds in place of the page's, in a
  // conflict: the uploads only the page's held go, since the server holds
  // the other draft already.
  load(): void {
    const { status } = this.#state;
    if (status.kind !== "conflict") {
      return;
    }
    const theirs = (status.theirs as D | undefined) ?? this.#empty();
    const kept = new Set(uploadsOf(theirs));
    const removing = uploadsOf(this.#state.draft).filter((upload) => !kept.has(upload));
    const standing = { revision: status.revision, live: status.theirs !== undefined };
    // Taking the server's draft at its revision, the page no longer states a
    // base any earlier save of its could land at.
    this.#doubts.clear();
    this.#adopt(standing, theirs, undefined, removing);
  }

  // keepMine saves the page's draft in place of the server's, in a conflict,
  // leaving the page's draft and files as they are: the uploads only the
  // other draft held go once the server holds the page's.
  keepMine(): void {
    const { status } = this.#state;
    if (status.kind !== "conflict") {
      return;
    }
    if (status.theirs !== undefined) {
      const mine = new Set(uploadsOf(this.#state.draft));
      for (const upload of uploadsOf(status.theirs)) {
        if (!mine.has(upload)) {
          this.#out.removing.add(upload);
        }
      }
    }
    this.#base = status.revision;
    this.#live = status.theirs !== undefined;
    // Saving at the server's revision, the page no longer states a base any
    // earlier save of its could land at.
    this.#doubts.clear();
    // The choice is a change of its own, which the server has yet to hold,
    // though the page's words are the same as before.
    this.#changes += 1;
    this.#out.set({ status: { kind: "saving" } });
    this.#scheduleSave(0);
  }

  // forSend gives the revision a send states of its draft, which it ends,
  // for the write with the request id given, which the draft it ends keeps.
  // A discard on its way is waited for, so the send states the revision it
  // left; the save waiting on its timer is cancelled, since the send ends
  // the draft, the one under way is waited for, and nothing saves until the
  // send is answered (sent or resumed). What it takes is the draft as the
  // operator sent it.
  async forSend(requestId: string): Promise<number> {
    const took = this.#state.draft;
    while (this.#operation !== undefined) {
      await this.#operation.done;
    }
    this.#begin("send");
    const handoffs = this.#handoffs;
    window.clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    while (this.#saving !== undefined) {
      await this.#saving;
    }
    // A base in doubt, or another send that may yet land, is settled before
    // the base is stated (#fence), whatever the page shows or has read;
    // unsettled, the send stops, lest words stay a draft or go twice. This
    // send itself, sent again, the server answers as the same write.
    const owesOther = this.#notLanded.some((id) => id !== requestId);
    const unfenced = this.#doubts.any || owesOther ? await this.#fence(took, requestId) : undefined;
    // A page that went, or whose copy another page took, while the send
    // waited issues nothing: what it owed went with its copy.
    const handedOff = this.#stopped || this.#place.taken || this.#handoffs !== handoffs;
    const failure = handedOff ? new PageWent() : unfenced;
    if (failure !== undefined) {
      this.#end("send");
      throw failure;
    }
    // The copy names the send from now, words the server already held
    // included, so a page that goes before its answer, as browser Back takes
    // it elsewhere, leaves the send for the next page to spend.
    this.#send = { id: requestId, took };
    this.#keepCopy();
    return this.#base;
  }

  // #settled records that sends that did not land, as far as the page knew,
  // can no longer leave its words both sent and a draft: one landed after
  // all, or a save spent them.
  #settled(sends: readonly string[]): void {
    const last = this.#notLanded.at(-1);
    this.#notLanded = this.#notLanded.filter((id) => !sends.includes(id));
    if (last === undefined || sends.includes(last)) {
      this.#notLandedTook = undefined;
    }
  }

  // sent records where the draft stands after a send the server accepted:
  // what the page typed during the send is a new draft, saved on that
  // revision; one written elsewhere since the page's is met as any other.
  sent(standing: DraftStanding): void {
    this.#end("send");
    if (this.#send !== undefined) {
      this.#settled([this.#send.id]);
    }
    this.#send = undefined;
    this.#learn(standing.revision);
    this.#doubts.clear();
    if (this.#stopped) {
      this.#settleGone(standing);
      return;
    }
    if (standing.live) {
      // The send ended nothing: the draft the server holds is newer than the
      // page's, which meets it afresh with what is left of its own.
      this.#out.set({ status: { kind: "saving" } });
      void this.#fetch({ onFailure: true });
      return;
    }
    this.#base = standing.revision;
    this.#live = false;
    this.#out.held(this.#empty());
    if (!this.#dirty || isEmptyDraft(this.#state.draft)) {
      this.#confirmed = this.#changes;
      this.#forgetCopy(this.#empty());
      this.#out.set({ status: { kind: "saved" } });
    } else {
      this.#out.set({ status: { kind: "saving" } });
      this.#scheduleSave(saveDelay);
    }
  }

  // #settleGone settles the copy of a page that went while its send was on
  // its way, as the send's answer says: the words it sent are gone from the
  // copy, and what the send left of the draft is kept and saved without the
  // page, at the revision the send left, in place of its own copy only.
  #settleGone(standing: DraftStanding): void {
    if (!standing.live) {
      this.#base = standing.revision;
      this.#live = false;
      this.#out.held(this.#empty());
    }
    if (isEmptyDraft(this.#state.draft)) {
      this.#forgetCopy(this.#empty());
    } else if (this.#keepCopy()) {
      this.#saveGone();
    }
  }

  // resumed saves again after a send that did not land, as far as the page
  // knows, since one whose answer was lost may have landed all the same: its
  // saves spend that send (#notLanded), and for a page gone, the retry saves
  // its copy, which names it. A send refused as spent (spentRefusal) never
  // lands, so nothing is owed for it.
  resumed({ spent = false }: { spent?: boolean } = {}): void {
    this.#end("send");
    const send = this.#send;
    this.#send = undefined;
    if (send !== undefined && !spent) {
      this.#notLanded = [...this.#notLanded.filter((id) => id !== send.id), send.id].slice(
        -maxPendingSends,
      );
      this.#notLandedTook = send.took;
    }
    // A send refused as spent leaves a page that held only what the server
    // has nothing to keep.
    if (!this.#dirty) {
      this.#forgetCopy(this.#state.draft);
    }
    if (this.#stopped) {
      if (this.#dirty && this.#keepCopy()) {
        this.#saveGone();
      }
      return;
    }
    if (this.#dirty && !this.#conflict) {
      this.#out.set({ status: { kind: "saving" } });
      this.#scheduleSave(saveDelay);
    }
  }

  // readAgain reads the draft again, as after a send refused because its
  // words were saved as a draft that has changed since (spentRefusal), so
  // the page meets the newer one.
  readAgain(): void {
    if (!this.#stopped) {
      void this.#fetch();
    }
  }

  // discard ends the draft at the page's revision. The page empties at once,
  // so what the operator writes while the discard is on its way is a draft
  // of its own, which the discard leaves. Once the discard lands, the uploads
  // the discarded draft held go, and what was written meanwhile, if anything,
  // saves at the revision the discard left; refused because the draft changed
  // elsewhere, the page meets the newer one, removing nothing; unanswered,
  // what the page holds, empty or not, saves later in the discarded draft's
  // place. While a send, another discard, or an unresolved conflict stands
  // it is refused, changing nothing, since the operator must resolve the
  // conflict or let the in-flight operation settle first.
  async discard(): Promise<"discarded" | "conflict" | "failed" | "refused"> {
    if (this.#operation !== undefined || this.#conflict) {
      return "refused";
    }
    this.#begin("discard");
    this.#clearTimers();
    const discarded = this.#state.draft;
    const empty = this.#empty();
    this.#readWhileDiscarding = false;
    this.#changes += 1;
    this.#out.set({ draft: empty, status: { kind: "saving" }, notice: undefined });
    this.#out.replaced(empty, true);
    while (this.#saving !== undefined) {
      await this.#saving;
    }
    // The discard moves the key on whatever it ends, so no save the page sent
    // before at its base lands after it. Refused, the server moved on; a read
    // finding the page's own save there moves the base, and the page's words,
    // emptied, save over it (#meet).
    const outcome = await discardDraft(this.#key, this.#base, this.#csrf());
    const meanwhile = this.#state.draft;
    if (outcome.kind === "saved") {
      this.#end("discard");
      const kept = new Set(uploadsOf(meanwhile));
      const removing = uploadsOf(discarded).filter((upload) => !kept.has(upload));
      this.#discarded(outcome.standing, meanwhile, removing);
      return "discarded";
    }
    if (outcome.kind === "conflict") {
      // The discard's operation lasts until the page has met the newer draft.
      const own = await this.#fetch({ ofDiscard: true, onFailure: true });
      if (own) {
        const kept = new Set(uploadsOf(this.#state.draft));
        for (const upload of uploadsOf(discarded)) {
          if (!kept.has(upload)) {
            this.#out.removing.add(upload);
          }
        }
      }
      this.#end("discard");
      if (this.#stopped && this.#dirty && this.#keepCopy()) {
        this.#saveGone();
      }
      return "conflict";
    }
    this.#end("discard");
    if (this.#stopped) {
      if (this.#dirty && this.#keepCopy()) {
        this.#saveGone();
      }
      return "failed";
    }
    this.#out.set({ status: { kind: "pending", why: "offline", failure: outcome.failure } });
    this.#keepCopy();
    return "failed";
  }

  // #discarded settles a discard that landed: the page holds what was
  // written meanwhile, at the revision the discard left, saving it as any
  // change. The answer is the newest the page knows, since no read was met
  // while it was on its way, and the page reads again if one came meanwhile.
  #discarded(standing: DraftStanding, meanwhile: D, removing: readonly string[]): void {
    // The key moved on past the page's base, so no save of the page's from
    // before can land now.
    this.#doubts.clear();
    if (isEmptyDraft(meanwhile)) {
      this.#adopt(standing, meanwhile, undefined, removing);
    } else {
      this.#learn(standing.revision);
      this.#base = standing.revision;
      this.#live = standing.live;
      this.#out.dropped(removing);
      if (this.#stopped) {
        if (this.#keepCopy()) {
          this.#saveGone();
        }
        return;
      }
      this.#keepCopy();
      this.#out.set({ status: { kind: "saving" } });
      this.#scheduleSave(saveDelay);
    }
    if (this.#readWhileDiscarding && !this.#stopped) {
      void this.#fetch();
    }
  }
}
