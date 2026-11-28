import type { Registration, SessionSummary } from "@wayfarerlabs/agention-api";
import { createContext, type ReactNode, useContext, useId, useRef, useState } from "react";
import type { Agents } from "../../api.ts";
import { MenuItem, OptionsMenu, PageHeading } from "../../components.tsx";
import {
  conditionWords,
  nudgeNeedsYou,
  nudgeWords,
  type Observed,
  observedOf,
  plural,
  Since,
  Spoken,
  Time,
  terminalNeedsYou,
  Unable,
  unableOf,
  workStateWords,
} from "../../format.tsx";
import { Icon } from "../../icons.tsx";
import { Link, registrationHref, sessionHref } from "../../router.tsx";
import { BlockedLink, FilterLink, UnreadLink } from "../filter-links.tsx";
import { ListBeside, landFrom } from "../side-by-side.tsx";
import { sessionNeedsYou, useArranged } from "./arrangement.ts";
import { GroupChip, TagChip } from "./GroupsAndTags.tsx";
import { NeedsYouFlag, type ViewShown } from "./needs-you.tsx";
import { type Credential, proposalOf, proposalWords, Revocation } from "./Registrations.tsx";
import { AgentReadLink, OpenAsksLink, rollupOfSession, ThreadsLink } from "./roll-ups.tsx";
import { SessionDetail } from "./SessionDetail.tsx";

// One session in the sessions view, or one registration waiting for
// approval (RegistrationRow). In the rows a session is a row of three short
// lines, its head; where it is, as the server knows it, apart from what its
// agent reports: whether its bridge is connected and what its terminal
// shows, when its agent last checked in and when it last updated its status;
// and its key facts, the facts wrapping on a phone, so that many fit on a
// screen: the
// session's name and every fact that stands for threads link to them on the
// thread list. The row's chevron is a link to the session's address, as is
// a tap anywhere else on the row, but for the links and the controls on it:
// side by side (side-by-side.tsx) the session shows whole in the pane beside
// the rows (SessionOpen), its row marked while it does, and one pane at a
// time, as on a phone, on a page of its own, as a thread does.

// A session's path, by which the view names it.
export const sessionKey = (agent: string, session: string) => `${agent}/${session}`;

// findSession gives a session among the agents the view lists, by its agent
// and its name, if it is among them.
export const findSession = (
  agents: Agents | undefined,
  agent: string,
  session: string,
): SessionSummary | undefined =>
  agents?.find((entry) => entry.agent === agent)?.sessions.find((each) => each.session === session);

// What a session's options act through: reloading the view after something
// here changed it; opening the new-thread sheet on the session; and opening
// the sheet that sets its group or its tags. Focus returns to the control
// given when a sheet closes.
interface SessionActions {
  refresh: () => void;
  newThread: (opener: HTMLElement | null) => void;
  organize: (what: "group" | "tags", opener: HTMLElement | null) => void;
}

// The registrations waiting for approval, as the sessions view holds them,
// for a session's facts to lead to those waiting to be approved onto it
// (WaitingLinks).
export const WaitingRegistrations = createContext<readonly Registration[]>([]);

// RowLead is a row's chevron, the link to what the row stands for, at href,
// stretched under the whole row, named by name. The arrangement the rows are
// in goes with the address, as it goes with the rows' own; side by side,
// the row of what is open beside the rows is current, and opening it again
// lands in its pane.
function RowLead({ id, href, name }: { id: string; href: string; name: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  const beside = useContext(ListBeside);
  const arranged = useArranged();
  const current = beside?.open === href;
  return (
    <Link
      ref={link}
      id={id}
      className="session-lead"
      to={`${href}${arranged}`}
      {...(current ? { follow: () => landFrom(link.current) } : {})}
      aria-current={current ? "page" : undefined}
      aria-label={name}
      data-landing={beside?.left === href ? "" : undefined}
    >
      <Icon name="expand" />
    </Link>
  );
}

export function SessionRow({
  level,
  agent,
  session,
  alone = false,
  shown,
  ...actions
}: {
  // The level of the row's heading, one below its agent's, or the agents'
  // own when it stands alone.
  level: 3 | 4 | 5;
  agent: string;
  session: SessionSummary;
  // Whether it stands alone, with no agent's header above it, so it names
  // its agent too.
  alone?: boolean;
  // The rows on screen, which the row's Needs you flag filters.
  shown: ViewShown;
} & SessionActions) {
  const lead = useId();
  const path = sessionKey(agent, session.session);
  return (
    <li className="session-row">
      <Summary
        agent={agent}
        session={session}
        shown={shown}
        {...actions}
        heading={
          // The heading goes by its lead's name alone, as a Fold's does, so
          // the linked name beside it does not say it twice. The spaces
          // between the parts keep them apart as they are read; the layout
          // sets them apart for the eye.
          <Heading level={level} lead={lead}>
            <RowLead
              id={lead}
              href={sessionHref(agent, session.session)}
              name={`Session ${alone ? path : session.session}`}
            />{" "}
            <FilterLink
              className="session-name"
              narrowing={{ session: [path] }}
              spoken={`Threads of session ${path}`}
            >
              {alone ? path : session.session}
            </FilterLink>{" "}
            <TitleAndPercent status={session.status} />
          </Heading>
        }
      />
    </li>
  );
}

// Heading is a row's heading at its level, named by its lead.
function Heading({
  level,
  lead,
  children,
}: {
  level: 3 | 4 | 5;
  lead: string;
  children: ReactNode;
}) {
  const Tag = `h${level}` as const;
  return <Tag aria-labelledby={lead}>{children}</Tag>;
}

// RegistrationRow is a registration waiting for approval, in the group the
// rows hold them in: the agent and the session it proposes, whether each is
// new or which session approving it would replace a credential for, as when
// an agent that lost its credential registers again, when it was submitted
// and when it expires, and its code. Its chevron, and a tap anywhere else on
// it, leads to its page, which holds its approval.
export function RegistrationRow({
  registration,
  agents,
}: {
  registration: Registration;
  // The agents the view lists, which tell what it proposes, unless they
  // failed to load.
  agents: Agents | undefined;
}) {
  const lead = useId();
  const path = sessionKey(registration.proposed_agent, registration.proposed_session);
  const proposal = agents === undefined ? undefined : proposalOf(registration, agents);
  return (
    <li className="session-row waiting">
      <div className="session-summary">
        <div className="session-head">
          <Heading level={3} lead={lead}>
            <RowLead
              id={lead}
              href={registrationHref(registration.id)}
              name={`Registration ${registration.code} for ${path}`}
            />{" "}
            <span className="session-name">{path}</span>
          </Heading>
        </div>
        <p className="session-seen">
          Submitted <Time value={registration.created_at} /> · expires{" "}
          <Time value={registration.expires_at} />
        </p>
        <ul className="tags session-facts">
          {proposal !== undefined && (
            <li className={proposal.kind === "existing" ? "warning" : "accent"}>
              {proposalWords[proposal.kind]}
            </li>
          )}
          <li className="bare">
            <span className="code small">{registration.code}</span>
          </li>
        </ul>
      </div>
    </li>
  );
}

// SessionOpen is a session in its own pane, or alone on a narrower screen at
// its address: what its row shows, under the page's heading, which names it
// by its path, and beneath, its detail. Its options go by a name of their
// own, since side by side its row's stand on the page too. Its Needs you
// flag only says so: the filter it would turn on is the rows', which are not
// on every screen it shows on.
export function SessionOpen({
  agent,
  session,
  ...actions
}: { agent: string; session: SessionSummary } & SessionActions) {
  return (
    <div className="session-open">
      <Summary
        agent={agent}
        session={session}
        {...actions}
        optionsLabel="Session options"
        heading={
          <PageHeading>
            <span className="session-name">{sessionKey(agent, session.session)}</span>{" "}
            <TitleAndPercent status={session.status} />
          </PageHeading>
        }
      />
      <div className="session-detail">
        <SessionDetail agent={agent} session={session} refresh={actions.refresh} />
      </div>
    </div>
  );
}

// The session's title and how far it has come, after its name in its head.
function TitleAndPercent({ status }: { status: SessionSummary["status"] }) {
  return (
    <>
      {status?.title !== undefined && <span className="session-title">{status.title}</span>}{" "}
      {status?.percent !== undefined && <span className="session-percent">{status.percent}%</span>}
    </>
  );
}

// Summary is a session's head, the heading given beside its options, over
// where it is, as the server knows it, and its facts, and, beneath, the
// question its options ask before revoking a credential. The options are
// named for the session unless the caller names them (optionsLabel). Its
// Needs you flag links to the rows' filter where the rows are given (shown).
function Summary({
  agent,
  session,
  heading,
  optionsLabel,
  shown,
  refresh,
  newThread,
  organize,
}: {
  agent: string;
  session: SessionSummary;
  heading: ReactNode;
  optionsLabel?: string;
  shown?: ViewShown | undefined;
} & SessionActions) {
  const options = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [revoking, setRevoking] = useState<Credential>();
  const path = sessionKey(agent, session.session);
  return (
    <>
      <div className="session-summary">
        <div className="session-head">
          {heading}
          <OptionsMenu
            label={optionsLabel ?? `Options for ${path}`}
            open={menu}
            setOpen={setMenu}
            button={options}
          >
            <MenuItem onChoose={() => newThread(options.current)}>New thread</MenuItem>
            <MenuItem onChoose={() => organize("group", options.current)}>
              Group: {session.group?.name ?? "none"}
            </MenuItem>
            <MenuItem onChoose={() => organize("tags", options.current)}>
              Tags: {session.tags.length === 0 ? "none" : session.tags.join(", ")}
            </MenuItem>
            {session.registrations.map((registration) => (
              <MenuItem
                key={registration.id}
                className="destructive"
                onChoose={() => setRevoking({ ...registration, session: path })}
              >
                Revoke <span className="code small">{registration.code}</span>
              </MenuItem>
            ))}
          </OptionsMenu>
        </div>
        <PresenceLine session={session} />
        <SessionFacts agent={agent} session={session} shown={shown} />
      </div>
      <Revocation
        asking={revoking}
        stop={() => setRevoking(undefined)}
        opener={options}
        onRevoked={refresh}
      />
    </>
  );
}

// PresenceLine is the line under a session's head saying where the session
// is, as the server knows it, apart from what its agent reports: whether its
// bridge is connected, which a bridge from before monitoring never says;
// while it is, what its terminal shows and since when, where the bridge
// monitors it; why it cannot be monitored or nudged, with since when, where
// that is trouble rather than how the session was set up (no tmux socket or
// the nudge off, which the session open says in its detail); what came of its latest
// nudge, once its bridge tried one, with the attempt's id, which the
// harness's transcript shows too; when its agent last checked in, or that it
// never did; and how long ago its status was last updated, once it has one,
// since an agent can keep checking in long after its status stopped saying
// what it does, as in "Connected, at its prompt since 14:02 · nudged 14:05
// (3f9a0c1d2e4b) · last check-in 14:05 · status updated 3 hours ago". What
// needs the operator takes the warning's tone: a bridge not connected and a
// check-in long enough ago to be quiet, unless the session has stopped,
// which its state says already; a terminal showing a prompt or something
// that stopped it; nudge text left at the prompt; and a nudge that failed,
// or was sent with no check-in since. One stopped at the terminal reads
// neutral, as the choice of whoever was there.
function PresenceLine({ session }: { session: SessionSummary }) {
  const { presence, status } = session;
  const stopped = status?.state === "stopped";
  const observed = observedOf(presence);
  const parts: ReactNode[] = [];
  if (presence.connected === true) {
    parts.push(
      <span className="session-connection">
        Connected
        {observed !== undefined && (
          <>
            , <Condition observed={observed} />
          </>
        )}
      </span>,
    );
  } else if (presence.connected === false) {
    parts.push(
      <span className={stopped ? "session-connection" : "session-connection warning"}>
        Not connected
      </span>,
    );
  }
  const unable = presence.connected === true ? presence.monitor?.unable : undefined;
  if (unable !== undefined && unableOf(unable.reason).tone !== "setup") {
    parts.push(<Unable unable={unable} />);
  }
  const nudge = presence.last_nudge;
  if (nudge !== undefined) {
    const words = nudgeWords(nudge);
    parts.push(
      <span className={nudgeNeedsYou(nudge) ? "session-nudge warning" : "session-nudge"}>
        {parts.length > 0 ? words : `${words.charAt(0).toUpperCase()}${words.slice(1)}`} (
        <span className="code small">{nudge.id}</span>)
      </span>,
    );
  }
  const quiet = presence.quiet && !stopped;
  const never = presence.last_seen_at === undefined;
  const words = never ? "never checked in" : "last check-in";
  // The line's first part starts it, as a sentence starts.
  const checkIn = parts.length > 0 ? words : never ? "Never checked in" : "Last check-in";
  parts.push(
    <span className={quiet ? "session-check-in warning" : "session-check-in"}>
      {quiet ? <Spoken shown={checkIn} spoken={`Quiet, ${words}`} /> : checkIn}
      {presence.last_seen_at !== undefined && (
        <>
          {" "}
          <Since value={presence.last_seen_at} />
        </>
      )}
    </span>,
  );
  if (status !== undefined) {
    parts.push(
      <span className="session-status-age">
        status updated <Time value={status.updated_at} />
      </span>,
    );
  }
  return (
    <p className="session-seen">
      {parts.map((part, index) => (
        <span key={index}>
          {index > 0 && " · "}
          {part}
        </span>
      ))}
    </p>
  );
}

// Condition says what a session's terminal shows and since when, as in "at
// its prompt since 14:02", in the warning's tone when it needs the operator.
function Condition({ observed }: { observed: Observed }) {
  return (
    <span className="session-condition">
      <span className={terminalNeedsYou(observed) ? "warning" : undefined}>
        {conditionWords(observed)}
      </span>{" "}
      since <Since value={observed.since} />
    </span>
  );
}

// The session's facts, under its head: each registration waiting to be
// approved onto it, linking to its page; what it is doing, as it reports;
// Needs you while its terminal shows a prompt or something that stopped it,
// linking to the view's filter on such sessions; Blocked on you while any
// open ask blocks its work, linking to its blocked threads, and its open
// asks, linking to its open threads; whether it has no credential; the
// operator's group and tags for it, each linking to its threads; its
// threads' roll-up, linking to them, and how many are stranded and how many
// ignored, each linking to those, but for blocked, which leads its open asks
// already, and the envelope, linking to its unread threads; its unread
// updates; and its latest note, cut to fit, which its log holds whole.
function SessionFacts({
  agent,
  session,
  shown,
}: {
  agent: string;
  session: SessionSummary;
  shown: ViewShown | undefined;
}) {
  const { status, open_asks: asks, threads } = session;
  const path = sessionKey(agent, session.session);
  const rollup = rollupOfSession(session);
  const scope = { narrowing: { session: [path] }, label: path };
  return (
    <ul className="tags session-facts">
      <WaitingLinks agent={agent} session={session.session} />
      <li className={status === undefined ? "muted" : stateTone[status.state]}>
        {status === undefined ? "No status" : workStateWords(status)}
      </li>
      {sessionNeedsYou(session) && (
        <li className="bare">
          <NeedsYouFlag path={path} shown={shown} />
        </li>
      )}
      {asks.blocking_count > 0 && (
        <li className="bare">
          <BlockedLink {...scope} />
        </li>
      )}
      {asks.count > 0 && (
        <li className="bare">
          <OpenAsksLink count={asks.count} {...scope} />
        </li>
      )}
      {session.registrations.length === 0 && <li className="warning">No credential</li>}
      {session.group !== undefined && (
        <li className="bare">
          <GroupChip group={session.group} />
        </li>
      )}
      {session.tags.map((tag) => (
        <li key={tag} className="bare">
          <TagChip tag={tag} />
        </li>
      ))}
      <li className="bare">
        <ThreadsLink rollup={rollup} {...scope} />
      </li>
      {threads.stranded > 0 && (
        <li className="bare">
          <AgentReadLink read="stranded" count={threads.stranded} {...scope} />
        </li>
      )}
      {threads.ignored > 0 && (
        <li className="bare">
          <AgentReadLink read="ignored" count={threads.ignored} {...scope} />
        </li>
      )}
      <li className="bare">
        <UnreadLink unread={rollup.unread} {...scope} />
      </li>
      {rollup.unread_updates > 0 && (
        <li className="accent">{plural(rollup.unread_updates, "new update")}</li>
      )}
      {status?.note !== undefined && <li className="bare session-note">{status.note}</li>}
    </ul>
  );
}

// WaitingLinks leads from a session's facts to each registration waiting to
// be approved onto it, a fact each, flagged in the attention tone, as open
// asks are, since it waits on the operator too.
function WaitingLinks({ agent, session }: { agent: string; session: string }) {
  const arranged = useArranged();
  return useContext(WaitingRegistrations)
    .filter((each) => each.proposed_agent === agent && each.proposed_session === session)
    .map((registration) => (
      <li key={registration.id} className="bare">
        <Link
          to={`${registrationHref(registration.id)}${arranged}`}
          aria-label={`Registration ${registration.code} waiting for approval`}
        >
          <span className="flag attention">Registration waiting</span>
        </Link>
      </li>
    ));
}

// The tone of each state's chip.
const stateTone = { working: "success", idle: "accent", stopped: undefined } as const;
