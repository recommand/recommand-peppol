import { useLayoutEffect, useMemo, useRef, useState } from 'react';

// An A4 sheet at 96 dpi, with room around it for its shadow.
const SHEET_WIDTH = 794;
const SHEET_HEIGHT = 1123;
const SHEET_GUTTER = 32;
const FRAME_WIDTH = SHEET_WIDTH + 2 * SHEET_GUTTER;
const FRAME_HEIGHT = SHEET_HEIGHT + 2 * SHEET_GUTTER;

/**
 * The page is the sheet, as in the PDF. A browser only applies the margins of `@page` when it
 * prints, so they become the page's padding here.
 */
function withPageMargins(html: string) {
  const page = document.createElement('div').style;
  for (const [, css] of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const rules = Array.from(sheet.cssRules).filter((rule) => rule instanceof CSSPageRule);
    // The preview starts with the first page, so its own margins win
    for (const selector of ['', ':first']) {
      for (const { style } of rules.filter((rule) => rule.selectorText === selector)) {
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const margin = style.getPropertyValue(`margin-${side}`);
          if (margin) page.setProperty(`padding-${side}`, margin);
        }
      }
    }
  }
  return html.replace('</head>', () => `<style>html{${page.cssText}}</style></head>`);
}

/**
 * A rendered document as one A4 sheet, scaled to the width of its container
 * and never above its own size. The sheet keeps A4 proportions, so whatever
 * holds it can size itself to the sheet; a document longer than a page
 * scrolls inside the sheet.
 *
 * The frame is sandboxed without exceptions: the render holds text chosen by
 * whoever filled in the document, so it gets an opaque origin in which no
 * script runs. That also means the document's own height can't be read from
 * here, which is why the sheet is one page tall rather than as tall as the
 * document.
 */
export function DocumentSheet({ html, title }: { html: string; title: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setWidth(container.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const srcDoc = useMemo(() => withPageMargins(html), [html]);

  const scale = width ? Math.min(1, width / FRAME_WIDTH) : 0;

  return (
    <div
      ref={containerRef}
      className="relative w-full shrink-0 overflow-hidden"
      style={{ height: scale > 0 ? FRAME_HEIGHT * scale : undefined }}
    >
      {scale > 0 && (
        // A light colour scheme, so the sheet keeps its dark text on white in dark mode.
        <iframe
          title={title}
          sandbox=""
          srcDoc={srcDoc}
          className="absolute left-1/2 origin-top border-0 bg-white shadow-[0_0_0_1px_rgb(11_14_12/0.12),0_8px_24px_rgb(11_14_12/0.07)] [color-scheme:light]"
          style={{
            top: SHEET_GUTTER * scale,
            width: SHEET_WIDTH,
            height: SHEET_HEIGHT,
            transform: `translateX(-50%) scale(${scale})`,
          }}
        />
      )}
    </div>
  );
}
