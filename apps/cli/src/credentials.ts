import { apiKeySecret } from "@wayfarerlabs/agention-api";
import {
  checkedHome,
  type Credential,
  KeyFile,
  KeyFileError,
  sessionCredential,
  type SessionKey,
} from "@wayfarerlabs/agention-client";
import {
  openPrivateFile,
  PrivateFileError,
  shellQuoted,
} from "@wayfarerlabs/agention-private-files";
import { closeSync, fstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

// A run acts with one of two kinds of credential, an API key or a session's
// key, which its command line picks. Neither function here looks for the other
// kind, so a run never acts as anyone but whom it was told to.

// apiKeyCredential reads the API key a run acts with, from the environment or
// from the private file it names. An empty variable counts as unset.
export function apiKeyCredential(environment: NodeJS.ProcessEnv): Credential {
  const { AGENTION_API_KEY: given, AGENTION_API_KEY_FILE: file } = environment;
  if (given && file) {
    throw new Error("AGENTION_API_KEY and AGENTION_API_KEY_FILE are both set; unset one of them");
  }
  if (!given && !file) {
    throw new Error(
      "no API key is set; create one in Agention's Settings, and set AGENTION_API_KEY_FILE to a " +
        "private file holding it, or AGENTION_API_KEY to the key itself",
    );
  }
  const secret = apiKeySecret.safeParse(given || readKeyFile(file as string));
  if (!secret.success) {
    throw new Error(
      `${given ? "AGENTION_API_KEY" : file} does not hold an Agention API key alone, which ` +
        "starts with agention_",
    );
  }
  const authorization = `Bearer ${secret.data}`;
  return () => authorization;
}

// sessionKeyCredential reads the key the bridge keeps for a session, by the
// names the session proposed when it registered. It never creates or replaces
// one, which is register's to do.
export function sessionKeyCredential(
  environment: NodeJS.ProcessEnv,
  origin: string,
  as: string,
): Credential {
  const [agent = "", session = ""] = as.split("/");
  const file = new KeyFile(checkedHome(environment.HOME ?? homedir()), origin, {
    agent,
    session,
  });
  let key: SessionKey | undefined;
  try {
    key = file.read();
  } catch (error) {
    if (error instanceof PrivateFileError || error instanceof KeyFileError) {
      throw new Error(`the key of ${as} cannot be used: ${unusableKey(error)}`);
    }
    throw error;
  }
  if (key === undefined) {
    throw new Error(
      `${as} has no key at ${file.path}. If Agention's register tool says the session is approved, ` +
        "this shell's HOME or AGENTION_URL is not the bridge's: set it to the bridge's, or wait " +
        `with the message_wait tool instead. Otherwise call register with agent "${agent}" and ` +
        `session "${session}" first`,
    );
  }
  return sessionCredential(key, Date.now);
}

function unusableKey(error: KeyFileError | PrivateFileError): string {
  if (error instanceof PrivateFileError) {
    return refusal(error);
  }
  const { reason, path: at, detail } = error;
  return reason === "not_a_key"
    ? `${at} does not hold one; remove it, and call Agention's register tool to make a new one`
    : `${at} cannot be read (${detail || reason})`;
}

// The largest file read for a key, in bytes: a key and white space around it.
const largestKeyFile = 4096;

function readKeyFile(file: string): string {
  let fd: number | undefined;
  try {
    fd = openPrivateFile(file);
    if (fd === undefined) {
      throw new Error(
        `AGENTION_API_KEY_FILE names ${file}, which does not exist; create it with the key in it`,
      );
    }
    if (fstatSync(fd).size > largestKeyFile) {
      throw new Error(`AGENTION_API_KEY_FILE names ${file}, which is too large to be a key alone`);
    }
    return readFileSync(fd, "utf8").trim();
  } catch (error) {
    if (error instanceof PrivateFileError) {
      const instead =
        error.reason === "unsupported_platform"
          ? "; set AGENTION_API_KEY instead"
          : error.reason === "foreign_ancestor"
            ? "; keep the key elsewhere, or set AGENTION_API_KEY instead"
            : "";
      throw new Error(`AGENTION_API_KEY_FILE names ${file}, but ${refusal(error)}${instead}`);
    }
    throw error;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
}

// refusal says what to change about a path that breaks the private-file rule.
function refusal({ reason, path: at, code }: PrivateFileError): string {
  const quoted = shellQuoted(at);
  switch (reason) {
    case "unsupported_platform":
      return "this system does not report who owns a file";
    case "inaccessible":
      return `${at} cannot be read (${code ?? "unknown error"})`;
    case "not_a_directory":
      return `${at} is not a directory`;
    case "foreign_ancestor":
      return `another user owns ${at} and could replace the key`;
    case "writable_ancestor":
      return `other users can write to ${at} and could replace the key; run chmod go-w ${quoted}`;
    case "directory_not_private":
      return `${at} must be a directory of yours that no one else can open; run chmod 700 ${quoted}`;
    case "not_a_file":
      return `${at} is not a regular file, and a key is never read through a symlink`;
    case "file_not_private":
      return `${at} must be a file of yours that no one else can read; run chmod 600 ${quoted}`;
  }
}
