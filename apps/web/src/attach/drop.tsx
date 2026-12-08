import {
  type DragEvent as ReactDragEvent,
  type HTMLAttributes,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "../icons.tsx";
import type { DraftFiles } from "./attach.ts";

// Dropping files to attach them. The page writing a message, a thread's page
// or the new-thread sheet, takes files dragged from the device anywhere over
// it, its message and Details boxes included, and adds them to the draft as
// Attach adds those chosen in its picker (draft.add), while Attach can; a
// folder dropped among them is refused there, saying why. A dialog open
// within it, such as a diagram's viewer, is no part of it, nor the sheet's
// backdrop (inZone). While such a drag is over it, an outline and a label
// cover it, taking no pointer, so the drag and its drop stay with what lies
// beneath, and nothing that hides the overlay can leave a drop with nowhere
// to land or the overlay in the way of a click. The overlay goes as the drag
// moves on to something outside the page, as it drops there, or once no
// drag has been over the page for a moment (dragLost), as when it leaves the
// window or is given up with Escape. A file dropped anywhere else on the page
// does nothing (stopStrayFileDrops), rather than the browser leaving the page
// to open it. Only drags of files from the device count: text, links, and
// the page's own drags, such as a group's in the list, pass over as before,
// and an image a thread shows attaches nothing. The overlay is hidden from
// assistive technology, as a pointer's drag is for the eye; what is dropped
// then shows in the draft's files, as what Attach adds does, with its
// refusal or failure announced there.

// How long the page stays covered with no drag over it. The HTML standard
// has a browser repeat dragover every 350 ms or so while a drag is over the
// page, moving or not, and each covers the page again; a browser that
// repeats it less often only makes the overlay flicker, since it takes
// nothing, and the drop lands all the same.
const dragLost = 1000;

// The type a drag that begins in the page carrying a file, as an image a
// thread shows does in Chromium and Firefox, is marked with as it starts
// (stopStrayFileDrops), so no zone takes it for files from the device. A
// drag from another of Agention's tabs carries it too, and no zone takes
// that either.
const inPageDrag = "application/x-agention-in-page";

const typesOf = (data: DataTransfer | null) => Array.from(data?.types ?? []);

// carriesFiles says whether a drag carries files, from the device or not.
const carriesFiles = (data: DataTransfer | null) => typesOf(data).includes("Files");

// fromDevice says whether a drag carries files from the device: files, and
// no mark of the page's own drags.
const fromDevice = (data: DataTransfer | null) =>
  carriesFiles(data) && !typesOf(data).includes(inPageDrag);

// droppedOf gives the files a drop holds, in order, each under its own name,
// marking the folders, which the browser hands over as files that cannot be
// read. Each item is read as the drop arrives, since the browser empties it
// after.
function droppedOf(data: DataTransfer): { file: File; name: string; folder: boolean }[] {
  return Array.from(data.items).flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    return file === null
      ? []
      : [{ file, name: file.name, folder: item.webkitGetAsEntry?.()?.isDirectory === true }];
  });
}

// What a page writing a message takes a drop of files by: the drag handlers
// for the element that covers it, and the overlay, which goes inside that
// element, last, while a drag of files is over it.
export interface FileDrop {
  zone: Pick<HTMLAttributes<HTMLElement>, "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop">;
  overlay: ReactNode;
}

// inZone says whether an element, where a drag is or goes, is part of a
// zone: within it, and not within a dialog open inside it, which takes
// nothing. A zone's own dialog is not part of it either, since a drag over
// the dialog's backdrop is over the dialog element itself.
function inZone(zone: Element, element: EventTarget | null): boolean {
  const own = zone.closest("dialog");
  return (
    element instanceof Element &&
    zone.contains(element) &&
    element !== own &&
    element.closest("dialog") === own
  );
}

// useFileDrop gives the drop of files for a draft's files, which does
// nothing while disabled, as Attach is.
export function useFileDrop(draft: DraftFiles, disabled: boolean): FileDrop {
  const [over, setOver] = useState(false);
  if (over && disabled) {
    setOver(false);
  }
  // The wait for a drag to be over the page again, while it is covered,
  // which ends as the page goes. Once uncovered, it uncovers it again,
  // which changes nothing, and each cover restarts it.
  const lost = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(lost.current), []);
  const takes = (event: ReactDragEvent<HTMLElement>) =>
    !disabled && fromDevice(event.dataTransfer) && inZone(event.currentTarget, event.target);
  // A drag the zone takes, entering it or over it, covers it, and restarts
  // the wait; a browser sends dragover right after dragenter.
  const cover = (event: ReactDragEvent<HTMLElement>) => {
    if (takes(event)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setOver(true);
      clearTimeout(lost.current);
      lost.current = setTimeout(() => setOver(false), dragLost);
    }
  };
  return {
    zone: {
      onDragEnter: cover,
      onDragOver: cover,
      // A drag moving on to something outside the zone uncovers it at once.
      // One leaving the window, or crossing within the zone in a browser
      // that names nothing it moves on to, as Safari, names nothing, so
      // dragLost uncovers it.
      onDragLeave: (event) => {
        if (
          event.relatedTarget instanceof Element &&
          !inZone(event.currentTarget, event.relatedTarget)
        ) {
          setOver(false);
        }
      },
      onDrop: (event) => {
        if (takes(event)) {
          // The drop's default would put the file's name in a box it lands
          // on, or open the file in place of the page.
          event.preventDefault();
          setOver(false);
          draft.add(droppedOf(event.dataTransfer));
        }
      },
    },
    overlay: over ? (
      <div className="drop-overlay" aria-hidden="true">
        <span className="drop-label">
          <Icon name="attach" />
          Drop to attach
        </span>
      </div>
    ) : null,
  };
}

// stopStrayFileDrops marks a drag that begins in the page already carrying
// a file as the page's own (inPageDrag), so no zone takes it for files from
// the device. It marks no other drag: in WebKit, writing anything as a drag
// starts keeps the browser from writing the drag's own text, link or image,
// and WebKit writes those only after dragstart, so a drag there carries no
// file yet and is never written to. It also answers a drag of files over the
// page, where nothing takes them, from the device or not, that nothing may
// drop there, refusing such a drop should one arrive all the same, as where a
// page that takes files waits; so the browser neither drops the files nor
// leaves the page to open them or what they came from. Any other drag, of
// text or a link, is left to the browser as it is. Where something does take
// the files, it has answered the drag first, its handlers running before the
// document's. It gives what stops it.
export function stopStrayFileDrops(): () => void {
  const mark = (event: DragEvent) => {
    if (carriesFiles(event.dataTransfer)) {
      event.dataTransfer?.setData(inPageDrag, "");
    }
  };
  const stray = (event: DragEvent) => {
    const data = event.dataTransfer;
    if (!event.defaultPrevented && data !== null && carriesFiles(data)) {
      event.preventDefault();
      if (event.type === "dragover") {
        data.dropEffect = "none";
      }
    }
  };
  document.addEventListener("dragstart", mark, true);
  document.addEventListener("dragover", stray);
  document.addEventListener("drop", stray);
  return () => {
    document.removeEventListener("dragstart", mark, true);
    document.removeEventListener("dragover", stray);
    document.removeEventListener("drop", stray);
  };
}
