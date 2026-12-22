import { type PublicKey, publicKey } from "@wayfarerlabs/agention-api";
import {
  createPrivateFile,
  ensurePrivateDirectory,
  openPrivateFile,
  PrivateFileError,
} from "@wayfarerlabs/agention-private-files";
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
} from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { ClientError, detailOf } from "./errors.ts";

const keyName = "key.pem";

// The largest file read for a key, in bytes, well past any Ed25519 key's PEM.
const largestKeyFile = 4096;

// An agent and session by name.
export interface SessionNames {
  agent: string;
  session: string;
}

// Why a session's key file cannot be used, each about the path the failure
// carries:
export type KeyFileReason =
  // The names, joined as a path, would put the key outside its directory.
  | "names"
  // The home directory, which must exist, is not a directory.
  | "home"
  // The key file does not hold an Ed25519 private key.
  | "not_a_key"
  // The key file was removed each time another program's was to be read.
  | "removed"
  // A file is in the way of the one a new key is written to.
  | "in_the_way"
  // The system refused to read or write the key file, for detail.
  | "unusable";

// KeyFileError says why a session's key file cannot be used, and leaves what
// to do about it to the program, as ClientError leaves its sentence.
export class KeyFileError extends Error {
  override name = "KeyFileError";
  readonly reason: KeyFileReason;
  readonly path: string;
  readonly detail: string;

  constructor(reason: KeyFileReason, at: string, detail = "") {
    super(`${at}: ${reason}${detail === "" ? "" : ` (${detail})`}`);
    this.reason = reason;
    this.path = at;
    this.detail = detail;
  }
}

// A session's key: the Ed25519 private key a program signs with, and the raw
// public key that names it everywhere.
export interface SessionKey {
  privateKey: KeyObject;
  publicKey: PublicKey;
}

// keyDirectory is the directory below the home directory that holds every
// session's key.
export function keyDirectory(home: string): string {
  return path.join(home, ".config", "agention");
}

// checkedHome refuses a home directory that no key can be kept under: one that
// is not absolute, which would depend on where the program runs, or that no
// file system would take, since the key file's path appears in messages.
export function checkedHome(home: string): string {
  if (!path.isAbsolute(home) || Buffer.byteLength(home) > 4096) {
    throw new ClientError(
      "setting",
      "HOME is not an absolute directory of at most 4,096 bytes, under which the bridge keeps " +
        "the session's key",
      "set HOME to an absolute directory of at most 4,096 bytes",
    );
  }
  return home;
}

// KeyFile is a session's key file, which the bridge makes and the command line
// client only reads: an Ed25519 private key in PKCS #8 PEM at
// ~/.config/agention/<server>/<agent>/<session>/key.pem, where the server is
// the origin's host, with its port when not 443, and the names are the ones
// the session proposed. The path is fixed, so every program that acts for the
// session finds the same key.
//
// The key file obeys the private-file rule, which every read and write applies
// again, throwing its PrivateFileError as it is; every other failure is a
// KeyFileError. The home directory must exist; only the directories below it are
// created. A new key is written to a temporary file in the session directory's
// real path and then linked or renamed into place there, so the key file is
// never seen half written. Every operation is synchronous, so no other call in
// this process runs in the middle of one.
export class KeyFile {
  readonly #home: string;
  readonly path: string;

  constructor(home: string, origin: string, names: SessionNames) {
    const parts = [new URL(origin).host, names.agent, names.session];
    // The host and the names have passed checks that admit no separator, but
    // the key must never land outside the keys' own directory.
    if (parts.some((part) => part === "." || part === ".." || part !== path.basename(part))) {
      throw new KeyFileError("names", parts.join("/"));
    }
    this.#home = home;
    this.path = path.join(keyDirectory(home), ...parts, keyName);
  }

  // read returns the key on disk, or undefined when there is none.
  read(): SessionKey | undefined {
    if (!this.#homeIsDirectory()) {
      return undefined;
    }
    let fd: number | undefined;
    try {
      fd = openPrivateFile(this.path);
    } catch (error) {
      throw this.#refusal(error);
    }
    if (fd === undefined) {
      return undefined;
    }
    let pem: string | undefined;
    try {
      if (fstatSync(fd).size <= largestKeyFile) {
        pem = readFileSync(fd, "utf8");
      }
    } catch (error) {
      throw this.#unusable(error);
    } finally {
      closeSync(fd);
    }
    const privateKey = pem === undefined ? undefined : parsePrivateKey(pem);
    if (privateKey === undefined) {
      throw new KeyFileError("not_a_key", this.path);
    }
    return { privateKey, publicKey: publicKeyOf(privateKey) };
  }

  // create makes the session's first key. Linking the new file into place
  // fails if a key already exists, so when two bridges start together the
  // first key linked wins and both use it; create returns the key in place.
  create(retried = false): SessionKey {
    const directory = this.#directory();
    const key = newSessionKey();
    const temporary = this.#writeTemporary(directory, key);
    try {
      linkSync(temporary, path.join(directory, keyName));
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw this.#unusable(error);
      }
    } finally {
      rmSync(temporary, { force: true });
    }
    const existing = this.read();
    if (existing !== undefined) {
      return existing;
    }
    // A key was in place, but is gone: another bridge removed it in between.
    // Trying once more covers that.
    if (retried) {
      throw new KeyFileError("removed", this.path);
    }
    return this.create(true);
  }

  // replace puts a new key in place of one the server refused, but only while
  // the file still holds that key: if another bridge sharing the session has
  // replaced it already, its key stays, and replace returns the key in place.
  // The new key is written first, so nothing but the rename follows the
  // check. Another process could still replace the file in that instant; the
  // caller reads the file again after submitting the key and reports the key
  // it finds there, so a registration left behind is never relayed. Only two
  // replacements interleaving within one round trip can relay a code whose
  // key was overwritten.
  replace(refused: PublicKey): SessionKey {
    const directory = this.#directory();
    const key = newSessionKey();
    const temporary = this.#writeTemporary(directory, key);
    try {
      const current = this.read();
      if (current === undefined) {
        return this.create();
      }
      if (current.publicKey !== refused) {
        return current;
      }
      try {
        renameSync(temporary, path.join(directory, keyName));
      } catch (error) {
        throw this.#unusable(error);
      }
      return key;
    } finally {
      // Once renamed, the temporary file is gone; otherwise it goes unused.
      rmSync(temporary, { force: true });
    }
  }

  // directory makes the session's directory below the home directory, which
  // must exist, and returns its real path, where the key file is written.
  #directory(): string {
    if (!this.#homeIsDirectory()) {
      throw new KeyFileError("home", this.#home);
    }
    try {
      return ensurePrivateDirectory(path.dirname(this.path));
    } catch (error) {
      throw this.#refusal(error);
    }
  }

  #homeIsDirectory(): boolean {
    try {
      return statSync(this.#home).isDirectory();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return false;
      }
      throw this.#unusable(error);
    }
  }

  // writeTemporary writes a key to a new file in the session's directory,
  // given by its real path, and returns its path. A write that fails leaves
  // no file behind.
  #writeTemporary(directory: string, key: SessionKey): string {
    const temporary = path.join(directory, `${keyName}.${randomBytes(8).toString("hex")}.new`);
    const pem = key.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    let fd: number | undefined;
    try {
      fd = createPrivateFile(temporary);
    } catch (error) {
      throw this.#refusal(error);
    }
    if (fd === undefined) {
      throw new KeyFileError("in_the_way", temporary);
    }
    try {
      writeSync(fd, pem);
      fsyncSync(fd);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw this.#unusable(error);
    } finally {
      closeSync(fd);
    }
    return temporary;
  }

  // refusal tells a path that breaks the private-file rule from any other
  // failure.
  #refusal(error: unknown): PrivateFileError | KeyFileError {
    return error instanceof PrivateFileError ? error : this.#unusable(error);
  }

  #unusable(error: unknown): KeyFileError {
    return new KeyFileError("unusable", this.path, detailOf(error));
  }
}

function parsePrivateKey(pem: string): KeyObject | undefined {
  try {
    const key = createPrivateKey(pem);
    return key.asymmetricKeyType === "ed25519" ? key : undefined;
  } catch {
    return undefined;
  }
}

function newSessionKey(): SessionKey {
  const { privateKey } = generateKeyPairSync("ed25519");
  return { privateKey, publicKey: publicKeyOf(privateKey) };
}

function publicKeyOf(privateKey: KeyObject): PublicKey {
  return publicKey.parse(createPublicKey(privateKey).export({ format: "jwk" }).x);
}
