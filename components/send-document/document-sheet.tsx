import { useLayoutEffect, useRef, useState } from 'react';

// An A4 sheet at 96 dpi, with room around it for its shadow.
const SHEET_WIDTH = 794;
const SHEET_HEIGHT = 1123;
const SHEET_GUTTER = 32;
const FRAME_WIDTH = SHEET_WIDTH + 2 * SHEET_GUTTER;
const FRAME_HEIGHT = SHEET_HEIGHT + 2 * SHEET_GUTTER;

// The rendered document draws its own sheet on a coloured page. Here the page
// is the panel's surface, and the sheet takes A4 proportions so it reads as
// the PDF made from the same render.
const SHEET_STYLE = `<style>
html,body{background:transparent!important}
html{scrollbar-width:thin}
body{margin:0!important;padding:${SHEET_GUTTER}px!important}
body>div:first-child{box-sizing:border-box;width:${SHEET_WIDTH}px;max-width:none!important;min-height:${SHEET_HEIGHT}px;margin:0!important;border-radius:0!important;box-shadow:0 0 0 1px rgb(11 14 12/0.12),0 8px 24px rgb(11 14 12/0.07)!important}
</style>`;

function withSheetStyle(html: string) {
  return html.includes('</head>')
    ? html.replace('</head>', `${SHEET_STYLE}</head>`)
    : SHEET_STYLE + html;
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

  const scale = width ? Math.min(1, width / FRAME_WIDTH) : 0;

  return (
    <div
      ref={containerRef}
      className="relative w-full shrink-0 overflow-hidden"
      style={{ height: scale > 0 ? FRAME_HEIGHT * scale : undefined }}
    >
      {scale > 0 && (
        // The same colour scheme as the render, so the browser keeps the frame transparent in dark mode.
        <iframe
          title={title}
          sandbox=""
          srcDoc={withSheetStyle(html)}
          className="absolute top-0 left-1/2 origin-top border-0 [color-scheme:light]"
          style={{
            width: FRAME_WIDTH,
            height: FRAME_HEIGHT,
            transform: `translateX(-50%) scale(${scale})`,
          }}
        />
      )}
    </div>
  );
}
