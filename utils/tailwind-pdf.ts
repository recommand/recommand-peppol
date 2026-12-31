const RENDER_TIMEOUT_MS = 60_000;

const serviceUrl = () => process.env.RENDER_SERVICE_URL || "https://render.recommand.dev";

/**
 * Renders a Mustache template with Tailwind classes to HTML (preview) or PDF.
 */
export async function renderTailwindTemplate(
  templateHtml: string,
  data: unknown,
  options: { preview: boolean; pdfa?: boolean },
): Promise<string | Buffer> {
  const url = new URL(serviceUrl());
  if (options.preview) {
    url.searchParams.set("preview", "true");
  }
  if (options.pdfa) {
    url.searchParams.set("pdfa", "true");
  }
  const token = process.env.RENDER_SERVICE_TOKEN;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ html: templateHtml, data }),
    signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`The render service answered with status ${response.status}`);
  }

  if (options.preview) {
    return await response.text();
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
