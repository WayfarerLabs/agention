import type { GroupsAndTags, SessionSummary, ThreadsView } from "@wayfarerlabs/agention-api";
import { useEffect, useRef, useState } from "react";
import { type AgentList, describeFailure, listSessions } from "../../api.ts";
import { PathParts } from "../../components.tsx";
import { type Resource, useResource } from "../../data.ts";
import { loadGroupsAndTags } from "../../organizing.tsx";
import { listViewOf, useLocation } from "../../router.tsx";
import { matchRoute } from "../../routes.ts";
import { arrange, sessionsViewOf } from "../sessions/arrangement.ts";
import { NewThreadSheet } from "../sessions/NewThreadSheet.tsx";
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
  const { pathname, search } = useLocation();
  // The thread list's filters, while the list or a thread from it is on
  // screen.
  const route = matchRoute(pathname).name;
  const view =
    route === "threads" || route === "thread" ? listViewOf(new URLSearchParams(search)) : undefined;
  const back = () => button.current?.focus({ preventScroll: true });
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
      {step.kind === "picking" && (
        <SessionPicker
          anchor={button.current}
          view={view}
          onPick={(agent, session) => setStep({ kind: "writing", agent, session, at: pathname })}
          onClose={() => {
            // Picking a session moves on to writing; closing without one
            // returns to the button.
            setStep((current) => {
              if (current.kind === "picking") {
                back();
                return { kind: "idle" };
              }
              return current;
            });
          }}
        />
      )}
      {step.kind === "writing" && (
        <NewThreadSheet
          agent={step.agent}
          session={step.session}
          onClose={() => {
            setStep({ kind: "idle" });
            back();
          }}
        />
      )}
    </>
  );
}

// SessionPicker loads the sessions and the groups' order as it opens, and
// offers each session to pick.
function SessionPicker({
  anchor,
  view,
  onPick,
  onClose,
}: {
  anchor: HTMLElement | null;
  view: ThreadsView | undefined;
  onPick: (agent: string, session: SessionSummary) => void;
  onClose: () => void;
}) {
  const sessions = useResource<AgentList>(listSessions);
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
  if (loaded === undefined) {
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
        : [];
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
  const narrowed = view !== undefined && narrowsSessions(view);
  const kept = (each: (typeof found)[number]) =>
    narrowed && keepsSession(view, each.entry, each.session);
  const lead = found.filter(kept);
  const rest = found.filter((each) => !kept(each));
  const item = (
    { entry, session, group }: (typeof found)[number],
    matching: boolean,
    divided: string | undefined,
  ): PickerItem => {
    const path = `${entry.agent}/${session.session}`;
    return {
      key: path,
      heading: grouped ? (group ?? "No group") : undefined,
      divided,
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
          {matching && <span className="visually-hidden">, matching the list's filters</span>}
        </span>
      ),
      pick: () => {
        onPick(entry.agent, session);
        return "close";
      },
    };
  };
  const items = narrowed
    ? [
        ...lead.map((each, index) =>
          item(each, true, index === 0 ? "Matching the list's filters" : undefined),
        ),
        ...rest.map((each, index) =>
          item(
            each,
            false,
            index > 0
              ? undefined
              : lead.length === 0
                ? "No session matches the list's filters"
                : "Other sessions",
          ),
        ),
      ]
    : found.map((each) => item(each, false, undefined));
  return {
    items,
    empty:
      listed.length === 0
        ? "No session yet: approve an agent's registration first."
        : "No session matches.",
    ...(loaded.truncated
      ? {
          notes: <p className="muted">Only the first agents are listed, as on the Sessions tab.</p>,
        }
      : {}),
  };
}
