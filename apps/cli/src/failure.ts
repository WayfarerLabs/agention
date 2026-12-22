import { ApiFailure, ClientError } from "@wayfarerlabs/agention-client";
import packageJson from "../package.json" with { type: "json" };
import { renderMessage } from "./render.ts";

// worded says what went wrong and what to do, for whoever ran the command.
// about names what the command asked for, which the server's "not found" does
// not.
export function worded(error: unknown, about?: string): string {
  if (error instanceof ApiFailure) {
    const { code, message, field } = error.body.error;
    if (code === "not_found" && about !== undefined) {
      return `not found, or out of this key's reach: ${about} (${code}).`;
    }
    return `${message} (${field === undefined ? code : `${code}, ${field}`}).`;
  }
  if (error instanceof ClientError) {
    if (error.kind === "server_older") {
      return (
        `${error.problem}, since it is older than agention-cli ${packageJson.version}; upgrade ` +
        `the server to ${packageJson.version} or later, or run agention-cli at the server's ` +
        "release."
      );
    }
    return `${error.message}.`;
  }
  return `${(error as Error).message}.`;
}

// missed shows the messages a write refused as stale was overtaken by.
export function missed(error: unknown): string {
  const messages = error instanceof ApiFailure ? (error.body.error.missed ?? []) : [];
  return messages.length === 0
    ? ""
    : `\nYou missed:\n\n${messages.map((message) => renderMessage(undefined, message)).join("\n\n")}`;
}
