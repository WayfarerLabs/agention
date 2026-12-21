import type { Message, ThreadsView } from "@wayfarerlabs/agention-api";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fileUrl, PageFailure, readFile } from "../../../api.ts";
import { Failure, Status } from "../../../components.tsx";
import { useAction } from "../../../data.ts";
import { LightDiagrams } from "../../../markdown/Diagram.tsx";
import { MenuItem, OptionsMenu } from "../../../OptionsMenu.tsx";
import { readSpan } from "../loading.ts";
import { MessageBody, type MessageContext } from "../Messages.tsx";
import type { ThreadTarget } from "../writer.ts";
import { filesWithPaths } from "./file-names.ts";
import { attachmentsFileName, markdownFileName, threadMarkdown } from "./thread-markdown.ts";
import { checkZip, crcStart, finishCrc32, updateCrc32, zip, type ZipEntry } from "./zip.ts";

// The thread page's exports, from the options menu in its head: the thread as
// a Markdown file, its files as a ZIP archive of them beside it, and the
// thread printed, which a browser's print dialog can save as a PDF. Each
// reads every message of the thread afresh, as it stands, whatever the page
// shows, and says how it goes beneath the head until it is done or fails.
// Each lets the page run as it works, between messages and between a file's
// runs of bytes, so a long thread or a large file never freezes it.

type Kind = "markdown" | "attachments" | "print";

// What each export is doing while it runs, and what failed when it fails.
const doing: Record<Kind, string> = {
  markdown: "Exporting as Markdown",
  attachments: "Downloading the attachments",
  print: "Preparing to print",
};

// How far an export is: which message or file it is on, of how many.
interface Progress {
  unit: "message" | "file";
  at: number;
  of: number;
}

// How long a download's URL stays for the browser to read it from, in
// milliseconds.
const revokeAfter = 60_000;

// How long an export works before it lets the page run, in milliseconds.
const workSlice = 30;

// nextTask waits for the page's next task, so what waits to run, as a click
// or a render, runs first.
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// slicer gives a pause to await between steps of work, which lets the page
// run once the work has taken workSlice since it last did, and ends the work
// once signal is aborted, as by the page going.
function slicer(signal: AbortSignal): () => Promise<void> {
  let since = performance.now();
  return async () => {
    signal.throwIfAborted();
    if (performance.now() - since >= workSlice) {
      await nextTask();
      since = performance.now();
    }
  };
}

// save downloads a file the page made, under its name.
function save(parts: BlobPart[], type: string, name: string): void {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), revokeAfter);
}

// readWhole reads every message of a thread, as it stood at one moment.
const readWhole = (id: number, signal: AbortSignal) =>
  readSpan(id, 1, Number.MAX_SAFE_INTEGER, signal);

// crcOf takes a file's CRC-32 from its bytes as the browser hands them over,
// letting the page run between them (pause).
async function crcOf(blob: Blob, pause: () => Promise<void>): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = crcStart;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return finishCrc32(crc);
    }
    crc = updateCrc32(crc, value);
    await pause();
  }
}

// tooLargeAsFailure runs a step of laying out the archive, saying so in the
// page's words when the archive would be too large to make.
function tooLargeAsFailure<T>(step: () => T): T {
  try {
    return step();
  } catch (error) {
    throw error instanceof RangeError
      ? new PageFailure("This thread's files are too many or too large to download as one archive.")
      : error;
  }
}

// archiveOf reads the files the thread's live messages carry, all but those
// whose contents are gone, and lays them out as a ZIP archive, each at its
// path (filesWithPaths), saying which it is on as it reads them (reading).
// It refuses an archive too large to make before it reads any file. Each
// file is a Blob, which the browser keeps in storage of its own, and the
// archive holds it as it is.
async function archiveOf(
  target: ThreadTarget,
  messages: readonly Message[],
  signal: AbortSignal,
  reading: (file: number, of: number) => void,
): Promise<BlobPart[]> {
  const files = messages
    .filter((message) => message.live)
    .flatMap((message) =>
      filesWithPaths(message)
        .filter(({ file }) => file.missing !== true)
        .map(({ file, path }) => ({ message, file, path })),
    );
  if (files.length === 0) {
    throw new PageFailure(
      "None of this thread's files can be downloaded: their contents are gone.",
    );
  }
  tooLargeAsFailure(() =>
    checkZip(files.map(({ path, file }) => ({ name: path, size: file.size }))),
  );
  const pause = slicer(signal);
  const entries: ZipEntry<Blob>[] = [];
  for (const [index, { message, file, path }] of files.entries()) {
    reading(index + 1, files.length);
    const data = await readFile(fileUrl(target, message.seq, file.name, file.file), signal);
    entries.push({
      name: path,
      modified: new Date(message.created_at),
      size: data.size,
      crc: await crcOf(data, pause),
      data,
    });
  }
  return tooLargeAsFailure(() => zip(entries));
}

// A print of the thread: which one it is, the thread's messages as it shows
// them, and what to call once its printed copy is ready to print.
interface Printing {
  id: number;
  messages: Message[];
  ready: () => void;
}

// useThreadExport gives the thread's exports: the options menu that offers
// them, offering the attachments' download while the thread's live messages
// carry any files (hasFiles); what the one under way or the last that failed
// says (notes); and the printed copy of the thread, from a print until the
// next, any print the browser starts otherwise, or the page going, since a
// browser may still be printing it after it says printing is done.
export function useThreadExport({
  target,
  origin,
  hasFiles,
}: {
  target: ThreadTarget;
  origin: ThreadsView;
  hasFiles: boolean;
}): { menu: ReactNode; notes: ReactNode; printed: ReactNode } {
  const action = useAction();
  const [kind, setKind] = useState<Kind>();
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const [printing, setPrinting] = useState<Printing>();
  // Whether the export's own print is about to start, so the print that
  // starts next is its own. A print the browser starts otherwise, as from its
  // menu, prints the page as it shows, so the copy goes first.
  const printingOwn = useRef(false);
  // What ends the print being prepared, from its press until it prints, and
  // how many prints the page has prepared, which number them.
  const preparing = useRef<AbortController>(undefined);
  const prints = useRef(0);
  useEffect(() => {
    const beforePrint = () => {
      if (printingOwn.current) {
        printingOwn.current = false;
      } else {
        // A print still being prepared ends unprinted, whether it is reading
        // the thread or building its copy, and its copy goes.
        preparing.current?.abort();
        flushSync(() => setPrinting(undefined));
      }
    };
    window.addEventListener("beforeprint", beforePrint);
    return () => window.removeEventListener("beforeprint", beforePrint);
  }, []);
  // Leaving the page stops what is under way.
  const stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);
  const shown = useCallback(
    (at: number, of: number) => setProgress({ unit: "message", at, of }),
    [],
  );

  const start = (which: Kind, work: (signal: AbortSignal) => Promise<void>) => {
    if (action.pending) {
      return;
    }
    const controller = new AbortController();
    stop.current = controller;
    setKind(which);
    setProgress(undefined);
    void action.run(() => work(controller.signal)).finally(() => setProgress(undefined));
  };

  const exportMarkdown = () =>
    start("markdown", async (signal) => {
      const { answer, messages } = await readWhole(target.id, signal);
      const pause = slicer(signal);
      const text = await threadMarkdown(
        answer.thread,
        messages,
        window.location.origin,
        async (at, of) => {
          shown(at, of);
          await pause();
        },
        signal,
      );
      save([text], "text/markdown;charset=utf-8", markdownFileName(target.id));
    });

  const downloadAttachments = () =>
    start("attachments", async (signal) => {
      const { messages } = await readWhole(target.id, signal);
      const parts = await archiveOf(target, messages, signal, (at, of) =>
        setProgress({ unit: "file", at, of }),
      );
      save(parts, "application/zip", attachmentsFileName(target.id));
    });

  // Printing builds the thread's printed copy afresh, which the print
  // stylesheet prints in place of the page, waits for it to be ready, then
  // opens the browser's print dialog, unless its preparation ended first, at
  // any point from the press, as when the browser printed on its own
  // meanwhile, which ends it quietly.
  const print = () =>
    start("print", async (signal) => {
      const ended = new AbortController();
      const stopped = AbortSignal.any([signal, ended.signal]);
      preparing.current = ended;
      // A print of its own the browser never started, as when it ignored the
      // last one, leaves nothing for the next print to be taken for.
      printingOwn.current = false;
      try {
        let messages: Message[];
        try {
          ({ messages } = await readWhole(target.id, stopped));
        } catch (error) {
          if (ended.signal.aborted) {
            return;
          }
          throw error;
        }
        const ready = await new Promise<boolean>((resolve) => {
          if (stopped.aborted) {
            resolve(false);
            return;
          }
          stopped.addEventListener("abort", () => resolve(false), { once: true });
          setPrinting({ id: ++prints.current, messages, ready: () => resolve(true) });
        });
        if (!ready) {
          return;
        }
        printingOwn.current = true;
        window.print();
      } finally {
        if (preparing.current === ended) {
          preparing.current = undefined;
        }
      }
    });

  const menu = (
    <OptionsMenu label="Thread options" open={open} setOpen={setOpen}>
      <MenuItem disabled={action.pending} onChoose={exportMarkdown}>
        Export as Markdown
      </MenuItem>
      {hasFiles && (
        <MenuItem disabled={action.pending} onChoose={downloadAttachments}>
          Download attachments
        </MenuItem>
      )}
      <MenuItem disabled={action.pending} onChoose={print}>
        Print or save as PDF
      </MenuItem>
    </OptionsMenu>
  );
  const notes = kind !== undefined && (
    <div className="export-notes">
      {action.pending && (
        <Status>
          {doing[kind]}
          {progress !== undefined && `: ${progress.unit} ${progress.at} of ${progress.of}`}
        </Status>
      )}
      <Failure action={doing[kind]} failure={action.failure} />
    </div>
  );
  const printed = printing !== undefined && (
    <PrintedThread
      key={printing.id}
      printing={printing}
      target={target}
      origin={origin}
      shown={shown}
    />
  );
  return { menu, notes, printed };
}

// How long the printed copy waits for its diagrams to be drawn before it
// prints without them, in milliseconds.
const drawingWait = 20_000;
// How often it looks again meanwhile.
const drawingCheck = 100;

// A message of the printed copy, which renders again only when it changes.
const PrintedMessage = memo(function PrintedMessage({
  message,
  context,
}: {
  message: Message;
  context: MessageContext;
}) {
  return (
    <li>
      <article className="message">
        <MessageBody message={message} context={context} />
      </article>
    </li>
  );
});

// PrintedThread is the thread's live messages as printing shows them, each
// in full (MessageContext's printed), its diagrams in the light theme, hidden
// from the screen. It adds the messages one a task, saying how many it shows
// (shown), so the page runs as it builds; then, once its diagrams are drawn
// and their images loaded, or once drawingWait passes, it calls ready.
function PrintedThread({
  printing,
  target,
  origin,
  shown,
}: {
  printing: Printing;
  target: ThreadTarget;
  origin: ThreadsView;
  shown: (at: number, of: number) => void;
}) {
  const { messages, ready } = printing;
  const live = useMemo(() => messages.filter((message) => message.live), [messages]);
  const context = useMemo<MessageContext>(
    () => ({
      target,
      origin,
      find: (seq) => messages.find((message) => message.seq === seq),
      printed: true,
    }),
    [target, origin, messages],
  );
  const [count, setCount] = useState(0);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (count < live.length) {
      shown(count + 1, live.length);
      const timer = setTimeout(() => setCount(count + 1), 0);
      return () => clearTimeout(timer);
    }
    const until = Date.now() + drawingWait;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const element = root.current;
      const drawing =
        element !== null &&
        (element.querySelector('[aria-busy="true"]') !== null ||
          Array.from(element.querySelectorAll<HTMLImageElement>(".diagram img")).some(
            (image) => !image.complete,
          ));
      if (drawing && Date.now() < until) {
        timer = setTimeout(check, drawingCheck);
      } else {
        ready();
      }
    };
    timer = setTimeout(check, 0);
    return () => clearTimeout(timer);
  }, [count, live.length, ready, shown]);
  return (
    <LightDiagrams value>
      <section ref={root} className="printed-thread" aria-label="Printed thread">
        <ol className="messages">
          {live.slice(0, count).map((message) => (
            <PrintedMessage key={message.seq} message={message} context={context} />
          ))}
        </ol>
      </section>
    </LightDiagrams>
  );
}
