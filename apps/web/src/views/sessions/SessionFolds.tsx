import {
  type GroupRef,
  type GroupsAndTags,
  noGroup,
  type Registration,
  type SessionSummary,
  type ThreadsView,
} from "@wayfarerlabs/agention-api";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Agents } from "../../api.ts";
import { Failure, LeftOut, PathParts, Status, useFocusWhenShown } from "../../components.tsx";
import { Fold } from "../../Fold.tsx";
import { MenuItem, OptionsMenu } from "../../OptionsMenu.tsx";
import {
  everyFolded,
  foldAllUnder,
  type KeptFold,
  unfoldAllUnder,
  useFolds,
} from "../../device.ts";
import { plural, Spoken } from "../../format.tsx";
import { PickList } from "../../icon-controls.tsx";
import { useFieldShortcuts } from "../../keyboard.tsx";
import { Swatch, usePalette } from "../../organizing.tsx";
import { BlockedLink, FilterLink } from "../filter-links.tsx";
import {
  type Drag,
  DragHandle,
  MoveButtons,
  useDropTarget,
  useGroupOrder,
} from "../group-order.tsx";
import {
  type BackToList,
  FoldAllControls,
  ReverseCheckbox,
  type WholeFolds,
} from "../list-head.tsx";
import { beforeFoldingAll } from "../row-keys.ts";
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
  sessionSorts,
  sortsOf,
} from "./arrangement.ts";
import { TagChip } from "./GroupsAndTags.tsx";
import {
  composeSessions,
  OpenAsksLink,
  SessionsRollupMarks,
  SettledLink,
  StrandedLink,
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
// threads links to them.

// What the operator is organizing, in a picker open on it: a session's group,
// or an agent's or a session's tags; and the control the picker lies beside,
// which focus returns to when it closes.
export type Organizing = { opener: HTMLElement | null } & (
  | { kind: "group"; agent: string; session: SessionSummary }
  | { kind: "tags"; agent: string; session?: SessionSummary; tags: string[] }
);

// Where this browser keeps its folds, every header starting unfolded: the
// groups and agents folded, or, once Fold all folded them all, those
// unfolded on their own since (device.ts, useFolds), the registrations
// waiting among the groups, by a key no group's id is.
const foldedGroups = "agention.sessions.folded-groups";
const waitingFold = "waiting";
const foldedAgents = "agention.sessions.folded-agents";

// wholeFolds gives the view's Fold all and Unfold all while it folds its
// sessions under headers, grouped by session group or by agent, and none
// grouped by session. They fold and unfold every group's and agent's header,
// under every grouping, as this browser keeps their folds, Waiting for
// approval keeping its own.
export function wholeFolds(view: SessionsView): WholeFolds | undefined {
  if (view.group === "session") {
    return undefined;
  }
  return {
    foldAll: () => {
      beforeFoldingAll();
      foldAllUnder(foldedGroups, [waitingFold]);
      foldAllUnder(foldedAgents);
    },
    unfoldAll: () => {
      unfoldAllUnder(foldedGroups, [waitingFold]);
      unfoldAllUnder(foldedAgents);
    },
  };
}

// The views' parts SessionFolds and AgentFolds pass down: reloading the
// view, and opening the new-thread sheet or a picker organizing sessions.
export interface Handlers {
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

// The fold this browser keeps for an agent's header: by the group's id and
// the agent's name under a group, and by its name alone in no group or
// ungrouped, so an agent under two groups folds under each apart.
const agentFoldOf = (agent: string, group: GroupRef | typeof noGroup | undefined) =>
  group === undefined || group === noGroup ? agent : `${group.id}/${agent}`;

// treeHeaders names the headers of the view's tree as it arranges the
// agents, under the keys this browser keeps their folds by: each group's
// and each agent's, Waiting for approval apart, which keeps its own fold.
function treeHeaders(view: SessionsView, agents: Agents) {
  const arranged = arrange(view, agents, []);
  if (arranged.kind === "sessions") {
    return { groups: [], agents: [] };
  }
  if (arranged.kind === "agents") {
    return { groups: [], agents: arranged.agents.map((entry) => entry.agent) };
  }
  return {
    groups: arranged.groups.map((fold) => groupKeyOf(fold.group)),
    agents: arranged.groups.flatMap((fold) =>
      fold.agents.map((entry) => agentFoldOf(entry.agent, fold.group)),
    ),
  };
}

// SessionsFoldAll is the view's Fold all and Unfold all, which, as one
// button, shows Unfold all once every group and agent it arranges is folded.
function SessionsFoldAll({
  view,
  agents,
  whole,
}: {
  view: SessionsView;
  agents: Agents;
  whole: WholeFolds;
}) {
  const groups = useFolds(foldedGroups);
  const agentFolds = useFolds(foldedAgents);
  const headers = treeHeaders(view, agents);
  return (
    <FoldAllControls
      whole={whole}
      folded={everyFolded([
        [groups, headers.groups],
        [agentFolds, headers.agents],
      ])}
    />
  );
}

// SessionsHead holds the view's sort, beside the checkbox reversing it, and
// its grouping, as the thread list's head does, the sort and the grouping
// marked while set to anything but their defaults, then, while the sessions
// fold under headers, Fold all and Unfold all at the row's end, fitting it
// as the thread list's do (FoldAllControls). Choosing another sort takes
// it in its own direction; another grouping keeps the sort while it offers
// it. As in the thread list's head, Escape on its controls and a pick of
// the sort or the grouping give focus back to the rows (back).
export function SessionsHead({
  view,
  agents,
  choose,
  whole,
  back,
}: {
  view: SessionsView;
  agents: Agents;
  choose: (view: SessionsView) => void;
  whole: WholeFolds | undefined;
  back: BackToList;
}) {
  const { sort } = view;
  const sorting = useRef<HTMLSelectElement>(null);
  const grouping = useRef<HTMLSelectElement>(null);
  const keys = useFieldShortcuts("List head", { leaveListHead: back.leave });
  return (
    <div className="list-head" onKeyDown={keys}>
      <div className="sort-control">
        <PickList
          icon="sort"
          label="Sort"
          value={sort}
          options={sortsOf(view.group).map((each) => ({ value: each, label: sortLabel[each] }))}
          marked={sort !== defaultSortOf(view.group)}
          select={sorting}
          choose={(value, browsed) => {
            if (!browsed) {
              back.picked(sorting.current);
            }
            choose({
              ...view,
              sort: sessionSorts.find((each) => each === value) ?? sort,
              reverse: false,
            });
          }}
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
        icon="group"
        label="Group"
        value={view.group}
        options={sessionGroupings.map((each) => ({ value: each, label: groupLabel[each] }))}
        marked={view.group !== "session_group"}
        select={grouping}
        choose={(value, browsed) => {
          if (!browsed) {
            back.picked(grouping.current);
          }
          choose(regrouped(view, sessionGroupings.find((each) => each === value) ?? view.group));
        }}
      />
      {whole !== undefined && <SessionsFoldAll view={view} agents={agents} whole={whole} />}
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
      kept={folds.kept(waitingFold)}
      folded={folds.folded(waitingFold)}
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
  view,
  known,
  knownFailure,
  refreshKnown,
  ...handlers
}: {
  agents: Agents;
  truncated: boolean;
  view: SessionsView;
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
  if (arranged.kind === "agents") {
    return <AgentFolds agents={arranged.agents} {...handlers} />;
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
            kept={folds.kept(key)}
            folded={folds.folded(key)}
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
    </>
  );
}

// GroupFoldOf is a group under its head, which names the group, linking to
// its threads, and carries its sessions' roll-up, with Blocked on you while
// any blocking ask is open in them, unless the view was cut short or an
// agent under it left sessions out, a link to its threads, and while any
// are Settled, a link to those, saying how many unless the roll-up is cut
// short. In the manual order, its head ends in its moves and the handle a
// mouse drags it by, and takes another group dropped on it.
function GroupFoldOf({
  group,
  agents,
  truncated,
  kept,
  folded,
  toggle,
  moves,
  ...handlers
}: {
  group: GroupRef | undefined;
  agents: Held[];
  truncated: boolean;
  // Where this browser keeps the group's fold.
  kept: KeptFold;
  folded: boolean;
  toggle: () => void;
  moves: { drag: Drag; dragging: boolean; buttons: ReactNode } | undefined;
} & Handlers) {
  const palette = usePalette();
  const [over, drop] = useDropTarget(moves?.drag);
  const name = group?.name ?? "No group";
  const rollup =
    truncated || agents.some((entry) => entry.truncated)
      ? undefined
      : composeSessions(agents.flatMap((entry) => entry.sessions));
  const settled = agents.reduce((total, entry) => total + countsOf(entry).settled, 0);
  const narrowing: Partial<ThreadsView> = { session_group: [group?.id ?? noGroup] };
  const label = group === undefined ? "no group" : name;
  const classes = [moves?.dragging ? "dragging" : "", over ? "drop-over" : ""].join(" ").trim();
  return (
    <Fold
      level={3}
      depth="outer"
      name={group === undefined ? name : `Group ${name}`}
      kept={kept}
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
          {rollup !== undefined && (
            <span className="roll-up">
              <SessionsRollupMarks rollup={rollup} narrowing={narrowing} label={label} />
              {rollup.blocked && <BlockedLink narrowing={narrowing} label={label} />}
            </span>
          )}
          <ThreadsLink rollup={rollup} narrowing={narrowing} label={label} />
          {settled > 0 && (
            <SettledLink
              settled={rollup === undefined ? undefined : settled}
              narrowing={narrowing}
              label={label}
            />
          )}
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
// fold by its name alone, as without groups.
function AgentFolds({
  agents,
  group,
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
  return agents.map((entry) => {
    const { asks, blocking, stranded, settled } = countsOf(entry);
    // The roll-up of an agent that left sessions out would be short, and so
    // would its counts of stranded and Settled threads, which then show
    // whether any of the sessions it lists has some, but not how many.
    const rollup = entry.truncated ? undefined : composeSessions(entry.sessions);
    const sessions = plural(entry.sessions.length, "session");
    const fold = agentFoldOf(entry.agent, group);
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
              <StrandedLink
                stranded={entry.truncated ? undefined : stranded}
                narrowing={narrowing}
                label={entry.agent}
              />
            )}
            {settled > 0 && (
              <SettledLink
                settled={entry.truncated ? undefined : settled}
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
        kept={folds.kept(fold)}
        folded={folds.folded(fold)}
        toggle={() => folds.toggle(fold)}
      >
        <ul className="session-rows">
          {entry.sessions.map((session) => {
            const key = sessionKey(entry.agent, session.session);
            return (
              <SessionRow
                key={key}
                level={level === 3 ? 4 : 5}
                agent={entry.agent}
                session={session}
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

// countsOf adds up what an agent's sessions the view lists hold beyond their
// roll-up: their open asks, the blocking among them, and their stranded and
// Settled threads.
function countsOf(entry: Held) {
  const sum = (count: (session: SessionSummary) => number) =>
    entry.sessions.reduce((total, session) => total + count(session), 0);
  return {
    asks: sum((session) => session.open_asks.count),
    blocking: sum((session) => session.open_asks.blocking_count),
    stranded: sum((session) => session.threads.stranded),
    settled: sum((session) => session.threads.settled),
  };
}
