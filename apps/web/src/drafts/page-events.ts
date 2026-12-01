import { refreshInterval } from "../data.ts";

// The browser events that a draft's page reacts to while it is open.
export interface PageEvents {
  // Read the server's draft again. This runs on focus, when the page becomes
  // visible, and every refreshInterval.
  poll(): void;
  // The page was hidden and may never be shown again.
  hide(): void;
  // The page is going away.
  leave(): void;
  // The browser is back online.
  online(): void;
  // The page came back from the back-forward cache.
  restored(): void;
}

// followPage calls each handler when its event happens, and returns a
// function that stops following them.
export function followPage(events: PageEvents): () => void {
  const poll = () => events.poll();
  const visibility = () => {
    if (document.visibilityState === "hidden") {
      events.hide();
    } else {
      events.poll();
    }
  };
  const pagehide = () => events.leave();
  const online = () => events.online();
  const pageshow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      events.restored();
    }
  };
  const timer = window.setInterval(poll, refreshInterval);
  window.addEventListener("focus", poll);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", pagehide);
  window.addEventListener("online", online);
  window.addEventListener("pageshow", pageshow);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", poll);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", pagehide);
    window.removeEventListener("online", online);
    window.removeEventListener("pageshow", pageshow);
  };
}
