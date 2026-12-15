import {
  type AuditSinkKind,
  auditGroupSetup,
  auditSinkSetup,
  otlpHeadersVariable,
} from "@wayfarerlabs/agention-api";
import { ExternalLink } from "../../markdown/Markdown.tsx";

// How to set up a kind of audit sink not set up: what it suits, and, opened,
// exactly what to add to agention serve, auditSinkSetup's text, which the
// server parses. Nothing here sets a sink up: sinks stay agention serve's
// options.

// guideAt is the operator guide at a section, given as #section.
export const guideAt = (section: string) =>
  new URL(`https://github.com/WayfarerLabs/agention/blob/main/docs/operator-guide.md${section}`);

const suits: Record<AuditSinkKind, string> = {
  stdout:
    "Suits a platform's log pipeline, such as Fly.io's, Render's, or Cloud Run's, the systemd " +
    "journal, or docker logs.",
  file:
    "Suits a collector on the same machine that tails files, such as Vector, Grafana Alloy, " +
    "Wazuh, or Splunk's Universal Forwarder.",
  otlp:
    "Suits an OpenTelemetry Collector, or a vendor or store that takes OTLP logs, such as " +
    "Datadog, Grafana Cloud, Elastic Cloud, or Loki.",
};

export function SinkSetup({ kind }: { kind: AuditSinkKind }) {
  return (
    <>
      <p className="where">Not set up. {suits[kind]}</p>
      <details className="sink-setup">
        <summary>How to set it up</summary>
        <p>Add this to the options you give agention serve, then restart it:</p>
        <pre className="command">
          <code>{auditSinkSetup[kind]}</code>
        </pre>
        {kind === "file" && (
          <p>
            Add <code>{auditGroupSetup}</code> for a collector that runs as its own user, as{" "}
            <ExternalLink
              url={guideAt("#a-collector-that-runs-as-its-own-user")}
              text="the operator guide"
            >
              the operator guide
            </ExternalLink>{" "}
            describes.
          </p>
        )}
        {kind === "otlp" && (
          <p>
            Only if the destination needs headers, such as a vendor&apos;s key, set{" "}
            <code>{otlpHeadersVariable}</code> in the server&apos;s environment, never as an option,
            as{" "}
            <ExternalLink url={guideAt("#sending-over-otlp")} text="the operator guide">
              the operator guide
            </ExternalLink>{" "}
            describes.
          </p>
        )}
      </details>
    </>
  );
}
