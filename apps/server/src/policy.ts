import type { Database } from "./database/database.ts";
import { type ApiError, notAllowed, notFound } from "./errors.ts";
import { type ActorType, checkCredential, type Identity, type Method } from "./identity.ts";

// The authorization policy: which actor types and methods may call each
// operation, and whether it needs a recent sign-in. It is the one place that
// decides it. The operations, their schemas and the API's documentation carry
// no notion of it, so changing who may call an operation changes these rules
// alone. An operation the rules do not name is refused to every caller.
//
// Every mount asks it before reading any input. The work behind each route
// whose rule needs a recent sign-in asks it again, inside its transaction
// with the time then, so a request admitted just inside the window whose
// work starts after it is refused. Removing another device's subscription
// needs a recent sign-in too, which the store checks itself, since which
// device a request names is its input.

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

// The web mount's own routes, each named for the store function it calls.
const web = {
  signOut: browser,
  listPasskeys: browser,
  beginAddingPasskey: recentBrowser,
  finishAddingPasskey: recentBrowser,
  renamePasskey: browser,
  removePasskey: recentBrowser,
  readSettings: browser,
  saveVoiceSettings: recentBrowser,
  clearVoiceSettings: recentBrowser,
  transcribe: browser,
  listApiKeys: browser,
  createApiKey: recentBrowser,
  revokeApiKey: recentBrowser,
  readNotifications: browser,
  turnOnDevice: recentBrowser,
  refreshDevice: browser,
  // Removing another device's subscription needs a recent sign-in, which
  // depends on the device the request names, so removeDevice checks it.
  removeDevice: browser,
  notifyView: browser,
  stopNotifying: browser,
  countAttention: browser,
  findThreadId: browser,
} satisfies Record<string, Rule>;

// The rules, by the list an operation belongs to and its name within it:
// agent, the agent mount's operations; operator, the operations the operator
// and web mounts share; web, the web mount's own routes. A name is unique only
// within its list, as the agent's waitForThreads and the operator's show.
export const rules = Object.freeze({
  agent: Object.freeze({
    updateSession: agent,
    createThread: agent,
    listSessionThreads: agent,
    waitForThreads: agent,
    getThread: agent,
    sendMessage: agent,
    markRead: agent,
    markUnread: agent,
    archiveThread: agent,
    uploadFile: agent,
    removeUpload: agent,
    listThreadFiles: agent,
    readFile: agent,
  } satisfies Record<string, Rule>),
  operator: Object.freeze({
    listThreads: operator,
    countThreads: operator,
    findThreadNeighbors: operator,
    waitForThreads: operator,
    getThread: operator,
    sendMessage: operator,
    markRead: operator,
    markUnread: operator,
    archiveThread: operator,
    uploadFile: operator,
    removeUpload: operator,
    listThreadFiles: operator,
    readFile: operator,
    startThread: operator,
    bulkRead: operator,
    bulkArchive: operator,
    actOnThreads: operator,
    actOnMatchingThreads: operator,
    listSessions: operator,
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
  } satisfies Record<string, Rule>),
  web: Object.freeze(web),
});

export type Group = keyof typeof rules;
export type WebRouteName = keyof typeof web;

// A call the policy decides: an operation, by its list and its name. The web
// mount's routes are named in code by hand, so the compiler holds each to a
// rule; the lists' names come from their declarations.
export type Call =
  { group: "agent" | "operator"; name: string } | { group: "web"; name: WebRouteName };

// What the policy reads of the caller, which every identity carries.
export interface Caller {
  actorType: ActorType;
  method: Method;
  signedInAt?: number | undefined;
}

export type Decision = "allowed" | "refused" | "not_recent";

// ruleOf reads the rule naming call, if any. Only the rules' own entries
// count, never a member every object inherits, such as toString.
export function ruleOf(call: { group: Group; name: string }): Rule | undefined {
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
  const found = ruleOf(call);
  if (
    found === undefined ||
    !found.actors.includes(caller.actorType) ||
    !found.methods.includes(caller.method)
  ) {
    return "refused";
  }
  return found.recentSignIn && !signedInRecently(caller, now) ? "not_recent" : "allowed";
}

// notRecentlySignedIn refuses a call a sign-in this old cannot make.
export function notRecentlySignedIn(): ApiError {
  return notAllowed(
    undefined,
    "this needs a sign-in within the last 10 minutes; sign in again first",
  );
}

// admitCall admits the call at now or throws: to a caller the policy refuses,
// the operation does not exist, as to one without its scope; a call needing a
// recent sign-in says so. Neither refusal names a key, so neither is
// recorded in the audit log.
export function admitCall(caller: Caller, call: Call, now: number): void {
  const decision = decideCall(caller, call, now);
  if (decision === "refused") {
    throw notFound();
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
