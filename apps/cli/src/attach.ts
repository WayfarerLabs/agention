import {
  apiKeyPrefix,
  type Attachment,
  fileName,
  fileNameKey,
  maxAttachments,
  maxFileBytes,
  type ThreadGetResult,
  typeOfName,
  type UploadResult,
} from "@wayfarerlabs/agention-api";
import { detailOf } from "@wayfarerlabs/agention-client";
import { constants } from "node:fs";
import { type FileHandle, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { call, type Context } from "./command.ts";
import { UsageError } from "./flags.ts";

interface Opened {
  handle: FileHandle;
  name: string;
  size: number;
}

// checkFiles refuses files one message cannot carry together, by their paths
// alone: too many, one under a name the API does not take, or two under the
// same name, as the API compares names.
export function checkFiles(files: readonly string[]): void {
  if (files.length > maxAttachments) {
    throw new UsageError(`--attach can repeat at most ${maxAttachments} times`);
  }
  const names = new Set<string>();
  for (const file of files) {
    const name = path.basename(file);
    if (!fileName.safeParse(name).success) {
      throw new UsageError(`${file} has a name a file cannot be attached under; rename it`);
    }
    if (names.has(fileNameKey(name))) {
      throw new UsageError(`two files are named ${name}, and a message carries a name once`);
    }
    names.add(fileNameKey(name));
  }
}

// attached uploads files for a message to a session and gives the message's
// attachments. Every file is opened and checked before any is uploaded, so a
// mistyped path uploads nothing.
export async function attached(
  context: Context,
  files: readonly string[],
  sessionPath: () => Promise<string>,
): Promise<{ attachments?: Attachment[] }> {
  if (files.length === 0) {
    return {};
  }
  const { environment, interrupted } = context.io;
  const home = environment.HOME || homedir();
  const opened: Opened[] = [];
  try {
    for (const file of files) {
      opened.push(await openFile(file, home));
    }
    const to = `${await sessionPath()}/uploads`;
    const attachments: Attachment[] = [];
    for (const { handle, name, size } of opened) {
      const { upload } = (await context.api.upload(context.credential, {
        path: to,
        query: { name },
        file: handle,
        size,
        type: typeOfName(name),
        signal: interrupted,
      })) as UploadResult;
      attachments.push({ upload });
    }
    return { attachments };
  } finally {
    await Promise.all(opened.map(({ handle }) => handle.close()));
  }
}

// sessionPathOf finds the session a thread belongs to, which its uploads go
// to.
export async function sessionPathOf(context: Context, id: number): Promise<string> {
  const { thread } = await call<ThreadGetResult>(context, {
    method: "GET",
    path: `/t/${id}`,
    query: { limit: 1 },
  });
  return `/s/${thread.agent}/${thread.session}`;
}

// Text shaped as an API key, and the largest file searched for it: those kept
// to hold one, such as a key file or a script's settings, are small.
const apiKey = new RegExp(`${apiKeyPrefix}[A-Za-z0-9_-]{43}`);
const largestSearched = 64 * 1024;

// holdsCredential tells a file that holds a credential of Agention's: one with
// an API key in it, or in the directory the bridge keeps sessions' keys in, by
// its real path. It keeps one from being sent by mistake, and is no boundary
// against whoever runs the client, who can read them.
async function holdsCredential(
  file: string,
  handle: FileHandle,
  size: number,
  home: string,
): Promise<boolean> {
  if (size <= largestSearched) {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(size), 0, size, 0);
    if (apiKey.test(buffer.toString("latin1", 0, bytesRead))) {
      return true;
    }
  }
  const keys = await realpath(path.join(home, ".config", "agention")).catch(() => undefined);
  return keys !== undefined && (await realpath(file)).startsWith(keys + path.sep);
}

// openFile opens a file without waiting, so a FIFO in its place cannot hold
// the command up, and refuses what cannot be attached.
async function openFile(file: string, home: string): Promise<Opened> {
  let handle: FileHandle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOCTTY);
  } catch (error) {
    throw new Error(`${file} cannot be opened (${detailOf(error)})`);
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      throw new Error(`${file} is not a regular file`);
    }
    if (await holdsCredential(file, handle, stats.size, home)) {
      throw new Error(`${file} holds a key of Agention's, which is never attached`);
    }
    if (stats.size > maxFileBytes) {
      throw new Error(
        `${file} is larger than ${maxFileBytes / 1024 ** 2} MiB, the most a file may be`,
      );
    }
    return { handle, name: path.basename(file), size: stats.size };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
