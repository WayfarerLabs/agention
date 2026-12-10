import {
  composePresence,
  composeRollup,
  type GroupRef,
  keepsAsks,
  noGroup,
  type Presence,
  type Rollup,
  type ThreadGroups,
  type ThreadGrouping,
  type ThreadsView,
  type ThreadSummary,
} from "@wayfarerlabs/agention-api";
import { type ReactNode, useContext, useMemo } from "react";
import { PathParts, pathWord, type Place } from "../../components.tsx";
import { Fold, type FoldDepth, type FoldLevel } from "../../Fold.tsx";
import { type Folds, useFolds } from "../../device.ts";
import { Swatch, usePalette } from "../../organizing.tsx";
import { plural, priorityLabel, priorityShown, priorityTone, Since } from "../../format.tsx";
import { Mark, UnreadCount } from "../../icons.tsx";
import {
  BlockedFlag,
  BlockedLink,
  FilterLink,
  type ListShown,
  UnreadLink,
} from "../filter-links.tsx";
import { SessionPageLink } from "../session-page-link.tsx";
import { type ListedThread, sessionOf } from "./listing.ts";
import { ListSelection } from "./selection.tsx";
import { type SessionPages, SessionThreads } from "./SessionThreads.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

// The list grouped, folding its rows inline under headers: by session
// group, the sessions under their groups when the list holds two or more, no
// group counting as one; by session, the sessions alone; by topic, the
// sessions, each session's threads under their topics when they carry two or
// more; or by agent, each agent's under its sessions when it has two or more.
// The headers come from the roll-ups the list carries, every session they
// list in their order, and each session's threads load on their own under
// its header (SessionThreads.tsx).
// Depth shows through the headers' styles, the outer a sticky, tinted bar and
// the inner a light subheader, rather than through indentation. Every header
// rolls up its whole group, loaded or not, from the roll-ups the list
// carries, a session's and an agent's saying when it was last seen while it
// is quiet, and starts expanded; the headers the operator collapses are kept
// on this device for each grouping. A header's label, and each mark of its
// roll-up that a filter matches, links to the list as it is with that
// header's group added to its filters and the mark's own, its other filters,
// order and grouping kept: the label and the count to the group's threads,
// the envelope to its unread, and, while no filter on open asks is on,
// Blocked on you to its blocking and the priority to its asks at that
// priority, low included. No topic, which no filter names, links nothing. A
// session's header, and only a session's, also leads to the session's own
// page; an agent has no page, and a topic's or a group's names no one
// session.

type SessionGroup = ThreadGroups["sessions"][number];

const pathOf = (thread: { agent: string; session: string }) => `${thread.agent}/${thread.session}`;

// Which group a session is in, by its id, or none: the key its group's
// header goes by.
const groupKeyOf = (held: { group?: GroupRef | undefined }) =>
  held.group === undefined ? "none" : String(held.group.id);

// Each header's name on this device, by what it heads, a group by its id,
// since a group can be renamed.
const sessionHeader = (path: string) => `session:${path}`;
const topicHeader = (path: string, topic: string | undefined) => `topic:${path}:${topic ?? ""}`;
const agentHeader = (agent: string) => `agent:${agent}`;
const groupHeader = (key: string) => `group:${key}`;

// What a header heads, for the eye: each part of where its threads are behind
// its badge, a topic named alone since its session is right above it, or no
// topic in words; for assistive technology, such as "Agent reviewer Session
// main"; and as the filter keeping its threads alone, when one does.
interface Headed {
  shown: ReactNode;
  spoken: string;
  narrowing?: Partial<ThreadsView> | undefined;
}

// located heads a group by the parts of where its threads are, with the
// filter keeping them alone.
function located(place: Place, narrowing: Partial<ThreadsView>): Headed {
  return {
    shown: <PathParts place={place} />,
    spoken: place.map(([kind, name]) => `${pathWord(kind)} ${name}`).join(" "),
    narrowing,
  };
}

const bare = (text: string, narrowing?: Partial<ThreadsView>): Headed => ({
  shown: text,
  spoken: text,
  narrowing,
});

// RollupMarks shows a roll-up: how many threads, and how many of them are
// selected when the header says (GroupFold), the closed envelope with how
// many are unread or the open envelope when none is, whether any is blocked
// on the operator, the highest priority open, the archive box when all are
// archived, and, in the warning's tone while a session or an agent is quiet,
// when it was last seen. With a header's filter, each mark a filter matches
// links to its threads, named with what it shows and what the header heads,
// as in "Blocked on you: threads of Agent reviewer". While a filter on open
// asks is on, Blocked on you and the priority stay plain: they count every
// open ask of the threads kept, while those filters keep a thread for one
// ask meeting them all, so their own filter could replace the one on or
// keep nothing.
function RollupMarks({
  rollup,
  presence,
  label,
  list,
  selected,
}: {
  rollup: Rollup;
  presence: Presence | undefined;
  label: Headed;
  list: ListShown;
  // How many of its threads are selected, when the header says.
  selected: number | undefined;
}) {
  const { narrowing, spoken } = label;
  const scope = narrowing === undefined ? undefined : { narrowing, label: spoken, list };
  const linked = (change: Partial<ThreadsView>, name: string, mark: ReactNode) =>
    scope === undefined ? (
      mark
    ) : (
      <FilterLink list={list} narrowing={{ ...scope.narrowing, ...change }} spoken={name}>
        {mark}
      </FilterLink>
    );
  const asks = keepsAsks(list.view);
  const threads = plural(rollup.threads, "thread");
  const { priority } = rollup;
  const priorityMark = priority !== undefined && (
    <span className={`flag ${priorityTone[priority] ?? ""}`}>{priorityShown[priority]}</span>
  );
  return (
    <span className="roll-up">
      {linked({}, `${threads} of ${spoken}`, <span className="roll-up-count">{threads}</span>)}
      {selected !== undefined && selected > 0 && (
        <span className="roll-up-selected">{selected} selected</span>
      )}
      {scope === undefined ? (
        <UnreadCount unread={rollup.unread} />
      ) : (
        <UnreadLink unread={rollup.unread} {...scope} />
      )}
      {rollup.blocked &&
        (scope === undefined || asks ? <BlockedFlag /> : <BlockedLink {...scope} />)}
      {priority !== undefined &&
        (asks
          ? priorityMark
          : linked(
              { priority: [priority] },
              `${priorityLabel[priority]} threads of ${spoken}`,
              priorityMark,
            ))}
      {rollup.archived && <Mark icon="archive" label="Archived" />}
      {presence?.quiet === true && (
        <span className="last-seen warning">
          <span className="visually-hidden">Quiet, </span>
          {presence.last_seen_at === undefined ? (
            "never seen"
          ) : (
            <>
              last seen <Since value={presence.last_seen_at} />
            </>
          )}
        </span>
      )}
    </span>
  );
}

// Where a fold sits: its heading's level and its header's depth.
interface Placement {
  level: FoldLevel;
  depth: FoldDepth;
}

// The placement of the fold or row under one.
function under({ level, depth }: Placement): Placement {
  return {
    level: Math.min(level + 1, 5) as FoldLevel,
    depth: depth === "outer" ? "inner" : "innermost",
  };
}

// GroupFold is a group under its header, named for what it heads, with the
// group's roll-up, and a session's or an agent's presence, when the list
// carries them. A header with a filter links its label to the group's
// threads. A header of one session follows its label with a link to the
// session's page, beside the fold's button as the label is, never within
// it. A collapsed header hides everything under it, and says how many of
// its threads are selected, while any is, beside its count, so no selection
// is out of sight, as the tally counts them under the headers it names
// (owns): its own, or for a group, its sessions'.
function GroupFold({
  header,
  at,
  label,
  session,
  rollup,
  presence,
  owns,
  tally,
  folds,
  list,
  children,
}: {
  header: string;
  at: Placement;
  label: Headed;
  // The one session the header heads, if it heads one.
  session?: { agent: string; session: string } | undefined;
  rollup: Rollup | undefined;
  presence?: Presence | undefined;
  owns: readonly string[];
  tally: Tally;
  folds: Folds;
  list: ListShown;
  children: ReactNode;
}) {
  const { narrowing } = label;
  const folded = folds.folded(header);
  const selected = folded ? selectedUnder(tally, rollup, owns) : undefined;
  return (
    <Fold
      level={at.level}
      depth={at.depth}
      {...(narrowing === undefined
        ? { label: label.spoken }
        : {
            name: label.spoken,
            label: (
              <>
                <FilterLink list={list} narrowing={narrowing} spoken={`Threads of ${label.spoken}`}>
                  {label.shown}
                </FilterLink>
                {session !== undefined && <SessionPageLink {...session} />}
              </>
            ),
          })}
      marks={
        rollup !== undefined && (
          <RollupMarks
            rollup={rollup}
            presence={presence}
            label={label}
            list={list}
            selected={selected}
          />
        )
      }
      kept={folds.kept(header)}
      folded={folded}
      toggle={() => folds.toggle(header)}
    >
      {children}
    </Fold>
  );
}

// What the selection marks under each header, by the header's name, counted
// once as the selection changes: the threads picked, or with the whole list
// selected (whole), its exceptions.
interface Tally {
  whole: boolean;
  counts: ReadonlyMap<string, number>;
}

function tallyOf(marked: readonly ThreadSummary[], whole: boolean): Tally {
  const counts = new Map<string, number>();
  const add = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const thread of marked) {
    const path = pathOf(thread);
    add(sessionHeader(path));
    add(topicHeader(path, thread.topic));
    add(agentHeader(thread.agent));
  }
  return { whole, counts };
}

// selectedUnder counts the threads selected under the headers named, whose
// roll-up, when known, says how many threads they hold, loaded or not: those
// marked, or with the whole list selected, every one but those marked and
// those started since it was selected, and undefined while the roll-up is
// not known. A roll-up the list read without started_since, before the whole
// list was selected, is the list as it was then, so it holds none started
// since; every one read since counts them (started_since_count). Right after
// the whole list is selected afresh, as from mixed, the roll-ups and rows
// still carry the previous pin's started since until the reload under the
// new one lands: that is display alone, while the question's Confirm waits
// for that reload.
function selectedUnder(
  { whole, counts }: Tally,
  rollup: Rollup | undefined,
  names: readonly string[],
): number | undefined {
  const marked = names.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0);
  if (!whole) {
    return marked;
  }
  return rollup === undefined
    ? undefined
    : Math.max(rollup.threads - (rollup.started_since_count ?? 0) - marked, 0);
}

// Where this browser keeps the headers folded under each grouping, every
// header starting unfolded, or, once Fold all folded them all, those
// unfolded on their own since (device.ts, useFolds).
export const groupFoldKey = (grouping: ThreadGrouping) => `agention.collapsed-groups.${grouping}`;

// The tree every grouping's headers belong to, whose names say what each
// heads whatever the grouping, so a header shown under two groupings is the
// same header (KeptFold).
export const groupFoldTree = "agention.collapsed-groups";

// gather groups items by a key, in the order each key first appears.
function gather<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  }
  return [...groups];
}

// headsOf gives what the headers above the sessions show, which a session's
// and a topic's carry in their own roll-ups: of each agent, its roll-up and
// presence composed from its sessions', and how many it has; and of each
// session group, its roll-up composed likewise, and how many groups there
// are. When the list left some sessions out, the last agent or session group
// listed may be missing some, so it shows no roll-up.
function headsOf(groups: ThreadGroups | undefined) {
  const listed = groups?.sessions ?? [];
  const complete = <T,>(all: T[]) => (groups?.truncated === true ? all.slice(0, -1) : all);
  const agents = gather(listed, (each) => each.agent);
  const agentHeads = new Map(
    complete(agents).map(([agent, held]) => [
      agent,
      {
        rollup: composeRollup(held.map((each) => each.rollup)),
        presence: composePresence(held.map((each) => each.presence)),
      },
    ]),
  );
  const sessionGroups = gather(listed, groupKeyOf);
  const groupHeads = new Map(
    complete(sessionGroups).map(([key, held]) => [
      key,
      composeRollup(held.map((each) => each.rollup)),
    ]),
  );
  return {
    agent: (agent: string) => agentHeads.get(agent),
    sessionsOf: (agent: string) => agents.find(([name]) => name === agent)?.[1].length ?? 0,
    group: (key: string) => groupHeads.get(key),
    groups: sessionGroups.length,
  };
}

type Heads = ReturnType<typeof headsOf>;

// Where the tree branches below its top, as GroupedRows draws it and
// treeHeaders names it: grouped by topic, a session's topics when it carries
// two or more, as its roll-up or the rows loaded say; grouped by session
// group, the groups when the list holds two or more, no group among them,
// the sessions heading the list otherwise, as grouped by session or by
// topic; and grouped by agent, an agent's sessions when it has two or more.
const topicsBranch = (grouping: ThreadGrouping, session: SessionGroup, loaded: number) =>
  grouping === "topic" && Math.max(session.topics?.length ?? 0, loaded) >= 2;
const groupsBranch = (grouping: ThreadGrouping, heads: Heads) =>
  grouping === "session_group" && heads.groups >= 2;
const sessionsBranch = (heads: Heads, agent: string) => heads.sessionsOf(agent) >= 2;

// treeHeaders names every header of the list's tree, at every level, folded
// away or not, as this browser keeps their folds: every session the roll-ups
// list, with the agents and groups holding them, as GroupedRows draws them,
// and the topics of each session as its roll-up and the threads it has
// loaded give them, which GroupedRows draws only once they load, so a
// session folded away before it loaded still names its topics.
export function treeHeaders(
  threads: ListedThread[],
  groups: ThreadGroups | undefined,
  grouping: ThreadGrouping,
): string[] {
  const heads = headsOf(groups);
  const listed = groups?.sessions ?? [];
  if (grouping === "agent") {
    return gather(listed, (session) => session.agent).flatMap(([agent, held]) => [
      agentHeader(agent),
      ...(sessionsBranch(heads, agent)
        ? held.map((session) => sessionHeader(pathOf(session)))
        : []),
    ]);
  }
  const loaded = new Map(gather(threads, pathOf));
  const sessionHeaders = (held: SessionGroup[]) =>
    held.flatMap((session) => {
      const path = pathOf(session);
      const topics = new Set([
        ...(session.topics ?? []).map(({ topic }) => topicHeader(path, topic)),
        ...(loaded.get(path) ?? []).map((thread) => topicHeader(path, thread.topic)),
      ]);
      return [sessionHeader(path), ...(topicsBranch(grouping, session, topics.size) ? topics : [])];
    });
  return groupsBranch(grouping, heads)
    ? gather(listed, groupKeyOf).flatMap(([key, held]) => [
        groupHeader(key),
        ...sessionHeaders(held),
      ])
    : sessionHeaders(listed);
}

const rowsOf = (threads: ListedThread[], level: FoldLevel, list: ListShown) => (
  <ul className="threads">
    {threads.map((thread) => (
      <ThreadRow key={thread.id} thread={thread} level={level} list={list} />
    ))}
  </ul>
);

// GroupedRows draws a header for every session the roll-ups list, in their
// order, under its agent's or its group's as the grouping has it, whether or
// not any of its threads has loaded, and under each its threads as they load
// (SessionThreads), grouped by topic under their topics' headers when they
// branch.
export function GroupedRows({
  groups,
  grouping,
  list,
  pages,
}: {
  groups: ThreadGroups | undefined;
  grouping: ThreadGrouping;
  list: ListShown;
  pages: SessionPages;
}) {
  const folds = useFolds(groupFoldKey(grouping), groupFoldTree);
  const palette = usePalette();
  const selection = useContext(ListSelection);
  const marked = selection?.marked;
  const whole = selection?.whole === true;
  const tally = useMemo(() => tallyOf(marked ?? [], whole), [marked, whole]);
  const heads = headsOf(groups);
  const listed = groups?.sessions ?? [];
  const top: Placement = { level: 2, depth: "outer" };
  // A session's threads, at the placement of what its header holds: under
  // their topics when they branch, or else as rows.
  const threadsOf = (session: SessionGroup, at: Placement, spoken: string) => {
    const path = pathOf(session);
    return (
      <SessionThreads key={path} path={path} name={spoken} pages={pages}>
        {(inSession) => {
          const topics = gather(inSession, (thread) => thread.topic ?? "");
          return topicsBranch(grouping, session, topics.length)
            ? topics.map(([, onTopic]) => {
                const topic = onTopic[0]?.topic;
                return (
                  <GroupFold
                    key={topic ?? ""}
                    header={topicHeader(path, topic)}
                    owns={[topicHeader(path, topic)]}
                    tally={tally}
                    at={at}
                    label={
                      topic === undefined
                        ? bare("No topic")
                        : located([["topic", topic]], { topic: [`${path}/${topic}`] })
                    }
                    rollup={session.topics?.find((each) => each.topic === topic)?.rollup}
                    folds={folds}
                    list={list}
                  >
                    {rowsOf(onTopic, under(at).level, list)}
                  </GroupFold>
                );
              })
            : rowsOf(inSession, at.level, list);
        }}
      </SessionThreads>
    );
  };
  // A session under its header, at a placement, its place named as given.
  const sessionFold = (session: SessionGroup, at: Placement, place: Place) => {
    const path = pathOf(session);
    const label = located(place, { session: [path] });
    return (
      <GroupFold
        key={path}
        header={sessionHeader(path)}
        at={at}
        label={label}
        session={sessionOf(path)}
        rollup={session.rollup}
        owns={[sessionHeader(path)]}
        tally={tally}
        presence={session.presence}
        folds={folds}
        list={list}
      >
        {threadsOf(session, under(at), label.spoken)}
      </GroupFold>
    );
  };
  if (grouping !== "agent") {
    const sessionFolds = (held: SessionGroup[], at: Placement) =>
      held.map((session) =>
        sessionFold(session, at, [
          ["agent", session.agent],
          ["session", session.session],
        ]),
      );
    if (!groupsBranch(grouping, heads)) {
      return sessionFolds(listed, top);
    }
    return gather(listed, groupKeyOf).map(([key, held]) => {
      const group = held[0]?.group;
      return (
        <GroupFold
          key={key}
          header={groupHeader(key)}
          owns={held.map((session) => sessionHeader(pathOf(session)))}
          tally={tally}
          at={top}
          label={
            group === undefined
              ? bare("No group", { session_group: [noGroup] })
              : {
                  shown: (
                    <>
                      <Swatch color={palette.group(group.id)} />
                      {group.name}
                    </>
                  ),
                  spoken: `Group ${group.name}`,
                  narrowing: { session_group: [group.id] },
                }
          }
          rollup={heads.group(key)}
          folds={folds}
          list={list}
        >
          {sessionFolds(held, under(top))}
        </GroupFold>
      );
    });
  }
  return gather(listed, (session) => session.agent).map(([agent, held]) => {
    const inner = under(top);
    const label = located([["agent", agent]], { agent: [agent] });
    return (
      <GroupFold
        key={agent}
        header={agentHeader(agent)}
        owns={[agentHeader(agent)]}
        tally={tally}
        at={top}
        label={label}
        rollup={heads.agent(agent)?.rollup}
        presence={heads.agent(agent)?.presence}
        folds={folds}
        list={list}
      >
        {sessionsBranch(heads, agent)
          ? held.map((session) => sessionFold(session, inner, [["session", session.session]]))
          : held.map((session) => threadsOf(session, inner, label.spoken))}
      </GroupFold>
    );
  });
}
