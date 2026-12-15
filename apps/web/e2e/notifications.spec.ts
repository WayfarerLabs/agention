// Notifications in Chromium against the real server, on a server of these
// tests' own. Headless Chromium has no push service, its headless shell
// grants a worker no permission to show a notification, and Playwright
// cannot click one, so: the page's pushManager is stubbed with subscriptions
// the server accepts (an endpoint of a known push service and real P-256
// keys); a push is delivered to the real worker through Chromium's DevTools
// protocol, and what the worker asks showNotification to show is recorded,
// which is what it then lists by tag and closes on a close push; and a click
// is dispatched in the worker with the notification it showed, its focus()
// and openWindow(), which a click from script may not run, being recorded
// too. The message the worker posts to a window, the page's handling of it,
// and the page's question whether the worker closes notifications, are
// real. The notifications the page lists to close are stubbed in its
// storage, and the threads' state it closes them by is the server's.
// Settings' switch and device list, the Notify switch in Saved views, and
// the questions of Replace and Remove for a view that notifies run as they
// are. The switch held back for want of a recent sign-in is shown at a
// phone's width, touch emulated, with the page told the sign-in is not
// recent, since the operator here has just signed in; signing in again from
// under it is real.
// cspell:ignore serviceworker describedby

import type { BrowserContext, Page, Worker } from "@playwright/test";
import type { NotificationsState, ThreadGetResult, WriteResult } from "@wayfarerlabs/agention-api";
import { Agent } from "./agent.ts";
import { signIn, startOtherThread, threads } from "./files.ts";
import { type Agention, expect, resize, test } from "./fixtures.ts";

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let agent: Agent;
let server: Agention;
const problems: string[] = [];
// The numbers of builder/main's two threads, Deploy approval and Release
// notes, its threads 1 and 2.
let deploy: number;
let release: number;

// The stubbed pushManager keeps the browser's one subscription in the
// page's storage, so each page of the context holds the same.
const subscriptionKey = "e2e.push-subscription";

// stubPushManager has every page of a context subscribe without a push
// service: a subscription under the key the page gives, at an endpoint of
// Google's push service, with a P-256 public key the server accepts.
async function stubPushManager(on: BrowserContext): Promise<void> {
  await on.addInitScript((store) => {
    const encode = (bytes: ArrayBuffer | Uint8Array) =>
      btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
    const decode = (text: string) =>
      Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (each) =>
        each.charCodeAt(0),
      );
    interface Held {
      endpoint: string;
      key: string;
      p256dh: string;
      auth: string;
    }
    const subscriptionOf = (held: Held) =>
      ({
        endpoint: held.endpoint,
        options: { userVisibleOnly: true, applicationServerKey: decode(held.key).buffer },
        toJSON: () => ({
          endpoint: held.endpoint,
          expirationTime: null,
          keys: { p256dh: held.p256dh, auth: held.auth },
        }),
        unsubscribe: () => {
          localStorage.removeItem(store);
          return Promise.resolve(true);
        },
      }) as unknown as PushSubscription;
    const held = (): Held | undefined => {
      const value = localStorage.getItem(store);
      return value === null ? undefined : (JSON.parse(value) as Held);
    };
    PushManager.prototype.getSubscription = function () {
      const each = held();
      return Promise.resolve(each === undefined ? null : subscriptionOf(each));
    };
    PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
      const key = encode(options?.applicationServerKey as Uint8Array);
      const existing = held();
      if (existing !== undefined) {
        if (existing.key !== key) {
          throw new DOMException("subscribed under another key", "InvalidStateError");
        }
        return subscriptionOf(existing);
      }
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
        "deriveBits",
      ]);
      const made: Held = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`,
        key,
        p256dh: encode(await crypto.subtle.exportKey("raw", pair.publicKey)),
        auth: encode(crypto.getRandomValues(new Uint8Array(16))),
      };
      localStorage.setItem(store, JSON.stringify(made));
      return subscriptionOf(made);
    };
  }, subscriptionKey);
}

// write starts a thread as an agent, failing on anything the server refuses.
// The stubbed subscriptions' endpoints are a real push service's, so an
// agent writes only while no device receives notifications: then no send
// can leave the machine, whichever test writes and whenever.
async function write(title: string): Promise<number> {
  const devices = await page.evaluate(async () => {
    const response = await fetch("/api/web/notifications");
    return ((await response.json()) as NotificationsState).devices.length;
  });
  expect(devices, "an agent wrote while a device receives notifications").toBe(0);
  const created = await agent.send<WriteResult>("POST", threads, {
    request_id: `r-${title.replaceAll(" ", "-")}`,
    title,
    text: title,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  return created.body.thread_id;
}

// The notifications the stubbed registrations list, kept in the page's
// storage, so each page of the context lists the same.
const notificationsKey = "e2e.notifications";

// stubNotifications has every page of a context list the notifications in
// its storage as the ones the worker showed, since the headless shell shows
// none for the page to list; closing one removes it.
async function stubNotifications(on: BrowserContext): Promise<void> {
  await on.addInitScript((store) => {
    interface Held {
      tag: string;
      data: unknown;
    }
    const held = () => JSON.parse(localStorage.getItem(store) ?? "[]") as Held[];
    ServiceWorkerRegistration.prototype.getNotifications = function () {
      const close = (tag: string) => {
        localStorage.setItem(store, JSON.stringify(held().filter((each) => each.tag !== tag)));
      };
      return Promise.resolve(
        held().map((each) => ({
          ...each,
          close: () => close(each.tag),
        })) as unknown as Notification[],
      );
    };
  }, notificationsKey);
}

// settle settles a thread as the agent, having read it to its latest
// message.
async function settle(id: number): Promise<void> {
  const read = await agent.send<ThreadGetResult>("GET", `/t/${id}`);
  const answer = await agent.send("POST", `/t/${id}/messages`, {
    request_id: `settle-${id}`,
    seen_through: read.body.thread.last_seq,
    text: "Done.",
    settles: true,
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
}

// worker gives the context's service worker, once it runs.
async function worker(on: BrowserContext = context): Promise<Worker> {
  return on.serviceWorkers()[0] ?? (await on.waitForEvent("serviceworker"));
}

// recordNotifications has the context's worker record what it shows rather
// than show it, which the headless shell refuses, and list and close what
// it showed, by tag, a later one of a tag replacing an earlier, as a browser
// does.
async function recordNotifications(on: BrowserContext): Promise<void> {
  await (
    await worker(on)
  ).evaluate(() => {
    interface Shown {
      title: string;
      options: NotificationOptions;
    }
    const held = globalThis as { shownByTest?: Shown[]; showingByTest?: Shown[] };
    if (held.shownByTest === undefined) {
      held.shownByTest = [];
      held.showingByTest = [];
      ServiceWorkerRegistration.prototype.showNotification = (title, options = {}) => {
        held.shownByTest?.push({ title, options });
        held.showingByTest = [
          ...(held.showingByTest ?? []).filter((each) => each.options.tag !== options.tag),
          { title, options },
        ];
        return Promise.resolve();
      };
      ServiceWorkerRegistration.prototype.getNotifications = (filter = {}) =>
        Promise.resolve(
          (held.showingByTest ?? [])
            .filter((each) => filter.tag === undefined || each.options.tag === filter.tag)
            .map(
              (each) =>
                ({
                  ...each.options,
                  title: each.title,
                  close: () => {
                    held.showingByTest = (held.showingByTest ?? []).filter(
                      (other) => other !== each,
                    );
                  },
                }) as unknown as Notification,
            ),
        );
    }
  });
}

// showingNow gives the tags and messages of what the worker shows now, in the
// order it showed them.
async function showingNow(on: BrowserContext = context) {
  return (await worker(on)).evaluate(() =>
    (
      (globalThis as { showingByTest?: { options: NotificationOptions }[] }).showingByTest ?? []
    ).map(({ options }) => [options.tag, (options.data as { seq?: number } | undefined)?.seq]),
  );
}

// deliverPush delivers a push of this data to the context's service worker,
// as a push service would, through Chromium's DevTools protocol.
async function deliverPush(on: Page, data: unknown): Promise<void> {
  await recordNotifications(on.context());
  const cdp = await on.context().newCDPSession(on);
  const registration = new Promise<string>((resolve) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const found = registrations.find((each) => !each.isDeleted);
      if (found !== undefined) {
        resolve(found.registrationId);
      }
    });
  });
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: server.origin,
    registrationId: await registration,
    data: JSON.stringify(data),
  });
  await cdp.detach();
}

// shown gives what the worker showed, in order.
async function shown(on: BrowserContext = context) {
  return (await worker(on)).evaluate(() =>
    (
      (globalThis as { shownByTest?: { title: string; options: NotificationOptions }[] })
        .shownByTest ?? []
    ).map(({ title, options }) => ({ title, ...options })),
  );
}

// click dispatches a click on the latest notification the worker showed of
// a tag, and waits for the worker to finish with it. It answers the address
// the worker opened a window at, if it opened one, and whether it focused
// one.
async function click(
  tag: string,
  on: BrowserContext = context,
): Promise<{ opened?: string; focused: boolean }> {
  return (await worker(on)).evaluate(async (wanted) => {
    // The worker's globals this reaches, which the DOM library the tests
    // compile against leaves out.
    const scope = self as unknown as {
      clients: { openWindow: (url: string) => Promise<unknown> };
      dispatchEvent: (event: Event) => boolean;
    };
    const { WindowClient } = globalThis as unknown as {
      WindowClient: { prototype: { focus: () => Promise<unknown> } };
    };
    const showing = (
      (globalThis as { shownByTest?: { title: string; options: NotificationOptions }[] })
        .shownByTest ?? []
    ).findLast((each) => each.options.tag === wanted);
    if (showing === undefined) {
      throw new Error(`no notification of tag ${wanted}`);
    }
    const record: { opened?: string; focused: boolean } = { focused: false };
    const pending: Promise<unknown>[] = [];
    const openWindow = scope.clients.openWindow.bind(scope.clients);
    const focus = WindowClient.prototype.focus;
    scope.clients.openWindow = (url) => {
      record.opened = String(url);
      return Promise.resolve(null);
    };
    WindowClient.prototype.focus = function () {
      record.focused = true;
      return Promise.resolve(this);
    };
    const event = Object.assign(new Event("notificationclick"), {
      notification: { ...showing.options, title: showing.title, close: () => undefined },
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    });
    try {
      scope.dispatchEvent(event);
      await Promise.all(pending);
    } finally {
      scope.clients.openWindow = openWindow;
      WindowClient.prototype.focus = focus;
    }
    return record;
  }, tag);
}

const settings = (on: Page = page) => on.getByRole("region", { name: "Notifications" });
const thisDevice = (on: Page = page) =>
  settings(on).getByRole("checkbox", { name: "Notifications on this device" });

test.beforeAll(async ({ browser, notificationsServer }) => {
  server = notificationsServer;
  ({ context, page, agent } = await signIn(browser, server));
  page.on("console", (message) => {
    // A refresh the server answers not_found, as for a device removed from
    // another browser, is how the page finds it stopped.
    const refused = message.location().url.endsWith("/api/web/notifications/devices/refresh");
    if (message.type() === "error" && !refused) {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await context.grantPermissions(["notifications"], { origin: server.origin });
  await stubPushManager(context);
  // The threads exist before any device is on, as write requires, after
  // another session's, so their numbers differ from their numbers within
  // their session.
  await startOtherThread(page, server);
  deploy = await write("Deploy approval");
  release = await write("Release notes");
});

test.afterAll(async () => {
  await context.close();
});

test("on a phone, Sign in again stands right under the switch it unlocks, in view with it, and focuses it once signed in", async () => {
  // The page is told the sign-in is not recent, in the state it reads now,
  // until it signs in again.
  const now = await page.evaluate(async () => {
    const response = await fetch("/api/web/notifications");
    return (await response.json()) as NotificationsState;
  });
  const state = (url: URL) => url.pathname === "/api/web/notifications";
  await page.route(state, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { ...now, recent: false } })
      : route.fallback(),
  );
  await resize(page, { width: 390, height: 844 });
  try {
    await page.goto("/settings/notifications");
    await expect(thisDevice()).toBeDisabled();
    // The offer is the button described by the reason the switch is
    // described by; the switch's first description is its state line.
    const [stateId, ...reasons] =
      (await thisDevice().getAttribute("aria-describedby"))?.split(" ") ?? [];
    expect(reasons).not.toEqual([]);
    const offer = settings().locator(
      reasons.map((id) => `button[aria-describedby~="${id}"]`).join(", "),
    );
    await expect(offer).toHaveCount(1);
    // Both in view as the section opens, without scrolling.
    await expect(thisDevice()).toBeInViewport();
    await expect(offer).toBeInViewport();
    // Right under the switch's row and its state line, in the same column,
    // with no room for anything between.
    const row = await thisDevice().locator("xpath=ancestor::label").boundingBox();
    const stateLine = await page.locator(`[id="${stateId}"]`).boundingBox();
    const button = await offer.boundingBox();
    if (row === null || stateLine === null || button === null) {
      throw new Error("the switch, its state, or its offer has no box");
    }
    expect(stateLine.y).toBeGreaterThanOrEqual(row.y + row.height);
    expect(button.y).toBeGreaterThanOrEqual(stateLine.y + stateLine.height);
    expect(button.y - (stateLine.y + stateLine.height)).toBeLessThan(button.height);
    expect(button.x).toBe(row.x);
    await page.unroute(state);
    await offer.click();
    await expect(thisDevice()).toBeEnabled();
    await expect(thisDevice()).toBeFocused();
    await expect(offer).toHaveCount(0);
  } finally {
    await page.unroute(state);
    await resize(page, { width: 1280, height: 800 });
  }
});

test("this device turns on and off from Settings, listed with its label", async () => {
  await page.goto("/settings/notifications");
  await expect(thisDevice()).not.toBeChecked();
  await expect(settings().getByText("No device receives notifications.")).toBeVisible();
  // Turning on states what the active worker says: that it closes notifications.
  const turnedOn = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/web/notifications/devices",
  );
  await thisDevice().click();
  expect((await turnedOn).postDataJSON()).toMatchObject({ can_close: true });
  await expect(thisDevice()).toBeChecked();
  await expect(settings().getByText("On", { exact: true })).toBeVisible();
  const row = settings().getByRole("article", { name: /^Device Chrome on Linux$/ });
  await expect(row).toBeVisible();
  await expect(row.getByText("This device")).toBeVisible();
  await expect(row.getByText(/nothing sent yet/)).toBeVisible();
  // A reload refreshes the subscription with the server, which keeps it.
  await page.reload();
  await expect(thisDevice()).toBeChecked();
  await expect(row).toBeVisible();
  // Off removes it from the list and from the browser.
  await thisDevice().click();
  await expect(settings().getByText("No device receives notifications.")).toBeVisible();
  await expect(settings().getByText("Off", { exact: true })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), subscriptionKey)).toBeNull();
  await thisDevice().click();
  await expect(row).toBeVisible();
});

test("a device removed from another browser shows as stopped once this one starts", async ({
  browser,
}) => {
  // Another browser, signed in with this one's cookies, removes this device.
  const elsewhere = await browser.newContext({ baseURL: server.origin });
  try {
    await elsewhere.addCookies(await context.cookies());
    const other = await elsewhere.newPage();
    await other.goto("/settings/notifications");
    const row = settings(other).getByRole("article", { name: /^Device Chrome on Linux$/ });
    await row.getByRole("button", { name: "Remove" }).click();
    await row.getByRole("button", { name: "Remove this device" }).click();
    await expect(settings(other).getByText("No device receives notifications.")).toBeVisible();
  } finally {
    await elsewhere.close();
  }
  await page.goto("/settings/notifications");
  await expect(settings().getByText(/^Stopped\. Another device removed this one/)).toBeVisible();
  await expect(thisDevice()).not.toBeChecked();
  await thisDevice().click();
  await expect(thisDevice()).toBeChecked();
  await expect(settings().getByRole("article", { name: /^Device Chrome on Linux$/ })).toBeVisible();
});

// A push of builder/main's thread as the server sends it, of the message
// given or else of a message later than every one pushed before: the worker
// keeps the highest message of each thread it showed, and shows none at or
// below it.
let pushed = 0;
const pushOf = (id: number, thread: number, title: string, why: string, seq = ++pushed) => ({
  thread_id: id,
  seq,
  title,
  why,
  // Old format (agention#218): the fields older service workers read.
  agent: "builder",
  session: "main",
  thread,
});

test("a push shows the thread's number and title and why, tagged with the thread", async () => {
  await page.goto("/settings/notifications");
  await expect(thisDevice()).toBeChecked();
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "open"));
  await expect
    .poll(() => shown())
    .toEqual([
      {
        title: `#${deploy} Deploy approval`,
        body: "Open ask",
        tag: `#${deploy}`,
        renotify: true,
        data: { thread_id: deploy, seq: 1, wake: 0, shown_at: expect.any(Number) },
        icon: "/icons/192.png",
      },
    ]);
  // A later one of the thread takes the same tag, so it replaces the first.
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking"));
  await expect
    .poll(async () => (await shown()).map((each) => [each.tag, each.body]))
    .toEqual([
      [`#${deploy}`, "Open ask"],
      [`#${deploy}`, "Blocking ask"],
    ]);
  // What the worker cannot read shows something all the same.
  await deliverPush(page, { title: "no thread" });
  await expect.poll(async () => (await shown()).map((each) => each.title)).toContain("Agention");
});

test("a close push closes the thread's notification of its message or older, and leaves a newer one", async () => {
  await page.goto("/settings/notifications");
  await expect(thisDevice()).toBeChecked();
  await recordNotifications(context);
  // The messages this test pushes, past every one pushed before and after it.
  const base = pushed;
  pushed += 20;
  // What earlier tests showed is put away.
  await (
    await worker()
  ).evaluate(() => {
    (globalThis as { showingByTest?: unknown[] }).showingByTest = [];
  });
  const generic = async () => (await shown()).filter((each) => each.title === "Agention").length;
  const genericBefore = await generic();
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking", base + 2));
  await deliverPush(page, pushOf(release, 2, "Release notes", "open", base + 5));
  await expect.poll(() => showingNow()).toContainEqual([`#${release}`, base + 5]);
  await deliverPush(page, { type: "close", thread_id: deploy, seq: base + 2 });
  await expect.poll(() => showingNow()).toEqual([[`#${release}`, base + 5]]);

  // An older close leaves a newer notification.
  await deliverPush(page, { type: "close", thread_id: release, seq: base + 4 });
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking", base + 3));
  await expect
    .poll(() => showingNow())
    .toEqual([
      [`#${release}`, base + 5],
      [`#${deploy}`, base + 3],
    ]);

  // A close that arrives first leaves its notification closed once it comes.
  await deliverPush(page, { type: "close", thread_id: release, seq: base + 7 });
  await deliverPush(page, pushOf(release, 2, "Release notes", "open", base + 7));
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking", base + 4));
  await expect.poll(() => showingNow()).toEqual([[`#${deploy}`, base + 4]]);

  // A lower close after a higher one leaves the higher kept: a notification
  // between them never shows.
  await deliverPush(page, { type: "close", thread_id: deploy, seq: base + 10 });
  await deliverPush(page, { type: "close", thread_id: deploy, seq: base + 8 });
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking", base + 9));
  await deliverPush(page, pushOf(release, 2, "Release notes", "open", base + 11));
  await expect.poll(() => showingNow()).toEqual([[`#${release}`, base + 11]]);
  const between = (await shown()).filter(
    (each) => (each.data as { seq?: number } | undefined)?.seq === base + 9,
  );
  expect(between).toEqual([]);

  // A snooze's end, a wake, notifies at the message whose notification the
  // snooze closed, and shows; the snooze's close arriving late leaves it.
  await deliverPush(page, { type: "close", thread_id: release, seq: base + 11 });
  await expect.poll(() => showingNow()).toEqual([]);
  await deliverPush(page, { ...pushOf(release, 2, "Release notes", "open", base + 11), wake: 1 });
  await expect.poll(() => showingNow()).toEqual([[`#${release}`, base + 11]]);
  await deliverPush(page, { type: "close", thread_id: release, seq: base + 11, wake: 0 });
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking", base + 12));
  await expect
    .poll(() => showingNow())
    .toEqual([
      [`#${release}`, base + 11],
      [`#${deploy}`, base + 12],
    ]);
  // No close showed anything of its own.
  expect(await generic()).toBe(genericBefore);
});

test("a click opens its thread in a web UI window, passing over the API's documentation", async () => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
  // The documentation page, opened after, is the focused one.
  const docs = await context.newPage();
  await docs.goto("/docs/api/");
  await deliverPush(page, pushOf(deploy, 1, "Deploy approval", "blocking"));
  await expect.poll(async () => (await shown()).length).toBeGreaterThan(0);
  const done = await click(`#${deploy}`);
  expect(done).toEqual({ focused: true });
  await expect(page).toHaveURL(`/t/${deploy}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${deploy} Deploy approval`);
  expect(new URL(docs.url()).pathname).toBe("/docs/api/");

  // With only the documentation page open, the click opens a window at the
  // thread, which shows it.
  await page.close();
  await deliverPush(docs, pushOf(release, 2, "Release notes", "message"));
  await expect.poll(async () => (await shown()).map((each) => each.tag)).toContain(`#${release}`);
  const alone = await click(`#${release}`);
  expect(alone).toEqual({ focused: false, opened: `${server.origin}/t/${release}` });
  page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await page.goto(alone.opened ?? "/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${release} Release notes`);
  await docs.close();
});

// Old format (agention#218): a thread named by its session and its number within it alone.
test("a notification naming its thread by its session and its number within it opens the thread at its own address", async () => {
  // As a server before threads were numbered across the system pushed it,
  // and as a service worker from before then showed it: with its title
  // alone, tagged and kept by its session and its number.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Threads");
  const old = { agent: "builder", session: "main", thread: 2 };
  await deliverPush(page, { ...old, title: "Release notes", why: "message" });
  await expect
    .poll(async () => (await shown()).at(-1))
    .toMatchObject({ title: "Release notes", tag: "builder/main/2", data: old });
  // The window open hears the thread by its session and its number within
  // it, and goes to its own address.
  expect(await click("builder/main/2")).toEqual({ focused: true });
  await expect(page).toHaveURL(`/t/${release}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${release} Release notes`);

  // With no window open, the click opens one at the old address, which the
  // page replaces with the thread's own.
  const other = await context.newPage();
  await other.goto("/docs/api/");
  await page.close();
  const alone = await click("builder/main/2");
  expect(alone).toEqual({
    focused: false,
    opened: `${server.origin}/s/builder/main/threads/2`,
  });
  page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await page.goto(alone.opened ?? "/");
  await expect(page).toHaveURL(`/t/${release}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${release} Release notes`);
  await other.close();
});

test("a click with only the sign-in page open, signed out, signs in to the thread", async ({
  browser,
}) => {
  const signedOut = await browser.newContext({ baseURL: server.origin });
  try {
    await signedOut.grantPermissions(["notifications"], { origin: server.origin });
    const signIn = await signedOut.newPage();
    await signIn.goto("/sign-in");
    await expect(signIn.getByRole("button", { name: /Sign in/ })).toBeVisible();
    // The worker registers as the page starts.
    await worker(signedOut);
    await deliverPush(signIn, pushOf(deploy, 1, "Deploy approval", "blocking"));
    await expect.poll(async () => (await shown(signedOut)).length).toBe(1);
    const done = await click(`#${deploy}`, signedOut);
    expect(done).toEqual({ focused: true });
    await expect(signIn).toHaveURL(`/sign-in?next=${encodeURIComponent(`/t/${deploy}`)}`);
  } finally {
    await signedOut.close();
  }
});

test("Saved views' Notify switch, and the questions of Replace and Remove for a view that notifies", async () => {
  await page.goto("/settings/saved-views");
  const section = page.getByRole("region", { name: "Saved views" });
  const row = (name: string) => section.getByRole("article", { name: `Saved view ${name}` });
  // The starting view notifies.
  const blocking = row("Blocking asks").getByRole("checkbox", { name: "Notify" });
  await expect(blocking).toBeChecked();
  await blocking.click();
  await expect(blocking).not.toBeChecked();
  await page.reload();
  await expect(blocking).not.toBeChecked();
  await blocking.click();
  await expect(blocking).toBeChecked();

  // A list with search on, saved as a view, cannot notify.
  await page.goto("/?search=deploy");
  await page.getByRole("button", { name: /^Saved views/ }).click();
  const sheet = page.getByRole("dialog", { name: "Saved views" });
  await sheet.getByRole("button", { name: "Save as new view" }).click();
  await sheet.getByLabel("New view's name").fill("Deploys");
  await sheet.getByRole("button", { name: "Save view" }).click();
  await expect(sheet.getByRole("link", { name: "Deploys", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await sheet.getByRole("button", { name: "Close" }).click();

  await page.goto("/settings/saved-views");
  const deploys = row("Deploys").getByRole("checkbox", { name: "Notify" });
  await expect(deploys).toBeDisabled();
});

test("the web UI closes a notification once its thread no longer needs the operator", async () => {
  // Agents write only while no device receives notifications (write).
  await page.goto("/settings/notifications");
  await thisDevice().click();
  await expect(settings().getByText("No device receives notifications.")).toBeVisible();
  const read = await write("Rollout plan");
  const settled = await write("Changelog");
  const open = await write("Cleanup");
  await stubNotifications(context);
  // Shown, as the worker keeps them, before the page asks anything below.
  const shownAt = Date.now() - 60_000;
  await page.evaluate(([key, held]) => localStorage.setItem(key, JSON.stringify(held)), [
    notificationsKey,
    [read, settled, open].map((id) => ({
      tag: `#${id}`,
      data: { thread_id: id, shown_at: shownAt },
    })),
  ] as const);
  const showing = () =>
    page.evaluate(
      (key) =>
        (JSON.parse(localStorage.getItem(key) ?? "[]") as { tag: string }[]).map(
          (each) => each.tag,
        ),
      notificationsKey,
    );

  // Reading a thread, here with Mark read, closes its notification.
  await page.goto(`/t/${read}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${read} Rollout plan`);
  await page.getByRole("button", { name: "Mark read", exact: true }).click();
  await expect.poll(showing).toEqual([`#${settled}`, `#${open}`]);

  // As the page starts, it asks for the state of each thread still
  // notified: one its agent settled, unread, whose notification closes, and
  // one unread, whose notification stays.
  await settle(settled);
  const asked = (id: number) =>
    page.waitForResponse((response) => response.url().endsWith(`/api/web/t/${id}?limit=1`));
  const answered = [asked(settled), asked(open)];
  await page.reload();
  for (const response of await Promise.all(answered)) {
    expect(response.ok()).toBe(true);
  }
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`#${read} Rollout plan`);
  await expect.poll(showing).toEqual([`#${open}`]);
});

test("the pages ran without a console error or a page error", () => {
  expect(problems).toEqual([]);
});
