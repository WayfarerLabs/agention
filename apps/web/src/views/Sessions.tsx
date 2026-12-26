import type { SessionSummary } from "@wayfarerlabs/agention-api";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { type AgentList, describeFailure, listSessions } from "../api.ts";
import { LeftOut, Loadable, PageHeading, usePageTitle } from "../components.tsx";
import { useResource } from "../data.ts";
import { loadGroupsAndTags, PaletteProvider } from "../organizing.tsx";
import { useShortcuts } from "../keyboard.tsx";
import { correctPoppedEntry, navigate, useLocation } from "../router.tsx";
import { matchRoute } from "../routes.ts";
import {
  enterList,
  fold,
  foldTree,
  open as openStop,
  sessionRows,
  step,
  toggle,
  unfold,
} from "./row-keys.ts";
import { useBackToList, type WholeFolds } from "./list-head.tsx";
import {
  keepSessionsView,
  type SessionsView,
  sessionsQuery,
  sessionsViewOf,
} from "./sessions/arrangement.ts";
import { SessionGroupPicker, TagsSetter } from "./sessions/GroupsAndTags.tsx";
import { useKeptDraft } from "./sessions/KeptDraftNotice.tsx";
import { NewThreadSheet } from "./sessions/NewThreadSheet.tsx";
import { listWaiting, type WaitingList } from "./sessions/Registrations.tsx";
import { RegistrationPane } from "./sessions/RegistrationPane.tsx";
import {
  type Organizing,
  SessionFolds,
  SessionsHead,
  wholeFolds,
  WaitingFold,
} from "./sessions/SessionFolds.tsx";
import { NoSession, SessionPane } from "./sessions/SessionPane.tsx";
import { SessionSearch } from "./sessions/SessionSearch.tsx";
import { findSession, sessionKey, WaitingRegistrations } from "./sessions/SessionRow.tsx";
import { Panes, useSideBySide } from "./side-by-side.tsx";

// The sessions view: every session the operator's agents run, in one view,
// on the rows' address, /sessions, and on each session's,
// /sessions/<agent>/<session>. At a desktop's width the rows and the session
// open stand side by side, as the thread list and a thread do
// (side-by-side.tsx): a row is a link to its session, which shows whole in
// the pane beside the rows, each at its own address, so the browser's Back
// steps through the sessions looked at, and the arrangement on screen is the
// layout's own (useKeptArrangement); a registration waiting opens the same
// way. While nothing is open, the pane holds a word on how to choose. On a
// narrower screen, as on a phone, the rows show alone, and a session opens
// on its own page, as a thread does.
//
// The rows' pane, top to bottom: a search finding any agent or session by
// name, past what the rows hold, and opening the session picked, which leaves
// the rows as they are (SessionSearch); the registrations waiting for
// approval, a row each in a fold of their own above the rest whatever the
// arrangement (WaitingFold), each opening at its own address,
// /registrations/<id>, the page holding its approval (RegistrationPane); the
// agents and their sessions, under a head choosing how they are grouped and
// sorted
// (sessions/arrangement.ts), as the thread list's head does, which the
// address keeps, a session's row leading to any registration waiting to be
// approved onto it (WaitingRegistrations). By default, once some session is
// in a group, the agents fold under their groups, in the operator's order,
// which each group's head moves, and no group last, an agent with sessions
// in two groups coming under each with that group's sessions alone; until
// then, and grouped by agent, each agent folds under its header, rolling up
// its sessions' threads, open asks, unread updates, and stranded and Settled
// threads, with links to its threads and its stranded and Settled threads,
// its tags and a menu setting them, over a row for each of its sessions;
// grouped by session, the rows stand alone.
// Every chip that stands for threads, the names of groups, agents and
// sessions among them, links to those threads on the thread list, and
// following one never folds anything; a header's chevron folds it, as a
// click on the rest of its bar does, and while the sessions fold under
// headers, the head's Fold all and Unfold all fold and unfold every group
// and agent, as one button where the head has room for only one. The view
// reads every session and every registration waiting before it shows any,
// so it arranges them whole. It refreshes as every view does.
// The operator's groups and tags load beside the sessions, for their
// colors and the groups' order; a session's group and an agent's or a
// session's tags are picked from their options menus, each pick applied at
// once. This browser keeps the groups and agents it folds. What a fold hides
// is not loaded, so a session's log loads and is read only while the session
// is open.

// What is open from the rows: a session, or a registration waiting.
type OpenFromRows =
  { name: "session"; agent: string; session: string } | { name: "registration"; id: number };

export function Sessions({
  open,
}: {
  // What the view's address opens, if it opens anything.
  open: OpenFromRows | undefined;
}) {
  const sideBySide = useSideBySide();
  // How the view arranges the sessions, which lives in the address.
  // Choosing another arrangement replaces the address, so going back leaves
  // the view rather than stepping through every choice, and is kept for the
  // addresses that name none.
  const location = useLocation();
  const view = sessionsViewOf(location.searchParams);
  const choose = (next: SessionsView) => {
    keepSessionsView(next);
    navigate(`${location.pathname}${sessionsQuery(next)}`, { replace: true });
  };
  const arranged = sessionsQuery(view);
  useKeptArrangement(sideBySide, arranged);
  const waiting = useResource<WaitingList>(listWaiting);
  const sessions = useResource<AgentList>(listSessions);
  const requests = waiting.data?.registrations ?? [];
  // The page has one title and one level-one heading: the session's or the
  // registration's while one is open, and the view's otherwise.
  const openRegistration =
    open?.name === "registration" ? requests.find((each) => each.id === open.id) : undefined;
  usePageTitle(
    open === undefined
      ? "Sessions"
      : open.name === "session"
        ? sessionKey(open.agent, open.session)
        : openRegistration === undefined
          ? "Registration"
          : `Registration ${openRegistration.code}`,
  );
  // The operator's groups and tags, for their colors and the groups' order,
  // which a change to a session's group or tags can add to.
  const known = useResource(loadGroupsAndTags);
  const { refresh: refreshWaiting } = waiting;
  const { refresh: refreshSessions } = sessions;
  const { refresh: refreshKnown } = known;
  // Each decision or read the view makes reloads it, settling once the
  // registrations waiting and the sessions have.
  const refresh = useCallback(async () => {
    await Promise.all([refreshWaiting(), refreshSessions(), refreshKnown()]);
  }, [refreshWaiting, refreshSessions, refreshKnown]);
  const organized = () => {
    refreshSessions();
    refreshKnown();
  };
  const whole = wholeFolds(view);
  // The way back to the rows from their head, which a pick there owes once
  // the rows show the arrangement it chose, as they do at once with the
  // sessions loaded.
  const back = useBackToList(sessionRows);
  const { shown: settle } = back;
  const rowsShown = sessions.data !== undefined;
  useLayoutEffect(() => {
    if (rowsShown) {
      settle();
    }
  }, [arranged, rowsShown, settle]);
  // The session the new-thread sheet is open on, as it was when the sheet
  // opened or as the session open last read it on its own since, and the
  // control focus returns to when it closes. The sheet follows the session as
  // the view's reading of the sessions holds it, and otherwise as that read
  // last found it.
  const [writing, setWriting] = useState<{
    agent: string;
    session: SessionSummary;
    opener: HTMLElement | null;
  }>();
  // Each read the session open makes of its own (SessionPane) becomes the
  // session the sheet is open on, when it is that session.
  const readAlone = useCallback(
    (agent: string, session: SessionSummary) =>
      setWriting((current) =>
        current?.agent === agent && current.session.session === session.session
          ? { ...current, session }
          : current,
      ),
    [],
  );
  const [organizing, setOrganizing] = useState<Organizing>();
  const doneOrganizing = () => {
    setOrganizing(undefined);
    organizing?.opener?.focus({ preventScroll: true });
  };
  const writingOn =
    writing === undefined
      ? undefined
      : (findSession(sessions.data?.agents, writing.agent, writing.session.session) ??
        writing.session);
  // Opening the sheet takes away the notice a sheet closed before left.
  const keptDraft = useKeptDraft();
  const handlers = {
    refresh,
    newThread: (agent: string, session: SessionSummary, opener: HTMLElement | null) => {
      keptDraft.clear();
      setWriting({ agent, session, opener });
    },
    organize: setOrganizing,
  };
  // The rows wait for the registrations waiting, or their failure, as for
  // the sessions, so the rows do not move as the requests arrive above them;
  // the requests wait for the sessions, or their failure, as what each
  // proposes is told from them.
  const loaded = waiting.data !== undefined || waiting.failure !== undefined;
  const sessionsSettled = sessions.data !== undefined || sessions.failure !== undefined;
  const searchBox = useRef<HTMLInputElement>(null);
  const rows = (
    <>
      <RowKeys searchBox={searchBox} whole={whole} />
      {open === undefined && <PageHeading visuallyHidden>Sessions</PageHeading>}
      <SessionSearch box={searchBox} leave={leaveSearch} />
      {/* What fails to load of the registrations waiting says so, with a
          retry, the sessions showing meanwhile. */}
      {waiting.failure !== undefined && (
        <div className="notice danger" role="alert">
          <p>
            The registrations waiting for approval could not be loaded.{" "}
            {describeFailure(waiting.failure)}
          </p>
          <button type="button" className="secondary" onClick={() => void refreshWaiting()}>
            Try again
          </button>
        </div>
      )}
      {loaded && sessionsSettled && (
        <>
          <WaitingFold waiting={requests} agents={sessions.data?.agents} />
          {waiting.data?.truncated === true && (
            <LeftOut items="registrations waiting for approval" />
          )}
        </>
      )}
      {/* The sessions' heading is for assistive technology alone, since the
          tab already says what the page shows; it keeps the agents'
          headers from falling under Waiting for approval's in the page's
          outline. */}
      <section aria-labelledby="sessions-heading" {...foldTree}>
        <h2 id="sessions-heading" className="visually-hidden">
          Sessions
        </h2>
        <Loadable
          data={loaded ? sessions.data : undefined}
          failure={sessions.failure}
          retry={sessions.refresh}
        >
          {({ agents, truncated }) =>
            agents.length === 0 && requests.length === 0 ? (
              <p className="empty">
                No agent has a session yet. When an agent registers, it shows a code to relay to
                you, and its registration appears here, waiting for your approval.
              </p>
            ) : (
              <>
                <SessionsHead
                  view={view}
                  agents={agents}
                  choose={choose}
                  whole={whole}
                  back={back}
                />
                {/* The groups and tags color the view and give the groups'
                    order, so a failed load of them says so, with a retry. */}
                {known.failure !== undefined && (
                  <div className="notice danger" role="alert">
                    <p>
                      Your groups and tags could not be loaded. {describeFailure(known.failure)}
                    </p>
                    <button type="button" className="secondary" onClick={() => void refreshKnown()}>
                      Try again
                    </button>
                  </div>
                )}
                <SessionFolds
                  agents={agents}
                  truncated={truncated}
                  view={view}
                  known={known.data}
                  knownFailure={known.failure}
                  refreshKnown={refreshKnown}
                  {...handlers}
                />
                {truncated && <LeftOut items="agents" />}
              </>
            )
          }
        </Loadable>
      </section>
    </>
  );
  return (
    <PaletteProvider known={known.data}>
      <WaitingRegistrations.Provider value={requests}>
        <Panes
          sideBySide={sideBySide}
          open={open === undefined ? undefined : location.pathname}
          list={{ label: "Session list", content: rows }}
          detail={{
            label: "Session",
            content:
              open === undefined ? (
                <NoSession />
              ) : open.name === "registration" ? (
                <RegistrationPane
                  id={open.id}
                  waiting={waiting}
                  sessions={sessions}
                  arranged={arranged}
                  refresh={refresh}
                />
              ) : (
                <SessionPane
                  agent={open.agent}
                  session={open.session}
                  sessions={sessions}
                  rows={`/sessions${arranged}`}
                  readAlone={readAlone}
                  {...handlers}
                />
              ),
          }}
        />
      </WaitingRegistrations.Provider>
      {organizing?.kind === "group" && (
        <SessionGroupPicker
          agent={organizing.agent}
          session={organizing.session.session}
          group={organizing.session.group}
          anchor={organizing.opener}
          onClose={doneOrganizing}
          onChanged={organized}
        />
      )}
      {organizing?.kind === "tags" && (
        <TagsSetter
          label={
            organizing.session === undefined
              ? `Tags for ${organizing.agent}`
              : `Tags for ${organizing.agent}/${organizing.session.session}`
          }
          path={
            organizing.session === undefined
              ? `/agents/${organizing.agent}/tags`
              : `/s/${organizing.agent}/${organizing.session.session}/tags`
          }
          tags={organizing.tags}
          anchor={organizing.opener}
          onClose={doneOrganizing}
          onChanged={organized}
        />
      )}
      {writing !== undefined && writingOn !== undefined && (
        <NewThreadSheet
          agent={writing.agent}
          session={writingOn}
          onClose={() => {
            setWriting(undefined);
            writing.opener?.focus({ preventScroll: true });
          }}
        />
      )}
    </PaletteProvider>
  );
}

// useKeptArrangement keeps the arrangement on screen side by side as the
// layout's own, so going back or forward between sessions, or onto the rows'
// own entry, leaves the rows as arranged: before the page follows the entry
// gone to, its query is corrected to the arrangement as set, so the entry, a
// reload and the rows agree. One at a time, the rows, hidden while something
// is open, follow the arrangement each entry names.
function useKeptArrangement(sideBySide: boolean, arranged: string): void {
  useLayoutEffect(() => {
    if (!sideBySide) {
      return;
    }
    return correctPoppedEntry(() => {
      const { pathname, search } = window.location;
      const route = matchRoute(pathname).name;
      if (
        (route === "sessions" || route === "session" || route === "registration") &&
        search !== arranged
      ) {
        window.history.replaceState(window.history.state, "", `${pathname}${arranged}`);
      }
    });
  }, [sideBySide, arranged]);
}

// leaveSearch moves focus out of the search into the rows: onto the row of
// what is open beside them, or else the first header or row, or, with
// neither, the page's heading, so the rows' keys go on from there.
function leaveSearch(): void {
  if (!enterList(sessionRows)) {
    document.querySelector<HTMLElement>("h1")?.focus();
  }
}

// RowKeys gives the rows' keyboard shortcuts their actions while the rows
// are mounted: moving through the headers and rows, opening what the row
// holding focus stands for, as following its chevron does, folding and
// unfolding the header holding focus (row-keys.ts), while the sessions fold
// under headers, folding and unfolding them all (whole), and finding a
// session by name in the search box, selecting what it holds.
function RowKeys({
  searchBox,
  whole,
}: {
  searchBox: RefObject<HTMLInputElement | null>;
  whole: WholeFolds | undefined;
}) {
  useShortcuts("Session list", {
    nextSession: () => step(sessionRows, 1),
    previousSession: () => step(sessionRows, -1),
    openSession: () => openStop(sessionRows),
    unfoldSessionHeader: () => unfold(sessionRows),
    foldSessionHeader: () => fold(sessionRows),
    toggleSessionHeader: () => toggle(sessionRows),
    foldAllSessions: () => whole?.foldAll(),
    unfoldAllSessions: () => whole?.unfoldAll(),
    findSession: () => {
      searchBox.current?.focus();
      searchBox.current?.select();
    },
  });
  return null;
}
