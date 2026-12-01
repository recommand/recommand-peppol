import { degrees, PDFDocument } from "@cantoo/pdf-lib";
import type { PageRange, PageRotation } from "@peppol/types/intake";

/** A PDF whose pages cannot be copied into a new PDF: damaged, or locked with a password to open it. */
export class PdfExcerptError extends Error {
  constructor(cause: unknown) {
    super(`The pages of the PDF cannot be copied: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PdfExcerptError";
  }
}

/**
 * A new PDF with only the pages of the range, in their order. The same input gives the
 * same bytes: no dates or ids are written, so a retry finds the same hash.
 *
 * A PDF that is encrypted with an owner password only (to restrict printing or editing,
 * as many scanners and ERP systems do) opens with the empty user password, as in any PDF
 * reader. The excerpt is not encrypted.
 *
 * `rotations` turns pages of the source (numbered as in the source) upright: the turn is
 * added to the rotation the page already shows with.
 */
export async function excerptPdf(bytes: Uint8Array, range: PageRange, rotations: PageRotation[] = []): Promise<Uint8Array> {
  try {
    const source = await PDFDocument.load(bytes, { updateMetadata: false, password: "" });
    if (range.from < 1 || range.to > source.getPageCount() || range.from > range.to) {
      throw new Error(`Pages ${range.from} to ${range.to} are not in a PDF of ${source.getPageCount()} pages`);
    }
    const excerpt = await PDFDocument.create({ updateMetadata: false });
    const indices = Array.from({ length: range.to - range.from + 1 }, (_, index) => range.from - 1 + index);
    const turns = new Map(rotations.map((rotation) => [rotation.page, rotation.rotation]));
    const pages = await excerpt.copyPages(source, indices);
    pages.forEach((page, index) => {
      const turn = turns.get(range.from + index);
      if (turn) {
        page.setRotation(degrees((page.getRotation().angle + turn) % 360));
      }
      excerpt.addPage(page);
    });
    return await excerpt.save();
  } catch (error) {
    throw new PdfExcerptError(error);
  }
}

/** The name of the excerpt of a file: `scan.pdf` becomes `scan-pages-2-3.pdf`, or `scan-page-2.pdf`. */
export function excerptFilename(filename: string, range: PageRange): string {
  const base = filename.replace(/\.pdf$/i, "");
  const pages = range.from === range.to ? `page-${range.from}` : `pages-${range.from}-${range.to}`;
  return `${base}-${pages}.pdf`;
}
