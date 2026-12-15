import type { ThreadGetResult, ThreadSummary } from "@wayfarerlabs/agention-api";
import { changeLanded, query, request, threadPath } from "../api.ts";
import { refreshInterval } from "../data.ts";
import { notifiedThreadId, shownAtOf } from "../service-worker/push-data.ts";

// Closing this device's notifications once their threads no longer need the
// operator, while the web UI is open on it. A push cannot close a
// notification on its own, since every push must show one, so the page does
// it, from the thread's state as the server gives it. Closing is best effort:
// a browser that fails to list or close notifications leaves them showing, as
// it would without this.

// The part of a thread's state that says whether it still needs the operator.
type ThreadState = Pick<ThreadSummary, "id" | "unread" | "settled_by" | "snoozed_until">;

// needsOperator says whether a thread still needs the operator: it holds a
// message they have neither read nor archived, since unread counts no
// archived message, and it is neither Settled nor snoozed. The operator chose
// to have a Settled thread's notifications close at once, its own settling's
// included; the thread stays unread in the list for them to check. A snoozed
// thread's close as it is snoozed, which a device whose worker cannot close
// never receives. Its wake's notification is never closed for the snooze: a
// state asked for before the wake was asked before that notification showed,
// so it stays, and one asked for after carries no snooze.
const needsOperator = (thread: ThreadState): boolean =>
  thread.unread > 0 && thread.settled_by === undefined && thread.snoozed_until === undefined;

// A notification this device shows of a thread named by its number, and when
// the worker showed it. One an older worker showed, which keeps no time or
// names its thread by its session alone (agention#218), is left as it is:
// nothing says it was shown before any state the page asked for.
interface Showing {
  notification: Notification;
  thread: number;
  shownAt: number;
}

async function showing(): Promise<Showing[]> {
  if (!("serviceWorker" in navigator)) {
    return [];
  }
  const registration = await navigator.serviceWorker.getRegistration("/");
  const notifications = (await registration?.getNotifications()) ?? [];
  return notifications.flatMap((notification) => {
    const thread = notifiedThreadId(notification.data);
    const shownAt = shownAtOf(notification.data);
    return thread === undefined || shownAt === undefined ? [] : [{ notification, thread, shownAt }];
  });
}

// closeDone closes this device's notifications of the threads given that no
// longer need the operator. asked is when the page asked for their state, by
// this device's clock: a notification shown since may be of a message that
// state does not count, so it stays for the next look.
async function closeDone(threads: readonly ThreadState[], asked: number): Promise<void> {
  const done = new Set(threads.filter((thread) => !needsOperator(thread)).map(({ id }) => id));
  if (done.size === 0) {
    return;
  }
  try {
    // Listed afresh: closing one since replaced under its tag can close its replacement.
    for (const { notification, thread, shownAt } of await showing()) {
      if (done.has(thread) && shownAt < asked) {
        notification.close();
      }
    }
  } catch {
    // They stay showing, as without this.
  }
}

// stateOf asks for a thread's state, with one message, the least a thread's
// read gives. A failure leaves its notification for the next look.
async function stateOf(id: number): Promise<ThreadState | undefined> {
  try {
    return (await request<ThreadGetResult>("GET", `${threadPath(id)}${query({ limit: 1 })}`))
      .thread;
  } catch {
    return undefined;
  }
}

// sweep closes every notification this device shows whose thread no longer
// needs the operator, asking each shown thread's state once. With none
// showing, it asks nothing.
async function sweep(): Promise<void> {
  let threads: Set<number>;
  try {
    threads = new Set((await showing()).map(({ thread }) => thread));
  } catch {
    return;
  }
  if (threads.size === 0) {
    return;
  }
  const asked = Date.now();
  const states = await Promise.all(Array.from(threads, stateOf));
  await closeDone(
    states.filter((state) => state !== undefined),
    asked,
  );
}

// clearWhileOpen sweeps this device's notifications while the operator is
// signed in: at once, on the views' refresh interval while the page is
// visible, whenever it regains focus or becomes visible, and after each
// change the page makes lands, such as reading, archiving, or replying. A
// trigger while a sweep runs, however many, runs one more sweep after it, so
// a change landing mid-sweep is looked at without waiting for the interval.
// It returns what stops it.
export function clearWhileOpen(): () => void {
  let running = false;
  let again = false;
  const run = () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    void sweep().finally(() => {
      running = false;
      if (again) {
        again = false;
        run();
      }
    });
  };
  const visible = () => {
    if (document.visibilityState === "visible") {
      run();
    }
  };
  run();
  const timer = window.setInterval(visible, refreshInterval);
  window.addEventListener("focus", run);
  document.addEventListener("visibilitychange", visible);
  window.addEventListener(changeLanded, run);
  return () => {
    again = false;
    window.clearInterval(timer);
    window.removeEventListener("focus", run);
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener(changeLanded, run);
  };
}
