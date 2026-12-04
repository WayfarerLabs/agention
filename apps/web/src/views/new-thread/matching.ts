import { noGroup, type SessionSummary, type ThreadsView } from "@wayfarerlabs/agention-api";

// Which sessions the thread list's filters keep: those that describe a
// session, its agent, the session itself, its group, its tags or its agent's,
// and the topics it holds, each keeping a session that one of its values
// names, as the list keeps a thread of that session. The list's other filters
// describe threads alone, and say nothing of a session.

// narrowsSessions says whether any filter on describes sessions.
export function narrowsSessions(view: ThreadsView): boolean {
  return (
    view.agent !== undefined ||
    view.session !== undefined ||
    view.session_group !== undefined ||
    view.tag !== undefined ||
    view.topic !== undefined
  );
}

// keepsSession says whether every filter on that describes sessions keeps an
// agent's session, given the agent's own tags.
export function keepsSession(
  view: ThreadsView,
  agent: { agent: string; tags: readonly string[] },
  session: SessionSummary,
): boolean {
  const path = `${agent.agent}/${session.session}`;
  const group = session.group?.id ?? noGroup;
  return (
    (view.agent === undefined || view.agent.includes(agent.agent)) &&
    (view.session === undefined || view.session.includes(path)) &&
    (view.session_group === undefined || view.session_group.includes(group)) &&
    (view.tag === undefined ||
      view.tag.some((tag) => session.tags.includes(tag) || agent.tags.includes(tag))) &&
    (view.topic === undefined || view.topic.some((topic) => topic.startsWith(`${path}/`)))
  );
}
