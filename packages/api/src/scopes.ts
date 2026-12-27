import { z } from "zod";

// What an identity may do, as scopes named <resource>:<access>, so a later
// resource adds scopes without changing these. A browser session holds every
// scope, an agent's registration holds threads:write over its own session,
// and an API key holds the scopes the operator chose for it.
export const scope = z.enum([
  "threads:read",
  "threads:write",
  "sessions:read",
  "sessions:write",
  "sessions:approve",
  "saved-views:read",
  "saved-views:write",
  "keys:read",
  "keys:write",
  "passkeys:read",
  "passkeys:write",
  "settings:read",
  "settings:write",
  "transcriptions:create",
  "notifications:read",
  "notifications:write",
  "drafts:read",
  "drafts:write",
  "snoozes:write",
  "audit:read",
]);
export type Scope = z.infer<typeof scope>;

// Every scope, in the enum's order.
export const scopes: readonly Scope[] = scope.options;

// What each scope lets its holder do, beside the scopes it includes: the one
// place each grant is written, which the API key form shows and the API
// reference lists with its API key scheme, through scopeDescription.
const scopeGrants: Record<Scope, string> = {
  "threads:read":
    "Read the thread list and its counts, what waits on the operator, any thread with its " +
    "messages and files, and wait for messages and acknowledge them, which moves only the key's " +
    "own acknowledgments.",
  "threads:write":
    "Also start threads, write in them, answer asks, upload files to attach and remove those " +
    "not yet sent, and mark threads read, unread, or archived; reading or archiving a thread, " +
    "or writing in it as far as the write reads it, closes its notifications.",
  "sessions:read":
    "Read the sessions view with its agents, groups, and tags, any session, found by name or " +
    "not, each session's log, and agents' registrations.",
  "sessions:write":
    "Also mark a session's log read, and manage groups and tags, a tag's rename reaching the " +
    "saved views that name it.",
  "sessions:approve":
    "Also approve, reject, and revoke agents' registrations, and, with sessions:write too, set " +
    "the group and tags of a session it approves: whoever holds the key can let any agent it " +
    "chooses in.",
  "saved-views:read": "Read the saved views, each with its thread list.",
  "saved-views:write":
    "Also save, rename, replace, and remove saved views, which changes what notifies when a " +
    "view notifies.",
  "keys:read": "Read the API keys.",
  "keys:write": "Also create and revoke API keys.",
  "passkeys:read": "Read the passkeys.",
  "passkeys:write": "Also rename and remove passkeys.",
  "settings:read": "Read the settings, with the space attachments take.",
  "settings:write":
    "Also save and clear the voice settings, and save how long the database keeps the audit " +
    "log, confirming a shorter one that removes events no audit sink holds.",
  "transcriptions:create": "Transcribe a recording with the voice settings in effect.",
  "notifications:read": "Read the devices that receive notifications, and which views notify.",
  "notifications:write": "Also remove a device, and turn a saved view's notifying on and off.",
  "drafts:read": "Read the operator's drafts, what they wrote in the web UI and have not sent.",
  "drafts:write": "Also save and discard the operator's drafts.",
  "snoozes:write":
    "Snooze threads until a time and end a snooze early; snoozing closes a thread's " +
    "notifications, and its end at that time may notify.",
  "audit:read":
    "Read the audit log, which records every write but drafts, read marks, acknowledgments, and " +
    "agents' test messages, every sign-in, " +
    "and every credential change with the " +
    "credential that made it and the address and user agent it came from, the history of " +
    "what only a passkey may do included: API keys' names, scopes, and expiries, passkeys' " +
    "names, which voice settings changed, notification devices' ids and labels, and which " +
    "views notify, and the audit log's retention saved; each sink's delivery; and the " +
    "retention windows in effect, the oldest event's time, and whether events no sink holds " +
    "are about to be removed.",
};

// The scopes each scope includes besides itself: a write includes its
// resource's read, and approving registrations includes reading sessions,
// where registrations are listed. sessions:write and sessions:approve include
// neither the other.
const included: Record<Scope, readonly Scope[]> = {
  "threads:read": [],
  "threads:write": ["threads:read"],
  "sessions:read": [],
  "sessions:write": ["sessions:read"],
  "sessions:approve": ["sessions:read"],
  "saved-views:read": [],
  "saved-views:write": ["saved-views:read"],
  "keys:read": [],
  "keys:write": ["keys:read"],
  "passkeys:read": [],
  "passkeys:write": ["passkeys:read"],
  "settings:read": [],
  "settings:write": ["settings:read"],
  "transcriptions:create": [],
  "notifications:read": [],
  "notifications:write": ["notifications:read"],
  "drafts:read": [],
  "drafts:write": ["drafts:read"],
  "snoozes:write": [],
  "audit:read": [],
};

// scopeDescription says what a scope grants, and the scopes it includes.
export function scopeDescription(granting: Scope): string {
  const includes = included[granting];
  return includes.length === 0
    ? scopeGrants[granting]
    : `${scopeGrants[granting]} Includes ${includes.join(", ")}.`;
}

// holdsScope says whether the scopes held grant the one required, directly or
// by inclusion.
export function holdsScope(held: readonly Scope[], required: Scope): boolean {
  return held.some((each) => each === required || included[each].includes(required));
}
