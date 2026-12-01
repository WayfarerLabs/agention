import { describeFailure } from "../api.ts";
import type { AnyDraft } from "./device.ts";
import { type DraftState, pendingTooLarge } from "./draft-state.ts";
import type { DraftHolder } from "./holder.ts";

// DraftStatusLine says how a draft stands, beside the writer's boxes: saved,
// saving, or kept on this device only, and why; what changed it from
// elsewhere; and, when the server holds a draft other than the one the page's
// builds on, the choice between them, the page's words kept until it is
// made.
export function DraftStatusLine<D extends AnyDraft>({
  state,
  holder,
  hasDraft,
}: {
  state: DraftState<D>;
  holder: DraftHolder<D>;
  // Whether the page holds anything of a draft, which Saved speaks for.
  hasDraft: boolean;
}) {
  const { status, notice } = state;
  if (status.kind === "conflict") {
    return (
      <div className="notice warning draft-conflict" role="alert">
        <p>
          {status.theirs === undefined
            ? "This draft was sent or discarded on another device or tab. Your words here are kept until you choose."
            : "This draft changed on another device or tab. Your words here are kept until you choose."}
        </p>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => holder.load()}>
            {status.theirs === undefined ? "Drop mine" : "Load it"}
          </button>
          <button type="button" className="secondary" onClick={() => holder.keepMine()}>
            Keep mine
          </button>
        </div>
      </div>
    );
  }
  const said =
    notice === "loaded"
      ? "Loaded the draft from another device or tab."
      : notice === "ended"
        ? "This draft was sent or discarded on another device or tab."
        : status.kind === "pending"
          ? pendingTooLarge(status)
            ? "Not saved yet: too large to save, so kept on this device only."
            : status.failure === undefined
              ? "Not saved yet: kept on this device."
              : `Not saved yet: kept on this device. ${describeFailure(status.failure)}`
          : !hasDraft
            ? undefined
            : status.kind === "saving"
              ? "Saving draft"
              : status.kind === "saved"
                ? "Draft saved"
                : undefined;
  return said === undefined ? null : (
    <p className="hint draft-status" aria-live="polite">
      {said}
    </p>
  );
}
