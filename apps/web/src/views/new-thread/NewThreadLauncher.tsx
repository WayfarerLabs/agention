import type { GroupsAndTags, SessionSummary, ThreadsView } from "@wayfarerlabs/agention-api";
import { useEffect, useRef, useState } from "react";
import { type AgentList, describeFailure, listSessions } from "../../api.ts";
import { LeftOut, PathParts } from "../../components.tsx";
import { type Resource, useResource } from "../../data.ts";
import { loadGroupsAndTags } from "../../organizing.tsx";
import { useListView, useLocation } from "../../router.tsx";
import { matchRoute } from "../../routes.ts";
import { arrange, sessionsViewOf } from "../sessions/arrangement.ts";
import { useKeptDraft } from "../sessions/KeptDraftNotice.tsx";
import { NewThreadSheet } from "../sessions/NewThreadSheet.tsx";
import { findSession } from "../sessions/SessionRow.tsx";
import { type PickerItem, type PickerList, Picker } from "../sessions/Picker.tsx";
import { keepsSession, narrowsSessions } from "./matching.ts";

// New thread in the banner, beside the views' tabs: the operator picks a
// session, then writes the thread in the new-thread sheet the sessions view
// opens, which goes to the thread once it starts. The picker lists every
// session, under its group, in the operator's order, no group last, its
// agents and their sessions by name, as the sessions view arranges them by
// default; a search narrows it by agent, session, group or title. While the
// thread list on screen has a filter on that describes sessions (matching.ts),
// the sessions it keeps lead, and a divider parts them from the rest.

// What the launcher is doing: nothing, picking a session, or writing a new
// thread on the one picked.
type Step =
  | { kind: "idle" }
  | { kind: "picking" }
  | { kind: "writing"; agent: string; session: SessionSummary; at: string };

export function NewThreadLauncher() {
  const button = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const { pathname } = useLocation();
  // The thread list's filters, while the list is on screen, or a thread with
  // the list it returns to (useListView).
  const route = matchRoute(pathname).name;
  const listView = useListView();
  const view = route === "threads" || route === "thread" ? listView : undefined;
  const back = () => button.current?.focus({ preventScroll: true });
  // Opening the sheet takes away the notice a sheet closed before left.
  const keptDraft = useKeptDraft();
  // The banner stays as the page moves, so the sheet ends once the page goes
  // elsewhere, as it does to the thread a start opens, keeping its draft
  // when it goes before the start, as Back takes it.
  useEffect(() => {
    if (step.kind === "writing" && step.at !== pathname) {
      setStep({ kind: "idle" });
    }
  }, [step, pathname]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="new-thread-launch"
        // Named apart from a session's own New thread, which names no
        // session to pick, its name starting with the words it shows.
        aria-label="New thread on a session"
        aria-haspopup="dialog"
        onClick={() => setStep({ kind: "picking" })}
      >
        New thread
      </button>
      {step.kind !== "idle" && (
        <Launch
          step={step}
          anchor={button.current}
          view={view}
          onPick={(agent, session) => {
            keptDraft.clear();
            setStep({ kind: "writing", agent, session, at: pathname });
          }}
          onClose={() => {
            setStep({ kind: "idle" });
            back();
          }}
        />
      )}
    </>
  );
}

// Launch loads the sessions as the picker opens and keeps them current, as
// views refresh, through picking and writing alike, so the sheet follows the
// session picked as the sessions view's own does: stopping, or losing its
// last credential, while the operator writes says so, and coming back clears
// it. Once a list leaves the session out, as one that holds only its first
// sessions may, the sheet keeps the summary picked and says the session's
// current state is not known.
function Launch({
  step,
  anchor,
  view,
  onPick,
  onClose,
}: {
  step: Exclude<Step, { kind: "idle" }>;
  anchor: HTMLElement | null;
  view: ThreadsView | undefined;
  onPick: (agent: string, session: SessionSummary) => void;
  onClose: () => void;
}) {
  const sessions = useResource<AgentList>(listSessions);
  const current =
    step.kind === "writing"
      ? findSession(sessions.data?.agents, step.agent, step.session.session)
      : undefined;
  return step.kind === "picking" ? (
    <SessionPicker
      sessions={sessions}
      anchor={anchor}
      view={view}
      onPick={onPick}
      onClose={onClose}
    />
  ) : (
    <NewThreadSheet
      agent={step.agent}
      session={current ?? step.session}
      unlisted={sessions.data !== undefined && current === undefined}
      onClose={onClose}
    />
  );
}

// SessionPicker loads the groups' order as it opens, and offers each session
// to pick.
function SessionPicker({
  sessions,
  anchor,
  view,
  onPick,
  onClose,
}: {
  sessions: Resource<AgentList>;
  anchor: HTMLElement | null;
  view: ThreadsView | undefined;
  onPick: (agent: string, session: SessionSummary) => void;
  onClose: () => void;
}) {
  const groups = useResource<GroupsAndTags>(loadGroupsAndTags);
  return (
    <Picker
      label="New thread on a session"
      searchLabel="Find a session"
      anchor={anchor}
      multiple={false}
      list={(typed) => sessionChoices(sessions, groups, view, typed, onPick)}
      onClose={onClose}
    />
  );
}

// sessionChoices is the picker's list for what was typed.
function sessionChoices(
  sessions: Resource<AgentList>,
  groups: Resource<GroupsAndTags>,
  view: ThreadsView | undefined,
  typed: string,
  onPick: (agent: string, session: SessionSummary) => void,
): PickerList {
  const loaded = sessions.data;
  // The groups' order comes in a load of its own, which the list waits for,
  // so its sections never move under the pointer; once that load fails, the
  // groups go by name.
  if (loaded === undefined || (groups.data === undefined && groups.failure === undefined)) {
    return {
      items: [],
      empty:
        sessions.failure === undefined
          ? "Loading sessions."
          : `The sessions could not be loaded. ${describeFailure(sessions.failure)}`,
    };
  }
  const order = groups.data?.groups.map((group) => group.id) ?? [];
  const arranged = arrange(sessionsViewOf(new URLSearchParams()), loaded.agents, order);
  const listed =
    arranged.kind === "groups"
      ? arranged.groups.flatMap((fold) =>
          fold.agents.flatMap((entry) =>
            entry.sessions.map((session) => ({ entry, session, group: fold.group?.name })),
          ),
        )
      : arranged.kind === "agents"
        ? arranged.agents.flatMap((entry) =>
            entry.sessions.map((session) => ({ entry, session, group: undefined })),
          )
        : // Grouped by session, which the default arrangement never is, each
          // session stands alone, its agent's tags found among the agents.
          arranged.sessions.map(({ agent, session }) => ({
            entry: {
              agent,
              tags: loaded.agents.find((each) => each.agent === agent)?.tags ?? [],
            },
            session,
            group: undefined,
          }));
  const grouped = arranged.kind === "groups";
  const needle = typed.toLowerCase();
  const found = listed.filter(
    ({ entry, session, group }) =>
      needle === "" ||
      [
        entry.agent,
        session.session,
        `${entry.agent}/${session.session}`,
        group,
        session.status?.title,
      ].some((text) => text?.toLowerCase().includes(needle)),
  );
  // Whether the list holds every session: it may leave agents out, past the
  // most a list holds, and each agent its sessions past the same, so a
  // match not found may be among those left out, and says so.
  const agentsLeftOut = loaded.truncated;
  const sessionsLeftOut = loaded.agents.some((entry) => entry.truncated);
  const listedOnly = agentsLeftOut || sessionsLeftOut ? "listed " : "";
  const narrowed = view !== undefined && narrowsSessions(view);
  const kept = (each: (typeof found)[number]) =>
    narrowed && keepsSession(view, each.entry, each.session);
  const lead = found.filter(kept);
  // Whether the filters keep any session at all, whatever is typed.
  const keepsAny = listed.some(kept);
  const rest = found.filter((each) => !kept(each));
  const item = (
    { entry, session, group }: (typeof found)[number],
    matching: boolean,
    divider: string | undefined,
  ): PickerItem => {
    const path = `${entry.agent}/${session.session}`;
    return {
      key: path,
      heading: grouped ? (group ?? "No group") : undefined,
      divider,
      content: (
        <span className="session-choice">
          <PathParts
            place={[
              ["agent", entry.agent],
              ["session", session.session],
            ]}
          />
          {session.status?.title !== undefined && (
            <span className="session-choice-title">{session.status.title}</span>
          )}
          {grouped && <span className="visually-hidden">, in {group ?? "no group"}</span>}
          {matching && <span className="visually-hidden">, matching the current filter</span>}
        </span>
      ),
      // Picking moves on to writing, which takes the picker's place, so the
      // picker never closes on its own then.
      pick: () => {
        onPick(entry.agent, session);
        return undefined;
      },
    };
  };
  const items = narrowed
    ? [
        ...lead.map((each, index) => item(each, true, index === 0 ? "Current filter" : undefined)),
        ...rest.map((each, index) =>
          item(
            each,
            false,
            index > 0
              ? undefined
              : keepsAny
                ? "Other sessions"
                : `No ${listedOnly}session matches the current filter`,
          ),
        ),
      ]
    : found.map((each) => item(each, false, undefined));
  return {
    items,
    empty:
      listed.length === 0
        ? "No session yet: approve an agent's registration first."
        : `No ${listedOnly}session matches.`,
    ...(agentsLeftOut || sessionsLeftOut
      ? {
          notes: (
            <>
              {agentsLeftOut && <LeftOut items="agents" />}
              {sessionsLeftOut && <LeftOut items="sessions of some agents" />}
            </>
          ),
        }
      : {}),
  };
}
