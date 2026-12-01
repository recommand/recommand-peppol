import {
  discardImportFiles,
  getImportFiles,
  type ImportFile,
  type NewImportFile,
  readImportFile,
  uploadImportFile,
} from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import { type PlannedResult, savePlannedResults, savePlanSplit } from "@peppol/data/imports/results";
import type { Failure, FileSplit, PageRange, PageRotation, SourceLocation } from "@peppol/types/intake";
import { parseIncomingXml } from "@peppol/utils/pipelines/receiving/parse";
import { detectDocumentFormat } from "@peppol/utils/type-repository/document-formats";
import { MAX_FILE_SIZE, MAX_PDF_PAGES } from "./config";
import { excerptFilename, excerptPdf, PdfExcerptError } from "./excerpt";
import { detectFileKind, MEDIA_TYPES, TEXT_SOURCE_MEDIA_TYPES, xmlText } from "./file-kind";
import { embedsPdf, isSameMessage, type PairingXml } from "./pairing";
import { PdfUnreadableError, readPdfTextAndEmbeddedFiles } from "./pdf";
import { documentRanges, splitPdf, splitRotations } from "./split";
import { findStructuredXml } from "./stages/structured";
import { failure } from "./types";

type Candidate = {
  file: ImportFile;
  readable: boolean;
  /** A PDF that embeds XML in a recognised format (Factur-X, ZUGFeRD). */
  hybrid?: boolean;
  /** The parsed XML of an XML file or of a hybrid PDF, for the pairing proof. */
  xml?: PairingXml;
  /** The text layer of a PDF, for the pairing proof. */
  text?: string;
  /** The text layer of each page of a PDF, for the pairing proof of a range of it. */
  pages?: string[];
  pageCount?: number;
};

/** What a result will be read from: a file, or the pages of one document of a split PDF. */
type PlannedSource = {
  candidate: Candidate;
  range: PageRange | null;
  /** The text layer of the file or of its pages. */
  text: string;
  /** The pages to turn upright in the excerpt, numbered as in the file. */
  rotations: PageRotation[];
  /** Why the result fails before any stage runs. */
  failure?: Failure;
};

function pairingXml(xml: string): PairingXml | undefined {
  const format = detectDocumentFormat(xml);
  try {
    const parsed = format ? parseIncomingXml(format, xml, format.supportedProcessIds[0]) : null;
    return parsed ? { documentType: parsed.documentType, document: parsed.parsedDocument } : undefined;
  } catch {
    return undefined;
  }
}

async function inspect(file: ImportFile): Promise<Candidate> {
  if (TEXT_SOURCE_MEDIA_TYPES.includes(file.mediaType)) {
    // A spreadsheet, a CSV file or an email body is read in the text stage.
    return { file, readable: true };
  }
  const bytes = await readImportFile(file);
  if (file.mediaType === MEDIA_TYPES.xml) {
    if (detectFileKind(bytes) !== "xml") {
      return { file, readable: false };
    }
    return { file, readable: true, xml: pairingXml(xmlText(bytes)) };
  }
  try {
    const { text, pages, pageCount, embeddedFiles } = await readPdfTextAndEmbeddedFiles(bytes);
    const structured = findStructuredXml(embeddedFiles);
    return {
      file,
      readable: true,
      text,
      pages,
      pageCount,
      hybrid: !!structured,
      xml: structured && pairingXml(xmlText(structured.content)),
    };
  } catch (error) {
    if (error instanceof PdfUnreadableError) {
      return { file, readable: false };
    }
    throw error;
  }
}

const location = (file: ImportFile, role: SourceLocation["role"], range: PageRange | null): SourceLocation => ({
  fileId: file.id,
  role,
  range,
});

/**
 * Whether the split step reads a PDF: a readable PDF that may hold more than one document
 * (more than one page), or a scan of one page (no text layer), whose pages may not be
 * upright. It has no XML of its own, no XML of the import embeds it (that PDF is the XML's
 * own view), and it is within the limits of the models. A PDF over the limits stays
 * whole, and its result fails in `text` before any model call.
 */
function goesToSplit(candidate: Candidate, xmlSources: PairingXml[]): boolean {
  const pageCount = candidate.pageCount ?? 0;
  return (
    candidate.file.mediaType === MEDIA_TYPES.pdf &&
    candidate.readable &&
    !candidate.hybrid &&
    (pageCount > 1 || (pageCount === 1 && !candidate.text?.trim())) &&
    (candidate.pageCount ?? 0) <= MAX_PDF_PAGES &&
    candidate.file.size <= MAX_FILE_SIZE &&
    !xmlSources.some((xml) => embedsPdf(xml, candidate.file.sha256))
  );
}

/** The text layer of the pages of a range. */
function rangeText(candidate: Candidate, range: PageRange): string {
  return (candidate.pages ?? []).slice(range.from - 1, range.to).join("\n");
}

/**
 * The planned sources of a file: the documents its split found, else the whole file. A file
 * with pages to turn upright is read from an excerpt of all its pages, turned. Only a
 * refusal of the model service fails the file here; the stages would get the same refusal.
 */
function plannedSourcesOf(candidate: Candidate, split: FileSplit | undefined): PlannedSource[] {
  const whole: PlannedSource = { candidate, range: null, text: candidate.text ?? "", rotations: [] };
  if (!split) {
    return [whole];
  }
  if ("failure" in split) {
    return [{ ...whole, failure: split.failure }];
  }
  const rotations = splitRotations(split);
  const pageCount = candidate.pageCount ?? 0;
  const ranges =
    documentRanges(split, pageCount) ??
    (rotations.length > 0 ? [{ type: "pages" as const, from: 1, to: pageCount }] : null);
  return ranges
    ? ranges.map((range) => ({
        candidate,
        range,
        text: rangeText(candidate, range),
        rotations: rotations.filter((rotation) => rotation.page >= range.from && rotation.page <= range.to),
      }))
    : [whole];
}

const DOCUMENT_MEDIA_TYPES: readonly string[] = [
  MEDIA_TYPES.pdf,
  MEDIA_TYPES.xml,
  MEDIA_TYPES.xlsx,
  MEDIA_TYPES.csv,
  MEDIA_TYPES.html,
  MEDIA_TYPES.text,
];

/**
 * The files that can hold a business document: each PDF, XML, xlsx and CSV file and email
 * body as it came, or taken from an email; not a file that intake made. An email body is
 * stored only when it is the document (`withoutCoverNotes`).
 */
function businessFiles(files: ImportFile[]): ImportFile[] {
  return files.filter(
    (file) =>
      DOCUMENT_MEDIA_TYPES.includes(file.mediaType) &&
      (file.provenance.kind === "source" || file.provenance.operation === "extract"),
  );
}

/**
 * The import-level step: turn the received files into results.
 *
 * 1. A file with the same bytes as an earlier file is a supporting location of that
 *    file's results.
 * 2. A PDF that may hold more than one document, and a scan of one page, go to the split
 *    step. Its answer is kept in the plan checkpoint at once, so a retry does not ask
 *    again. Each document it finds is a planned source with its page range. A PDF of one
 *    document stays whole, and so does a PDF whose boundaries the split cannot tell: if
 *    it holds more than one document, extraction sees it and its result fails. The pages
 *    the split found not upright are turned in the excerpt; a whole PDF with such pages
 *    is read from an excerpt of all its pages.
 * 3. Each planned source is a result, except a PDF or a range of a PDF that is proven
 *    to show the same message as a parsed XML file or hybrid PDF: it becomes a
 *    supporting location of their result. Results come in this order: XML files, hybrid PDFs, other PDFs,
 *    each PDF in page order. Thus a PDF that repeats a structured document is checked
 *    against it.
 * 4. Each result of a range gets an excerpt: a derived PDF with only its pages, which the
 *    stages read. The excerpts and the results are stored in one transaction.
 * 5. An xlsx or CSV file, and an email body, is one result, after the PDFs. An email
 *    stores its body only when it has no PDF, XML, xlsx or CSV file: else the body is a
 *    cover note, read as context of the attachments (`cover-email.ts`).
 *
 * Returns the whole-input failure when no file can be read, and `ignored` when there is
 * nothing to process.
 */
export async function planImport(
  importRow: Import,
  options: { progress?: () => Promise<void> } = {},
): Promise<"planned" | "ignored" | Failure> {
  const files = businessFiles(await getImportFiles(importRow.id));
  if (files.length === 0) {
    await savePlannedResults(importRow.id, []);
    return "ignored";
  }
  const firstByHash = new Map<string, ImportFile>();
  const copies = new Map<string, ImportFile[]>();
  for (const file of files) {
    const first = firstByHash.get(file.sha256);
    if (first) {
      copies.set(first.id, [...(copies.get(first.id) ?? []), file]);
    } else {
      firstByHash.set(file.sha256, file);
    }
  }
  const candidates = await Promise.all([...firstByHash.values()].map(inspect));
  if (!candidates.some((candidate) => candidate.readable)) {
    return failure("input_unreadable", "None of the files can be read. They may be damaged or encrypted.");
  }

  const xmlSources = candidates.flatMap((candidate) => (candidate.xml ? [candidate.xml] : []));
  const splits: Record<string, FileSplit> = { ...(importRow.planCheckpoint?.splits ?? {}) };
  for (const candidate of candidates) {
    if (splits[candidate.file.id] || !goesToSplit(candidate, xmlSources)) {
      continue;
    }
    const split = await splitPdf(importRow, candidate.file, await readImportFile(candidate.file), candidate.pageCount!);
    await savePlanSplit(importRow.id, candidate.file.id, split);
    splits[candidate.file.id] = split;
    await options.progress?.();
  }

  const pdfFiles = candidates.filter((candidate) => candidate.file.mediaType === MEDIA_TYPES.pdf);
  const ordered = [
    ...candidates.filter((candidate) => candidate.file.mediaType === MEDIA_TYPES.xml),
    ...pdfFiles.filter((candidate) => candidate.hybrid),
    ...pdfFiles.filter((candidate) => !candidate.hybrid),
    ...candidates.filter((candidate) => TEXT_SOURCE_MEDIA_TYPES.includes(candidate.file.mediaType)),
  ];
  const sources = ordered.flatMap((candidate) => plannedSourcesOf(candidate, splits[candidate.file.id]));
  const pdfSources = sources.filter((source) => source.candidate.file.mediaType === MEDIA_TYPES.pdf);
  const withCopies = (source: PlannedSource, role: SourceLocation["role"]) => [
    location(source.candidate.file, role, source.range),
    ...(copies.get(source.candidate.file.id) ?? []).map((copy) => location(copy, "supporting", source.range)),
  ];
  const taken = new Set<PlannedSource>();
  const planned: (PlannedResult & { source: PlannedSource })[] = [];
  for (const source of sources) {
    if (taken.has(source)) {
      continue;
    }
    taken.add(source);
    const xml = source.failure ? undefined : source.candidate.xml;
    const supporting = xml
      ? pdfSources.filter(
          (pdf) =>
            pdf.candidate.readable &&
            !pdf.failure &&
            !taken.has(pdf) &&
            // Only the whole PDF can have the bytes that an XML embeds.
            isSameMessage(xml, { sha256: pdf.range ? "" : pdf.candidate.file.sha256, text: pdf.text }),
        )
      : [];
    for (const pdf of supporting) {
      taken.add(pdf);
    }
    planned.push({
      source,
      locations: [...withCopies(source, "primary"), ...supporting.flatMap((pdf) => withCopies(pdf, "supporting"))],
    });
  }

  const excerpts = await storeExcerpts(importRow, planned);
  try {
    await savePlannedResults(
      importRow.id,
      planned.map(({ source, locations }) => ({
        locations,
        ...(source.failure ? { checkpoints: { plan: { failure: source.failure } } } : {}),
      })),
      excerpts,
    );
  } catch (error) {
    await discardImportFiles(excerpts);
    throw error;
  }
  return "planned";
}

/**
 * Store an excerpt for each result of a range: a PDF with only the pages of its document.
 * A result whose pages cannot be copied fails with `file_unreadable`. Returns the rows to
 * insert with the results.
 */
async function storeExcerpts(importRow: Import, planned: { source: PlannedSource }[]): Promise<NewImportFile[]> {
  const excerpts: NewImportFile[] = [];
  const bytes = new Map<string, Promise<Buffer>>();
  try {
    for (const { source } of planned) {
      if (!source.range || source.failure) {
        continue;
      }
      const file = source.candidate.file;
      if (!bytes.has(file.id)) {
        bytes.set(file.id, readImportFile(file));
      }
      let excerpt: Uint8Array;
      try {
        excerpt = await excerptPdf(await bytes.get(file.id)!, source.range, source.rotations);
      } catch (error) {
        if (!(error instanceof PdfExcerptError)) {
          throw error;
        }
        source.failure = failure(
          "file_unreadable",
          "The pages of this document cannot be separated from the PDF. It may be damaged or locked with a password.",
        );
        continue;
      }
      excerpts.push(
        await uploadImportFile({
          teamId: importRow.teamId,
          companyId: importRow.companyId,
          importId: importRow.id,
          filename: excerptFilename(file.filename, source.range),
          mediaType: MEDIA_TYPES.pdf,
          format: "pdf",
          bytes: excerpt,
          provenance: { kind: "derived", operation: "excerpt", inputs: [{ fileId: file.id, range: source.range }] },
        }),
      );
    }
  } catch (error) {
    await discardImportFiles(excerpts);
    throw error;
  }
  return excerpts;
}
