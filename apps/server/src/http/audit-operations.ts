import {
  auditEventList,
  auditEventsQuery,
  auditSettings,
  auditSettingsInput,
  auditSinkList,
} from "@wayfarerlabs/agention-api";
import { listAuditEvents, listAuditSinks } from "../audit/read.ts";
import { readAuditSettings, saveAuditSettings } from "../audit/settings.ts";
import { operation } from "./operations.ts";

// The audit log, as general operations: reading its events, each sink's
// delivery, and its settings under audit:read, none of which writes anything,
// so reading the log is never recorded in it; and saving its settings under
// settings:write.
export const auditOperations = [
  operation({
    name: "listAuditEvents",
    method: "GET",
    path: "/audit/events",
    summary:
      "Read a page of the audit log, newest first, filtered by credential, action or outcome",
    description:
      "Each event is an OCSF 1.9.0 object, the same one the audit sinks deliver, beside the " +
      "fields the log is filtered by. The next page is asked for with before set to the last " +
      "event's sequence; a page shorter than its limit is the last.",
    scope: "audit:read",
    query: auditEventsQuery,
    response: auditEventList,
    handler: ({ store, identity, query }) => listAuditEvents(store, identity, query),
  }),
  operation({
    name: "listAuditSinks",
    method: "GET",
    path: "/audit/sinks",
    summary: "Read each audit sink's delivery: how far behind it is, and whether it is failing",
    description:
      "Lists each sink this server delivers to, and each sink no longer configured whose cursor " +
      "the database keeps, which holds back retention until agention audit forget-sink removes " +
      "it. A sink is named by its kind, never where it delivers. The otlp sink, added in version " +
      "12, is left out of answers to versions 10 and 11.",
    scope: "audit:read",
    response: auditSinkList,
    handler: ({ store, services, identity }) =>
      listAuditSinks(store, identity, services.auditSinks),
    // Version 12 added each failure's class and status; the store leaves out
    // the OTLP sink, which it added too.
    olderAnswer: [
      {
        added: 12,
        answer: (list) => ({
          sinks: list.sinks.map(({ error_class: _, error_status: __, ...sink }) => sink),
        }),
      },
    ],
  }),
  operation({
    name: "readAuditSettings",
    method: "GET",
    path: "/audit/settings",
    summary:
      "Read the audit log's retention windows, where each comes from, the oldest event's time, " +
      "and whether events no sink holds are about to be removed",
    description:
      "Each window in effect is agention serve's option when it was given, else the value saved " +
      "in Settings, else the default. The warning stands while no sink holds a copy of the log " +
      "and the oldest event falls due for removal within 5 days, or already has; with no sink, " +
      "the server removes nothing until it has stood for 5 days.",
    scope: "audit:read",
    response: auditSettings,
    handler: ({ store, services, identity }) =>
      readAuditSettings(store, identity, services.auditWindows),
  }),
  operation({
    name: "saveAuditSettings",
    method: "POST",
    path: "/audit/settings",
    summary:
      "Save how long the database keeps the audit log, and answer the settings as they then stand",
    description:
      "Lengthening the window is always saved, and so is shortening it while a configured sink " +
      "has its place in the log. Any other shortening removes events no sink holds, so it is " +
      "refused unless confirm_removal confirms it, the refusal's would_remove counting what it " +
      "would remove. The window is refused while agention serve's --audit-retention-days sets " +
      "it. A shorter window removes what falls past it at the server's next sweep, within 10 " +
      "minutes, but with no sink's place kept at all, only once the warning has stood for 5 " +
      "days under it. The files' keep is not saved: only --audit-keep-days sets it.",
    scope: "settings:write",
    body: auditSettingsInput,
    response: auditSettings,
    handler: ({ store, services, identity, body }) =>
      saveAuditSettings(
        store,
        identity,
        { given: services.auditWindows, configured: services.auditSinks },
        body,
      ),
  }),
];
