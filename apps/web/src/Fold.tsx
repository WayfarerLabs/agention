import { type HTMLAttributes, type ReactNode, useId, useRef } from "react";
import { useScrollClearOf } from "./components.tsx";
import type { KeptFold } from "./device.ts";
import { Icon } from "./icons.tsx";

// The heading levels a fold's header can sit at.
export type FoldLevel = 2 | 3 | 4 | 5;

// How deep a fold sits among those holding it: outer, a tinted bar that stays
// at the top while its group scrolls under it; inner, a light subheader; or
// innermost, a quieter subheader still, for a third level of folds.
export type FoldDepth = "outer" | "inner" | "innermost";

const foldClasses: Record<FoldDepth, [section: string, head: string]> = {
  outer: ["group", "group-head"],
  inner: ["subgroup", "subgroup-head"],
  innermost: ["subgroup innermost", "subgroup-head"],
};

// The property of an outer fold holding how tall its header is, which stays
// at the top of the list over what scrolls under it, so what scrolls into
// view in the fold keeps clear of it (styles.css, .fold-body).
const foldHeadHeight = "--fold-head-height";

// What takes a drop, as a fold's head can: the handlers it takes one by.
export type DropProps = Pick<HTMLAttributes<HTMLElement>, "onDragOver" | "onDragLeave" | "onDrop">;

// What a fold's header is labelled: a plain label, which sits in the
// fold's button and names it; or, given the name the button goes by, as in
// "Agent builder", a label beside the button, which can be a link, such as to
// the threads it heads.
type FoldLabel = { name?: undefined; label: string } | { name: string; label: ReactNode };

// Fold is what a header folds: a bar holding a heading, then any marks,
// wrapping where the width ends, and any actions, kept together at the
// bar's right end, and beneath it what it holds, shown only while unfolded,
// so nothing folded away loads or reads. Its depth sets the bar's style, and
// an outer bar, which stays at the top of the list, keeps what scrolls into
// view beneath it clear of it, however tall it wraps. The heading leads with
// the fold's disclosure button, its chevron turned while folded, and goes by
// the button's name alone, so a linked label beside the button does not say
// it twice. The marks can hold links, and the actions controls, such as an
// options menu. The button stretches under the bar, so a click anywhere on it
// but on a link or a control folds or unfolds it, as on a plain label or a
// plain mark; keyboards and assistive technology use the button. A fold can
// take a class of its own beside its depth's, and what takes a drop on its
// head. Folding moves focus out of what it hides to its button, so focus is
// never lost. Its button carries where the fold is kept (kept), its view's
// key and its name, which say which header it is across the list's redraws,
// as when focus returns to the list (enterList in views/row-keys.ts).
export function Fold({
  level,
  depth,
  marks,
  actions,
  folded,
  toggle,
  children,
  className,
  drop,
  kept,
  ...labelled
}: FoldLabel & {
  level: FoldLevel;
  depth: FoldDepth;
  marks?: ReactNode;
  actions?: ReactNode;
  folded: boolean;
  toggle: () => void;
  children: ReactNode;
  className?: string | undefined;
  drop?: DropProps | undefined;
  kept: KeptFold;
}) {
  const body = useId();
  const button = useId();
  const Heading = `h${level}` as const;
  const [section, head] = foldClasses[depth];
  const shown = <span className="group-label">{labelled.label}</span>;
  const plain = labelled.name === undefined;
  const fold = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const toggler = useRef<HTMLButtonElement>(null);
  const held = useRef<HTMLDivElement>(null);
  // Folding hides what holds focus, if anything does, so focus moves to the
  // fold's button first, however the fold was made: by a click, which not
  // every browser moves focus to the button by, a tap, or a key.
  const flip = () => {
    if (!folded && held.current?.contains(document.activeElement) === true) {
      toggler.current?.focus();
    }
    toggle();
  };
  // Only an outer header stays at the top of the list; an inner one scrolls
  // with its fold, so it measures nothing.
  useScrollClearOf(depth === "outer" ? bar : null, foldHeadHeight, fold);
  return (
    <section ref={fold} className={className === undefined ? section : `${section} ${className}`}>
      <div ref={bar} className="fold-head" {...drop}>
        <div className={head}>
          <div className="fold-main">
            <Heading className="fold-title" aria-labelledby={plain ? undefined : button}>
              <button
                ref={toggler}
                type="button"
                id={button}
                className="fold-toggle"
                aria-expanded={!folded}
                aria-controls={body}
                aria-label={labelled.name}
                data-fold-key={kept.under}
                data-kept-as={kept.as}
                onClick={flip}
              >
                <Icon name="expand" />
                {plain && shown}
              </button>
              {!plain && shown}
            </Heading>
            <span className="fold-end">{marks}</span>
          </div>
          {actions !== undefined && <span className="fold-actions">{actions}</span>}
        </div>
      </div>
      <div ref={held} id={body} className="fold-body" hidden={folded}>
        {!folded && children}
      </div>
    </section>
  );
}
