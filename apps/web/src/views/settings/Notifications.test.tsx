import type { NotificationsState, PushDevice } from "@wayfarerlabs/agention-api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FakeApi,
  installPasskeys,
  noNotifications,
  renderAt,
  signedIn,
  signInAgainFor,
} from "../../test-support.tsx";

let api: FakeApi;

beforeEach(() => {
  api = new FakeApi();
});

afterEach(() => {
  cleanup();
  expect(api.unhandled).toEqual([]);
  Reflect.deleteProperty(navigator, "credentials");
  vi.unstubAllGlobals();
});

const device = (id: number, label: string, current = false): PushDevice => ({
  id,
  label,
  created_at: "2026-11-20T10:00:00.000Z",
  ...(id === 1 ? { accepted_at: "2026-11-21T10:00:00.000Z" } : {}),
  current,
});

// serve answers the section's state, which the test can change.
function serve(state: Partial<NotificationsState>): { state: NotificationsState } {
  const held = { state: { ...noNotifications, ...state } };
  api.on("GET", "/notifications", () => ({ body: held.state }));
  return held;
}

const section = () => screen.getByRole("region", { name: "Notifications" });
const deviceRow = (label: string) => screen.getByRole("article", { name: `Device ${label}` });

describe("Settings' notifications", () => {
  it("says why turning on failed when the worker cannot be set up, and lets the operator try again", async () => {
    let registrations = 0;
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: () => Promise.resolve("granted"),
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: () => {
          registrations++;
          return Promise.reject(new DOMException("script failed to load", "TypeError"));
        },
        getRegistration: () => Promise.resolve(undefined),
        ready: new Promise(() => undefined),
      },
    });
    try {
      serve({});
      renderAt("/settings/notifications");
      const toggle = await within(
        await screen.findByRole("region", { name: "Notifications" }),
      ).findByRole<HTMLInputElement>("checkbox", { name: "Notifications on this device" });
      fireEvent.click(toggle);
      await within(section()).findByRole("alert");
      await waitFor(() => expect(toggle.disabled).toBe(false));
      fireEvent.click(toggle);
      await waitFor(() => expect(registrations).toBe(2));
    } finally {
      Reflect.deleteProperty(navigator, "serviceWorker");
      vi.unstubAllGlobals();
    }
  });

  it("is listed under Features, says when a browser cannot receive them, and points to Saved views", async () => {
    serve({});
    renderAt("/settings/notifications");
    await screen.findByText(/This browser cannot receive notifications/);
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(
      within(within(nav).getByRole("list", { name: "Features" })).getByRole("link", {
        name: "Notifications",
      }),
    ).toBeTruthy();
    expect(within(section()).queryByRole("list")).toBeNull();
    expect(within(section()).queryAllByRole("article")).toEqual([]);
    expect(section().querySelector(".empty")?.textContent).toBeTruthy();
    expect(within(section()).getByRole("link", { name: "Saved views" }).getAttribute("href")).toBe(
      "/settings/saved-views",
    );
  });

  it("lists every device, marking this one, and removes another once asked", async () => {
    const held = serve({
      devices: [device(1, "Chrome on Android"), device(2, "Edge on Windows", true)],
    });
    api.on("POST", "/notifications/devices/1/remove", () => {
      held.state = { ...held.state, devices: [device(2, "Edge on Windows", true)] };
      return { body: {} };
    });
    renderAt("/settings/notifications");
    await screen.findByRole("article", { name: "Device Chrome on Android" });
    expect(within(deviceRow("Edge on Windows")).getByText("This device")).toBeTruthy();
    expect(within(deviceRow("Chrome on Android")).queryByText("This device")).toBeNull();
    expect(within(deviceRow("Edge on Windows")).getByText(/nothing sent yet/)).toBeTruthy();
    fireEvent.click(within(deviceRow("Chrome on Android")).getByRole("button", { name: "Remove" }));
    fireEvent.click(
      within(deviceRow("Chrome on Android")).getByRole("button", { name: "Remove this device" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("article", { name: "Device Chrome on Android" })).toBeNull(),
    );
    expect(api.callsTo("POST", "/notifications/devices/1/remove")).toHaveLength(1);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 2, name: "Notifications" }),
    );
  });

  it("holds back removing another device until a recent sign-in, offered under its Remove", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    serve({
      recent: false,
      devices: [device(1, "Chrome on Android"), device(2, "Edge on Windows", true)],
    });
    renderAt("/settings/notifications");
    await screen.findByRole("article", { name: "Device Chrome on Android" });
    const other = within(deviceRow("Chrome on Android")).getByRole("button", {
      name: "Remove",
    }) as HTMLButtonElement;
    expect(other.disabled).toBe(true);
    expect(deviceRow("Chrome on Android").contains(signInAgainFor(other) ?? null)).toBe(true);
    // This device's own Remove is turning it off, which needs none.
    expect(
      (
        within(deviceRow("Edge on Windows")).getByRole("button", {
          name: "Remove",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("holds back turning this device on, offered under its switch, then focuses the switch", async () => {
    installPasskeys({ id: "laptop", rawId: "laptop", type: "public-key", response: {} });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "default" });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: () => new Promise(() => undefined),
        getRegistration: () => Promise.resolve(undefined),
        ready: new Promise(() => undefined),
      },
    });
    try {
      const held = serve({ recent: false });
      renderAt("/settings/notifications");
      const toggle = await within(
        await screen.findByRole("region", { name: "Notifications" }),
      ).findByRole<HTMLInputElement>("checkbox", { name: "Notifications on this device" });
      expect(toggle.disabled).toBe(true);
      const offer = signInAgainFor(toggle);
      expect(offer).toBeDefined();
      api
        .on("POST", "/auth/signin/begin", { body: { options: { challenge: "xyz" } } })
        .on("POST", "/auth/signin/finish", { body: signedIn });
      held.state = { ...held.state, recent: true };
      fireEvent.click(offer as HTMLElement);
      await waitFor(() => expect(toggle.disabled).toBe(false));
      expect(signInAgainFor(toggle)).toBeUndefined();
      // Focus goes to the switch, so the next tap turns notifications on.
      expect(document.activeElement).toBe(toggle);
    } finally {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });

  it("does not attach a permission listener after unmounting before permissions.query settles", async () => {
    let resolveQuery: ((status: PermissionStatus) => void) | undefined;
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "default" });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: () => Promise.resolve(undefined),
        ready: new Promise(() => undefined),
      },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: {
        query: () =>
          new Promise<PermissionStatus>((resolve) => {
            resolveQuery = resolve;
          }),
      },
    });
    try {
      serve({});
      const rendered = renderAt("/settings/notifications");
      await waitFor(() => expect(resolveQuery).toBeDefined());
      rendered.unmount();
      resolveQuery?.({
        state: "denied",
        addEventListener,
        removeEventListener,
      } as unknown as PermissionStatus);
      await Promise.resolve();
      expect(addEventListener).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "permissions");
      Reflect.deleteProperty(navigator, "serviceWorker");
      vi.unstubAllGlobals();
    }
  });
});
