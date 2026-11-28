import {
  type GroupRef,
  type GroupsAndTags,
  noGroup,
  type Registration,
  type SessionSummary,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import type { Agents } from "../../api.ts";
import {
  Failure,
  Fold,
  LeftOut,
  MenuItem,
  OptionsMenu,
  PathParts,
  Status,
  useFocusWhenShown,
} from "../../components.tsx";
import { useFolds } from "../../device.ts";
import { plural, Spoken } from "../../format.tsx";
import { PickList } from "../../icon-controls.tsx";
import { Swatch, usePalette } from "../../organizing.tsx";
import { BlockedLink, FilterLink } from "../filter-links.tsx";
import {
  type Drag,
  DragHandle,
  MoveButtons,
  useDropTarget,
  useGroupOrder,
} from "../group-order.tsx";
import { ReverseCheckbox } from "../list-head.tsx";
import {
  arrange,
  defaultSortOf,
  groupKeyOf,
  type Held,
  type Lone,
  regrouped,
  type SessionGrouping,
  type SessionSort,
  type SessionsView,
  sessionGroupings,
  sessionNeedsYou,
  sessionSorts,
  shows,
  sortsOf,
} from "./arrangement.ts";
import { TagChip } from "./GroupsAndTags.tsx";
import { NeedsYouLink, type ViewShown } from "./needs-you.tsx";
import {
  AgentReadLink,
  composeSessions,
  OpenAsksLink,
  SessionsRollupMarks,
  ThreadsLink,
} from "./roll-ups.tsx";
import { RegistrationRow, SessionRow, sessionKey } from "./SessionRow.tsx";

// The sessions view's agents and sessions, as its arrangement shows them,
// under the head choosing it, beneath the registrations waiting for
// approval, which fold together above the agents whatever the arrangement
// (WaitingFold), so a request is the first thing the rows show: grouped by
// session group, the groups fold, each holding its agents, which fold over
// their sessions' rows; grouped by agent, the agents fold over their rows;
// grouped by session, the rows stand alone. Each group's head and agent's
// header rolls up the sessions beneath, and every chip that stands for
// threads links to them; how many of those sessions need the operator links
// to the view's Needs you filter, which hides rows and nothing else, so the
// heads and headers count every session as without it. The registrations
// waiting are no sessions, so the filter never hides them.

// What the operator is organizing, in a picker open on it: a session's group,
// or an agent's or a session's tags; and the control the picker lies beside,
// which focus returns to when it closes.
export type Organizing = { opener: HTMLElement | null } & (
  | { kind: "group"; agent: string; session: SessionSummary }
  | { kind: "tags"; agent: string; session?: SessionSummary; tags: string[] }
);

// Where this browser keeps its folds: the groups and agents folded, the
// registrations waiting among the groups, by a key no group's id is.
const foldedGroups = "agention.sessions.folded-groups";
const waitingFold = "waiting";
const foldedAgents = "agention.sessions.folded-agents";

// The views' parts SessionFolds and AgentFolds pass down: the view on
// screen, which the Needs you marks filter, reloading the view, and opening
// the new-thread sheet or a picker organizing sessions.
export interface Handlers {
  shown: ViewShown;
  refresh: () => void;
  newThread: (agent: string, session: SessionSummary, opener: HTMLElement | null) => void;
  organize: (organizing: Organizing) => void;
}

const sortLabel: Record<SessionSort, string> = {
  manual: "Manual",
  alphabetic: "Alphabetic",
  registered: "Registration time",
};

// Each sort's direction in words, its own, then reversed; Manual has none.
const directionLabel: Record<Exclude<SessionSort, "manual">, [string, string]> = {
  alphabetic: ["A to Z", "Z to A"],
  registered: ["Newest first", "Oldest first"],
};

const groupLabel: Record<SessionGrouping, string> = {
  session_group: "Group",
  agent: "Agent",
  session: "Session",
};

// SessionsHead holds the view's sort, beside the checkbox reversing it, and
// its grouping, as the thread list's head does, the sort and the grouping
// marked while set to anything but their defaults. Choosing another sort
// takes it in its own direction; another grouping keeps the sort while it
// offers it. groupRef is the grouping's select, the head's last control.
export function SessionsHead({
  view,
  choose,
  groupRef,
}: {
  view: SessionsView;
  choose: (view: SessionsView) => void;
  groupRef: Ref<HTMLSelectElement>;
}) {
  const { sort } = view;
  return (
    <div className="list-head">
      <div className="sort-control">
        <PickList
          icon="sort"
          label="Sort"
          value={sort}
          options={sortsOf(view.group).map((each) => ({ value: each, label: sortLabel[each] }))}
          marked={sort !== defaultSortOf(view.group)}
          choose={(value) =>
            choose({
              ...view,
              sort: sessionSorts.find((each) => each === value) ?? sort,
              reverse: false,
            })
          }
        />
        {sort !== "manual" && (
          <ReverseCheckbox
            labels={directionLabel[sort]}
            reverse={view.reverse}
            onReverse={() => choose({ ...view, reverse: !view.reverse })}
          />
        )}
      </div>
      <PickList
        select={groupRef}
        icon="group"
        label="Group"
        value={view.group}
        options={sessionGroupings.map((each) => ({ value: each, label: groupLabel[each] }))}
        marked={view.group !== "session_group"}
        choose={(value) =>
          choose(regrouped(view, sessionGroupings.find((each) => each === value) ?? view.group))
        }
      />
    </div>
  );
}

// organizing opens, for a session, the picker organizing its group or its
// tags.
export const organizing =
  (organize: Handlers["organize"], agent: string, session: SessionSummary) =>
  (what: "group" | "tags", opener: HTMLElement | null) =>
    organize(
      what === "group"
        ? { kind: "group", agent, session, opener }
        : { kind: "tags", agent, session, tags: session.tags, opener },
    );

// WaitingFold holds the registrations waiting for approval, above the
// agents, whatever their arrangement, under a head saying how many wait:
// each is a row of its own, newest first, as they arrive, named by the agent
// and the session it proposes. It folds as a group does, and shows only
// while any waits.
export function WaitingFold({
  waiting,
  agents,
}: {
  waiting: readonly Registration[];
  // The agents the view lists, unless they failed to load.
  agents: Agents | undefined;
}) {
  const folds = useFolds(foldedGroups);
  if (waiting.length === 0) {
    return null;
  }
  return (
    <Fold
      level={2}
      depth="outer"
      label="Waiting for approval"
      marks={
        <span className="roll-up">
          <span className="flag attention">{plural(waiting.length, "registration")}</span>
        </span>
      }
      className="waiting-fold"
      folded={folds.has(waitingFold)}
      toggle={() => folds.toggle(waitingFold)}
    >
      <ul className="session-rows">
        {waiting.map((registration) => (
          <RegistrationRow key={registration.id} registration={registration} agents={agents} />
        ))}
      </ul>
    </Fold>
  );
}

// SessionFolds shows the agents as the view arranges them: under their
// groups, grouped by session group once any session is in one; under their
// headers, grouped by agent, or by session group while no session is in
// any; or each session alone, grouped by session. In the operator's manual
// order, each group's head moves it, as Settings' list of groups does.
export function SessionFolds({
  agents,
  truncated,
  known,
  knownFailure,
  refreshKnown,
  ...handlers
}: {
  agents: Agents;
  truncated: boolean;
  // The operator's groups and tags, whose groups' order Manual follows.
  known: GroupsAndTags | undefined;
  // Why the groups and tags last failed to load, until they load.
  knownFailure: unknown;
  refreshKnown: () => Promise<boolean>;
} & Handlers) {
  const id = useId();
  const folds = useFolds(foldedGroups);
  const focus = useFocusWhenShown(known);
  const order = useGroupOrder({
    groups: known?.groups,
    failure: knownFailure,
    refresh: refreshKnown,
    focus,
  });
  const { view } = handlers.shown;
  const arranged = arrange(view, agents, order.ordered);
  // Groups move in the manual order, those the order holds alone, so none
  // move until the groups have loaded, nor one they no longer list.
  const moving = view.sort === "manual" && arranged.kind === "groups";
  const { hush } = order;
  useEffect(() => {
    if (!moving) {
      hush();
    }
  }, [moving, hush]);
  // Under the filter, an agent that left sessions out and shows no row has
  // no header to say so beneath, so the view says it after everything it
  // shows, as LoneSessions does for every such agent.
  const needing = (entry: Agents[number]) => entry.sessions.some(sessionNeedsYou);
  const leftOut = (entries: Agents) =>
    entries
      .filter((entry) => entry.truncated)
      .map((entry) => <LeftOut key={entry.agent} items={`sessions of ${entry.agent}`} />);
  if (view.needsYou && !agents.some(needing)) {
    // A list cut short may have left out sessions that need the operator,
    // and says which agents did, as the view's own note says it left out
    // agents.
    return truncated || agents.some((entry) => entry.truncated) ? (
      <>
        <p className="empty">
          None of the sessions listed needs you now: none is at a permission prompt or another
          prompt, or stopped by something. Some sessions were left out.
        </p>
        {leftOut(agents)}
      </>
    ) : (
      <p className="empty">
        No session needs you now: none is at a permission prompt or another prompt, or stopped by
        something.
      </p>
    );
  }
  const hidden =
    view.needsYou && arranged.kind !== "sessions"
      ? leftOut(agents.filter((entry) => !needing(entry)))
      : [];
  if (arranged.kind === "agents") {
    return (
      <>
        <AgentFolds agents={arranged.agents} {...handlers} />
        {hidden}
      </>
    );
  }
  if (arranged.kind === "sessions") {
    return <LoneSessions sessions={arranged.sessions} agents={agents} {...handlers} />;
  }
  const shown = arranged.groups.flatMap((fold) =>
    fold.group !== undefined && order.ordered.includes(fold.group.id) ? [fold.group.id] : [],
  );
  return (
    <>
      {moving && (
        <>
          <Status>{order.said}</Status>
          <Failure failure={order.failure}>
            <p>The groups show in the order they are in now.</p>
          </Failure>
        </>
      )}
      {arranged.groups.map(({ group, agents: held }) => {
        const key = groupKeyOf(group);
        return (
          <GroupFoldOf
            key={key}
            group={group}
            agents={held}
            truncated={truncated}
            folded={folds.has(key)}
            toggle={() => folds.toggle(key)}
            moves={
              moving && group !== undefined && shown.includes(group.id)
                ? {
                    drag: order.drag(group.id, shown),
                    dragging: order.dragging === group.id,
                    buttons: (
                      <MoveButtons
                        group={group.id}
                        name={group.name}
                        shown={shown}
                        idOf={(each, direction) => `${id}-${each}-${direction}`}
                        pending={order.pending}
                        move={(target, focusOn) =>
                          void order.move(group.id, target, shown, focusOn)
                        }
                      />
                    ),
                  }
                : undefined
            }
            {...handlers}
          />
        );
      })}
      {hidden}
    </>
  );
}

// GroupFoldOf is a group under its head, which names the group, linking to
// its threads, and carries its sessions' roll-up, with Blocked on you while
// any blocking ask is open in them, unless the view was cut short or an
// agent under it left sessions out, and a link to its threads. In the manual
// order, its head ends in its moves and the handle a mouse drags it by, and
// takes another group dropped on it.
function GroupFoldOf({
  group,
  agents,
  truncated,
  folded,
  toggle,
  moves,
  ...handlers
}: {
  group: GroupRef | undefined;
  agents: Held[];
  truncated: boolean;
  folded: boolean;
  toggle: () => void;
  moves: { drag: Drag; dragging: boolean; buttons: ReactNode } | undefined;
} & Handlers) {
  const palette = usePalette();
  const [over, drop] = useDropTarget(moves?.drag);
  const name = group?.name ?? "No group";
  const short = truncated || agents.some((entry) => entry.truncated);
  const sessions = agents.flatMap((entry) => entry.sessions);
  const rollup = short ? undefined : composeSessions(sessions);
  const needing = sessions.filter(sessionNeedsYou).length;
  const narrowing: Partial<ThreadsView> = { session_group: [group?.id ?? noGroup] };
  const label = group === undefined ? "no group" : name;
  const classes = [moves?.dragging ? "dragging" : "", over ? "drop-over" : ""].join(" ").trim();
  return (
    <Fold
      level={3}
      depth="outer"
      name={group === undefined ? name : `Group ${name}`}
      label={
        <FilterLink
          narrowing={narrowing}
          spoken={group === undefined ? "Threads in no group" : `Threads in group ${name}`}
        >
          {group !== undefined && <Swatch color={palette.group(group.id)} />}
          {name}
        </FilterLink>
      }
      marks={
        <>
          {(rollup !== undefined || needing > 0) && (
            <span className="roll-up">
              {needing > 0 && (
                <NeedsYouLink
                  count={short ? undefined : needing}
                  label={label}
                  shown={handlers.shown}
                />
              )}
              {rollup !== undefined && (
                <>
                  <SessionsRollupMarks rollup={rollup} narrowing={narrowing} label={label} />
                  {rollup.blocked && <BlockedLink narrowing={narrowing} label={label} />}
                </>
              )}
            </span>
          )}
          <ThreadsLink rollup={rollup} narrowing={narrowing} label={label} />
        </>
      }
      actions={
        moves === undefined ? undefined : (
          <span className="group-moves">
            <DragHandle name={name} drag={moves.drag} />
            {moves.buttons}
          </span>
        )
      }
      className={classes === "" ? undefined : classes}
      drop={drop}
      folded={folded}
      toggle={toggle}
    >
      <AgentFolds agents={agents} group={group ?? noGroup} {...handlers} />
    </Fold>
  );
}

// LoneSessions lists each session alone, under no header, each naming its
// agent, and says which agents left sessions out.
function LoneSessions({
  sessions,
  agents,
  shown,
  refresh,
  newThread,
  organize,
}: { sessions: Lone[]; agents: Agents } & Handlers) {
  return (
    <>
      <ul className="session-rows">
        {sessions.map(({ agent, session }) => {
          const key = sessionKey(agent, session.session);
          return (
            <SessionRow
              key={key}
              level={3}
              alone
              agent={agent}
              session={session}
              shown={shown}
              refresh={refresh}
              newThread={(opener) => newThread(agent, session, opener)}
              organize={organizing(organize, agent, session)}
            />
          );
        })}
      </ul>
      {agents
        .filter((entry) => entry.truncated)
        .map((entry) => (
          <LeftOut key={entry.agent} items={`sessions of ${entry.agent}`} />
        ))}
    </>
  );
}

// AgentFolds shows each agent under its header, its sessions' rows beneath,
// a level below; the headers sit a level below a group's head when under
// one, and at the group's own level otherwise. Each header's name, its
// roll-up's marks and its open asks link to the threads they stand for, and
// its tags to the threads carrying them. Under a group, an agent's links
// lead to the threads in that group, its tags' aside, and this
// browser keeps its fold by the group's id and the agent's name, so an agent
// under two groups folds under each apart; an agent in no group keeps its
// fold by its name alone, as without groups. An agent the filter leaves no
// row of has no header.
function AgentFolds({
  agents,
  group,
  shown,
  refresh,
  newThread,
  organize,
}: {
  agents: Held[];
  // The group the agents are folded under, no group among them, or none when
  // the view does not fold by group.
  group?: GroupRef | typeof noGroup;
} & Handlers) {
  const folds = useFolds(foldedAgents);
  const inGroup = group === undefined ? undefined : group === noGroup ? noGroup : group.id;
  const level = group === undefined ? 3 : 4;
  return agents.filter(shows).map((entry) => {
    const { asks, blocking, stranded, ignored, needing } = countsOf(entry);
    // The roll-up of an agent that left sessions out would be short, and so
    // would its counts of stranded and ignored threads, which then show
    // whether any of the sessions it lists has some, but not how many.
    const rollup = entry.truncated ? undefined : composeSessions(entry.sessions);
    const sessions = plural(entry.sessions.length, "session");
    const fold =
      inGroup === undefined || inGroup === noGroup ? entry.agent : `${inGroup}/${entry.agent}`;
    const narrowing: Partial<ThreadsView> = {
      agent: [entry.agent],
      ...(inGroup === undefined ? {} : { session_group: [inGroup] }),
    };
    return (
      <Fold
        key={fold}
        level={level}
        depth={level === 3 ? "outer" : "inner"}
        name={`Agent ${entry.agent}`}
        label={
          <FilterLink narrowing={narrowing} spoken={`Threads of agent ${entry.agent}`}>
            <PathParts place={[["agent", entry.agent]]} />
          </FilterLink>
        }
        marks={
          <>
            <span className="roll-up">
              <span className="roll-up-count">
                <Spoken
                  shown={sessions}
                  spoken={entry.truncated ? `more than ${sessions}` : sessions}
                />
              </span>
              {needing > 0 && (
                <NeedsYouLink
                  count={entry.truncated ? undefined : needing}
                  label={entry.agent}
                  shown={shown}
                />
              )}
              {rollup !== undefined && (
                <SessionsRollupMarks rollup={rollup} narrowing={narrowing} label={entry.agent} />
              )}
              {blocking > 0 && <BlockedLink narrowing={narrowing} label={entry.agent} />}
              {asks > 0 && <OpenAsksLink count={asks} narrowing={narrowing} label={entry.agent} />}
              {entry.tags.map((tag) => (
                <TagChip key={tag} tag={tag} />
              ))}
            </span>
            <ThreadsLink rollup={rollup} narrowing={narrowing} label={entry.agent} />
            {stranded > 0 && (
              <AgentReadLink
                read="stranded"
                count={entry.truncated ? undefined : stranded}
                narrowing={narrowing}
                label={entry.agent}
              />
            )}
            {ignored > 0 && (
              <AgentReadLink
                read="ignored"
                count={entry.truncated ? undefined : ignored}
                narrowing={narrowing}
                label={entry.agent}
              />
            )}
          </>
        }
        actions={
          <AgentMenu
            agent={entry.agent}
            tags={entry.tags}
            onTags={(opener) =>
              organize({ kind: "tags", agent: entry.agent, tags: entry.tags, opener })
            }
          />
        }
        folded={folds.has(fold)}
        toggle={() => folds.toggle(fold)}
      >
        <ul className="session-rows">
          {entry.shown.map((session) => {
            const key = sessionKey(entry.agent, session.session);
            return (
              <SessionRow
                key={key}
                level={level === 3 ? 4 : 5}
                agent={entry.agent}
                session={session}
                shown={shown}
                refresh={refresh}
                newThread={(opener) => newThread(entry.agent, session, opener)}
                organize={organizing(organize, entry.agent, session)}
              />
            );
          })}
        </ul>
        {entry.truncated && <LeftOut items={`sessions of ${entry.agent}`} />}
      </Fold>
    );
  });
}

// AgentMenu is an agent's options at its header's end: Tags, which opens the
// sheet setting its tags.
function AgentMenu({
  agent,
  tags,
  onTags,
}: {
  agent: string;
  tags: string[];
  onTags: (opener: HTMLElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <OptionsMenu label={`Options for ${agent}`} open={open} setOpen={setOpen} button={button}>
      <MenuItem onChoose={() => onTags(button.current)}>
        Tags: {tags.length === 0 ? "none" : tags.join(", ")}
      </MenuItem>
    </OptionsMenu>
  );
}

// countsOf adds up what an agent's sessions hold beyond their roll-up, all of
// them, whatever the filter shows: their open asks, the blocking among them,
// stranded threads, ignored threads, and how many of the sessions need the
// operator.
function countsOf(entry: Held) {
  const sum = (count: (session: SessionSummary) => number) =>
    entry.sessions.reduce((total, session) => total + count(session), 0);
  return {
    asks: sum((session) => session.open_asks.count),
    blocking: sum((session) => session.open_asks.blocking_count),
    stranded: sum((session) => session.threads.stranded),
    ignored: sum((session) => session.threads.ignored),
    needing: entry.sessions.filter(sessionNeedsYou).length,
  };
}
