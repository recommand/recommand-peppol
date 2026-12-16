import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";

function serviceUrl(path: string) {
  return new URL(path, process.env.FACTURX_SERVICE_URL ?? "https://facturx.recommand.dev");
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer;
}

async function getErrorText(response: Response): Promise<string> {
  const text = await response.text();
  if (!text) {
    return response.statusText;
  }

  try {
    const errorJson = JSON.parse(text);
    return errorJson.error ?? text;
  } catch (error) {
    return text;
  }
}

export async function extractFacturXDocument(options: {
  pdf: {
    filename?: string;
    mimeCode?: string | null;
    content: Buffer;
  };
  checkXsd?: boolean;
  checkSchematron?: boolean;
  filename?: string;
}): Promise<{ xmlDocument: string }> {
  const formData = new FormData();
  formData.append(
    "pdf",
    new File(
      [toArrayBuffer(options.pdf.content)],
      options.pdf.filename ?? "factur-x.pdf",
      {
        type: options.pdf.mimeCode || "application/pdf",
      }
    )
  );
  if (options.checkXsd !== undefined) {
    formData.append("check_xsd", options.checkXsd ? "true" : "false");
  }
  if (options.checkSchematron !== undefined) {
    formData.append(
      "check_schematron",
      options.checkSchematron ? "true" : "false"
    );
  }
  if (options.filename) {
    formData.append("filename", options.filename);
  }

  const response = await fetch(serviceUrl("/extract_facturx"), {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const errorText = await getErrorText(response);
    throw new Error(`Failed to extract Factur-X document. ${errorText}`);
  }

  const xmlDocument = await response.text();
  if (!xmlDocument.trim()) {
    throw new Error("Factur-X extraction response was empty.");
  }
  return { xmlDocument };
}

export async function embedFacturX(xml: string, pdf: Buffer): Promise<Buffer | null> {
  const form = new FormData();
  form.append("pdfa", "3b");
  form.append("pdf", new Blob([toArrayBuffer(pdf)], { type: "application/pdf" }), "layout.pdf");
  form.append("xml", new Blob([xml], { type: "application/xml" }), "factur-x.xml");

  try {
    const response = await fetch(serviceUrl("/generate_facturx"), {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(60000),
    });
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim();
    // Only the explicit layout error permits replacing a customer PDF.
    if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
      if (response.status === 422 && mime === "application/json") {
        const failure = await response.json().catch(() => null) as { code?: string } | null;
        if (failure?.code === "invalid_layout") return null;
      }
      throw new SendingFailure("Could not verify the hybrid PDF.", 422, { outcomeUnknown: false });
    }
    if (response.ok && mime === "application/pdf" && response.headers.get("X-Verified-PDF-A") === "3b") {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) return bytes;
    }
  } catch (error) {
    if (error instanceof SendingFailure) throw error;
  }
  throw new SendingFailure("Hybrid PDF generation unavailable. Try again later.", 503);
}
