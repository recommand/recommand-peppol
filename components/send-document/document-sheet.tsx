import { useLayoutEffect, useRef, useState } from 'react';

// An A4 sheet at 96 dpi, with room around it for its shadow.
const SHEET_WIDTH = 794;
const SHEET_HEIGHT = 1123;
const SHEET_GUTTER = 32;
const FRAME_WIDTH = SHEET_WIDTH + 2 * SHEET_GUTTER;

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
 * A rendered document as a sheet, scaled to the width of its container and
 * never above its own size; a longer document scrolls inside the sheet's frame.
 *
 * The frame is sandboxed without exceptions: the render holds text chosen by
 * whoever filled in the document, so it gets an opaque origin in which no
 * script runs. That also means its height can't be read from here, which is
 * why the frame fills its container and scrolls on its own.
 */
export function DocumentSheet({ html, title }: { html: string; title: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const { width, height } = container.getBoundingClientRect();
    setSize({ width, height });
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const scale = size ? Math.min(1, size.width / FRAME_WIDTH) : 0;

  return (
    <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden">
      {size && scale > 0 && (
        // The same colour scheme as the render, so the browser keeps the frame transparent in dark mode.
        <iframe
          title={title}
          sandbox=""
          srcDoc={withSheetStyle(html)}
          className="absolute top-0 left-1/2 origin-top border-0 [color-scheme:light]"
          style={{
            width: FRAME_WIDTH,
            height: size.height / scale,
            transform: `translateX(-50%) scale(${scale})`,
          }}
        />
      )}
    </div>
  );
}
