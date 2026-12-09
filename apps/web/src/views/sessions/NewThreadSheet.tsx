import {
  isEmptyNewThreadDraft,
  namesAny,
  type NewThreadDraft,
  type SessionSummary,
  type ThreadCreateInput,
  threadTitle,
  type WebThreadStartInput,
  type WebWriteResult,
} from "@wayfarerlabs/agention-api";
import { type ClipboardEvent, type ReactNode, useId, useMemo, useRef, useState } from "react";
import { request, sessionPath } from "../../api.ts";
import {
  attachmentsOf,
  attachPasted,
  expireRefused,
  sendWait,
  useFilesInDraft,
} from "../../attach/attach.ts";
import { AttachButton } from "../../attach/AttachButton.tsx";
import { useFileDrop } from "../../attach/drop.tsx";
import { AttachList } from "../../attach/AttachList.tsx";
import { Failure, focusLeftWith, PathParts, Sheet } from "../../components.tsx";
import { newRequestId, useAction, useStillOpen } from "../../data.ts";
import { newThreadKey } from "../../drafts/device.ts";
import { SentBefore } from "../../drafts/saves-in-doubt.ts";
import { settleDraftSend } from "../../drafts/send.ts";
import { spentRefusal } from "../../drafts/sync.ts";
import { DraftStatusLine } from "../../drafts/DraftStatus.tsx";
import { useDraft } from "../../drafts/use-draft.ts";
import { type Absence, AbsenceReason, absenceOf } from "../../format.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { navigate } from "../../router.tsx";
import { threadHref } from "../../routes.ts";
import { useDictationInto, useVoiceOn } from "../../voice/Dictation.tsx";
import { CodeLinksButton, CodeLinksField, useCodeLinksControl } from "../thread/CodeLinksField.tsx";
import { blank, draftProblems, failureAt } from "../thread/writer.ts";
import { useKeptDraft } from "./KeptDraftNotice.tsx";
import { emptyNewThreadDraft } from "./new-thread-draft.ts";

// The new-thread sheet: the operator starts a thread on a session with a
// title and a first message, its text, optional detail, the files it carries,
// and the pull requests and branches it names, any of which the message
// needs, in a modal dialog that rises from the bottom on a phone as the
// filter sheet does. Its message and Details boxes work as the composer's
// do: Attach and a paste of images add files, each uploaded to the session
// as it is added, which Send waits for, the git control adds pull requests
// and branches as the composer's does, and while voice is on, dictation
// puts its text in the box that last had focus; Send waits for a recording
// too, until its text is in or it is discarded. The session stays the
// thread's requester, so the sheet has no asks. When the session is not
// likely to see the thread soon, the sheet says so, what it waits on and
// why, following the session as the view refreshes. What it holds is the
// session's new thread's draft, which the server keeps, one for each
// session: closing the sheet, by Close or any other way it goes, keeps it,
// files and all, for the next time it opens, on any device, Close and
// Escape leaving a notice on the page beneath that says so, with Discard
// draft (KeptDraftNotice), and Discard draft drops it. Send opens the new
// thread, which ends the draft. While a start is on its way the sheet holds
// still: it neither closes nor takes files or dictation, so nothing added is
// left behind. While dictation is
// under way the sheet does not close either, since closing would drop the
// recording or its transcript: Close, Escape, and a back gesture wait until
// its text is in or it is discarded. A start on its way yields to a second
// back gesture, which a page may not refuse, as leaving it any other way
// does, so a start that hangs never traps the operator in the sheet.

// awaited says what a session away waits on before it sees a new thread, by
// why it is away: a quiet session may not have ended, and may yet look.
const awaited: Record<Absence["kind"], string> = {
  stopped: "until it is started again",
  quiet: "soon",
  credential: "until you approve a registration for it",
};

// titleProblem says why a title cannot be sent, in the API's words for the
// rule it breaks, once anything is typed.
function titleProblem(title: string): string | undefined {
  const read = threadTitle.safeParse(title);
  return title === "" || read.success
    ? undefined
    : `The title ${read.error.issues[0]?.message ?? "cannot be used"}.`;
}

// NewThreadSheet opens as it mounts, with focus on its heading, so a phone's
// keyboard does not rise over the warning; onClose runs once it closes
// without sending, by Close or Escape. What is typed before the draft is
// read meets it as any copy does (useDraft). unlisted says the latest list
// of sessions left the session out, so session is only as it last was and
// the sheet says its current state is not known, rather than vouching for
// it.
export function NewThreadSheet({
  agent,
  session,
  unlisted = false,
  onClose,
}: {
  agent: string;
  session: SessionSummary;
  unlisted?: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const sheet = useRef<HTMLDialogElement>(null);
  const draft = useDraft<NewThreadDraft>(newThreadKey(agent, session.session), emptyNewThreadDraft);
  const { holder } = draft;
  const target = useMemo(() => ({ agent, session: session.session }), [agent, session.session]);
  const { files } = useFilesInDraft(holder, target);
  const { title, text, detail, pull_requests: pullRequests, branches } = draft.draft;
  const codeLinks = useCodeLinksControl({ pull_requests: pullRequests, branches }, (update) =>
    holder.change(update),
  );
  const setPart = (part: "title" | "text" | "detail") => (value: string) =>
    holder.change((current) => (current[part] === value ? current : { ...current, [part]: value }));
  const setTitle = setPart("title");
  const setText = setPart("text");
  const setDetail = setPart("detail");
  const attach = useRef<HTMLButtonElement>(null);
  const titleBox = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const detailBox = useRef<HTMLTextAreaElement>(null);
  const send = useAction();
  const stillOpen = useStillOpen();
  const keptDraft = useKeptDraft();
  // A retry keeps its request id while what it sends is unchanged, so a
  // start that landed though its answer was lost is not made twice.
  const attempt = useRef<{ content: string; requestId: string }>(undefined);

  const absence = absenceOf({
    state: session.status?.state,
    outcome: session.status?.outcome,
    presence: session.presence,
    credential_active: session.registrations.length > 0,
  });
  // What is wrong with each field as typed, and then what the server refused
  // of it, until the field changes.
  const drafted = { title: titleProblem(title), ...draftProblems({ text, detail }) };
  const refused = (field: string) => failureAt(send.failure, field);
  const atField = ["title", "text", "detail"].some((field) => refused(field) !== undefined);
  const { attachments, ids: fileIds } = attachmentsOf(files.files);
  // Whether dictation is under way: opening the microphone, recording,
  // transcribing or awaiting Retry.
  const [dictating, setDictating] = useState(false);
  // What keeps Send waiting, beside what each field says: the files,
  // dictation, or a discard on its way.
  const waiting =
    sendWait(files.files, dictating) ??
    (draft.operation === "discard" ? "Waiting for the discard to finish." : undefined);
  const ready =
    waiting === undefined &&
    !blank(title) &&
    (!blank(text) || attachments.length > 0 || namesAny(draft.draft)) &&
    drafted.title === undefined &&
    drafted.text === undefined &&
    drafted.detail === undefined;
  // Whether Send can start the thread now, by click or by its shortcut.
  const canSend = !send.pending && ready && draft.operation === undefined;
  const edit = (set: (value: string) => void) => (value: string) => {
    send.clear();
    set(value);
  };
  // Files dropped anywhere on the sheet join the message's, while Attach
  // can.
  const drop = useFileDrop(files, send.pending);
  const pasted = attachPasted(files);
  const paste = (event: ClipboardEvent<HTMLElement>) => {
    if (!send.pending) {
      pasted(event);
    }
  };
  const voiceOn = useVoiceOn();
  const { dictation, focused } = useDictationInto({
    boxes: { text: textBox, detail: detailBox },
    first: "text",
    set: (which, value) => edit(which === "detail" ? setDetail : setText)(value),
    disabled: send.pending,
    onActive: setDictating,
  });
  const submit = async () => {
    // Only while Send can: a discard on its way holds it too, as the draft's
    // holder takes one at a time.
    if (!canSend) {
      return;
    }
    const sentFiles = fileIds;
    const content: Omit<ThreadCreateInput, "request_id"> = {
      title,
      ...(blank(text) ? {} : { text }),
      ...(blank(detail) ? {} : { detail }),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(pullRequests.length === 0 ? {} : { pull_requests: pullRequests }),
      ...(branches.length === 0 ? {} : { branches }),
    };
    const written = JSON.stringify(content);
    if (attempt.current?.content !== written) {
      attempt.current = { content: written, requestId: newRequestId() };
    }
    const { requestId } = attempt.current;
    // The start states the draft's revision, which it ends, keeping the
    // start's request id.
    let spent = false;
    // Whether a start the sheet's page left on its way, as browser Back took
    // it elsewhere, proved to have landed before this one went (SentBefore).
    let sentBefore = false;
    const threadId = await settleDraftSend(holder, files, sentFiles, async () => {
      const result = await send.run(async (csrf) => {
        let revision: number;
        try {
          revision = await holder.forSend(requestId);
        } catch (failure) {
          // An earlier start of these words landed, and the draft holds
          // what it did not take: nothing left, the sheet closes; words
          // changed since stay, with the refusal saying why.
          if (failure instanceof SentBefore && isEmptyNewThreadDraft(holder.snapshot().draft)) {
            sentBefore = true;
            return undefined;
          }
          throw failure;
        }
        const body: WebThreadStartInput = {
          ...content,
          request_id: requestId,
          draft_revision: revision,
        };
        try {
          return await request<WebWriteResult>(
            "POST",
            sessionPath(agent, session.session, "/threads"),
            { csrf, body },
          );
        } catch (failure) {
          expireRefused(files, failure, sentFiles);
          // A request id a save spent lands no more as the sheet states it
          // (spentRefusal): the sheet reads its draft again, and the start
          // goes as a new write.
          if (spentRefusal(failure)) {
            attempt.current = undefined;
            spent = true;
          }
          throw failure;
        }
      });
      if (result === undefined) {
        return { kind: "resumed", spent };
      }
      return { kind: "sent", standing: result.draft, value: result.thread_id };
    });
    if (threadId !== undefined) {
      if (stillOpen()) {
        navigate(threadHref(threadId));
      }
    } else if (sentBefore) {
      // That start's thread is the one these words started, so the sheet
      // closes, its draft settled as sent with nothing left, and sends
      // nothing more.
      attempt.current = undefined;
      sheet.current?.close();
    }
  };
  const holding = !isEmptyNewThreadDraft(draft.draft) || files.files.length > 0;
  // Its shortcut, within it: Send, as the composer's.
  const keys = useFieldShortcuts("New thread", { sendNewThread: () => void submit() });

  return (
    <Sheet
      sheet={sheet}
      heading="New thread"
      onClose={() => {
        // What the draft holds as the sheet closes, files still uploading
        // aside, since closing stops them. A start that went through ended
        // it, so it holds nothing then. One still on its way, which a back
        // gesture lets the sheet go during, leaves no notice: the start
        // settles the draft, and a holder taking it up meanwhile would spend
        // the start's request before it lands.
        const now = holder.snapshot();
        if (now.operation !== "send" && !isEmptyNewThreadDraft(now.draft)) {
          keptDraft.keep(agent, session.session);
        }
        onClose();
      }}
      held={send.pending || dictating}
      heldThroughBack={dictating}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={keys}
      drop={drop}
      foot={
        <>
          <div className="sheet-tools">
            <AttachButton draft={files} attach={attach} disabled={send.pending} />
            <CodeLinksButton control={codeLinks} disabled={send.pending} />
            {voiceOn && dictation.controls}
          </div>
          {/* A recording has its own Discard, so this one waits until the
              recording is done with. */}
          {holding && !dictation.busy && (
            <button
              type="button"
              className="secondary"
              disabled={
                send.pending || draft.operation !== undefined || draft.status.kind === "conflict"
              }
              onClick={(event) => {
                const pressed = event.currentTarget;
                void holder.discard();
                // Discarding empties the sheet at once, taking this button with it,
                // so focus moves to Title rather than falling behind the sheet.
                if (holder.snapshot().operation === "discard" && focusLeftWith(pressed)) {
                  titleBox.current?.focus();
                }
              }}
            >
              Discard draft
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={send.pending || dictating}
            aria-describedby={dictating ? `${id}-hold` : undefined}
            onClick={() => sheet.current?.close()}
          >
            Close
          </button>
          <button
            type="submit"
            disabled={!canSend}
            aria-describedby={waiting === undefined ? undefined : `${id}-hold`}
          >
            Send
          </button>
        </>
      }
    >
      <p className="muted">
        To{" "}
        <PathParts
          place={[
            ["agent", agent],
            ["session", session.session],
          ]}
        />
        {session.status?.title !== undefined && ` · ${session.status.title}`}
      </p>
      {unlisted ? (
        <p className="notice warning">
          The latest list of sessions leaves this session out, so whether it will see the thread
          soon is not known.
        </p>
      ) : (
        absence !== undefined && (
          <p className="notice warning">
            This session is not likely to see the thread {awaited[absence.kind]}:{" "}
            <AbsenceReason absence={absence} />. The thread shows as stranded until the session
            reads it.
          </p>
        )
      )}
      <Field
        id={`${id}-title`}
        label="Title"
        error={drafted.title ?? refused("title")}
        control={(attributes) => (
          <input
            {...attributes}
            ref={titleBox}
            value={title}
            onChange={(event) => edit(setTitle)(event.target.value)}
          />
        )}
      />
      <Field
        id={`${id}-text`}
        label="Message"
        hint="Markdown. The agent reads it as your words at its terminal."
        error={drafted.text ?? refused("text")}
        control={(attributes) => (
          <textarea
            {...attributes}
            ref={textBox}
            rows={4}
            value={text}
            onFocus={() => focused("text")}
            onChange={(event) => edit(setText)(event.target.value)}
            onPaste={paste}
          />
        )}
      />
      <Field
        id={`${id}-detail`}
        label="Details"
        hint="Optional. Markdown, shown folded under the message."
        error={drafted.detail ?? refused("detail")}
        control={(attributes) => (
          <textarea
            {...attributes}
            ref={detailBox}
            rows={4}
            value={detail}
            onFocus={() => focused("detail")}
            onChange={(event) => edit(setDetail)(event.target.value)}
            onPaste={paste}
          />
        )}
      />
      <AttachList draft={files} attach={attach} disabled={send.pending} />
      <CodeLinksField control={codeLinks} disabled={send.pending} />
      <DraftStatusLine state={draft} holder={holder} hasDraft={holding} />
      {waiting !== undefined && (
        <p id={`${id}-hold`} className="hint">
          {waiting}
        </p>
      )}
      {voiceOn && dictation.problem}
      {voiceOn && dictation.said}
      <Failure failure={atField ? undefined : send.failure} />
    </Sheet>
  );
}

// What a field gives its control: its id, and whether and why what it holds
// cannot be sent.
interface ControlAttributes {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

// Field is one of the sheet's fields: its label, a hint when it has one, the
// control, and why what it holds cannot be sent, when it cannot, each tied
// to the control.
function Field({
  id,
  label,
  hint,
  error,
  control,
}: {
  id: string;
  label: string;
  hint?: string;
  error: string | undefined;
  control: (attributes: ControlAttributes) => ReactNode;
}) {
  const describedBy = [
    ...(hint === undefined ? [] : [`${id}-hint`]),
    ...(error === undefined ? [] : [`${id}-error`]),
  ].join(" ");
  return (
    <>
      <label htmlFor={id}>{label}</label>
      {hint !== undefined && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {control({
        id,
        ...(error === undefined ? {} : { "aria-invalid": true }),
        ...(describedBy === "" ? {} : { "aria-describedby": describedBy }),
      })}
      {error !== undefined && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
