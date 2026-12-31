import { cn } from "@core/lib/utils";
import { useImperativeHandle, useMemo, useRef, type Ref } from "react";

const LINE_HEIGHT = 22;
/** The height the field keeps while it holds fewer lines, so an empty field is still a place to paste into. */
const MIN_LINES = 12;

export type XmlEditorHandle = {
  /** Puts the cursor at the start of a line and scrolls it into the middle of the field. */
  goToLine: (line: number) => void;
};

/**
 * An XML field with line numbers that keeps its height whatever is pasted into it: the
 * textarea is as tall and wide as its content, and the field around it scrolls, so the
 * line numbers and the marked lines scroll along with the text.
 */
export function XmlEditor({
  value,
  onValueChange,
  label,
  placeholder,
  flaggedLines,
  focusedLine,
  ref,
}: {
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  placeholder?: string;
  flaggedLines: ReadonlySet<number>;
  focusedLine: number | null;
  ref?: Ref<XmlEditorHandle>;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const lines = value.split("\n");
  const lineCount = lines.length;
  const columns = lines.reduce((widest, line) => Math.max(widest, line.replace(/\t/g, "  ").length), 0);

  useImperativeHandle(
    ref,
    () => ({
      goToLine(line) {
        const area = textarea.current;
        const box = scroller.current;
        if (!area || !box) return;
        const start = value
          .split("\n")
          .slice(0, line - 1)
          .reduce((offset, text) => offset + text.length + 1, 0);
        area.focus({ preventScroll: true });
        area.setSelectionRange(start, start);
        box.scrollTo({ top: Math.max(0, (line - 0.5) * LINE_HEIGHT - box.clientHeight / 2), behavior: "smooth" });
      },
    }),
    [value],
  );

  const gutter = useMemo(
    () => (
      <ol
        aria-hidden
        className="sticky left-0 z-10 shrink-0 select-none bg-surface text-right tabular-nums"
        style={{ width: `calc(${Math.max(2, String(lineCount).length)}ch + 1.75rem)` }}
      >
        {Array.from({ length: lineCount }, (_, index) => {
          const flagged = flaggedLines.has(index + 1);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line number is its own identity.
            <li key={index} className={cn("pr-3 pl-4", flagged ? "bg-warning-soft text-warning-text" : "text-disabled")}>
              {index + 1}
            </li>
          );
        })}
      </ol>
    ),
    [lineCount, flaggedLines],
  );

  return (
    <div
      ref={scroller}
      className="max-h-[28rem] overflow-auto rounded-lg border bg-surface py-4 font-mono text-[13px] leading-[22px] focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
    >
      <div className="relative flex w-max min-w-full">
        {[...flaggedLines].map((line) => (
          <div
            key={line}
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-x-0 bg-warning-soft",
              focusedLine === line && "ring-1 ring-warning-text/40 ring-inset",
            )}
            style={{ top: (line - 1) * LINE_HEIGHT, height: LINE_HEIGHT }}
          />
        ))}
        {gutter}
        <textarea
          ref={textarea}
          aria-label={label}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          className="relative block flex-1 resize-none overflow-hidden border-0 bg-transparent py-0 pr-4 pl-0 whitespace-pre text-body outline-none [tab-size:2] placeholder:text-placeholder"
          style={{ height: Math.max(lineCount, MIN_LINES) * LINE_HEIGHT, minWidth: `calc(${columns + 1}ch + 1rem)` }}
        />
      </div>
    </div>
  );
}
