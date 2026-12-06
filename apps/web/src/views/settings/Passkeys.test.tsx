import type { PasskeyList, PasskeySummary } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { threadKey } from "../../drafts/device.ts";
import {
  csrf,
  FakeApi,
  failure,
  installPasskeys,
  renderAt,
  type Reply,
  signedIn,
  signInAgainFor,
  copyNow,
  keepAs,
} from "../../test-support.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
  Reflect.deleteProperty(navigator, "credentials");
});

const time = "2026-10-27T12:00:00.000Z";

const passkey = (id: number, name: string, current = false): PasskeySummary => ({
  id,
  name,
  created_at: time,
  ...(current ? { last_used_at: time } : {}),
  current,
});

const both: PasskeyList = {
  passkeys: [passkey(1, "Laptop", true), passkey(2, "Phone")],
  recent: true,
};

function serve(list: PasskeyList) {
  api.on("GET", "/passkeys", { body: list });
}

const article = (name: string) => screen.getByRole("article", { name: `Passkey ${name}` });

// describer names the element that says why a control is unavailable.
const describer = (element: HTMLElement) =>
  document.getElementById(element.getAttribute("aria-describedby") ?? "");

async function open(list: PasskeyList) {
  serve(list);
  renderAt("/settings/passkeys");
  await screen.findByRole("article", { name: `Passkey ${list.passkeys[0]?.name}` });
}

describe("the passkeys in Settings", () => {
  it("list each passkey, marking the one signed in with", async () => {
    await open(both);
    const passkeys = screen.getByRole("region", { name: "Passkeys" });
    expect(
      within(passkeys)
        .getAllByRole("heading", { level: 3 })
        .slice(0, 2)
        .map((h) => h.textContent),
    ).toEqual(["Laptop", "Phone"]);
    expect(article("Laptop").querySelector(".tags")).not.toBeNull();
    expect(article("Phone").querySelector(".tags")).toBeNull();
  });

  it("renames a passkey", async () => {
    await open(both);
    api.on("POST", "/passkeys/2/name", { body: {} });
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Rename" }));
    fireEvent.change(within(article("Phone")).getByLabelText("New name"), {
      target: { value: "Work phone" },
    });
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.callsTo("POST", "/passkeys/2/name")).toHaveLength(1));
    const [call] = api.callsTo("POST", "/passkeys/2/name");
    expect(call?.body).toEqual({ name: "Work phone" });
    expect(call?.headers["x-csrf-token"]).toBe(csrf);
  });

  it("cancels a rename with Escape, as Cancel does, focus back on Rename", async () => {
    await open(both);
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Rename" }));
    const name = within(article("Phone")).getByLabelText("New name");
    fireEvent.change(name, { target: { value: "Work phone" } });
    expect(fireEvent.keyDown(name, { key: "Escape" })).toBe(false);
    expect(within(article("Phone")).queryByLabelText("New name")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(article("Phone")).getByRole("button", { name: "Rename" }),
      ),
    );
    expect(api.callsTo("POST", "/passkeys/2/name")).toEqual([]);
  });

  it("leaves a new passkey's name for the section's heading with Escape, keeping it", async () => {
    installPasskeys({});
    await open(both);
    const name = screen.getByLabelText<HTMLInputElement>("Passkey name");
    fireEvent.change(name, { target: { value: "Tablet" } });
    expect(fireEvent.keyDown(name, { key: "Escape" })).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 2, name: "Passkeys" }),
    );
    expect(name.value).toBe("Tablet");
  });

  it("leaves focus where the operator moved it while a rename was on its way", async () => {
    installPasskeys({});
    await open(both);
    let answer: (reply: Reply) => void = () => undefined;
    api.on("POST", "/passkeys/2/name", () => new Promise<Reply>((resolve) => (answer = resolve)));
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Rename" }));
    fireEvent.change(within(article("Phone")).getByLabelText("New name"), {
      target: { value: "Work phone" },
    });
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.callsTo("POST", "/passkeys/2/name")).toHaveLength(1));
    const name = screen.getByLabelText<HTMLInputElement>("Passkey name");
    name.focus();
    fireEvent.change(name, { target: { value: "Tablet" } });
    answer({ body: {} });
    await within(article("Phone")).findByRole("status");
    await new Promise((frame) => requestAnimationFrame(frame));
    expect(document.activeElement).toBe(name);
  });

  it("adds a passkey on this device under the name given", async () => {
    const created = { id: "new", rawId: "new", type: "public-key", response: {} };
    const { FakePublicKeyCredential } = installPasskeys(created);
    await open(both);
    api
      .on("POST", "/passkeys/register/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/passkeys/register/finish", { body: {} });
    fireEvent.change(screen.getByLabelText("Passkey name"), { target: { value: "Tablet" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    await waitFor(() => expect(api.callsTo("POST", "/passkeys/register/finish")).toHaveLength(1));
    const [begun] = api.callsTo("POST", "/passkeys/register/begin");
    expect([begun?.body, begun?.headers["x-csrf-token"]]).toEqual([{ name: "Tablet" }, csrf]);
    expect(FakePublicKeyCredential.parseCreationOptionsFromJSON).toHaveBeenCalledWith({
      challenge: "xyz",
    });
    expect(api.callsTo("POST", "/passkeys/register/finish")[0]?.body).toEqual({
      credential: created,
    });
  });

  it("reads the list again when a change finds the sign-in too old, holding the change back again under its offer", async () => {
    installPasskeys({});
    await open(both);
    api.on(
      "POST",
      "/passkeys/register/begin",
      failure("not_allowed", "this needs a recent sign-in"),
    );
    serve({ ...both, recent: false });
    fireEvent.change(screen.getByLabelText("Passkey name"), { target: { value: "Tablet" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add a passkey" })).toHaveProperty(
        "disabled",
        true,
      ),
    );
    expect(api.callsTo("GET", "/passkeys")).toHaveLength(2);
    expect(signInAgainFor(screen.getByRole("button", { name: "Add a passkey" }))).toBeDefined();
  });

  it("shows why adding or renaming failed", async () => {
    const { credentials } = installPasskeys({});
    credentials.create.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    await open(both);
    api
      .on("POST", "/passkeys/register/begin", { body: { options: { challenge: "xyz" } } })
      .on(
        "POST",
        "/passkeys/2/name",
        failure("invalid_input", "must be one line", { field: "name" }),
      );
    fireEvent.change(screen.getByLabelText("Passkey name"), { target: { value: "Tablet" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    const adding = screen.getByRole("region", { name: "Add a passkey on this device" });
    await within(adding).findByRole("alert");
    expect(api.callsTo("POST", "/passkeys/register/finish")).toEqual([]);

    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Rename" }));
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Save" }));
    await within(article("Phone")).findByRole("alert");
    expect(within(article("Phone")).getByLabelText("New name")).toBeTruthy();
  });

  it("refuses a blank name without asking the server", async () => {
    await open(both);
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Rename" }));
    const field = within(article("Phone")).getByLabelText("New name");
    fireEvent.change(field, { target: { value: " " } });
    fireEvent.click(within(article("Phone")).getByRole("button", { name: "Save" }));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const described = (field.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id));
    expect(described.some((element) => element?.classList.contains("field-error"))).toBe(true);
    expect(api.callsTo("POST", "/passkeys/2/name")).toEqual([]);
  });

  it("says a browser without passkey support cannot add one or sign in again", async () => {
    await open({ ...both, recent: false });
    expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull();
    const remove = within(article("Phone")).getByRole("button", { name: "Remove" });
    expect(describer(remove)).not.toBeNull();
    expect(signInAgainFor(remove)).toBeUndefined();
  });

  it("tells how to add another device beside Add, whether or not this browser can", async () => {
    const addSection = () => screen.getByRole("region", { name: "Add a passkey on this device" });
    await open(both);
    expect(addSection().querySelector("p.hint")).not.toBeNull();
    cleanup();
    installPasskeys({});
    await open(both);
    within(addSection()).getByRole("button", { name: "Add a passkey" });
    expect(addSection().querySelector("p.hint")).not.toBeNull();
  });

  it("removes a passkey once confirmed, signing out when it signed this browser in, which forgets its drafts", async () => {
    const thread = threadKey(41);
    // The server takes no save, so the copy stays on the device.
    api.on("POST", "/t/41/draft", failure("internal", "internal error"));
    keepAs(thread, {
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
    await open(both);
    api.on("POST", "/passkeys/1/remove", { body: { signed_out: true } });
    api.on("GET", "/session", { body: { signed_in: false, operator_exists: true } });
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove" }));
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove this passkey" }));
    await screen.findByRole("heading", { level: 1, name: "Sign in" });
    expect(api.callsTo("POST", "/passkeys/1/remove")[0]?.headers["x-csrf-token"]).toBe(csrf);
    expect(copyNow(thread)).toBeUndefined();
  });

  it("asks nothing while removing the passkey that signed this browser in, and again once that fails", async () => {
    await open(both);
    let answer: (reply: Reply) => void = () => {};
    api.on("POST", "/passkeys/1/remove", () => new Promise<Reply>((resolve) => (answer = resolve)));
    const asked = () =>
      api.callsTo("GET", "/passkeys").length + api.callsTo("GET", "/attention").length;
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove" }));
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove this passkey" }));
    await waitFor(() => expect(api.callsTo("POST", "/passkeys/1/remove")).toHaveLength(1));
    const before = asked();
    window.dispatchEvent(new Event("focus"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(asked()).toBe(before);

    await act(async () => {
      answer(failure("internal", "The server failed."));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(asked()).toBeGreaterThan(before));
  });

  it("reads the list again when removing this browser's passkey finds the sign-in too old", async () => {
    await open(both);
    api.on("POST", "/passkeys/1/remove", failure("not_allowed", "this needs a recent sign-in"));
    serve({ ...both, recent: false });
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove" }));
    fireEvent.click(within(article("Laptop")).getByRole("button", { name: "Remove this passkey" }));
    await waitFor(() => expect(api.callsTo("GET", "/passkeys")).toHaveLength(2));
  });

  it("keeps the last passkey, saying why", async () => {
    await open({ passkeys: [passkey(1, "Laptop", true)], recent: true });
    const remove = within(article("Laptop")).getByRole("button", { name: "Remove" });
    expect(remove).toHaveProperty("disabled", true);
    expect(describer(remove)).not.toBeNull();
  });

  it("offers a sign-in again under each control it holds back, then focuses the one unlocked", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    await open({ ...both, recent: false });
    const add = () => screen.getByRole("button", { name: "Add a passkey" });
    const removes = () =>
      ["Laptop", "Phone"].map((name) =>
        within(article(name)).getByRole("button", { name: "Remove" }),
      );
    for (const control of [add(), ...removes()]) {
      expect(control).toHaveProperty("disabled", true);
    }
    // Each Remove has an offer of its own, in its passkey's row.
    for (const [index, name] of ["Laptop", "Phone"].entries()) {
      const remove = removes()[index] as HTMLElement;
      expect(article(name).contains(signInAgainFor(remove) ?? null)).toBe(true);
    }
    const offer = signInAgainFor(add());
    expect(offer).toBeDefined();
    api
      .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
      .on("POST", "/auth/signin/finish", { body: signedIn });
    serve(both);
    fireEvent.click(offer as HTMLElement);
    await waitFor(() => expect(add()).toHaveProperty("disabled", false));
    for (const control of removes()) {
      expect(control).toHaveProperty("disabled", false);
      expect(signInAgainFor(control)).toBeUndefined();
    }
    expect(signInAgainFor(add())).toBeUndefined();
    // Focus goes to the control the offer unlocked, so the next press adds.
    expect(document.activeElement).toBe(add());
  });

  it("keeps the last passkey held for its own reason, with no offer to sign in again", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    await open({ passkeys: [passkey(1, "Laptop", true)], recent: false });
    const remove = within(article("Laptop")).getByRole("button", { name: "Remove" });
    expect(remove).toHaveProperty("disabled", true);
    expect(describer(remove)).not.toBeNull();
    expect(signInAgainFor(remove)).toBeUndefined();
  });

  describe("signing in again", () => {
    const add = () => screen.getByRole("button", { name: "Add a passkey" });
    const adding = () => screen.getByRole("region", { name: "Add a passkey on this device" });
    const begin = { body: { options: { challenge: "xyz" } } };

    it("focuses the unlocked control once the read after signing in arrives, however late", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await open({ ...both, recent: false });
      api
        .on("POST", "/auth/signin/begin", begin)
        .on("POST", "/auth/signin/finish", { body: signedIn })
        .on(
          "GET",
          "/passkeys",
          () =>
            new Promise<Reply>((resolve) => {
              setTimeout(() => resolve({ body: both }), 50);
            }),
        );
      fireEvent.click(signInAgainFor(add()) as HTMLElement);
      await waitFor(() => expect(add()).toHaveProperty("disabled", false));
      expect(document.activeElement).toBe(add());
    });

    it("leaves the control held, the offer shown, and focus where it was when cancelled", async () => {
      const { credentials } = installPasskeys({});
      credentials.get.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
      await open({ ...both, recent: false });
      api.on("POST", "/auth/signin/begin", begin);
      const offer = signInAgainFor(add()) as HTMLElement;
      fireEvent.click(offer);
      await within(adding()).findByRole("alert");
      expect(add()).toHaveProperty("disabled", true);
      expect(signInAgainFor(add())).toBe(offer);
      expect(document.activeElement).toBe(document.body);
      expect(api.callsTo("POST", "/auth/signin/finish")).toEqual([]);
    });

    it("leaves focus where the operator put it while signing in", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await open({ ...both, recent: false });
      let finish = () => {};
      api.on("POST", "/auth/signin/begin", begin).on(
        "POST",
        "/auth/signin/finish",
        () =>
          new Promise<Reply>((resolve) => {
            finish = () => resolve({ body: signedIn });
          }),
      );
      serve(both);
      fireEvent.click(signInAgainFor(add()) as HTMLElement);
      await waitFor(() => expect(api.callsTo("POST", "/auth/signin/finish")).toHaveLength(1));
      const name = screen.getByLabelText("Passkey name");
      name.focus();
      finish();
      await waitFor(() => expect(add()).toHaveProperty("disabled", false));
      expect(document.activeElement).toBe(name);
    });

    it("moves no focus when the sign-in is read again as not recent, though it is recent later", async () => {
      installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
      await open({ ...both, recent: false });
      api
        .on("POST", "/auth/signin/begin", begin)
        .on("POST", "/auth/signin/finish", { body: signedIn });
      fireEvent.click(signInAgainFor(add()) as HTMLElement);
      await waitFor(() => expect(api.callsTo("GET", "/passkeys")).toHaveLength(2));
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(add()).toHaveProperty("disabled", true);
      serve(both);
      window.dispatchEvent(new Event("focus"));
      await waitFor(() => expect(add()).toHaveProperty("disabled", false));
      expect(document.activeElement).toBe(document.body);
    });
  });
});
