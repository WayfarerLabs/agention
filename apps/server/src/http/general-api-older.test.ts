import {
  generalApi,
  generalApiHeader,
  type RegistrationState,
  type SessionsPage,
} from "@wayfarerlabs/agention-api";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AgentKey, codeOf, Harness } from "./test-harness.ts";

// A server serving an older version of the general API beside its own, as
// once a version moves while oldest stays, so a call can state a version
// below the server's, as a session's older bridge does.
vi.mock("@wayfarerlabs/agention-api", async (original) => {
  const api = await original<typeof import("@wayfarerlabs/agention-api")>();
  return {
    ...api,
    generalApi: { version: api.generalApi.version + 1, oldest: api.generalApi.version },
  };
});

const older = String(generalApi.oldest);
const current = String(generalApi.version);

let harness: Harness;
let agent: AgentKey;

beforeEach(async () => {
  harness = new Harness();
  agent = await harness.approvedAgent("builder", "main");
});

afterEach(() => {
  harness.close();
});

// Whether the sessions read marks builder/main's bridge behind.
const behind = async () =>
  ((await harness.web("GET", "/sessions")).body as SessionsPage).agents[0]?.sessions[0]
    ?.bridge_behind;

it("marks a session behind while its latest signed call states an older version", async () => {
  expect(await behind()).toBe(false);
  for (const [version, marked] of [
    [older, true],
    [current, false],
    [older, true],
    [current, false],
  ] as const) {
    const listed = await harness.signed(agent, "GET", "/s/builder/main/threads", undefined, {
      headers: { [generalApiHeader]: version },
    });
    expect([version, listed.status]).toEqual([version, 200]);
    expect([version, await behind()]).toEqual([version, marked]);
  }
});

it("records the version an approved key's registration states, the call that clears the mark", async () => {
  for (const [version, marked] of [
    [older, true],
    [current, false],
  ] as const) {
    const registered = await harness.signed(
      agent,
      "POST",
      "/registrations",
      { agent: "builder", session: "main" },
      { headers: { [generalApiHeader]: version } },
    );
    expect([version, codeOf(registered)]).toEqual([version, "ok"]);
    expect((registered.body as RegistrationState).status).toBe("approved");
    expect([version, await behind()]).toEqual([version, marked]);
  }
});
