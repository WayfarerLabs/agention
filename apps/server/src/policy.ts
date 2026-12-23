import { type Scope, scopes } from "@wayfarerlabs/agention-api";
import type { Database } from "./database/database.ts";
import { type ApiError, notAllowed } from "./errors.ts";
import {
  type ActorType,
  checkCredential,
  type Identity,
  type Method,
  policyRefused,
} from "./identity.ts";

// The authorization policy: which actor types and methods may call each
// operation, and whether it needs a recent sign-in. It is the one place that
// decides it. The operations, their schemas and the API's documentation carry
// no notion of it, so changing who may call an operation changes these rules
// alone. An operation the rules do not name is refused to every caller.
//
// Every mount asks it before reading any input. The work behind each route
// whose rule needs a recent sign-in asks it again, inside its transaction
// with the time then, so a request admitted just inside the window whose
// work starts after it is refused.

// A rule: the actor types and methods that may call an operation, and whether
// a sign-in within recentSignInWindow must stand behind the call.
export interface Rule {
  readonly actors: readonly ActorType[];
  readonly methods: readonly Method[];
  readonly recentSignIn: boolean;
}

// A sign-in stays recent for ten minutes after it opened the browser session:
// changing who can act as the operator, or where their voice goes, needs one,
// so a browser left signed in cannot. Sessions are opened only by a
// user-verifying passkey ceremony, so a recent sign-in is a recent
// verification.
export const recentSignInWindow = 10 * 60 * 1000;

const rule = (actors: ActorType[], methods: Method[], recentSignIn: boolean): Rule =>
  Object.freeze({
    actors: Object.freeze(actors),
    methods: Object.freeze(methods),
    recentSignIn,
  });

// The kinds of caller today's rules name: an agent's session through its
// signed requests; the operator through a passkey or an API key; the operator
// through a passkey alone; and the same with a recent sign-in.
export const agent = rule(["session"], ["signed_request"], false);
export const operator = rule(["person"], ["passkey", "api_key"], false);
export const browser = rule(["person"], ["passkey"], false);
export const recentBrowser = rule(["person"], ["passkey"], true);

// A thread's party of either kind, the operator or a session, through any
// method. Enrollment pairs a person only with a passkey or an API key and a
// session only with a signed request, so no other pairing reaches it.
export const participant = rule(
  ["person", "session"],
  ["passkey", "api_key", "signed_request"],
  false,
);

// A client that takes delivery of messages, each until it
// acknowledges it: a program with an API key or a session. The browser marks
// read what its operator sees instead.
export const client = rule(["person", "session"], ["api_key", "signed_request"], false);

// The web mount's own routes, the browser's mechanics, each named for the
// store function it calls.
const web = {
  signOut: browser,
  beginAddingPasskey: recentBrowser,
  finishAddingPasskey: recentBrowser,
  turnOnDevice: recentBrowser,
  refreshDevice: browser,
  turnOffDevice: browser,
  findThreadId: browser, // Old format (agention#218): the old-address lookup.
} satisfies Record<string, Rule>;

// The rules, by the list an operation belongs to and its name within it:
// general, the general API's, which the web mount serves too; web, the web
// mount's own routes.
export const rules = Object.freeze({
  general: Object.freeze({
    listThreads: operator,
    countThreads: operator,
    findThreadNeighbors: operator,
    countAttention: operator,
    waitForThreads: operator,
    getThread: participant,
    sendMessage: participant,
    markRead: participant,
    markUnread: participant,
    archiveThread: participant,
    // A snooze is the operator's, set from the web UI alone, under
    // snoozes:write, a scope no key holds: a key's could set off a
    // notification at its wake time, which no key may (ADR 0020).
    snoozeThread: browser,
    unsnoozeThread: browser,
    uploadFile: participant,
    removeUpload: participant,
    listThreadFiles: participant,
    readFile: participant,
    startThread: participant,
    deliver: client,
    acknowledge: client,
    bulkRead: operator,
    bulkArchive: operator,
    actOnThreads: operator,
    actOnMatchingThreads: operator,
    updateSession: agent,
    listSessionThreads: agent,
    waitForSessionThreads: agent,
    // A session schedules test messages to itself alone: an API key or the
    // browser never does, since a test message is only ever the session's.
    scheduleTest: agent,
    listSessions: operator,
    findSessionNames: operator,
    getSession: operator,
    readSessionLog: operator,
    markSessionLogRead: operator,
    listGroupsAndTags: operator,
    createGroup: operator,
    orderGroups: operator,
    renameGroup: operator,
    recolorGroup: operator,
    removeGroup: operator,
    createTag: operator,
    renameTag: operator,
    recolorTag: operator,
    removeTag: operator,
    setSessionGroup: operator,
    setSessionTags: operator,
    setAgentTags: operator,
    listSavedViews: operator,
    createSavedView: operator,
    renameSavedView: operator,
    replaceSavedView: operator,
    removeSavedView: operator,
    listRegistrations: operator,
    approveRegistration: operator,
    rejectRegistration: operator,
    revokeRegistration: operator,
    // The operator's keys, passkeys, Settings and notifications, and
    // transcribing, kept to a passkey's sign-in, as before they were
    // operations; changing who can act as the operator, or where their voice
    // goes, needs a recent one.
    listApiKeys: browser,
    createApiKey: recentBrowser,
    revokeApiKey: recentBrowser,
    listPasskeys: browser,
    renamePasskey: browser,
    removePasskey: recentBrowser,
    readSettings: browser,
    saveVoiceSettings: recentBrowser,
    clearVoiceSettings: recentBrowser,
    transcribe: browser,
    readNotifications: browser,
    removeDevice: recentBrowser,
    notifyView: browser,
    stopNotifying: browser,
    // The operator's drafts, kept to a passkey's sign-in, so only the web UI
    // reads and writes them (ADR 0014).
    listDrafts: browser,
    readThreadDraft: browser,
    saveThreadDraft: browser,
    discardThreadDraft: browser,
    readNewThreadDraft: browser,
    saveNewThreadDraft: browser,
    discardNewThreadDraft: browser,
    // The audit log, which the operator reads in Settings and a program with
    // a key holding audit:read; never an agent. Saving its settings can
    // shorten what the server keeps, so only a recent sign-in does.
    listAuditEvents: operator,
    listAuditSinks: operator,
    readAuditSettings: operator,
    saveAuditSettings: recentBrowser,
  } satisfies Record<string, Rule>),
  web: Object.freeze(web),
});

export type Group = keyof typeof rules;
export type WebRouteName = keyof typeof web;

// A call the policy decides: an operation, by its list and its name. The web
// mount's routes are named in code by hand, so the compiler holds each to a
// rule; the lists' names come from their declarations.
export type Call = { group: "general"; name: string } | { group: "web"; name: WebRouteName };

// What the policy reads of the caller, which every identity carries.
export interface Caller {
  actorType: ActorType;
  method: Method;
  signedInAt?: number | undefined;
}

export type Decision = "allowed" | "refused" | "not_recent";

// ruleOf reads the rule naming call, if any. Only the rules' own entries
// count, never a member every object inherits, such as toString.
function ruleOf(call: { group: Group; name: string }): Rule | undefined {
  const group: Readonly<Record<string, Rule>> = rules[call.group];
  return Object.hasOwn(group, call.name) ? group[call.name] : undefined;
}

// signedInRecently says whether the caller's sign-in is within the window at
// now: one millisecond before its end is, its end is not, and a caller whose
// method has no sign-in never is.
export function signedInRecently(caller: Caller, now: number): boolean {
  return caller.signedInAt !== undefined && now - caller.signedInAt < recentSignInWindow;
}

// decideCall decides whether the caller may make the call at now: refused
// when the rules do not name it or leave out the caller's actor type or
// method, not_recent when its rule needs a recent sign-in the caller lacks.
export function decideCall(caller: Caller, call: Call, now: number): Decision {
  return decide(ruleOf(call), caller, now);
}

function decide(found: Rule | undefined, caller: Caller, now: number): Decision {
  if (
    found === undefined ||
    !found.actors.includes(caller.actorType) ||
    !found.methods.includes(caller.method)
  ) {
    return "refused";
  }
  return found.recentSignIn && !signedInRecently(caller, now) ? "not_recent" : "allowed";
}

// grantableScopes answers the scopes an API key may hold: each one some
// operation requires that the rules, given by name, let the operator call
// through a key. A scope no key can use stays off every key, so no key holds
// a scope that grants it nothing today. The store keeps the answer for the
// general API's operations and rules (Store).
export function grantableScopes(
  operations: readonly { name: string; scope: Scope }[],
  named: Readonly<Record<string, Rule>>,
): Scope[] {
  const key: Caller = { actorType: "person", method: "api_key" };
  const used = new Set(
    operations
      .filter(
        ({ name }) =>
          decide(Object.hasOwn(named, name) ? named[name] : undefined, key, 0) === "allowed",
      )
      .map((each) => each.scope),
  );
  return scopes.filter((each) => used.has(each));
}

// notRecentlySignedIn refuses a call a sign-in this old cannot make.
export function notRecentlySignedIn(): ApiError {
  return notAllowed(
    undefined,
    "this needs a sign-in within the last 10 minutes; sign in again first",
  );
}

// admitCall admits the identity's call at now or throws: a refusal says what
// can call the operation, and the refusal of an API key names the key, for
// the audit log (policyRefused); a call needing a recent sign-in says so.
export function admitCall(identity: Identity, call: Call, now: number): void {
  const decision = decideCall(identity, call, now);
  if (decision === "refused") {
    throw policyRefused(identity, ruleOf(call)?.methods ?? []);
  }
  if (decision === "not_recent") {
    throw notRecentlySignedIn();
  }
}

// authorizeCall confirms, inside the caller's transaction, that the
// identity's credential is still live and that the policy still admits the
// call at now, the time the protected work runs.
export function authorizeCall(db: Database, identity: Identity, call: Call, now: number): void {
  checkCredential(db, identity, now);
  admitCall(identity, call, now);
}
