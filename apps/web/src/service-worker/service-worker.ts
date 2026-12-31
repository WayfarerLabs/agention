// The web UI's service worker, which shows each push as a notification and
// opens its thread when the operator opens one, and closes a thread's
// notifications on a close push. It is push-only: no fetch handler, no
// cache. It takes no URL from a payload: a thread's route is built from its
// number, on the worker's own origin. It loads no schema library, so it
// stays a few kilobytes, which browsers fetch whole at each start of the web
// UI: it checks what it reads by hand, in push-data.ts.
import type { OpenThreadMessage } from "@wayfarerlabs/agention-api";
import { matchRoute, threadHref } from "../routes.ts";
import { inOrder, onClose, onNotification, type WorkerParts } from "./closes.ts";
import {
  canCloseQuestion,
  closingOf,
  isCanClose,
  notifiedThreadId,
  payloadOf,
  reasonWords,
  threadTag,
} from "./push-data.ts";
import { indexedDbRecord } from "./push-record.ts";

declare const self: ServiceWorkerGlobalScope;

// What the steps of closes.ts reach of this worker.
const parts: WorkerParts = {
  record: indexedDbRecord(),
  showing: (tag) => self.registration.getNotifications({ tag }),
  show: (title, options) => self.registration.showNotification(title, options),
  now: () => Date.now(),
};

// Each push is handled once the ones before it are (closes.ts).
const handled = inOrder();

self.addEventListener("push", (event) => {
  const { data } = event;
  event.waitUntil(handled(() => handle(data)));
});

async function handle(data: PushMessageData | null): Promise<void> {
  const closing = closingOf(data);
  if (closing !== undefined) {
    return onClose(parts, closing);
  }
  const payload = payloadOf(data);
  if (payload === undefined) {
    // A push must always show something, or browsers revoke the permission.
    return self.registration.showNotification("Agention", { body: "Something needs you" });
  }
  const { threadId, pair, title, why } = payload;
  // The tag is the thread, so a later notification of it replaces this one
  // where the browser honors tags; it alerts again, since a thread notifies
  // again only once it was read. It keeps the pair that notified, which a
  // close compares, and when it was shown, so the page closes it only by what
  // the thread's state said after then (push/clearing.ts).
  const options: ReplacingOptions = {
    body: reasonWords[why],
    tag: threadTag(threadId),
    renotify: true,
    data: { thread_id: threadId, ...pair, shown_at: Date.now() },
    icon: "/icons/192.png",
  };
  // The title leads with the thread's number, as in "#123 Release checklist".
  return onNotification(parts, payload, `#${threadId} ${title}`, options);
}

// The page asks whether this worker closes notifications as it turns the
// device on and refreshes it (push/subscription.ts), and states the answer.
self.addEventListener("message", (event) => {
  if (isCanClose(event.data)) {
    event.ports[0]?.postMessage(canCloseQuestion);
  }
});

// The Notifications API's renotify, which TypeScript's library leaves out:
// a notification replacing one of the same tag alerts again.
interface ReplacingOptions extends NotificationOptions {
  renotify: boolean;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});

// showsWebUi says whether a window is the web UI, whose page listens for the
// thread to open, rather than another page of this origin, such as the API's
// documentation, which runs no script.
const showsWebUi = (client: WindowClient) =>
  matchRoute(new URL(client.url).pathname).name !== "not-found";

// open opens a notification's thread: in a web UI window, the focused one
// first, by telling it which, or else in a new window at the thread's route.
async function open(data: unknown): Promise<void> {
  const threadId = notifiedThreadId(data);
  const path = threadId === undefined ? "/" : threadHref(threadId);
  const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
    .filter((client): client is WindowClient => "focus" in client)
    .filter(showsWebUi);
  const client = windows.find((each) => each.focused) ?? windows[0];
  if (client === undefined) {
    await self.clients.openWindow(new URL(path, self.location.origin).href);
    return;
  }
  await client.focus();
  if (threadId !== undefined) {
    const message: OpenThreadMessage = { type: "open-thread", thread_id: threadId };
    client.postMessage(message);
  }
}
