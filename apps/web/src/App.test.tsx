import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "./api.ts";
import { keepCopy, readCopy, signOutMark, threadKey } from "./drafts/device.ts";
import { retryAgain, saveCopy } from "./drafts/sync.ts";
import { listViewOf, navigate, safeReturnPath, showList } from "./router.tsx";
import { matchRoute } from "./routes.ts";
import {
  csrf,
  FakeApi,
  failure,
  installPasskeys,
  message,
  renderAt,
  settle,
  type Reply,
  signedIn,
  threadAnswer,
  threadSummary,
  titled,
  copyNow,
  keepAs,
  registration,
} from "./test-support.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
  Reflect.deleteProperty(navigator, "credentials");
});

const signedOut = { signed_in: false, operator_exists: true } as const;

describe("routes", () => {
  it.each([
    ["/", { name: "threads" }],
    ["/sessions", { name: "sessions" }],
    // The page agents' registrations name, which shows the sessions view.
    ["/registrations", { name: "sessions" }],
    // A registration waiting, on the sessions view, by its number.
    ["/registrations/7", { name: "registration", id: 7 }],
    ["/settings", { name: "settings" }],
    // A section of Settings by its slug, which the Settings view looks up.
    ["/settings/voice", { name: "settings-section", section: "voice" }],
    ["/settings/voice/more", { name: "not-found" }],
    // The page passkeys had before Settings held them.
    ["/passkeys", { name: "moved", to: "/settings/passkeys" }],
    ["/sign-in", { name: "sign-in" }],
    ["/link", { name: "link" }],
    // A thread by its number, and a message of it.
    ["/t/12", { name: "thread", id: 12 }],
    ["/t/12.4", { name: "thread", id: 12, seq: 4 }],
    ["/t/0", { name: "not-found" }],
    ["/t/12.0", { name: "not-found" }],
    ["/t/12.", { name: "not-found" }],
    ["/t/12.4.1", { name: "not-found" }],
    ["/t/12/", { name: "not-found" }],
    ["/t/x", { name: "not-found" }],
    ["/elsewhere", { name: "not-found" }],
  ])("read %s", (path, route) => {
    expect(matchRoute(path)).toEqual(route);
  });

  it.each([
    ["/t/3.2?x=1", "/t/3.2?x=1"],
    [
      "/?status=open&effort=quick&include_archived=true&sort=due",
      "/?status=open&effort=quick&include_archived=true&sort=due",
    ],
    ["//evil.example/", "/"],
    ["https://evil.example/", "/"],
    ["/\\evil.example", "/"],
    ["/\\", "/"],
    ["//evil.example/../../t/3", "/t/3"],
    ["@evil.example/t/3", "/"],
    ["/sign-in", "/"],
    ["/nowhere", "/"],
    [null, "/"],
  ])("return after sign-in to %s as %s", (next, expected) => {
    expect(safeReturnPath(next)).toBe(expected);
  });

  it.each(["//elsewhere/sessions", "//"])(
    "show no page at %s, leaving it as it is",
    async (path) => {
      api.on("GET", "/session", { body: signedIn });
      renderAt(window.location.origin + path);
      expect(await screen.findByRole("heading", { name: "Not found" })).toBeTruthy();
      expect(window.location.pathname + window.location.search).toBe(path);
    },
  );
});

describe("signing in", () => {
  it("sends a signed-out browser from a private route to sign-in, keeping the route", async () => {
    api.on("GET", "/session", { body: signedOut });
    renderAt("/t/3.2");
    await screen.findByRole("heading", { name: "Sign in" });
    expect(window.location.pathname + window.location.search).toBe(
      `/sign-in?next=${encodeURIComponent("/t/3.2")}`,
    );
  });

  it("says to run passkey-link before any operator exists", async () => {
    installPasskeys({});
    api.on("GET", "/session", { body: { signed_in: false, operator_exists: false } });
    renderAt("/sign-in");
    await screen.findByRole("heading", { name: "Sign in" });
    // The command to run names this server's origin.
    const command = screen.getByText(window.location.origin, { exact: false });
    expect(command.closest("code")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
  });

  it("tells a browser without WebAuthn's JSON helpers that it cannot sign in", async () => {
    api.on("GET", "/session", { body: signedOut });
    renderAt("/sign-in");
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();
  });

  it("signs in with a passkey and returns to the route that needed it", async () => {
    const assertion = {
      id: "cred",
      rawId: "cred",
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: "e30",
        authenticatorData: "AA",
        signature: "AA",
        // cspell:disable-next-line
        userHandle: "dXNlcg",
      },
    };
    const { FakePublicKeyCredential } = installPasskeys(assertion);
    api
      .on("GET", "/session", { body: signedOut })
      .on("POST", "/auth/signin/begin", {
        body: { options: { challenge: "abc", rpId: "agention.test" } },
      })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    renderAt(`/sign-in?next=${encodeURIComponent("/?unread=true")}`);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    await screen.findByRole("heading", { name: "Threads" });
    expect(window.location.pathname + window.location.search).toBe("/?unread=true&sort=priority");
    expect(FakePublicKeyCredential.parseRequestOptionsFromJSON).toHaveBeenCalledWith({
      challenge: "abc",
      rpId: "agention.test",
    });
    expect(api.callsTo("POST", "/auth/signin/finish")[0]?.body).toEqual({ credential: assertion });
  });

  it("says when a passkey request is cancelled, and when the server refuses it", async () => {
    const { credentials } = installPasskeys({});
    credentials.get.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    api
      .on("GET", "/session", { body: signedOut })
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "abc" } } })
      .on(
        "POST",
        "/auth/signin/finish",
        failure("unauthenticated", "this passkey is not registered here"),
      );
    renderAt("/sign-in");
    const button = await screen.findByRole("button", { name: "Sign in with a passkey" });
    fireEvent.click(button);
    const cancelled = (await screen.findByRole("alert")).textContent;
    expect(api.callsTo("POST", "/auth/signin/finish")).toEqual([]);
    fireEvent.click(button);
    await waitFor(() => expect(api.callsTo("POST", "/auth/signin/finish")).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("alert").textContent).not.toBe(cancelled));
    expect(window.location.pathname).toBe("/sign-in");
  });

  it("returns to sign-in, keeping the route, when a view finds the session ended", async () => {
    let sessionAnswers = 0;
    api
      .on("GET", "/session", () => ({ body: sessionAnswers++ === 0 ? signedIn : signedOut }))
      .on("GET", "/threads", failure("unauthenticated", "sign in first"));
    renderAt("/?unread=true");
    await screen.findByRole("heading", { name: "Sign in" });
    expect(new URL(window.location.href).searchParams.get("next")).toBe(
      "/?unread=true&sort=priority",
    );
  });

  it("keeps the view and takes the new CSRF token when the session is still live", async () => {
    let sessionAnswers = 0;
    api
      .on("GET", "/session", () => ({
        body: { ...signedIn, csrf_token: sessionAnswers++ === 0 ? csrf : "csrf-token-2" },
      }))
      .on("GET", "/threads", {
        body: { threads: [threadSummary()], total: 1 },
      })
      .on("POST", "/threads/actions", (call) =>
        call.headers["x-csrf-token"] === "csrf-token-2"
          ? { body: { acted: [], declined: [], kept: [] } }
          : failure("unauthenticated", "the CSRF token is missing or does not match the session"),
      );
    renderAt("/?unread=true");
    const markRead = await screen.findByRole("button", { name: "Mark all read" });
    fireEvent.click(markRead);
    await screen.findByRole("alert");
    await waitFor(() => expect(sessionAnswers).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await screen.findByRole("status");
    expect(window.location.search).toBe("?unread=true&sort=priority");
  });

  // A copy of a thread's draft this browser keeps, which the server has not
  // confirmed.
  const thread = threadKey(41);
  // The server takes no save, so the copy stays on the device.
  const keepADraft = () => {
    api.on("POST", "/t/41/draft", failure("internal", "internal error"));
    return keepAs(thread, {
      base: 0,
      at: Date.now(),
      draft: {
        text: "Half a reply",
        detail: "",
        details_open: false,
        settles: false,
        basis: 1,
        files: [],
        pull_requests: [],
        branches: [],
        waiting: [],
      },
    });
  };

  it("signs out from Settings to the sign-in page, forgetting the drafts this browser kept", async () => {
    keepADraft();
    api.on("POST", "/auth/signout", { body: signedOut });
    renderAt("/settings/sign-out");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await screen.findByRole("heading", { name: "Sign in" });
    expect(window.location.pathname + window.location.search).toBe("/sign-in");
    expect(api.callsTo("POST", "/auth/signout")[0]?.headers["x-csrf-token"]).toBe(csrf);
    expect(copyNow(thread)).toBeUndefined();
  });

  it("says when signing out failed, and stays, with the drafts this browser kept", async () => {
    keepADraft();
    api.on("POST", "/auth/signout", failure("internal", "internal error"));
    renderAt("/settings/sign-out");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await screen.findByRole("alert");
    expect(window.location.pathname).toBe("/settings/sign-out");
    expect(copyNow(thread)).toBeDefined();
  });

  it("reads the tabs' counts again once signing out failed", async () => {
    api.on("POST", "/auth/signout", failure("internal", "internal error"));
    renderAt("/settings/sign-out");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await screen.findByRole("alert");
    const before = api.callsTo("GET", "/attention").length;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(api.callsTo("GET", "/attention").length).toBeGreaterThan(before));
  });

  it("asks for no further page of the sessions view once signing out starts", async () => {
    let firstPage: (reply: Reply) => void = () => {};
    api
      .on("GET", "/registrations", { body: { registrations: [] } })
      .on("GET", "/sessions", (call) =>
        call.url.searchParams.has("cursor")
          ? { body: { agents: [] } }
          : new Promise<Reply>((resolve) => (firstPage = resolve)),
      )
      .on("POST", "/auth/signout", () => new Promise<Reply>(() => {}));
    renderAt("/sessions");
    await waitFor(() => expect(api.callsTo("GET", "/sessions")).toHaveLength(1));
    act(() => navigate("/settings/sign-out"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(api.callsTo("POST", "/auth/signout")).toHaveLength(1));
    // The first page answers with more to read, as past 100 agents.
    await act(async () => {
      firstPage({ body: { agents: [], next: "page-2" } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.callsTo("GET", "/sessions")).toHaveLength(1);
  });

  it("keeps asking held while signing out, though removing this browser's passkey failed first", async () => {
    const time = "2026-10-27T12:00:00.000Z";
    let removal: (reply: Reply) => void = () => {};
    api
      .on("GET", "/passkeys", {
        body: {
          passkeys: [
            { id: 1, name: "Laptop", created_at: time, last_used_at: time, current: true },
            { id: 2, name: "Phone", created_at: time, current: false },
          ],
          recent: true,
        },
      })
      .on("POST", "/passkeys/1/remove", () => new Promise<Reply>((resolve) => (removal = resolve)))
      .on("POST", "/auth/signout", () => new Promise<Reply>(() => {}));
    renderAt("/settings/passkeys");
    const laptop = await screen.findByRole("article", { name: "Passkey Laptop" });
    fireEvent.click(within(laptop).getByRole("button", { name: "Remove" }));
    fireEvent.click(within(laptop).getByRole("button", { name: "Remove this passkey" }));
    await waitFor(() => expect(api.callsTo("POST", "/passkeys/1/remove")).toHaveLength(1));
    act(() => navigate("/settings/sign-out"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(api.callsTo("POST", "/auth/signout")).toHaveLength(1));
    const asked = () => api.calls.filter((call) => call.method === "GET").length;
    const before = asked();
    await act(async () => {
      removal(failure("internal", "internal error"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    window.dispatchEvent(new Event("focus"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(asked()).toBe(before);
  });
});

describe("the link page", () => {
  it("reads the token once, removes it, and registers a passkey with it", async () => {
    const created = {
      id: "cred",
      rawId: "cred",
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: { credProps: { rk: true } },
      response: { clientDataJSON: "e30", attestationObject: "AA", transports: ["internal"] },
    };
    const { FakePublicKeyCredential } = installPasskeys(created);
    // cspell:disable-next-line
    const token = "rAQvqtiqFoAr5N-YNH_Z1r6Vffdk57uEDLrvqgKxHro";
    api
      .on("GET", "/session", { body: { signed_in: false, operator_exists: false } })
      .on("POST", "/auth/link/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/link/finish", { body: signedIn });
    renderAt(`/link#token=${token}`);
    await screen.findByLabelText("Passkey name");
    // The page removes the fragment in an effect that may run after it renders.
    await waitFor(() => expect(window.location.hash).toBe(""));
    fireEvent.change(screen.getByLabelText("Passkey name"), { target: { value: "Laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a passkey" }));
    await screen.findByRole("heading", { name: "Threads" });
    expect(api.callsTo("POST", "/auth/link/begin")[0]?.body).toEqual({ token, name: "Laptop" });
    expect(FakePublicKeyCredential.parseCreationOptionsFromJSON).toHaveBeenCalledWith({
      challenge: "xyz",
    });
    expect(api.callsTo("POST", "/auth/link/finish")[0]?.body).toEqual({ credential: created });
  });

  it("uses a newer link opened in the same tab, which changes only the fragment", async () => {
    installPasskeys({ id: "cred", rawId: "cred", type: "public-key", response: {} });
    let used = false;
    api
      .on("GET", "/session", { body: signedOut })
      .on("POST", "/auth/link/begin", (call) => {
        if ((call.body as { token: string }).token === "first") {
          used = true;
          return failure("unauthenticated", "the link is not valid; run passkey-link again");
        }
        return { body: { options: { challenge: "xyz" } } };
      })
      .on("POST", "/auth/link/finish", { body: signedIn });
    renderAt("/link#token=first");
    fireEvent.change(await screen.findByLabelText("Passkey name"), { target: { value: "Phone" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a passkey" }));
    await screen.findByRole("alert");
    expect(used).toBe(true);
    window.location.hash = "token=second";
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(window.location.hash).toBe("");
    // The skip link changes the fragment too, and leaves the pending token.
    await act(async () => {
      const skipped = new Promise((resolve) =>
        window.addEventListener("hashchange", resolve, { once: true }),
      );
      window.location.hash = "main";
      await skipped;
    });
    fireEvent.click(screen.getByRole("button", { name: "Create a passkey" }));
    await screen.findByRole("heading", { name: "Threads" });
    expect(api.callsTo("POST", "/auth/link/begin").map((call) => call.body)).toEqual([
      { token: "first", name: "Phone" },
      { token: "second", name: "Phone" },
    ]);
  });

  it("asks for the passkey's name before starting", async () => {
    installPasskeys({});
    api.on("GET", "/session", { body: signedOut });
    renderAt("/link#token=abc");
    fireEvent.change(await screen.findByLabelText("Passkey name"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Create a passkey" }));
    expect(screen.getByLabelText("Passkey name").getAttribute("aria-invalid")).toBe("true");
    expect(api.callsTo("POST", "/auth/link/begin")).toEqual([]);
  });

  it.each([true, false])(
    "warns that a link replaces every passkey only once the operator exists (%s)",
    async (operatorExists) => {
      installPasskeys({});
      api.on("GET", "/session", { body: { signed_in: false, operator_exists: operatorExists } });
      renderAt("/link#token=abc");
      await screen.findByLabelText("Passkey name");
      expect(document.querySelector(".notice.warning") !== null).toBe(operatorExists);
    },
  );

  it("says a link without a token cannot be used", async () => {
    installPasskeys({});
    api.on("GET", "/session", { body: signedOut });
    renderAt("/link");
    await screen.findByRole("heading", { name: "Register a passkey" });
    expect(screen.queryByLabelText("Passkey name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create a passkey" })).toBeNull();
  });

  it("refuses a credential the browser cannot turn into JSON", async () => {
    const { credentials } = installPasskeys({});
    credentials.create.mockResolvedValueOnce({} as never);
    api
      .on("GET", "/session", { body: signedOut })
      .on("POST", "/auth/link/begin", { body: { options: { challenge: "xyz" } } });
    renderAt("/link#token=abc");
    fireEvent.change(await screen.findByLabelText("Passkey name"), { target: { value: "Laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a passkey" }));
    await screen.findByRole("alert");
    expect(api.callsTo("POST", "/auth/link/finish")).toEqual([]);
  });
});

describe("the server's name", () => {
  // The name as the server writes it into the page's metadata.
  const name = `Work <&">`;
  beforeEach(() => {
    const meta = document.createElement("meta");
    meta.name = "application-name";
    meta.content = name;
    document.head.append(meta);
  });
  afterEach(() => {
    document.head.querySelector('meta[name="application-name"]')?.remove();
  });

  it.each([
    ["/", signedIn, "Threads"],
    ["/sign-in", signedOut, "Sign in"],
    ["/link", signedOut, "Register a passkey"],
  ] as const)(
    "brands the banner on %s and follows the page's own name in its title",
    async (path, session, page) => {
      installPasskeys({});
      api.on("GET", "/session", { body: session });
      renderAt(path);
      await screen.findByRole("heading", { level: 1, name: page });
      const banner = screen.getByRole("banner");
      expect(within(banner).getAllByRole("link")[0]?.textContent).toBe(name);
      await waitFor(() => expect(document.title).toBe(`${page} · ${name}`));
    },
  );
});

describe("the shell", () => {
  it.each(["/nowhere", "/s/builder/main/threads/3"])("shows %s as not found", async (path) => {
    renderAt(path);
    await screen.findByRole("heading", { name: "Not found" });
  });

  it("marks the current view in the navigation and names the page", async () => {
    renderAt("/?include_archived=true");
    await screen.findByRole("heading", { name: "Threads" });
    const views = screen.getByRole("navigation", { name: "Views" });
    expect(within(views).getByRole("link", { name: "Threads" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(
      within(views).getByRole("link", { name: "Sessions" }).getAttribute("aria-current"),
    ).toBeNull();
    // The title is set in an effect, which can run after the heading shows.
    await waitFor(() => expect(document.title).toBe("Threads · Agention"));
  });

  it.each(["/", "/sessions", "/registrations", "/settings"])(
    "names %s on screen by its current tab, keeping its heading for assistive technology",
    async (path) => {
      api.on("GET", "/registrations", { body: { registrations: [] } });
      api.on("GET", "/passkeys", { body: { passkeys: [], recent: true } });
      renderAt(path);
      const heading = await screen.findByRole("heading", { level: 1 });
      const views = screen.getByRole("navigation", { name: "Views" });
      const current = within(views)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current.map((link) => link.textContent)).toEqual([heading.textContent]);
      expect(heading.classList.contains("visually-hidden")).toBe(true);
    },
  );

  it("marks Threads as the current section on a thread page, which keeps its heading", async () => {
    const thread = threadSummary({ id: 47, unread: 0, last_seq: 1 });
    api.on("GET", "/t/47", { body: threadAnswer(thread, [message(1)]) });
    renderAt("/t/47");
    const heading = await screen.findByRole("heading", { level: 1, name: titled(thread.title) });
    const views = screen.getByRole("navigation", { name: "Views" });
    expect(
      within(views)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("aria-current")]),
    ).toEqual([
      ["Threads", "true"],
      ["Sessions", null],
      ["Settings", null],
    ]);
    expect(heading.classList.contains("visually-hidden")).toBe(false);
  });

  it("counts on each tab what waits in its view, showing no count of none", async () => {
    const attention = {
      unread_threads: 3,
      pending_registrations: 0,
      refused_bridges: 0,
      failing_sessions: 0,
    };
    api.on("GET", "/attention", () => ({ body: { ...attention } }));
    renderAt("/");
    await screen.findByRole("heading", { name: "Threads" });
    const views = screen.getByRole("navigation", { name: "Views" });
    // A tab with a count is named by its label, then the count.
    await within(views).findByRole("link", { name: /^Threads\s*3\b/ });
    expect(within(views).getByRole("link", { name: "Sessions" }).textContent).toBe("Sessions");
    attention.unread_threads = 0;
    attention.pending_registrations = 2;
    window.dispatchEvent(new Event("focus"));
    await within(views).findByRole("link", { name: /^Sessions\s*2\b/ });
    expect(within(views).getByRole("link", { name: "Threads" }).textContent).toBe("Threads");
    expect(within(views).getByRole("link", { name: "Settings" }).textContent).toBe("Settings");
    // Sessions also counts the sessions with an error, its badge showing the
    // sum.
    const shown = () =>
      within(views)
        .getByRole("link", { name: /^Sessions/ })
        .querySelector('.badge [aria-hidden="true"]')?.textContent;
    attention.failing_sessions = 1;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(shown()).toBe("3"));
    attention.pending_registrations = 0;
    window.dispatchEvent(new Event("focus"));
    await within(views).findByRole("link", { name: /^Sessions\s*1\b/ });
  });

  it("counts no registrations when the answer leaves them out", async () => {
    // As the general API answers a caller without sessions:read.
    api.on("GET", "/attention", { body: { unread_threads: 2 } });
    renderAt("/");
    const views = await screen.findByRole("navigation", { name: "Views" });
    await within(views).findByRole("link", { name: /^Threads\s*2\b/ });
    expect(within(views).getByRole("link", { name: "Sessions" }).textContent).toBe("Sessions");
  });

  it("reads the counts again once a change lands, and not after a read, a refusal or signing out", async () => {
    const attention = { unread_threads: 1, pending_registrations: 0 };
    api
      .on("GET", "/attention", () => ({ body: { ...attention } }))
      .on("POST", "/reads", { body: { threads: [] } })
      .on("POST", "/archives", failure("invalid_input", "Choose a thread."))
      .on("POST", "/auth/signout", { body: signedOut });
    renderAt("/");
    const views = await screen.findByRole("navigation", { name: "Views" });
    await within(views).findByRole("link", { name: /^Threads\s*1\b/ });
    const loads = () => api.callsTo("GET", "/attention").length;
    const loaded = loads();
    attention.unread_threads = 0;
    await request("GET", "/threads");
    await expect(request("POST", "/archives", { csrf, body: {} })).rejects.toThrow();
    await request("POST", "/auth/signout", { csrf });
    expect(loads()).toBe(loaded);
    await act(() => request("POST", "/reads", { csrf, body: { threads: [] } }));
    await within(views).findByRole("link", { name: "Threads" });
    expect(loads()).toBe(loaded + 1);
  });

  it("shows the heading of a page with no tab", async () => {
    renderAt("/nowhere");
    const heading = await screen.findByRole("heading", { level: 1 });
    const views = screen.getByRole("navigation", { name: "Views" });
    expect(
      within(views)
        .getAllByRole("link")
        .filter((link) => link.hasAttribute("aria-current")),
    ).toEqual([]);
    expect(heading.classList.contains("visually-hidden")).toBe(false);
  });

  it("moves focus to the new view's heading after a navigation", async () => {
    api.on("GET", "/registrations", { body: { registrations: [] } });
    renderAt("/");
    await screen.findByRole("heading", { name: "Threads" });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole("link", { name: "Sessions" }));
    const heading = await screen.findByRole("heading", { level: 1, name: "Sessions" });
    expect(document.activeElement).toBe(heading);
  });

  it("returns each tab to where it was left, from its link and its g key, and goes to its own page from within it", async () => {
    api.on("GET", "/registrations", { body: { registrations: [] } });
    const list = "/?unread=true&sort=due&group=agent";
    renderAt(list);
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    const views = screen.getByRole("navigation", { name: "Views" });
    const tab = (name: string) => within(views).getByRole("link", { name });
    const here = () => window.location.pathname + window.location.search;
    expect(tab("Threads").getAttribute("href")).toBe("/");
    fireEvent.click(tab("Sessions"));
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    // As the head's grouping chooses it.
    act(() => navigate("/sessions?group=agent", { replace: true }));
    expect(tab("Threads").getAttribute("href")).toBe(list);
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions");
    fireEvent.click(tab("Threads"));
    await waitFor(() => expect(here()).toBe(list));
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions?group=agent");
    const press = (key: string) => fireEvent.keyDown(document.body, { key });
    press("g");
    press("s");
    await waitFor(() => expect(here()).toBe("/sessions?group=agent"));
    press("g");
    press("t");
    await waitFor(() => expect(here()).toBe(list));
    // On the tab, its link and its key go to its own page, as they always
    // have.
    press("g");
    press("t");
    await waitFor(() => expect(here()).toBe("/?sort=priority"));
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions?group=agent");
  });

  it("returns the Threads tab to a thread left open, with the list it returns to", async () => {
    api.on("GET", "/registrations", { body: { registrations: [] } });
    const thread = threadSummary({ id: 47, unread: 0, last_seq: 1 });
    api.on("GET", "/t/47", { body: threadAnswer(thread, [message(1)]) });
    renderAt("/t/47", { from: "/?group=agent" });
    await screen.findByRole("heading", { level: 1, name: titled(thread.title) });
    const views = screen.getByRole("navigation", { name: "Views" });
    fireEvent.click(within(views).getByRole("link", { name: "Sessions" }));
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    fireEvent.click(within(views).getByRole("link", { name: "Threads" }));
    await screen.findByRole("heading", { level: 1, name: titled(thread.title) });
    expect(window.location.pathname).toBe("/t/47");
    expect(window.history.state).toEqual({ from: "/?group=agent" });
  });

  it("goes from a page within a tab to the list it returns to, by its tab and its g key, and on the list to the list afresh", async () => {
    api.on("GET", "/registrations", (call) => ({
      body: {
        registrations: call.url.searchParams.get("status") === "pending" ? [registration()] : [],
      },
    }));
    const thread = threadSummary({ id: 47, unread: 0, last_seq: 1 });
    api.on("GET", "/t/47", { body: threadAnswer(thread, [message(1)]) });
    renderAt("/t/47", { from: "/?group=agent" });
    await screen.findByRole("heading", { level: 1, name: titled(thread.title) });
    const views = screen.getByRole("navigation", { name: "Views" });
    const tab = (name: string) => within(views).getByRole("link", { name });
    const here = () => window.location.pathname + window.location.search;
    expect(tab("Threads").getAttribute("href")).toBe("/?group=agent");
    // Another list chosen beside the thread changes only the entry's state,
    // which the link's address follows.
    act(() => showList({ ...listViewOf(new URLSearchParams()), unread: true }));
    expect(tab("Threads").getAttribute("href")).toBe("/?unread=true&sort=priority");
    act(() => showList(listViewOf(new URLSearchParams("group=agent"))));
    fireEvent.click(tab("Threads"));
    await waitFor(() => expect(here()).toBe("/?group=agent"));
    // On the list, the tab opens the list afresh.
    expect(tab("Threads").getAttribute("href")).toBe("/");
    fireEvent.click(tab("Threads"));
    await waitFor(() => expect(here()).toBe("/?sort=priority"));
    // From a registration's page, to the rows as it arranges them.
    act(() => navigate(`/registrations/${registration().id}?group=agent`));
    await waitFor(() => expect(tab("Sessions").getAttribute("href")).toBe("/sessions?group=agent"));
    fireEvent.keyDown(document.body, { key: "g" });
    fireEvent.keyDown(document.body, { key: "s" });
    await waitFor(() => expect(here()).toBe("/sessions?group=agent"));
  });

  it("forgets where the tabs were left once the sign-in ends", async () => {
    const assertion = {
      id: "cred",
      rawId: "cred",
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: "e30",
        authenticatorData: "AA",
        signature: "AA",
        // cspell:disable-next-line
        userHandle: "dXNlcg",
      },
    };
    installPasskeys(assertion);
    api
      .on("GET", "/registrations", { body: { registrations: [] } })
      .on("GET", "/passkeys", { body: { passkeys: [], recent: true } })
      .on("POST", "/auth/signout", { body: signedOut })
      .on("POST", "/auth/signin/begin", {
        body: { options: { challenge: "abc", rpId: "agention.test" } },
      })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    renderAt("/sessions?group=agent");
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    act(() => navigate("/settings/sign-out"));
    const tab = (name: string) =>
      within(screen.getByRole("navigation", { name: "Views" })).getByRole("link", { name });
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions?group=agent");
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions");
  });

  it("does not remember a route visited while signed out", async () => {
    const assertion = {
      id: "cred",
      rawId: "cred",
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: "e30",
        authenticatorData: "AA",
        signature: "AA",
        // cspell:disable-next-line
        userHandle: "dXNlcg",
      },
    };
    installPasskeys(assertion);
    api
      .on("GET", "/session", { body: signedOut })
      .on("POST", "/auth/signin/begin", {
        body: { options: { challenge: "abc", rpId: "agention.test" } },
      })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    renderAt("/sessions?group=agent");
    await screen.findByRole("heading", { name: "Sign in" });
    // Navigate to plain /sign-in (dropping next) and sign in to Threads.
    act(() => navigate("/sign-in"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    const tab = (name: string) =>
      within(screen.getByRole("navigation", { name: "Views" })).getByRole("link", { name });
    expect(tab("Sessions").getAttribute("href")).toBe("/sessions");
  });

  it("remembers the active tab after recovering from a transient unreachable error", async () => {
    let reachable = false;
    api
      .on("GET", "/session", () =>
        reachable ? { body: signedIn } : { status: 502, text: "<h1>Bad gateway</h1>" },
      )
      .on("GET", "/registrations", { body: { registrations: [] } });
    renderAt("/?unread=true");
    await screen.findByRole("alert");
    reachable = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { level: 1, name: "Threads" });
    act(() => navigate("/sessions"));
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    const tab = (name: string) =>
      within(screen.getByRole("navigation", { name: "Views" })).getByRole("link", { name });
    expect(tab("Threads").getAttribute("href")).toBe("/?unread=true&sort=priority");
  });

  it("says when the server cannot be reached, and tries again", async () => {
    let reachable = false;
    api.on("GET", "/session", () =>
      reachable ? { body: signedIn } : { status: 502, text: "<h1>Bad gateway</h1>" },
    );
    renderAt("/");
    await screen.findByRole("alert");
    reachable = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Threads" });
  });

  it("reports an answer that is not the API's", async () => {
    api.on("GET", "/session", { text: "<!doctype html><title>Agention</title>" });
    renderAt("/");
    await screen.findByRole("alert");
  });
});

describe("the copies of drafts the device keeps", () => {
  const reply = (text: string) => ({
    text,
    detail: "",
    details_open: false,
    settles: false,
    basis: 1,
    files: [],
    pull_requests: [],
    branches: [],
    waiting: [],
  });
  const keep = (base: number, text: string) =>
    keepAs(threadKey(43), { base, draft: reply(text), at: 1 });
  const started = async () => {
    renderAt("/");
    await screen.findByRole("heading", { name: "Threads" });
    await waitFor(() => expect(api.callsTo("GET", "/t/43/draft").length).toBeGreaterThan(0));
  };

  it("saves one on the server's revision as the app starts", async () => {
    api.keepDraft("t.43", reply("Before"));
    keep(1, "After");
    await started();
    await waitFor(() => expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "After" }));
    await waitFor(() => expect(copyNow(threadKey(43))).toBeUndefined());
  });

  it("forgets one whose save landed as its page went, saving nothing", async () => {
    api.keepDraft("t.43", reply("Before"));
    keep(1, "Sent as the page went");
    api.keepDraft("t.43", reply("Sent as the page went"));
    await started();
    await waitFor(() => expect(copyNow(threadKey(43))).toBeUndefined());
    expect(api.callsTo("POST", "/t/43/draft")).toEqual([]);
  });

  it("saves one no page owns once the browser is back online, after the start's failed", async () => {
    api.keepDraft("t.43", reply("Before"));
    keep(1, "Offline");
    api.on("POST", "/t/43/draft", failure("internal", "internal error"));
    await started();
    await waitFor(() => expect(api.callsTo("POST", "/t/43/draft")).toHaveLength(1));
    api.on("POST", "/t/43/draft", () => ({ body: api.keepDraft("t.43", reply("Offline")) }));
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "Offline" }));
    await waitFor(() => expect(copyNow(threadKey(43))).toBeUndefined());
  });

  it("leaves the copy of a page open, in this tab or another, however long ago it was written", async () => {
    api.keepDraft("t.43", reply("Before"));
    keepAs(threadKey(43), { base: 1, draft: reply("Being typed"), at: 1 }, { open: true });
    renderAt("/");
    await screen.findByRole("heading", { name: "Threads" });
    await settle();
    expect(api.callsTo("GET", "/t/43/draft")).toEqual([]);
    expect(copyNow(threadKey(43))?.draft).toMatchObject({ text: "Being typed" });
  });

  it("saves at once the copy a reload just left, its page gone", async () => {
    api.keepDraft("t.43", reply("Before"));
    keepAs(threadKey(43), { base: 1, draft: reply("Left by a reload"), at: Date.now() });
    await started();
    await waitFor(() =>
      expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "Left by a reload" }),
    );
  });

  it("retries once more a few seconds after each retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.keepDraft("t.43", reply("Before"));
      keep(1, "Offline");
      api.on("POST", "/t/43/draft", failure("internal", "internal error"));
      await started();
      await waitFor(() => expect(api.callsTo("POST", "/t/43/draft")).toHaveLength(1));
      api.on("POST", "/t/43/draft", () => ({ body: api.keepDraft("t.43", reply("Offline")) }));
      act(() => vi.advanceTimersByTime(retryAgain));
      await waitFor(() => expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "Offline" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets one kept as its send went, which the send ended, saving nothing", async () => {
    api.keepDraft("t.43", reply("Sent"));
    api.keepDraft("t.43", undefined, "send-a");
    const page = keepAs(threadKey(43), {
      base: 1,
      draft: reply("Sent"),
      at: 1,
      sent: reply("Sent"),
      sends: ["send-a"],
    });
    await saveCopy(threadKey(43), page, csrf);
    expect(copyNow(threadKey(43))).toBeUndefined();
    expect(api.callsTo("POST", "/t/43/draft")).toEqual([]);
  });

  it("saves what was written after a send the send ended, at the revision the send left", async () => {
    api.keepDraft("t.43", reply("Sent"));
    api.keepDraft("t.43", undefined, "send-a");
    const page = keepAs(threadKey(43), {
      base: 1,
      draft: { ...reply("Sent"), detail: "Written after" },
      at: 1,
      sent: reply("Sent"),
      sends: ["send-a"],
    });
    await saveCopy(threadKey(43), page, csrf);
    expect(api.drafts.get("t.43")?.draft).toMatchObject({ text: "", detail: "Written after" });
    expect(api.callsTo("POST", "/t/43/draft")[0]?.body).toMatchObject({ revision: 2 });
    expect(copyNow(threadKey(43))).toBeUndefined();
  });

  it("keeps a copy written again while it saved, even in the same millisecond", async () => {
    api.keepDraft("t.43", reply("Before"));
    const page = keep(1, "First");
    api.on("POST", "/t/43/draft", () => {
      keepCopy(
        threadKey(43),
        page,
        { base: 1, draft: reply("Written meanwhile"), at: 1 },
        signOutMark(),
      );
      return { body: api.keepDraft("t.43", reply("First")) };
    });
    await saveCopy(threadKey(43), page, csrf);
    expect(readCopy(threadKey(43), page)?.draft).toMatchObject({ text: "Written meanwhile" });
  });

  it("keeps one whose draft changed elsewhere for its page to offer, saving nothing", async () => {
    api.keepDraft("t.43", reply("Before"));
    keep(1, "Mine");
    api.keepDraft("t.43", reply("Theirs"));
    await started();
    expect(copyNow(threadKey(43))?.draft).toMatchObject({ text: "Mine" });
    expect(api.callsTo("POST", "/t/43/draft")).toEqual([]);
  });
});
