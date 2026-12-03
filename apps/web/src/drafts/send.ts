import type { DraftStanding } from "@wayfarerlabs/agention-api";
import type { DraftFiles } from "../attach/attach.ts";
import type { AnyDraft } from "./device.ts";
import type { DraftHolder } from "./holder.ts";

// The outcome of a write sent from a draft: either the server accepted it, or
// the send did not land and the holder should resume saving.
export type DraftSendOutcome<T> =
  | {
      kind: "sent";
      standing: DraftStanding;
      value: T;
      // Runs after files.sent and holder.keepUnsent, before holder.sent.
      beforeSent?: () => void;
    }
  | {
      kind: "resumed";
      spent?: boolean;
    };

// settleDraftSend runs a send backed by a DraftHolder, keeping both composers
// to the same invariant: sentFiles are held across the send, holder.forSend is
// always closed by holder.sent or holder.resumed, sent files leave DraftFiles
// before keepUnsent judges what remains, and a spent refusal re-reads the newer
// server draft. Returns the sent value when the write landed, or undefined.
export async function settleDraftSend<D extends AnyDraft, T>(
  holder: DraftHolder<D>,
  files: Pick<DraftFiles, "carry" | "sent">,
  sentFiles: readonly number[],
  run: () => Promise<DraftSendOutcome<T>>,
): Promise<T | undefined> {
  const submitted = holder.snapshot().draft;
  let answered = false;
  try {
    const outcome = await files.carry(sentFiles, run, (each) => each.kind === "sent");
    if (outcome.kind === "sent") {
      files.sent(sentFiles);
      holder.keepUnsent(submitted);
      outcome.beforeSent?.();
      answered = true;
      holder.sent(outcome.standing);
      return outcome.value;
    }
    answered = true;
    holder.resumed(outcome.spent === undefined ? {} : { spent: outcome.spent });
    if (outcome.spent) {
      holder.readAgain();
    }
    return undefined;
  } finally {
    if (!answered) {
      holder.resumed();
    }
  }
}
