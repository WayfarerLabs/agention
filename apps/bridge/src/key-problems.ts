import { KeyFileError } from "@wayfarerlabs/agention-client";
import { PrivateFileError, shellQuoted } from "@wayfarerlabs/agention-private-files";
import { BridgeError, operatorProblem, settingProblem } from "./errors.ts";

// withKeyFile runs an operation on a session's key file, wording its failure
// for the agent.
export function withKeyFile<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof KeyFileError || error instanceof PrivateFileError) {
      throw keyProblem(error);
    }
    throw error;
  }
}

// keyProblem words a session's key file that cannot be used for the agent:
// what to change, or, for what only the operator can, what to tell them.
function keyProblem(error: KeyFileError | PrivateFileError): BridgeError {
  if (error instanceof PrivateFileError) {
    return notPrivate(error);
  }
  const { reason, path: at, detail } = error;
  switch (reason) {
    case "names":
      return new BridgeError(
        `Use another AGENTION_URL or other session names, since ${at} would put ` +
          "the session's key outside ~/.config/agention.",
      );
    case "home":
      return settingProblem(
        `HOME, ${at}, is not an existing directory, and the bridge creates only the ` +
          "directories below it",
        "set HOME to an existing directory",
      );
    case "not_a_key":
      return new BridgeError(
        `Remove ${at}, which does not hold an Ed25519 private key in PKCS #8 PEM, and ` +
          "call register to make a new key.",
      );
    case "removed":
      return new BridgeError(
        `Call register again, since ${at} was removed twice while this bridge was creating it.`,
      );
    case "in_the_way":
      return new BridgeError(
        `Remove ${at}, which is in the way of a new key, and call register again.`,
      );
    case "unusable":
      return new BridgeError(`Check that this user can read and write ${at} (${detail}).`);
  }
}

// notPrivate says what to change about a path that breaks the private-file
// rule, so that only this user can read or replace the session's key. A
// directory above the bridge's own, such as the home directory, is the
// operator's to change.
function notPrivate({ reason, path: at, code }: PrivateFileError): BridgeError {
  const quoted = shellQuoted(at);
  switch (reason) {
    case "unsupported_platform":
      return new BridgeError(
        "This system does not report who owns a file, so the bridge cannot keep the session's " +
          "key private. Only the operator can fix that, so tell them at your terminal that the " +
          "bridge needs a system that does, such as Linux or macOS. Carry on without Agention.",
      );
    case "inaccessible":
      return new BridgeError(
        `Check that this user can search every directory down to ${at}, and read and write ` +
          `the session's key there (${code ?? "unknown error"}).`,
      );
    case "not_a_directory":
      return new BridgeError(
        `Replace ${at} with a directory, or a symlink to one, since the session's key is kept ` +
          "below it.",
      );
    case "foreign_ancestor":
      return operatorProblem(
        `Another user owns ${at}, a directory above the session's key, and could replace the key`,
        `have an administrator give ${at} to this user or to root`,
      );
    case "writable_ancestor":
      return operatorProblem(
        `Other users can write to ${at}, a directory above the session's key, and could ` +
          "replace the key",
        `run chmod go-w ${quoted}`,
      );
    case "directory_not_private":
      return new BridgeError(
        `${at} must belong to you, with mode 700, so that only you can reach the session's ` +
          `key; if it is yours, run chmod 700 ${quoted}.`,
      );
    case "not_a_file":
      return new BridgeError(
        `Replace ${at} with the session's key file, or remove it and call register to make ` +
          "a new key, since the bridge never reads a key through a symlink.",
      );
    case "file_not_private":
      return new BridgeError(
        `${at} must belong to you, with mode 600, so that only you can read the session's ` +
          `key; if it is yours, run chmod 600 ${quoted}.`,
      );
  }
}
