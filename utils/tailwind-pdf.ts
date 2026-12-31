import { z } from "zod";

const RENDER_TIMEOUT_MS = 60_000;

const serviceUrl = () => process.env.RENDER_SERVICE_URL || "https://render.recommand.dev";

/** A template that can't be rendered. `problems` say what to change, for whoever wrote it. */
export class InvalidTemplateError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(" "));
    this.name = "InvalidTemplateError";
  }
}

const invalidTemplateResponse = z.object({
  error: z.literal("invalid_template"),
  problems: z.array(z.string()).min(1),
});

/**
 * Renders a Mustache template with Tailwind classes to HTML (preview) or PDF.
 *
 * What a page may not contain, such as scripts and anything it would have to load, is left out. With
 * `strict`, a template that has any of it is refused with an `InvalidTemplateError` instead. That error
 * is also what a template that can't be read gives.
 */
export async function renderTailwindTemplate(
  templateHtml: string,
  data: unknown,
  options: { preview: boolean; pdfa?: boolean; strict?: boolean },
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
    body: JSON.stringify({ html: templateHtml, data, strict: options.strict }),
    signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
  });

  if (!response.ok) {
    const refusal = invalidTemplateResponse.safeParse(await response.json().catch(() => null));
    if (refusal.success) {
      throw new InvalidTemplateError(refusal.data.problems);
    }
    throw new Error(`The render service answered with status ${response.status}`);
  }

  if (options.preview) {
    return await response.text();
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
