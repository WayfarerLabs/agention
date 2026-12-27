import {
  agentReadFilter,
  type CodeLink,
  type Color,
  asksOff,
  askType,
  type GroupsAndTags,
  effortFilter,
  impactFilter,
  maxNarrowed,
  noGroup,
  parseBranch,
  parsePullRequest,
  priority,
  type SessionGroupsFilter,
  draftFilter,
  settledFilter,
  snoozedFilter,
  shortForm,
  shortFormKey,
  statusKept,
  type ThreadCounts,
  type ThreadsView,
  threadStatus,
} from "@wayfarerlabs/agention-api";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";
import { LeftOut, PathBadge, type PathKind, pathWord, useTapOutside } from "../../components.tsx";
import {
  askTypeLabel,
  effortLabel,
  plain,
  plural,
  priorityShown,
  Spoken,
  statusLabel,
  type TerseLabel,
} from "../../format.tsx";
import { askTypeIcon, Icon, type IconName } from "../../icons.tsx";
import { Swatch, usePalette } from "../../organizing.tsx";
import { impactShown } from "./Chips.tsx";
import { groupNamed, removedGroup, sessionOf, topicShown } from "./listing.ts";
import { SearchBox, type SearchText } from "./search.tsx";

// The filter sheet holds every filter, in a modal dialog: a sheet from the
// bottom on a phone, a panel on a wide screen. The list behind it follows
// each change. Every value not chosen shows how many threads it keeps with
// every other filter as it is, from the counts loaded while the sheet is
// open; every type and priority, and every option of Agent, Session, Topic,
// Group and Tag, shows its count, chosen or not, since choosing one changes no
// other's.

// The words a value is said in beside its count.
const threads = (count: number) => plural(count, "thread");

// Counted labels a value with its count, as "Unread (4)", said "Unread, 4
// threads"; without a count, it is the label alone.
function Counted({ label, count }: { label: TerseLabel; count: number | undefined }) {
  return count === undefined ? (
    <Spoken {...label} />
  ) : (
    <Spoken shown={`${label.shown} (${count})`} spoken={`${label.spoken}, ${threads(count)}`} />
  );
}

interface SegmentOption {
  value: string;
  label: TerseLabel;
  count?: number | undefined;
}

// Segmented chooses one value of a filter from a row of radio buttons, the
// first of which turns the filter off. Each value not chosen shows its count.
// It is unavailable while another filter decides it (disabled).
function Segmented({
  legend,
  value,
  options,
  choose,
  disabled = false,
}: {
  legend: string;
  value: string;
  options: SegmentOption[];
  choose: (value: string) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="segmented" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="segments">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => choose(option.value)}
            />
            <span className="segment">
              <Counted
                label={option.label}
                count={value === option.value ? undefined : option.count}
              />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const anyLabel = plain("Any");

// SegmentedSet chooses any of a filter's few values from a row of segments
// as Segmented draws them, each a checkbox, after Any, which is checked
// while none is and unchecks every one. Each value shows its count, chosen
// or not, and Any its own while it is not checked.
function SegmentedSet<V extends string>({
  legend,
  values,
  any,
  chosen,
  choose,
}: {
  legend: string;
  // The values in the order they are offered, each with its label and count.
  // The icon of a value that has one shows over its label.
  values: { value: V; label: TerseLabel; icon?: IconName; count: number | undefined }[];
  any: number | undefined;
  chosen: V[];
  choose: (chosen: V[]) => void;
}) {
  const toggle = (value: V) =>
    choose(chosen.includes(value) ? chosen.filter((each) => each !== value) : [...chosen, value]);
  const none = chosen.length === 0;
  return (
    <fieldset className="segmented">
      <legend>{legend}</legend>
      <div className="segments">
        <label>
          {/* Checked, Any stays so, since unchecking it would choose nothing. */}
          <input type="checkbox" checked={none} onChange={() => none || choose([])} />
          <span className="segment">
            <Counted label={anyLabel} count={none ? undefined : any} />
          </span>
        </label>
        {values.map((option) => (
          <label key={option.value}>
            <input
              type="checkbox"
              checked={chosen.includes(option.value)}
              onChange={() => toggle(option.value)}
            />
            <span className="segment">
              {option.icon !== undefined && <Icon name={option.icon} />}
              <Counted label={option.label} count={option.count} />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// An option of a multi-select: its value; what names it whole, as said and as
// its tooltip, by default its value; its name, and what it belongs to, shown
// muted beside it; and its count.
interface Choice {
  value: string;
  spoken?: string;
  name: string;
  // A group's or a tag's color, when known.
  color?: Color | undefined;
  of?: string | undefined;
  count: number;
}

// The filters taking several values, each a multi-select.
type Worded = "group" | "tag" | "pull_request" | "branch";
type Several = PathKind | Worded;

// What a multi-select's filter is called, and the word for its values.
const severalWords: Record<Worded, { label: string; items: string }> = {
  group: { label: "Group", items: "groups" },
  tag: { label: "Tag", items: "tags" },
  pull_request: { label: "Pull request", items: "pull requests" },
  branch: { label: "Branch", items: "branches" },
};

const worded = (kind: Several): kind is Worded => kind in severalWords;

// FilterLabel names a filter taking several values: a part of where threads
// are behind its badge, or the operator's groups or tags, or pull requests
// or branches, in a word.
function FilterLabel({ kind }: { kind: Several }): ReactNode {
  return worded(kind) ? (
    severalWords[kind].label
  ) : (
    <>
      <PathBadge kind={kind} /> {pathWord(kind)}
    </>
  );
}

// MultiSelect chooses up to maxNarrowed of the values of a filter taking
// several: its name, a button naming what is chosen, which discloses a popup
// beneath it, within the sheet's flow so nothing clips it: a search box that
// narrows the options by what they show, a checkbox for each, saying when the
// counts left some out, and Done. Once as many as the list takes are chosen,
// the boxes not checked are unavailable, and a line says why. Escape, Done or
// a tap outside closes it, returning focus to its button, as a message's
// options do.
function MultiSelect({
  kind,
  searchLabel,
  nameOf,
  choices,
  truncated,
  chosen,
  choose,
  open,
  setOpen,
}: {
  kind: Several;
  searchLabel: string;
  // The name a value is shown by.
  nameOf: (value: string) => string;
  // Undefined until the counts that list them arrive.
  choices: Choice[] | undefined;
  // Whether the counts left some out.
  truncated: boolean;
  chosen: string[];
  choose: (values: string[]) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState("");
  const shut = useCallback(() => setOpen(false), [setOpen]);
  useTapOutside(open, root, button, shut);
  const close = () => {
    shut();
    button.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Escape closes the popup, not the sheet around it.
    if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  const [first] = chosen;
  const summary =
    first === undefined ? "Any" : chosen.length === 1 ? nameOf(first) : `${chosen.length} chosen`;
  const words = text.trim().toLowerCase();
  // A value chosen that the counts do not list, as one from an address that
  // keeps nothing now, is offered after them with no threads, so it can be
  // unchecked.
  const offered: Choice[] | undefined =
    choices === undefined
      ? undefined
      : [
          ...choices,
          ...chosen
            .filter((value) => !choices.some((choice) => choice.value === value))
            .map((value) => ({ value, name: nameOf(value), count: 0 })),
        ];
  const shown = (offered ?? []).filter(
    (choice) =>
      choice.name.toLowerCase().includes(words) || choice.of?.toLowerCase().includes(words),
  );
  const toggle = (value: string) =>
    choose(chosen.includes(value) ? chosen.filter((each) => each !== value) : [...chosen, value]);
  const full = chosen.length >= maxNarrowed;
  return (
    <div className="multi-select" ref={root} onKeyDown={onKeyDown}>
      <span id={`${id}-label`} className="field-label">
        <FilterLabel kind={kind} />
      </span>
      <button
        ref={button}
        type="button"
        className="secondary picker"
        aria-expanded={open}
        aria-controls={open ? `${id}-popup` : undefined}
        aria-labelledby={`${id}-label ${id}-summary`}
        onClick={() => setOpen(!open)}
      >
        <span id={`${id}-summary`}>{summary}</span>
        <Icon name="expand" />
      </button>
      {open && (
        <div id={`${id}-popup`} className="popup" role="group" aria-labelledby={`${id}-label`}>
          <input
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {offered === undefined ? (
            <p className="muted">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="muted">{offered.length === 0 ? "None yet." : "None match."}</p>
          ) : (
            <ul className="picks">
              {shown.map((choice) => (
                <li key={choice.value}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen.includes(choice.value)}
                      disabled={full && !chosen.includes(choice.value)}
                      aria-describedby={
                        full && !chosen.includes(choice.value) ? `${id}-full` : undefined
                      }
                      aria-label={`${choice.spoken ?? choice.value}, ${threads(choice.count)}`}
                      onChange={() => toggle(choice.value)}
                    />
                    <span className="pick" title={choice.spoken ?? choice.value}>
                      <Swatch color={choice.color} />
                      {choice.name}
                      {choice.of !== undefined && <span className="pick-of"> {choice.of}</span>}
                      <span className="pick-count"> ({choice.count})</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {full && (
            <p id={`${id}-full`} className="muted">
              At most {maxNarrowed} can be chosen.
            </p>
          )}
          {truncated && (
            <LeftOut
              items={worded(kind) ? severalWords[kind].items : `${pathWord(kind).toLowerCase()}s`}
            />
          )}
          <button type="button" className="secondary" onClick={close}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}

// FilterSheet's dialog closes by its button or Escape, which returns focus to
// the button that opened it; a popup open within it closes first.
export function FilterSheet({
  sheet,
  heading,
  opener,
  view,
  search,
  total,
  counts,
  known,
  choose,
  reset,
  onClose,
}: {
  sheet: RefObject<HTMLDialogElement | null>;
  heading: RefObject<HTMLHeadingElement | null>;
  opener: RefObject<HTMLButtonElement | null>;
  view: ThreadsView;
  search: SearchText;
  total: number | undefined;
  counts: ThreadCounts | undefined;
  // The operator's groups and tags, which name the groups chosen.
  known: GroupsAndTags | undefined;
  choose: (change: Partial<ThreadsView>) => void;
  reset: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [popup, setPopup] = useState<Several>();
  const popupOf = (which: Several) => ({
    open: popup === which,
    setOpen: (open: boolean) =>
      setPopup((current) => (open ? which : current === which ? undefined : current)),
  });
  const agents = counts?.agent.agents.map((each) => ({
    value: each.agent,
    name: each.agent,
    count: each.total,
  }));
  const { agent: chosenAgents = [], session: chosenSessions = [], topic: chosenTopics = [] } = view;
  // narrowing is what choosing values of a filter taking several sets it to:
  // with none chosen, it is off.
  const narrowing = <T,>(chosen: T[]) => (chosen.length === 0 ? undefined : chosen);
  // chooseAsk chooses a property of open asks, which keeps only open threads:
  // a value chosen under another status chooses Open.
  const chooseAsk = (change: Partial<ThreadsView>) =>
    choose(
      view.status !== undefined && Object.values(change).some((value) => value)
        ? { ...change, status: "open" }
        : change,
    );
  // Sessions and topics are offered as what is chosen above them narrows
  // them, each shown beside its agent and searched by both.
  const sessions = counts?.session.sessions
    .map((each) => ({
      value: `${each.agent}/${each.session}`,
      name: each.session,
      of: each.agent,
      count: each.total,
    }))
    .filter((each) => onOffer(view, "session", each.value));
  const topics = counts?.topic.topics
    .map((each) => ({
      value: `${each.agent}/${each.session}/${each.topic}`,
      name: `${each.session}/${each.topic}`,
      of: each.agent,
      count: each.total,
    }))
    .filter((each) => onOffer(view, "topic", each.value));
  // Groups by their ids, no group among them, and tags by their names.
  const chosenGroups = (view.session_group ?? []).map(String);
  const palette = usePalette();
  const groups = counts?.session_group.groups.map((each) => ({
    value: String(each.id),
    spoken: each.name,
    name: each.name,
    color: palette.group(each.id),
    count: each.total,
  }));
  const groupChoices =
    counts === undefined || groups === undefined
      ? undefined
      : [
          ...groups,
          {
            value: noGroup,
            spoken: "No group",
            name: "No group",
            count: counts.session_group.none,
          },
        ];
  const tags = counts?.tag.tags.map((each) => ({
    value: each.tag,
    name: each.tag,
    color: palette.tag(each.tag),
    count: each.total,
  }));
  const pullRequests = entryChoices(
    counts?.pull_request.pull_requests,
    view.pull_request,
    parsePullRequest,
  );
  const branches = entryChoices(counts?.branch.branches, view.branch, parseBranch);
  return (
    <dialog
      ref={sheet}
      className="sheet"
      aria-labelledby={`${id}-title`}
      onClose={() => {
        setPopup(undefined);
        onClose();
        opener.current?.focus();
      }}
    >
      <div className="sheet-body">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
          Filters
        </h2>
        {/* The same search as the box at the top of the list's head. */}
        <label htmlFor={`${id}-search`}>Search</label>
        <SearchBox search={search} id={`${id}-search`} />
        {/* Open whenever a property of open asks narrows the list, which
            keeps only open threads; choosing another status turns those off,
            and choosing a property under another status chooses Open. */}
        <Segmented
          legend="Status"
          value={statusKept(view) ?? ""}
          options={[
            { value: "", label: anyLabel, count: counts?.status.any },
            ...threadStatus.options.map((status) => ({
              value: status,
              label: statusLabel[status],
              count: counts?.status[status],
            })),
          ]}
          choose={(value) => {
            const status = threadStatus.safeParse(value).data;
            choose(status === "open" ? { status } : { status, ...asksOff });
          }}
        />
        <div className="sub-filters">
          <SegmentedSet
            legend="Type"
            values={askType.options.map((type) => ({
              value: type,
              label: plain(askTypeLabel[type]),
              icon: askTypeIcon[type],
              count: counts?.ask_type[type],
            }))}
            any={counts?.ask_type.any}
            chosen={view.ask_type ?? []}
            choose={(chosen) => chooseAsk({ ask_type: narrowing(chosen) })}
          />
          <SegmentedSet
            legend="Priority"
            values={priority.options.map((level) => ({
              value: level,
              label: plain(priorityShown[level]),
              count: counts?.priority[level],
            }))}
            any={counts?.priority.any}
            chosen={view.priority ?? []}
            choose={(chosen) => chooseAsk({ priority: narrowing(chosen) })}
          />
          <Segmented
            legend="Impact"
            value={view.impact ?? ""}
            options={[
              { value: "", label: anyLabel, count: counts?.impact.any },
              ...impactFilter.options.map((level) => ({
                value: level,
                label: plain(impactShown[level]),
                count: counts?.impact[level],
              })),
            ]}
            choose={(value) => chooseAsk({ impact: impactFilter.safeParse(value).data })}
          />
          <Segmented
            legend="Due"
            value={view.overdue ? "overdue" : ""}
            options={[
              { value: "", label: anyLabel, count: counts?.overdue.any },
              { value: "overdue", label: plain("Overdue"), count: counts?.overdue.overdue },
            ]}
            choose={(value) => chooseAsk({ overdue: value === "overdue" })}
          />
          <Segmented
            legend="Effort"
            value={view.effort ?? ""}
            options={[
              { value: "", label: anyLabel, count: counts?.effort.any },
              ...effortFilter.options.map((level) => ({
                value: level,
                label: effortLabel[level],
                count: counts?.effort[level],
              })),
            ]}
            choose={(value) => chooseAsk({ effort: effortFilter.safeParse(value).data })}
          />
        </div>
        {/* Settled threads show among the rest unless only they show, or
            none of them. */}
        <Segmented
          legend="Settled"
          value={view.settled ?? ""}
          options={[
            { value: "", label: plain("Show"), count: counts?.settled.any },
            { value: "only", label: plain("Only"), count: counts?.settled.only },
            { value: "hide", label: plain("Hide"), count: counts?.settled.hide },
          ]}
          choose={(value) => choose({ settled: settledFilter.safeParse(value).data })}
        />
        <Segmented
          legend="Read"
          value={view.unread ? "unread" : ""}
          options={[
            { value: "", label: anyLabel, count: counts?.unread.any },
            { value: "unread", label: plain("Unread"), count: counts?.unread.unread },
          ]}
          choose={(value) => choose({ unread: value === "unread" })}
        />
        {/* The operator's own drafts, Only finding those of archived threads
            too. */}
        <Segmented
          legend="Draft"
          value={view.draft ?? ""}
          options={[
            { value: "", label: plain("Show"), count: counts?.draft.any },
            { value: "only", label: plain("Only"), count: counts?.draft.only },
            { value: "hide", label: plain("Hide"), count: counts?.draft.hide },
          ]}
          choose={(value) => choose({ draft: draftFilter.safeParse(value).data })}
        />
        {/* Snoozed threads stay out of every list but this filter's Only,
            which lists them alone, archived ones included, and the Draft
            filter's Only, which finds every draft. */}
        <Segmented
          legend="Snoozed"
          value={view.snoozed ?? ""}
          options={[
            { value: "", label: plain("Hide"), count: counts?.snoozed.hide },
            { value: "only", label: plain("Only"), count: counts?.snoozed.only },
          ]}
          choose={(value) => choose({ snoozed: snoozedFilter.safeParse(value).data })}
        />
        {/* Stranded: unread by an agent that is not there to read it. */}
        <Segmented
          legend="Read by agent"
          value={view.agent_read ?? ""}
          options={[
            { value: "", label: anyLabel, count: counts?.agent_read.any },
            { value: "unread", label: plain("Unread"), count: counts?.agent_read.unread },
            { value: "stranded", label: plain("Stranded"), count: counts?.agent_read.stranded },
          ]}
          choose={(value) => choose({ agent_read: agentReadFilter.safeParse(value).data })}
        />
        <div className="chooser">
          <MultiSelect
            kind="agent"
            searchLabel="Search agents"
            nameOf={(agent) => agent}
            choices={agents}
            truncated={counts?.agent.truncated === true}
            chosen={chosenAgents}
            choose={(chosen) => choose({ agent: narrowing(chosen) })}
            {...popupOf("agent")}
          />
          <MultiSelect
            kind="session"
            searchLabel="Search sessions"
            nameOf={(path) => sessionOf(path).session}
            choices={sessions}
            truncated={counts?.session.truncated === true}
            chosen={chosenSessions}
            choose={(chosen) => choose({ session: narrowing(chosen) })}
            {...popupOf("session")}
          />
          <MultiSelect
            kind="topic"
            searchLabel="Search topics"
            nameOf={topicShown}
            choices={topics}
            truncated={counts?.topic.truncated === true}
            chosen={chosenTopics}
            choose={(chosen) => choose({ topic: narrowing(chosen) })}
            {...popupOf("topic")}
          />
          <MultiSelect
            kind="group"
            searchLabel="Search groups"
            nameOf={(value) => {
              const named = groupNamed(groupValue(value), known);
              return named === undefined ? "1 chosen" : named === removedGroup ? "Removed" : named;
            }}
            choices={groupChoices}
            truncated={false}
            chosen={chosenGroups}
            choose={(chosen) => choose({ session_group: narrowing(chosen.map(groupValue)) })}
            {...popupOf("group")}
          />
          <MultiSelect
            kind="tag"
            searchLabel="Search tags"
            nameOf={(tag) => tag}
            choices={tags}
            truncated={counts?.tag.truncated === true}
            chosen={view.tag ?? []}
            choose={(chosen) => choose({ tag: narrowing(chosen) })}
            {...popupOf("tag")}
          />
          <MultiSelect
            kind="pull_request"
            searchLabel="Search pull requests"
            nameOf={(value) => value}
            choices={pullRequests.choices}
            truncated={counts?.pull_request.truncated === true}
            chosen={pullRequests.chosen}
            choose={(chosen) => choose({ pull_request: narrowing(chosen) })}
            {...popupOf("pull_request")}
          />
          <MultiSelect
            kind="branch"
            searchLabel="Search branches"
            nameOf={(value) => value}
            choices={branches.choices}
            truncated={counts?.branch.truncated === true}
            chosen={branches.chosen}
            choose={(chosen) => choose({ branch: narrowing(chosen) })}
            {...popupOf("branch")}
          />
        </div>
        {/* Drafts alone, and snoozed threads alone, show archived threads
            too, whatever this says. */}
        <Segmented
          legend="Archived"
          value={
            view.include_archived || view.draft === "only" || view.snoozed === "only" ? "show" : ""
          }
          disabled={view.draft === "only" || view.snoozed === "only"}
          options={[
            { value: "", label: plain("Hide"), count: counts?.include_archived.hide },
            { value: "show", label: plain("Show"), count: counts?.include_archived.show },
          ]}
          choose={(value) => choose({ include_archived: value === "show" })}
        />
      </div>
      <div className="sheet-foot">
        <button type="button" className="secondary" onClick={reset}>
          <Counted label={plain("Reset filters")} count={counts?.reset} />
        </button>
        <button type="button" onClick={() => sheet.current?.close()}>
          {total === undefined ? "Show threads" : `Show ${threads(total)}`}
        </button>
      </div>
    </dialog>
  );
}

// entryChoices offers the pull requests or branches the counts list, each by
// its short form as its latest mention wrote it, and gives those chosen as
// the same short forms, so a chosen entry written otherwise, as an address
// may, is checked as the one it is.
function entryChoices(
  counted: (CodeLink & { total: number })[] | undefined,
  chosen: string[] = [],
  parse: (text: string) => CodeLink | undefined,
): { choices: Choice[] | undefined; chosen: string[] } {
  const keyOf = (text: string) => shortFormKey(text, parse);
  const offered = (counted ?? []).map((each) => ({
    value: shortForm(each),
    name: shortForm(each),
    count: each.total,
  }));
  const named = new Map(offered.map((each) => [keyOf(each.value), each.value]));
  const shown = chosen.map((value) => named.get(keyOf(value)) ?? value);
  return { choices: counted === undefined ? undefined : offered, chosen: shown };
}

// groupValue reads a group the sheet offers, by its id or as no group, into
// the group filter's value.
function groupValue(value: string): SessionGroupsFilter[number] {
  return value === noGroup ? noGroup : Number(value);
}

// onOffer says whether the sheet offers a session or a topic, by its path:
// one already chosen always; a topic within the sessions chosen, while any
// are; otherwise one of the agents chosen, while any are; and otherwise
// every one.
function onOffer(view: ThreadsView, kind: "session" | "topic", path: string): boolean {
  const { agent: agents = [], session: sessions = [] } = view;
  const [agent = "", session = ""] = path.split("/");
  if ((view[kind] ?? []).includes(path)) {
    return true;
  }
  if (kind === "topic" && sessions.length > 0) {
    return sessions.includes(`${agent}/${session}`);
  }
  return agents.length === 0 || agents.includes(agent);
}
