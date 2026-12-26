import "./zod-jitless.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { listenForOpenThread } from "./push/open-thread.ts";
import { registerServiceWorker } from "./push/subscription.ts";
import { settleEntry } from "./router.tsx";
import "./styles.css";
import { seedFinishing } from "./views/thread/finishing.ts";

const container = document.getElementById("root");
if (!container) {
  throw new Error("index.html has no #root element");
}

// The service worker, for notifications, and the page's side of opening a
// notification's thread, which every route of the UI hears.
registerServiceWorker();
listenForOpenThread();

// Where finishing a thread goes, carried over from an earlier release's
// choices before anything the page does keeps a key of its own.
seedFinishing();

// The address the page opened at says how its list is arranged before
// anything reads it.
settleEntry();

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
