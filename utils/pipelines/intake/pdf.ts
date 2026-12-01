import { storableText } from "@peppol/utils/storable";
import { extractText, getDocumentProxy } from "unpdf";

/** A PDF that cannot be opened: damaged, encrypted, or not a PDF at all. */
export class PdfUnreadableError extends Error {
  constructor(cause: unknown) {
    super(`The PDF cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PdfUnreadableError";
  }
}

/** Free what pdf.js keeps for an open document, where the build offers it. */
async function release(document: unknown) {
  await (document as { cleanup?: () => Promise<void> }).cleanup?.();
}

// pdf.js takes over the buffer it is given, so every call gets its own copy.
async function open(bytes: Uint8Array) {
  try {
    return await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    throw new PdfUnreadableError(error);
  }
}

export async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const document = await open(bytes);
  try {
    return document.numPages;
  } finally {
    await release(document);
  }
}

type PdfDocument = Awaited<ReturnType<typeof open>>;
type EmbeddedFile = { filename: string; content: Buffer };

/** Open a PDF, read it, and free it again. Any error while reading makes the PDF unreadable. */
async function readPdf<T>(bytes: Uint8Array, read: (document: PdfDocument) => Promise<T>): Promise<T> {
  const document = await open(bytes);
  try {
    return await read(document);
  } catch (error) {
    throw error instanceof PdfUnreadableError ? error : new PdfUnreadableError(error);
  } finally {
    await release(document);
  }
}

// The merge of `extractText` with `mergePages`, applied to the text of the pages, so the
// text of the whole PDF and of each page come from one read.
function mergePageTexts(pages: string[]) {
  return pages.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
}

// A text layer can hold control characters, such as NUL where a font maps a dash to no
// character. They are replaced here, before the text is stored, hashed or read by a model.
async function textOf(document: PdfDocument) {
  const { text: pages, totalPages } = await extractText(document, { mergePages: false });
  return {
    text: storableText(mergePageTexts(pages)).trim(),
    pages: pages.map((page) => storableText(mergePageTexts([page])).trim()),
    pageCount: totalPages,
  };
}

async function embeddedFilesOf(document: PdfDocument): Promise<EmbeddedFile[]> {
  const attachments = (await document.getAttachments()) as
    | Map<string, { filename: string }>
    | Record<string, { filename: string }>
    | null;
  const entries = attachments instanceof Map ? [...attachments] : Object.entries(attachments ?? {});
  const files: EmbeddedFile[] = [];
  for (const [id, attachment] of entries) {
    const content = await (
      document as unknown as { getAttachmentContent(id: string): Promise<Uint8Array | null> }
    ).getAttachmentContent(id);
    if (content) {
      files.push({ filename: storableText(attachment.filename), content: Buffer.from(content) });
    }
  }
  return files;
}

/** The text layer of a PDF, empty for a scanned PDF, and its number of pages. Control characters are replaced. */
export function readPdfText(bytes: Uint8Array): Promise<{ text: string; pageCount: number }> {
  return readPdf(bytes, async (document) => {
    const { text, pageCount } = await textOf(document);
    return { text, pageCount };
  });
}

/** The files embedded in a PDF, such as the XML of a Factur-X or ZUGFeRD invoice. */
export function readPdfEmbeddedFiles(bytes: Uint8Array): Promise<EmbeddedFile[]> {
  return readPdf(bytes, embeddedFilesOf);
}

/**
 * The text layer and the embedded files of a PDF, read from one open document, with the
 * text of each page and the number of pages.
 */
export function readPdfTextAndEmbeddedFiles(
  bytes: Uint8Array,
): Promise<{ text: string; pages: string[]; pageCount: number; embeddedFiles: EmbeddedFile[] }> {
  return readPdf(bytes, async (document) => ({
    ...(await textOf(document)),
    embeddedFiles: await embeddedFilesOf(document),
  }));
}
