import type { ClientError } from "@wayfarerlabs/agention-client";
import packageJson from "../package.json" with { type: "json" };

// A tool fails in one of two ways. ApiFailure is an answer in the API's error
// shape, the server's or the bridge's own in the server's terms, such as
// invalid_input for arguments outside the shared schemas. BridgeError is a
// problem with the bridge itself, such as its configuration or reaching the
// server, which the API has no code for, and is answered as plain text; a
// ClientError, the shared client's, is worded as one (bridgeErrorOf).
export class BridgeError extends Error {
  override name = "BridgeError";
}

// A BridgeError's message is worded for the agent. What only the operator can
// fix, the agent tells them at its terminal, since Agention is what is not
// working.

// The operator guide's section on the bridge's settings, at this bridge's
// release.
const settingsGuide =
  "https://github.com/WayfarerLabs/agention/blob/" +
  `v${packageJson.version}/docs/operator-guide.md#agents`;

// settingProblem is a problem with a setting the agent host gave the bridge
// as the session started, which changes only once the session restarts.
// problem is a sentence without its period, and fix what the operator changes.
export function settingProblem(problem: string, fix: string): BridgeError {
  return new BridgeError(
    `${problem}. Only the operator can fix that, so tell them at your terminal to ${fix}, and ` +
      `then restart the session, resuming it to keep this conversation; ${settingsGuide} says ` +
      "how. Carry on meanwhile, and try again once they have restarted it.",
  );
}

// operatorProblem is a problem the operator fixes while the session runs, on
// the server, the way to it or this machine. problem is a sentence without
// its period, and fix says what the operator does.
export function operatorProblem(problem: string, fix: string, options?: ErrorOptions): BridgeError {
  return new BridgeError(
    `${problem}. Only the operator can fix that, so tell them at your terminal to ${fix}. ` +
      "Carry on meanwhile, and try again at natural points.",
    options,
  );
}

// bridgeErrorOf words a failure of the shared client's for the agent.
export function bridgeErrorOf(error: ClientError): BridgeError {
  const { kind, problem, fix, setting } = error;
  switch (kind) {
    case "setting":
      return settingProblem(problem, fix);
    case "server":
      // A changed setting takes effect once the session restarts.
      return operatorProblem(
        problem,
        setting === undefined ? fix : `${fix}, restarting the session after changing ${setting}`,
      );
    case "server_older":
      return operatorProblem(
        `${problem}, since it is older than this bridge, ${packageJson.version}`,
        `upgrade the server to ${packageJson.version} or later, or pin the Agention plugin to ` +
          "the server's release and restart this session, resuming it to keep this conversation",
      );
    case "retry":
      return new BridgeError(
        `${problem}; ${fix}, and tell the operator at your terminal if it keeps happening.`,
      );
    case "cancelled":
      return new BridgeError(
        "The tool call was cancelled; call the tool again if you still need it.",
      );
  }
}
