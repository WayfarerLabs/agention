import {
  apiKeyCreated,
  apiKeyCreateInput,
  apiKeyList,
  apiKeyParams,
  apiKeyRevoked,
  done,
  notificationsState,
  notifyViewInput,
  passkeyList,
  passkeyNameInput,
  passkeyParams,
  passkeyRemoved,
  pushDeviceParams,
  savedViewParams,
  settingsResult,
  transcriptionResult,
  voiceSettingsInput,
} from "@wayfarerlabs/agention-api";
import { createApiKey, listApiKeys, revokeApiKey } from "../auth/api-keys.ts";
import { listPasskeys, removePasskey, renamePasskey } from "../auth/operator-passkeys.ts";
import { clearVoiceSettings, readSettings, saveVoiceSettings } from "../store/index.ts";
import {
  notifyView,
  readNotifications,
  removeDevice,
  stopNotifying,
} from "../store/notifications.ts";
import { operation } from "./operations.ts";
import { recordingBytes, transcribe } from "./transcription-route.ts";

// What the web UI's Settings manage, as general operations: the API keys,
// the passkeys, the settings, transcribing, which Voice sets up, and
// notifications. The authorization policy keeps each to a passkey's sign-in,
// and a recent one for a change to who can act as the operator or where their
// voice goes, so in practice the web UI alone calls them. Adding a passkey
// and turning this browser's own device on, refreshing it or turning it off
// stay the web mount's mechanics, since they hold the browser's own state.
export const settingsOperations = [
  // keys:read and keys:write. A key holds only the store's grantable scopes,
  // which the key list answers beside the keys.
  operation({
    name: "listApiKeys",
    method: "GET",
    path: "/keys",
    summary: "List the operator's API keys, newest first, and the scopes a new key may hold",
    scope: "keys:read",
    response: apiKeyList,
    handler: ({ store, identity }) => ({
      ...listApiKeys(store, identity),
      grantable_scopes: [...store.grantableScopes],
    }),
  }),
  operation({
    name: "createApiKey",
    method: "POST",
    path: "/keys",
    summary:
      "Create an API key, which acts as the operator within its scopes, and answer its secret " +
      "this once",
    scope: "keys:write",
    body: apiKeyCreateInput,
    response: apiKeyCreated,
    handler: ({ store, identity, body }) => createApiKey(store, identity, body),
  }),
  operation({
    name: "revokeApiKey",
    method: "POST",
    path: "/keys/:id/revoke",
    summary: "Revoke one of the operator's live API keys, which stops working at once",
    scope: "keys:write",
    params: apiKeyParams,
    response: apiKeyRevoked,
    handler: ({ store, identity, params }) => revokeApiKey(store, identity, params.id),
  }),

  // passkeys:read and passkeys:write
  operation({
    name: "listPasskeys",
    method: "GET",
    path: "/passkeys",
    summary: "List the operator's passkeys, oldest first",
    scope: "passkeys:read",
    response: passkeyList,
    handler: ({ store, identity }) => listPasskeys(store, identity),
  }),
  operation({
    name: "renamePasskey",
    method: "POST",
    path: "/passkeys/:id/name",
    summary: "Name one of the operator's passkeys anew",
    scope: "passkeys:write",
    params: passkeyParams,
    body: passkeyNameInput,
    response: done,
    handler: ({ store, identity, params, body }) => {
      renamePasskey(store, identity, params.id, body.name);
      return {};
    },
  }),
  operation({
    name: "removePasskey",
    method: "POST",
    path: "/passkeys/:id/remove",
    summary:
      "Remove one of the operator's passkeys, never the last, ending every browser session it " +
      "signed in",
    scope: "passkeys:write",
    params: passkeyParams,
    response: passkeyRemoved,
    handler: ({ store, identity, params }) => removePasskey(store, identity, params.id),
  }),

  // settings:read and settings:write
  operation({
    name: "readSettings",
    method: "GET",
    path: "/settings",
    summary: "Read the voice settings, with no more of a key than its ending, and the storage used",
    scope: "settings:read",
    response: settingsResult,
    handler: ({ store, services, identity }) =>
      readSettings(store, identity, services.voiceEnvironment),
  }),
  operation({
    name: "saveVoiceSettings",
    method: "POST",
    path: "/settings/voice",
    summary:
      "Save the voice settings: the transcription provider's base URL, model, prompt and key",
    scope: "settings:write",
    body: voiceSettingsInput,
    response: settingsResult,
    handler: ({ store, services, identity, body }) =>
      saveVoiceSettings(store, identity, services.voiceEnvironment, body),
  }),
  operation({
    name: "clearVoiceSettings",
    method: "POST",
    path: "/settings/voice/clear",
    summary: "Clear the saved voice settings and any saved key",
    scope: "settings:write",
    response: settingsResult,
    handler: ({ store, services, identity }) =>
      clearVoiceSettings(store, identity, services.voiceEnvironment),
  }),

  // transcriptions:create. Transcribing spends no rate budget: the budgets
  // guard against failed authentication and agents' submissions, and a
  // signed-in operator dictating is neither.
  operation({
    name: "transcribe",
    method: "POST",
    path: "/transcriptions",
    summary: "Transcribe a recording through the provider in effect, keeping none of it",
    scope: "transcriptions:create",
    body: recordingBytes,
    response: transcriptionResult,
    handler: transcribe,
  }),

  // notifications:read and notifications:write
  operation({
    name: "readNotifications",
    method: "GET",
    path: "/notifications",
    summary: "Read the devices that receive notifications and which saved views notify",
    scope: "notifications:read",
    response: notificationsState,
    handler: ({ store, services, identity }) =>
      readNotifications(store, identity, services.pushPublicKey),
  }),
  operation({
    name: "removeDevice",
    method: "POST",
    path: "/notifications/devices/:id/remove",
    summary: "Remove a device that receives notifications",
    scope: "notifications:write",
    params: pushDeviceParams,
    response: done,
    handler: ({ store, identity, params }) => {
      removeDevice(store, identity, params.id);
      return {};
    },
  }),
  operation({
    name: "notifyView",
    method: "POST",
    path: "/notifications/views",
    summary: "Turn a saved view's notifying on",
    scope: "notifications:write",
    body: notifyViewInput,
    response: done,
    handler: ({ store, identity, body }) => {
      notifyView(store, identity, body.view);
      return {};
    },
  }),
  operation({
    name: "stopNotifying",
    method: "POST",
    path: "/notifications/views/:id/remove",
    summary: "Turn a saved view's notifying off",
    scope: "notifications:write",
    params: savedViewParams,
    response: done,
    handler: ({ store, identity, params }) => {
      stopNotifying(store, identity, params.id);
      return {};
    },
  }),
];
