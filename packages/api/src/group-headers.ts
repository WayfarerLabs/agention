import { z } from "zod";
import { maxListed, queryList } from "./bounds.ts";
import { noGroup, type ThreadGrouping, threadsView } from "./thread-lists.ts";

// The headers of a grouped thread list, as the web UI draws them and the
// threads above and below one skip them while folded. Their names and the rule
// for which are drawn are part of the general API's contract, since a request
// for the threads above and below names the headers a device folds: changing
// either is a change to the general API, and the web UI's list and the
// server's query both read them from here.

// What a header heads: a session group, an agent, a session, or a topic within
// its session.
export type HeaderKind = "group" | "agent" | "session" | "topic";

// Each header's name, by what it heads, whatever the grouping: a session group
// by its id, since a group can be renamed, none for no group; an agent by its
// name; a session by its path, agent/session; and a topic by its session's
// path and its own name, nothing after the colon for no topic.
export const groupHeader = (key: number | typeof noGroup) => `group:${key}`;
export const agentHeader = (agent: string) => `agent:${agent}`;
export const sessionHeader = (path: string) => `session:${path}`;
export const topicHeader = (path: string, topic: string | undefined) =>
  `topic:${path}:${topic ?? ""}`;

// What a header's drawing counts: the session groups the list holds, no group
// being one; the topics of the header's session, no topic being one; or the
// sessions of the header's agent.
export type HeaderCount = "groups" | "topics" | "sessions";

// How many of what it counts a counted header needs for the list to draw it.
export const headerDrawnFrom = 2;

// The headers each grouping draws, outermost first: what each heads, and what
// it counts, when the list draws it only from headerDrawnFrom of those. A
// header counting nothing is always drawn. By session group, a group's header
// is drawn while the list holds two or more groups, the sessions heading the
// list otherwise; by topic, a topic's while its session holds two or more
// topics, its threads standing under the session's header otherwise; and by
// agent, a session's while its agent has two or more sessions, its threads
// standing under the agent's header otherwise.
export const groupingHeaders: Record<
  ThreadGrouping,
  readonly { heads: HeaderKind; counts?: HeaderCount }[]
> = {
  session_group: [{ heads: "group", counts: "groups" }, { heads: "session" }],
  session: [{ heads: "session" }],
  topic: [{ heads: "session" }, { heads: "topic", counts: "topics" }],
  agent: [{ heads: "agent" }, { heads: "session", counts: "sessions" }],
};

// headerDrawn says whether a grouping draws the header of a kind, given how
// many of what that header counts the list holds.
export function headerDrawn(grouping: ThreadGrouping, heads: HeaderKind, count: number): boolean {
  const header = groupingHeaders[grouping].find((each) => each.heads === heads);
  return header !== undefined && (header.counts === undefined || count >= headerDrawnFrom);
}

// The longest header name folds_except takes: a topic's, of three names of 63
// characters at most and its punctuation.
export const maxHeaderName = 200;

// The folds of a grouped list as one device shows it, which the threads above
// and below one skip, as that device's list shows nothing under a folded
// header: every header of the list's grouping takes the state folds names,
// unfolded when it names none, but those folds_except names, which take the
// other. A name no header of the
// list has names nothing.
export const threadFolds = {
  folds: z
    .enum(["unfolded", "folded"])
    .optional()
    .describe(
      "New in version 12 of the general API. The state every header of a grouped list takes " +
        "but those folds_except names; absent, unfolded. The threads under a folded header, at " +
        "any level, are skipped. A header folds only where the list draws it: by session group, a group's " +
        "while the list holds two or more groups, no group among them; by topic, a topic's " +
        "while its session holds two or more topics, no topic among them; by agent, a " +
        "session's while its agent has two or more sessions; and every other header always. " +
        "A list with no grouping has no headers.",
    ),
  folds_except: queryList(
    z
      .array(z.string().min(1).max(maxHeaderName))
      .min(1)
      .max(maxListed)
      .describe(
        "New in version 12 of the general API. The headers that take the other state than " +
          "folds, each named by what it heads: group:<id> for a session group, or group:none " +
          "for no group; agent:<agent>; session:<agent>/<session>; and " +
          "topic:<agent>/<session>:<topic>, with nothing after the colon for no topic. A name " +
          "no header has names nothing.",
      ),
  ).optional(),
};
export type ThreadFolds = z.infer<z.ZodObject<typeof threadFolds>>;

// The list a thread's neighbors are found in: the list as shown, with the
// folds of the device asking.
export const threadNeighborsQuery = threadsView.extend(threadFolds);
export type ThreadNeighborsQuery = z.infer<typeof threadNeighborsQuery>;
