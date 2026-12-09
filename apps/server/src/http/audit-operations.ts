import { auditEventList, auditEventsQuery, auditSinkList } from "@wayfarerlabs/agention-api";
import { listAuditEvents, listAuditSinks } from "../audit/read.ts";
import { operation } from "./operations.ts";

// Reading the audit log, as general operations under audit:read: its events,
// and each sink's delivery. Neither writes anything, so reading the log is
// never recorded in it.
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
    olderAnswer: {
      added: 12,
      answer: (list) => ({
        sinks: list.sinks.map(({ error_class: _, error_status: __, ...sink }) => sink),
      }),
    },
  }),
];
