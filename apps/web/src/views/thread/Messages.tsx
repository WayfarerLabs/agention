import {
  carriesAPart,
  type Message,
  type Reference,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import {
  type Dispatch,
  type RefCallback,
  type SetStateAction,
  useEffect,
  useId,
  useState,
} from "react";
import { describeFailure } from "../../api.ts";
import { Status, ThreadTitle } from "../../components.tsx";
import { MenuItem, OptionsMenu } from "../../OptionsMenu.tsx";
import { CopyButton, useCopy } from "../../copy.tsx";
import { Icon, Mark } from "../../icons.tsx";
import { authorName, messageName, otherLabel, quoted, Time } from "../../format.tsx";
import { ExternalLink, type FileLinks, liveUrl, Markdown } from "../../markdown/Markdown.tsx";
import { ThreadLink } from "../../opening-threads.tsx";
import { threadHref } from "../../routes.ts";
import {
  speak,
  speechSupported,
  stopSpeaking,
  useSpeaking,
  useSpeechFailed,
  wordsOf,
} from "../../voice/speech.ts";
import { AnswerWords, AskCard } from "./AskCard.tsx";
import { MessageCodeLinks } from "./CodeLinks.tsx";
import { type FinishDestination, finishArrow, finishPlace } from "./finishing.ts";
import { markdownOf } from "./message-markdown.ts";
import { FileNames, useMessageFiles } from "./files/FileList.tsx";
import type { Staged, ThreadTarget } from "./writer.ts";

// A thread's messages, each as it reads now: a replaced message collapses to
// a line naming its replacement, each ask is a card with its number and
// state, and each answer and withdrawal names the ask it answers or
// withdraws.

// What the operator, the audience, can do from a message: write answers on
// its asks, change the answers a message of theirs carries, edit a message of
// their own, mark the thread unread from it, or archive through it. Answers on
// several asks' cards go together, up to what one message carries. A change
// or an edit loads the whole message it replaces, so it needs an empty
// composer, and while one is staged nothing else can be started.
interface MessageActions {
  staged: Staged | undefined;
  stage: Dispatch<SetStateAction<Staged | undefined>>;
  // Whether the composer holds a draft: text, or something staged.
  drafting: boolean;
  // Whether a change or an edit is loading the messages it needs.
  loading: boolean;
  // Why the server refused the own words of the answer to an ask last sent.
  wordsFailure(ask: number): string | undefined;
  // Whether to offer dictation, into an ask's own words as in the composer.
  voiceOn: boolean;
  // Whether the composer's message is on its way, which dictation waits for,
  // since the draft it would be for may be the one sent.
  writing: boolean;
  // How many drafts the composer has ended, sent or discarded, so a
  // transcript for a draft that ended while it was recorded goes nowhere.
  draftsEnded(): number;
  // send sends what the composer holds, the answers on the asks' cards with
  // it, while its Send can: in place, as the Send strip's Send does, while
  // the strip shows, and as the composer's Send shortcut does otherwise.
  send(): void;
  // Told when an ask's card starts recording its own words, and when it has
  // none left, which holds the composer's draft open as its own does.
  recording(ask: number, active: boolean): void;
  // changeAnswers turns every card a message of the operator's answered back
  // into choices, as a replacement of that message.
  changeAnswers(message: Message): void;
  edit(message: Message): void;
  // markUnread marks the thread unread from a message, and finishes the
  // thread, going where finishing goes.
  markUnread(message: Message): void;
  // archiveThrough archives a message and every earlier one, staying on the
  // page, but through the latest, finishing the thread as Archive all does.
  archiveThrough(message: Message): void;
  // Where finishing the thread goes, and the message from which archiving
  // through finishes it.
  finishTo: FinishDestination;
  finishesThrough: number;
  // Why archiving through a message must wait, while it must: an ask open to
  // the operator in it or before it.
  archiveHint(message: Message): string | undefined;
  // How far the operator has archived the thread.
  archivedThrough: number;
  // Whether the page is on its way elsewhere, as while a mark is under way,
  // which holds marking unread and archiving.
  leaving: boolean;
  // Which mark from a message failed, and why, shown by that message.
  markFailure?: { seq: number; action: string; failure: unknown } | undefined;
}

const replacementHint =
  "Available when the message box and Details are empty, and nothing is attached or staged.";

// mine says whether the operator wrote a message: they are the one person.
export const mine = (message: Message) => message.author.kind === "person";

export interface MessageContext {
  target: ThreadTarget;
  // The list the page returns to, whose order and grouping the lists a
  // message's pull requests and branches lead to keep.
  origin: ThreadsView;
  // A message on screen, by its sequence.
  find(seq: number): Message | undefined;
  actions?: MessageActions | undefined;
  // The latest message the agent has read, when known.
  agentRead?: number | undefined;
  // The message the page's address names, which is marked as its target.
  addressed?: number | undefined;
  // Whether the messages are a printed copy of the thread's: each shows its
  // details and its pull requests and branches unfolded, and its files by
  // name, and no element takes an id the page finds its own messages by.
  printed?: true | undefined;
}

// MessageDetail is a message's detail, folded into one Details line under
// its text that opens it in place. Folded, the detail is not parsed: a long
// detail parses in a worker for up to seconds, so the page parses only the
// details the operator opens. Its links may name the message's own files.
function MessageDetail({
  seq,
  detail,
  files,
  open,
  setOpen,
}: {
  seq: number;
  detail: string;
  files: FileLinks | undefined;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="detail">
      <button
        type="button"
        className="quiet detail-fold"
        aria-label={`Details of message ${seq}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="expand" />
        Details
      </button>
      {open && (
        <div id={id} className="detail-body">
          <Markdown text={detail} files={files} />
        </div>
      )}
    </div>
  );
}

// References lists links to things outside Agention and to other threads of
// the session, each led by its number, as in "#123 Release checklist". Only a
// URL that passes the link rule is live.
export function References({ references }: { references: Reference[] }) {
  return (
    <ul className="references">
      {references.map((reference, index) => {
        const url = reference.url === undefined ? undefined : liveUrl(reference.url);
        return (
          <li key={index}>
            {url !== undefined ? (
              <ExternalLink url={url} text={reference.label}>
                {reference.label}
              </ExternalLink>
            ) : reference.thread_id !== undefined ? (
              <ThreadLink id={reference.thread_id}>
                <ThreadTitle thread={{ id: reference.thread_id, title: reference.label }} />
              </ThreadLink>
            ) : (
              reference.label
            )}
            {reference.identifier !== undefined && (
              <>
                {" "}
                <code>{reference.identifier}</code>
              </>
            )}
            {url !== undefined && reference.thread_id !== undefined && (
              <>
                {" "}
                <ThreadLink id={reference.thread_id}>#{reference.thread_id}</ThreadLink>
              </>
            )}
            {url === undefined && reference.url !== undefined && <> {reference.url}</>}
          </li>
        );
      })}
    </ul>
  );
}

// An answer as a message carries it.
type AnswerRead = NonNullable<Message["answers"]>[number];

// answered says what an answer chose in the card's terms, after the message
// that carries it: the suggestions it picked, with notes when its words go
// beside them, or Other when its words go instead; the words follow beneath.
// On an ask without suggestions, the words follow alone.
function answered(answer: Pick<AnswerRead, "labels" | "text">, suggested: boolean): string {
  if (answer.labels !== undefined) {
    return `: ${quoted(answer.labels)}${answer.text === undefined ? "." : ", with notes"}`;
  }
  return suggested && answer.text !== undefined ? `: ${otherLabel}` : ":";
}

// focusedMessage gives the sequence of the message that holds focus, itself
// or within it, if one does.
export function focusedMessage(): number | undefined {
  const seq = document.activeElement?.closest<HTMLElement>("article.message")?.dataset.seq;
  return seq === undefined ? undefined : Number(seq);
}

// One answer a message carries: which ask it answers, and what it chose in
// the card's terms, with its own words beneath. The ask, when the page holds
// it, says whether it suggested answers; an answer that picked one shows that
// it did.
function AnswerEvent({
  answer,
  find,
}: {
  answer: AnswerRead;
  find: (seq: number) => Message | undefined;
}) {
  const asked = find(answer.ask_seq)?.asks?.find((each) => each.number === answer.ask);
  const suggested = answer.labels !== undefined || (asked?.suggestions.length ?? 0) > 0;
  return (
    <>
      <p className="event">
        {answer.declined
          ? `Declined ask ${answer.ask}.`
          : `Answered ask ${answer.ask}${answered(answer, suggested)}`}
      </p>
      {answer.text !== undefined && <AnswerWords text={answer.text} />}
      {!answer.ask_live && (
        <p className="event">Ask {answer.ask} has since been revised or retracted.</p>
      )}
    </>
  );
}

// What a message does besides its text: replace or retract another, answer
// asks, withdraw asks, set the topic, settle the thread.
function Events({ message, context }: { message: Message; context: MessageContext }) {
  const replaces =
    message.replaces === undefined ? undefined : messageName(context.target.id, message.replaces);
  return (
    <>
      {replaces !== undefined && (
        <p className="event">
          {!carriesAPart(message) ? `Retracted ${replaces}.` : `Replaces ${replaces}.`}
        </p>
      )}
      {message.answers?.map((answer) => (
        <AnswerEvent key={answer.ask} answer={answer} find={context.find} />
      ))}
      {message.withdrawals?.map((withdrawal) => (
        <p key={withdrawal.ask} className="event">
          Withdrew ask {withdrawal.ask}: {withdrawal.reason}
        </p>
      ))}
      {message.topic !== undefined && <p className="event">Set the topic to “{message.topic}”.</p>}
      {message.settles === true && <p className="event settles">Settled the thread.</p>}
    </>
  );
}

// Which message's options menu is open, of the messages shown, so only one
// is open at a time.
interface OpenMenu {
  open: number | undefined;
  set(update: (open: number | undefined) => number | undefined): void;
}

interface Option {
  label: string;
  // Where it finishes the thread for, as its arrow and its name say.
  finishes?: FinishDestination | undefined;
  disabled: boolean;
  // Whether it replaces the message, and so waits for an empty composer.
  replaces: boolean;
  // Why it must wait for something else, while it must.
  hint?: string | undefined;
  choose(): void;
}

// offersMarks says whether a message offers the marks made from it, Mark
// unread from here and Archive through here: while it is live and the
// archive mark has not reached it.
export const offersMarks = (message: Message, archivedThrough: number) =>
  message.live && message.seq > archivedThrough;

// optionsOf lists what the operator can do from a live message: mark the
// thread unread from it and archive through it, until the archive mark
// reaches it; change the answers it carries while any ask they answer is
// live and they are not already being changed; and edit any other message of
// theirs, which drops answers to asks since revised or retracted.
function optionsOf(message: Message, actions: MessageActions): Option[] {
  const held = actions.drafting || actions.loading;
  const changing = actions.staged?.kind === "answers" && actions.staged.replaces === message.seq;
  const answersLive = message.answers?.some((answer) => answer.ask_live) === true;
  const changeable = answersLive && mine(message) && !changing;
  const archiveHint = actions.archiveHint(message);
  return [
    ...(!offersMarks(message, actions.archivedThrough)
      ? []
      : [
          {
            label: "Mark unread from here",
            finishes: actions.finishTo,
            disabled: actions.leaving,
            replaces: false,
            choose: () => actions.markUnread(message),
          },
          {
            label: "Archive through here",
            finishes: message.seq >= actions.finishesThrough ? actions.finishTo : undefined,
            disabled: actions.leaving || archiveHint !== undefined,
            replaces: false,
            hint: archiveHint,
            choose: () => actions.archiveThrough(message),
          },
        ]),
    ...(mine(message) && !answersLive
      ? [{ label: "Edit", disabled: held, replaces: true, choose: () => actions.edit(message) }]
      : []),
    ...(changeable
      ? [
          {
            label: "Change answer",
            disabled: held,
            replaces: true,
            choose: () => actions.changeAnswers(message),
          },
        ]
      : []),
  ];
}

// useReadAloud gives a message's Read aloud option where the browser can
// speak, which reads Stop while that message is being read, and whether the
// device could not read it.
function useReadAloud(
  message: Message,
  target: ThreadTarget,
): { options: Option[]; failed: boolean } {
  const speaking = useSpeaking();
  const failed = useSpeechFailed();
  if (!speechSupported()) {
    return { options: [], failed: false };
  }
  const key = messageName(target.id, message.seq);
  const options: Option[] = [
    speaking === key
      ? { label: "Stop", disabled: false, replaces: false, choose: stopSpeaking }
      : {
          label: "Read aloud",
          disabled: false,
          replaces: false,
          choose: () => speak(key, (signal) => wordsOf(message, signal)),
        },
  ];
  return { options, failed: failed === key };
}

// MessageOptions is a message's options menu, on a message that offers any,
// each option saying why it waits while it must.
function MessageOptions({
  message,
  options,
  drafting,
  menu,
}: {
  message: Message;
  options: Option[];
  // Whether the composer holds a draft, which options that replace the
  // message wait on.
  drafting: boolean;
  menu: OpenMenu;
}) {
  const id = useId();
  const { seq } = message;
  const { set } = menu;
  const waiting = drafting && options.some((option) => option.replaces);
  return (
    <OptionsMenu
      label={`Options for message ${seq}`}
      open={menu.open === seq}
      setOpen={(open) => set((current) => (open ? seq : current === seq ? undefined : current))}
      notes={
        <>
          {options.map(
            (option, index) =>
              option.hint !== undefined && (
                <p key={option.label} id={`${id}-hint-${index}`} className="hint">
                  {option.hint}
                </p>
              ),
          )}
          {waiting && (
            <p id={`${id}-hint`} className="hint">
              {replacementHint}
            </p>
          )}
        </>
      }
    >
      {options.map((option, index) => (
        <MenuItem
          key={option.label}
          disabled={option.disabled}
          describedBy={
            option.hint !== undefined
              ? `${id}-hint-${index}`
              : option.replaces && waiting
                ? `${id}-hint`
                : undefined
          }
          onChoose={option.choose}
          {...(option.finishes === undefined
            ? {}
            : {
                name: `${option.label}, then ${finishPlace[option.finishes]}`,
                icon: finishArrow[option.finishes],
              })}
        >
          {option.label}
        </MenuItem>
      ))}
    </OptionsMenu>
  );
}

// MessageReadMark says, in the head of a live message of the agent's,
// whether the operator has read it: the closed envelope, accented, if not. Of
// one read since the page showed it, it says so in words, as the bar and the
// dot do to the eye. It says nothing where the page does not know.
function MessageReadMark({
  message,
  fresh,
  unread,
}: {
  message: Message;
  fresh: boolean | undefined;
  unread: boolean | undefined;
}) {
  if (!message.live || mine(message) || unread === undefined) {
    return null;
  }
  return unread ? (
    <Mark icon="unread" label="Unread" tone="accent" />
  ) : (
    <Mark icon="read" label={fresh ? "Read since you opened this" : "Read"} />
  );
}

// AgentReadMark says, at the foot of a live message of the operator's,
// whether the agent has read it: the envelope, closed and in the accent color
// until it has, beside the word agent, muted either way. It says nothing where
// the page does not know how far the agent has read.
function AgentReadMark({
  message,
  agentRead,
}: {
  message: Message;
  agentRead: number | undefined;
}) {
  if (!message.live || !mine(message) || agentRead === undefined) {
    return null;
  }
  const unread = message.seq > agentRead;
  return (
    <p className={unread ? "agent-read unread" : "agent-read"}>
      <Mark
        icon={unread ? "unread" : "read"}
        label={unread ? "Unread by agent" : "Read by agent"}
        shown="agent"
      />
    </p>
  );
}

export function MessageBody({
  message,
  context,
  fresh,
  unread,
  menu,
}: {
  message: Message;
  context: MessageContext;
  fresh?: boolean | undefined;
  unread?: boolean | undefined;
  menu?: OpenMenu | undefined;
}) {
  const { actions, agentRead } = context;
  const failure = actions?.markFailure?.seq === message.seq ? actions.markFailure : undefined;
  const readAloud = useReadAloud(message, context.target);
  const files = useMessageFiles(message, context.target);
  // Whether the detail is open, which Copy follows. The list keeps each
  // message's place by its sequence, so a refresh keeps an opened detail
  // open.
  const [detailUnfolded, setDetailOpen] = useState(false);
  const detailOpen = context.printed === true || detailUnfolded;
  const copying = useCopy();
  const copyingLink = useCopy();
  const name = messageName(context.target.id, message.seq);
  // The message's address, which opens its thread at it.
  const link = new URL(threadHref(context.target.id, message.seq), window.location.origin).href;
  const markdown = markdownOf(message, detailOpen);
  const options: Option[] = [
    ...(actions !== undefined && message.live ? optionsOf(message, actions) : []),
    ...readAloud.options,
    {
      label: "Copy address",
      disabled: false,
      replaces: false,
      choose: () => copyingLink.copy(link),
    },
  ];
  return (
    <>
      <div className="message-head">
        <p>
          <MessageReadMark message={message} fresh={fresh} unread={unread} />{" "}
          <span className="author">{authorName(message.author)}</span>
          {/* The operator's program wrote it, with one of their API keys. */}
          {message.method === "api_key" && (
            <span title="Written by a program with one of your API keys"> by program</span>
          )}{" "}
          · <Time value={message.created_at} /> · {name}
          {actions !== undefined && message.seq <= actions.archivedThrough && (
            <>
              {" "}
              <Mark icon="archive" label="Archived" />
            </>
          )}
        </p>
        {(markdown !== undefined || (menu !== undefined && options.length > 0)) && (
          <div className="head-controls">
            {markdown !== undefined && (
              <CopyButton label={`Copy message ${message.seq}`} copying={copying} text={markdown} />
            )}
            {menu !== undefined && options.length > 0 && (
              <MessageOptions
                message={message}
                options={options}
                drafting={actions?.drafting === true}
                menu={menu}
              />
            )}
          </div>
        )}
      </div>
      {failure !== undefined && (
        <div className="notice danger" role="alert">
          <p>
            {failure.action} failed: {describeFailure(failure.failure)}
          </p>
        </div>
      )}
      {readAloud.failed && <Status>This device could not read this message aloud.</Status>}
      {copying.outcome === "refused" && (
        <Status>This browser refused to copy this message: select it to copy it by hand.</Status>
      )}
      {copyingLink.outcome === "copied" && <Status>Copied the address of {name}.</Status>}
      {copyingLink.outcome === "refused" && (
        <Status>
          This browser refused to copy the address of {name}: it is {link}
        </Status>
      )}
      {message.seq === 1 && <p className="event">Started this thread.</p>}
      <Events message={message} context={context} />
      {message.text !== undefined && <Markdown text={message.text} files={files.links} />}
      {message.detail !== undefined && (
        <MessageDetail
          seq={message.seq}
          detail={message.detail}
          files={files.links}
          open={detailOpen}
          setOpen={setDetailOpen}
        />
      )}
      {message.references !== undefined && <References references={message.references} />}
      <MessageCodeLinks
        pullRequests={message.pull_requests}
        branches={message.branches}
        origin={context.origin}
        unfolded={context.printed}
      />
      {context.printed === true && message.attachments !== undefined ? (
        <FileNames seq={message.seq} files={message.attachments} />
      ) : (
        files.list
      )}
      {message.asks?.map((ask) => (
        <AskCard key={ask.number} message={message} ask={ask} context={context} />
      ))}
      <AgentReadMark message={message} agentRead={agentRead} />
    </>
  );
}

function MessageView({
  message,
  context,
  fresh,
  unread,
  menu,
}: {
  message: Message;
  context: MessageContext;
  // Whether the message was unread when the page showed it, and whether it
  // still is.
  fresh: boolean;
  unread: boolean;
  menu?: OpenMenu | undefined;
}) {
  const label = `Message ${message.seq} by ${authorName(message.author)}`;
  const name = (seq: number) => messageName(context.target.id, seq);
  // The message the page's address names is marked as its target, and takes
  // focus from script as the page opens at it, replaced or not.
  const addressed = context.addressed === message.seq;
  const current = addressed ? "location" : undefined;
  if (!message.live) {
    // A replacement carrying nothing retracts the message.
    const replacement =
      message.replaced_by === undefined ? undefined : context.find(message.replaced_by);
    const retracted = replacement !== undefined && !carriesAPart(replacement);
    return (
      <article
        id={`message-${message.seq}`}
        data-seq={message.seq}
        tabIndex={addressed ? -1 : undefined}
        className="message replaced"
        aria-label={label}
        aria-current={current}
      >
        <details>
          <summary>
            {name(message.seq)} by {authorName(message.author)}
            {message.replaced_by !== undefined && (
              <>
                , {retracted ? "retracted in" : "replaced by"} {name(message.replaced_by)}
              </>
            )}
            {context.actions !== undefined && message.seq <= context.actions.archivedThrough && (
              <>
                {" "}
                <Mark icon="archive" label="Archived" />
              </>
            )}
          </summary>
          <MessageBody message={message} context={{ ...context, actions: undefined }} menu={menu} />
        </details>
      </article>
    );
  }
  // A live message takes focus from script, as the jump to unread moves it.
  return (
    <article
      id={`message-${message.seq}`}
      data-seq={message.seq}
      tabIndex={-1}
      className={`message${fresh ? " fresh" : ""}${unread ? " unread" : ""}`}
      aria-label={label}
      aria-current={current}
    >
      <MessageBody message={message} context={context} fresh={fresh} unread={unread} menu={menu} />
    </article>
  );
}

// ArchivedDivider is the quiet rule after the last message the operator
// archived, setting the messages after it apart. Its words are its name, so
// a screen reader says them once.
function ArchivedDivider() {
  const label = "Archived through here";
  return (
    <div role="separator" aria-label={label} className="archived-divider">
      <span aria-hidden="true">{label}</span>
    </div>
  );
}

// MessageList lists messages in order, marking those that were unread when the
// page showed them (fresh) and those still unread. Each live message has its
// options menu, one open at a time. The archived divider leads the first
// message after the archive mark, where the page divides the two. Each message
// ends with an empty marker, after any folded part of it, which the page
// watches to know the message was seen (endOf).
export function MessageList({
  messages,
  fresh,
  unread,
  context,
  firstAfterArchived,
  endOf,
}: {
  messages: Message[];
  fresh: ReadonlySet<number>;
  unread: ReadonlySet<number>;
  context: MessageContext;
  firstAfterArchived?: number | undefined;
  endOf?: ((seq: number) => RefCallback<HTMLElement>) | undefined;
}) {
  const [open, setOpen] = useState<number>();
  const menu: OpenMenu = { open, set: setOpen };
  // Leaving the thread stops reading aloud.
  useEffect(() => stopSpeaking, []);
  return (
    <ol className="messages">
      {messages.map((message) => (
        <li key={message.seq}>
          {message.seq === firstAfterArchived && <ArchivedDivider />}
          <MessageView
            message={message}
            context={context}
            fresh={fresh.has(message.seq)}
            unread={unread.has(message.seq)}
            menu={menu}
          />
          {endOf !== undefined && (
            <div className="message-end" aria-hidden="true" ref={endOf(message.seq)} />
          )}
        </li>
      ))}
    </ol>
  );
}
