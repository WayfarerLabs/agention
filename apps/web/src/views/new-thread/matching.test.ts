import { describe, expect, it } from "vitest";
import { listViewOf } from "../../router.tsx";
import { sessionSummary } from "../../test-support.tsx";
import { keepsSession, narrowsSessions } from "./matching.ts";

// The list's filters as its address gives them.
const viewOf = (query: string) => listViewOf(new URLSearchParams(query));

const builder = { agent: "builder", tags: ["ops"] };
const main = sessionSummary({ session: "main", group: { id: 4, name: "Billing" }, tags: ["web"] });
const side = sessionSummary({ session: "side" });

describe("the sessions the thread list's filters keep", () => {
  it("are every session while no filter that describes sessions is on", () => {
    const view = viewOf("impact=blocking&status=open&unread=true");
    expect(narrowsSessions(view)).toBe(false);
    expect([keepsSession(view, builder, main), keepsSession(view, builder, side)]).toEqual([
      true,
      true,
    ]);
  });

  it.each([
    ["agent=builder", true, true],
    ["agent=reviewer", false, false],
    ["session=builder/main", true, false],
    ["session_group=4", true, false],
    ["session_group=none", false, true],
    ["tag=web", true, false],
    ["tag=ops", true, true],
    ["topic=builder/side/billing", false, true],
    ["agent=builder&session_group=4", true, false],
    ["agent=builder&agent=reviewer&session=builder/side", false, true],
  ])("keep, with %s, main %s and side %s", (query, keepsMain, keepsSide) => {
    const view = viewOf(query);
    expect(narrowsSessions(view)).toBe(true);
    expect([keepsSession(view, builder, main), keepsSession(view, builder, side)]).toEqual([
      keepsMain,
      keepsSide,
    ]);
  });
});
