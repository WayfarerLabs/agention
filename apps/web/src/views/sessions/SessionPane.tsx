import type { SessionSummary } from "@wayfarerlabs/agention-api";
import { useEffect, useRef } from "react";
import { ActionBar, BarLink, BarSlots } from "../../action-bar.tsx";
import { type AgentList, ApiFailure, changeLanded, request, sessionPath } from "../../api.ts";
import { Loadable, PageHeading } from "../../components.tsx";
import { type Resource, useResource } from "../../data.ts";
import { useShortcuts } from "../../keyboard.tsx";
import { navigate } from "../../router.tsx";
import { type Handlers, organizing } from "./SessionFolds.tsx";
import { findSession, SessionOpen, sessionKey } from "./SessionRow.tsx";

// The root's property holding how tall the session's bar is, which the
// page's scroll padding keeps clear.
const sessionBarHeight = "--session-bar-height";

// ReadAlone hears each read the session open makes of its own, of a session
// the view's reading of the sessions does not hold, by its agent.
export type ReadAlone = (agent: string, session: SessionSummary) => void;

// SessionPane is a session at its own address: beside the sessions' rows at
// a desktop's width, and alone on a narrower screen, its facts leading to any
// registration waiting to be approved onto it, over a bar at its foot
// (PaneBar). It shows the session as the view's own reading of the sessions
// holds it, so it follows every refresh and change the rows do, and reads on
// its own a session that reading does not hold (ShownSession), telling the
// view each such read (readAlone).
export function SessionPane({
  agent,
  session,
  sessions,
  rows,
  readAlone,
  ...handlers
}: {
  agent: string;
  session: string;
  sessions: Resource<AgentList>;
  // The address of the rows, as arranged.
  rows: string;
  readAlone: ReadAlone;
} & Handlers) {
  const listed = findSession(sessions.data?.agents, agent, session);
  return (
    <article className="session-page">
      <Loadable data={sessions.data} failure={sessions.failure} retry={sessions.refresh}>
        {() => (
          <ShownSession
            agent={agent}
            session={session}
            listed={listed}
            readAlone={readAlone}
            {...handlers}
          />
        )}
      </Loadable>
      <PaneBar rows={rows} />
    </article>
  );
}

// ShownSession is the session open, from the view's reading of the sessions
// while it holds the session (listed), and otherwise from a read of its own
// (getSession), as for one its agent's list leaves out past the most a list
// holds, opened from the search or a link. The read is always mounted but
// asks the server only while the session is unlisted, again as the view
// refreshes and as a change lands, as one made through its options does.
// Crossing between listed and unlisted, the session shows what it last
// showed until the read arrives, so what is open on it, such as a question
// before revoking, stays. Each read that finds the session goes to
// readAlone, so what the view opens on the session, such as the new-thread
// sheet, follows it as it follows the listed. A session that does not exist
// says so.
function ShownSession({
  agent,
  session,
  listed,
  readAlone,
  refresh,
  newThread,
  organize,
}: {
  agent: string;
  session: string;
  listed: SessionSummary | undefined;
  readAlone: ReadAlone;
} & Handlers) {
  const unlisted = listed === undefined;
  const read = useResource((signal) =>
    unlisted
      ? request<SessionSummary>("GET", sessionPath(agent, session, ""), { signal })
      : Promise.resolve(undefined),
  );
  const { refresh: reread } = read;
  useEffect(() => {
    window.addEventListener(changeLanded, reread);
    return () => window.removeEventListener(changeLanded, reread);
  }, [reread]);
  // The read made as it mounted serves its first state; a later crossing
  // into unlisted reads at once.
  const crossed = useRef(unlisted);
  useEffect(() => {
    if (unlisted && !crossed.current) {
      void reread();
    }
    crossed.current = unlisted;
  }, [unlisted, reread]);
  // The read answers nothing while the session is listed, so a session it
  // holds is one it read on its own.
  useEffect(() => {
    if (read.data !== undefined) {
      readAlone(agent, read.data);
    }
  }, [agent, read.data, readAlone]);
  const last = useRef<SessionSummary>(undefined);
  const shown = listed ?? read.data ?? last.current;
  last.current = shown;
  const failure = unlisted ? read.failure : undefined;
  if (shown === undefined && failure instanceof ApiFailure && failure.code === "not_found") {
    const path = sessionKey(agent, session);
    return (
      <>
        <PageHeading>{path}</PageHeading>
        <p className="empty">There is no session {path}.</p>
      </>
    );
  }
  return (
    <Loadable data={shown} failure={failure} retry={reread}>
      {(found) => (
        <SessionOpen
          agent={agent}
          session={found}
          refresh={refresh}
          newThread={(opener) => newThread(agent, found, opener)}
          organize={organizing(organize, agent, found)}
        />
      )}
    </Loadable>
  );
}

// PaneBar is the bar at the foot of what is open from the rows, a session
// or a registration: Sessions, back to the rows as arranged (rows), as u and
// Escape go.
export function PaneBar({ rows }: { rows: string }) {
  const bar = useRef<HTMLElement>(null);
  useShortcuts("Session", { backToSessions: () => navigate(rows) });
  return (
    <ActionBar label="Session actions" height={sessionBarHeight} bar={bar}>
      <BarSlots>
        <BarLink to={rows} icon="arrow-left" label="Sessions" name="Back to sessions" />
      </BarSlots>
    </ActionBar>
  );
}

// NoSession holds the session's pane while nothing is open.
export function NoSession() {
  return <p className="empty">Choose a session in the list to see it here.</p>;
}
