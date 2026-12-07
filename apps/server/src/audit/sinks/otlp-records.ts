// esbuild copies this import into the bundle, so a built server names the
// version it was built at.
import packageJson from "../../../package.json" with { type: "json" };
import { type AuditClass, auditClasses } from "../actions.ts";
import type { AuditRecord } from "../cursors.ts";

// The OTLP sink's request: an OTLP/HTTP JSON ExportLogsServiceRequest holding
// one log record per event, each with the OCSF event as its body, a map, and
// its class, activity and sequence promoted to attributes. Integers of 64
// bits are written as decimal strings, as OTLP's JSON encoding writes them.

// An OTLP AnyValue, as JSON.
type AnyValue =
  | Record<string, never>
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: AnyValue[] } }
  | { kvlistValue: { values: KeyValue[] } };

interface KeyValue {
  key: string;
  value: AnyValue;
}

// anyValue writes a JSON value as an AnyValue: an object as a map, an array
// as an array, and null as the empty value.
function anyValue(value: unknown): AnyValue {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(anyValue) } };
  }
  if (typeof value === "object" && value !== null) {
    return { kvlistValue: { values: attributes(Object.entries(value)) } };
  }
  return {};
}

const attributes = (entries: [string, unknown][]): KeyValue[] =>
  entries.map(([key, value]) => ({ key, value: anyValue(value) }));

// OTLP's severities: INFO for a success, WARN for a failure.
const info = { number: 9, text: "INFO" };
const warn = { number: 13, text: "WARN" };

// eventNames names each class's records as OTLP's eventName: ocsf, and the
// class's name in snake case, such as ocsf.api_activity.
const eventNames = Object.fromEntries(
  Object.entries(auditClasses).map(([uid, { name }]) => [
    uid,
    `ocsf.${name.toLowerCase().replaceAll(" ", "_")}`,
  ]),
) as Record<AuditClass, string>;

// The parts of an event a record promotes, as the builder writes them.
interface Promoted {
  class_uid: AuditClass;
  activity_id: number;
  status_id: number;
}

// logRecord writes one event as a log record. The event is the builder's
// own, read back from the log, so it holds the fields promoted.
function logRecord(record: AuditRecord) {
  const event = JSON.parse(record.json) as Promoted & Record<string, unknown>;
  const severity = event.status_id === 2 ? warn : info;
  return {
    timeUnixNano: `${BigInt(record.time) * 1_000_000n}`,
    severityNumber: severity.number,
    severityText: severity.text,
    eventName: eventNames[event.class_uid],
    body: anyValue(event),
    attributes: attributes([
      ["ocsf.class_uid", event.class_uid],
      ["ocsf.activity_id", event.activity_id],
      ["agention.audit.sequence", record.seq],
    ]),
  };
}

// exportRequest writes a batch as the JSON an OTLP/HTTP logs endpoint takes,
// under one resource, the server.
export function exportRequest(batch: readonly AuditRecord[]): string {
  return JSON.stringify({
    resourceLogs: [
      {
        resource: {
          attributes: attributes([
            ["service.name", "agention"],
            ["service.version", packageJson.version],
          ]),
        },
        scopeLogs: [{ logRecords: batch.map(logRecord) }],
      },
    ],
  });
}
