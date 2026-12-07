import type { NewThreadDraft } from "@wayfarerlabs/agention-api";

// What the new-thread sheet and the notice it leaves on closing share of a
// session's new thread's draft.

// An empty new thread's draft.
export const emptyNewThreadDraft = (): NewThreadDraft => ({
  title: "",
  text: "",
  detail: "",
  files: [],
  pull_requests: [],
  branches: [],
});
