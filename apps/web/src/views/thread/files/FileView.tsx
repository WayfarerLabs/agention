import {
  type AttachmentRead,
  maxMessageDetail,
  type ServedType,
  servedTypeOf,
} from "@wayfarerlabs/agention-api";
import { type ReactNode, useEffect, useId, useState } from "react";
import { describeFailure, readTextStart } from "../../../api.ts";
import { useUnauthenticatedCheck } from "../../../data.ts";
import { byteSize } from "../../../format.tsx";
import { type FileLinks, Markdown } from "../../../markdown/Markdown.tsx";

// How a file of a message shows in place, by the type it is served as. No
// file's bytes ever become a blob: or data: URL: every element loads the
// file's own URL, with the headers the server serves it with.

// Images up to this size show at once; larger ones, such as a phone's
// photos, on demand.
export const inlineImageBytes = 2 * 1024 * 1024;

// How much of a text file shows in place, read with a range request.
export const textPreviewBytes = 256 * 1024;

// How much of a Markdown file its preview renders, in code points: as much
// as a message's detail holds, since the parser's cost grows faster than the
// text, and a parse that runs over its time shows the preview as text
// (markdown/parse.ts).
export const previewCodePoints = maxMessageDetail;

// codePointsStart is the start of text, up to count code points.
function codePointsStart(text: string, count: number): string {
  let end = 0;
  for (let taken = 0; taken < count && end < text.length; taken++) {
    end += text.codePointAt(end)! > 0xffff ? 2 : 1;
  }
  return text.slice(0, end);
}

// How a served type shows: drawn as an image, played as video or audio, read
// as text, opened in a tab of its own as a PDF is, or downloaded alone.
type Display = "image" | "video" | "audio" | "text" | "pdf" | "download";

function displayOf(served: ServedType): Display {
  if (served.startsWith("image/")) {
    return "image";
  }
  if (served.startsWith("video/")) {
    return "video";
  }
  if (served.startsWith("audio/")) {
    return "audio";
  }
  if (served.startsWith("text/")) {
    return "text";
  }
  return served === "application/pdf" ? "pdf" : "download";
}

export const displayOfFile = (file: AttachmentRead): Display => displayOf(servedTypeOf(file.type));

// isMarkdown says whether a text file is Markdown, by its declared type or,
// since a file's type often comes from its name's extension and every text
// extension declares text/plain, by its name.
export const isMarkdown = (file: AttachmentRead): boolean =>
  displayOfFile(file) === "text" &&
  (file.type === "text/markdown" || /\.(?:md|markdown)$/i.test(file.name));

// What shows of a file on demand: its contents as it is served, or, for
// Markdown, its preview, rendered as message text is.
export type FileShowing = "contents" | "preview";

// opensOnDemand says whether a file shows in place only once asked: a text
// file, and an image too large to show at once.
export const opensOnDemand = (file: AttachmentRead): boolean => {
  const display = displayOfFile(file);
  return display === "text" || (display === "image" && file.size > inlineImageBytes);
};

// TextStart shows the start of a text file, read once as it shows: as text,
// or, given markdownLinks, its first previewCodePoints rendered as Markdown
// whose attachment: links reach them. An empty file has nothing to read: a
// range of it is outside it.
function TextStart({
  url,
  size,
  markdownLinks,
}: {
  url: string;
  size: number;
  markdownLinks?: FileLinks;
}) {
  const onFailure = useUnauthenticatedCheck();
  const [read, setRead] = useState<{ text: string } | { failure: unknown }>();
  useEffect(() => {
    if (size === 0) {
      return;
    }
    let current = true;
    readTextStart(url, textPreviewBytes).then(
      (text) => current && setRead({ text }),
      (failure: unknown) => {
        if (current) {
          onFailure(failure);
          setRead({ failure });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [url, size, onFailure]);
  const body = (text: string) =>
    markdownLinks === undefined ? (
      <pre className="file-text">{text}</pre>
    ) : (
      <div className="file-preview">
        <Markdown text={text} files={markdownLinks} />
      </div>
    );
  if (size === 0) {
    return body("");
  }
  if (read === undefined) {
    return <p className="muted">Loading…</p>;
  }
  if ("failure" in read) {
    return (
      <p className="field-error" role="alert">
        The text could not be read: {describeFailure(read.failure)}
      </p>
    );
  }
  if (markdownLinks !== undefined) {
    const start = codePointsStart(read.text, previewCodePoints);
    return (
      <>
        {body(start)}
        {(start.length < read.text.length || size > textPreviewBytes) && (
          <p className="hint">
            Previewing the first {previewCodePoints.toLocaleString("en")} characters; show its text
            or download it for more.
          </p>
        )}
      </>
    );
  }
  return (
    <>
      {body(read.text)}
      {size > textPreviewBytes && (
        <p className="hint">
          Showing the first {byteSize(textPreviewBytes)}; download it for the rest.
        </p>
      )}
    </>
  );
}

// FileView shows a file in place under its row of controls: an image at
// once, or behind Show image when large; video and audio as their players,
// loading nothing until played; text behind Show text; and Markdown behind
// Preview too, rendered. shown says what shows on demand, if anything, and
// toggle shows a view or, when it is showing, hides it. A control keeps
// focus as its words change to Hide. actions follow them in the row. links
// are the message's files, which a preview's attachment: links reach.
export function FileView({
  file,
  url,
  shown,
  toggle,
  links,
  describedBy,
  actions,
}: {
  file: AttachmentRead;
  url: string;
  shown: FileShowing | undefined;
  toggle: (view: FileShowing) => void;
  links: FileLinks;
  // The element naming the file, which names its players and describes its
  // controls.
  describedBy: string;
  actions: ReactNode;
}) {
  const id = useId();
  const display = displayOfFile(file);
  const onDemand = opensOnDemand(file);
  const preview = isMarkdown(file);
  const content =
    shown === "preview" ? (
      <TextStart url={url} size={file.size} markdownLinks={links} />
    ) : display === "image" ? (
      <img className="file-image" src={url} alt={file.name} loading="lazy" />
    ) : display === "video" ? (
      <video
        className="file-media"
        src={url}
        controls
        preload="none"
        aria-labelledby={describedBy}
      />
    ) : display === "audio" ? (
      <audio
        className="file-media"
        src={url}
        controls
        preload="none"
        aria-labelledby={describedBy}
      />
    ) : display === "text" ? (
      <TextStart url={url} size={file.size} />
    ) : undefined;
  // The control for one view on demand, which says Hide while it shows.
  const control = (view: FileShowing, label: string) => (
    <button
      type="button"
      className="secondary"
      aria-expanded={shown === view}
      aria-controls={shown === view ? id : undefined}
      aria-describedby={describedBy}
      onClick={() => toggle(view)}
    >
      {shown === view ? "Hide" : label}
    </button>
  );
  return (
    <>
      <div className="file-actions">
        {preview && control("preview", "Preview")}
        {onDemand && control("contents", display === "image" ? "Show image" : "Show text")}
        {actions}
      </div>
      {content !== undefined && (!onDemand || shown !== undefined) && (
        <div id={id} className="file-shown">
          {content}
        </div>
      )}
    </>
  );
}
