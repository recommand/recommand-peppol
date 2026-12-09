import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ImportFile } from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import type { ImportResult } from "@peppol/data/imports/results";
import {
  buildPdf,
  buildXlsx,
  fakeDecisionModel,
  fakeLanguageModel,
  forbiddenDecisionModel,
  forbiddenLanguageModel,
  invoiceViewText,
  OPERATIONAL_SAMPLE_TYPES,
  RECEIVING_COMPANY,
  SAMPLE_TYPES,
  sampleDocument,
  UNKNOWN_XML,
} from "./intake/fixtures";
import type { XlsxCell } from "./intake/fixtures";

// The stages of document intake against fakes: no database, no storage and no model
// calls. The database tests cover how the worker runs them.

mock.module("@recommand/db", () => ({ db: {} }));

const otherResults: ImportResult[] = [];
const addedFindings: unknown[] = [];
// What `runResult` saved and published, and an error the next checkpoint save throws.
const savedCheckpoints: Record<string, unknown>[] = [];
const publishedFailures: unknown[] = [];
let saveError: unknown = null;
mock.module("@peppol/data/imports/results", () => ({
  getImportResults: async () => otherResults,
  addDocumentFindings: async (documentId: string, findings: unknown[]) => addedFindings.push({ documentId, findings }),
  saveResultCheckpoints: async (_resultId: string, checkpoints: Record<string, unknown>) => {
    if (saveError) throw saveError;
    savedCheckpoints.push(structuredClone(checkpoints));
  },
  publishFailedResult: async (_importId: string, _resultId: string, error: unknown) => publishedFailures.push(error),
  ignoreResult: async () => {},
  recordAttempt: async () => {},
  publishDocumentResult: async () => {},
}));
// The answers of the validation service, in order; valid when none is left. A module
// mock stays for the whole test run, so other test files get the real client. Intake
// validates received XML only, so the stub also shows that it validates nothing else.
const validationAnswers: unknown[] = [];
const validatedXml: string[] = [];
let stubValidation = false;
const realValidation = { ...(await import("@peppol/data/validation/client")) };
mock.module("@peppol/data/validation/client", () => ({
  ...realValidation,
  validateXmlDocument: async (xml: string, options?: Parameters<typeof realValidation.validateXmlDocument>[1]) => {
    if (!stubValidation) {
      return realValidation.validateXmlDocument(xml, options);
    }
    validatedXml.push(xml);
    return validationAnswers.shift() ?? { result: "valid", errors: [] };
  },
}));
const derivedFiles: ImportFile[] = [];
const realFiles = await import("@peppol/data/imports/files");
mock.module("@peppol/data/imports/files", () => ({
  ...realFiles,
  findDerivedFile: async () => null,
  uploadImportFile: async (input: Record<string, unknown>) => ({ ...input, id: `file_derived_${derivedFiles.length}`, s3Key: "memory", sha256: "x", size: 1 }),
  insertImportFile: async (file: ImportFile) => {
    const row = { ...file, createdAt: new Date() };
    derivedFiles.push(row);
    return row;
  },
}));

const { decisionModelOver, setIntakeDecisionModelFactory } = await import("@peppol/utils/pipelines/intake/models/decision");
const { setIntakeLanguageModelFactory, withClosedObjects } = await import("@peppol/utils/pipelines/intake/models/llm");
const { structuredStage } = await import("@peppol/utils/pipelines/intake/stages/structured");
const { textStage } = await import("@peppol/utils/pipelines/intake/stages/text");
const { PermanentStageError, withAttempt } = await import("@peppol/utils/pipelines/intake/stages/attempt");
const { MAX_FILE_SIZE, MAX_PDF_PAGES, MAX_SOURCE_TEXT_LENGTH } = await import("@peppol/utils/pipelines/intake/config");
const { ESCALATION_MODEL_ID, EXTRACTION_MODEL_ID, MAX_REPAIR_CALLS } = await import("@peppol/utils/pipelines/intake/models/config");
const { gatewayUsage } = await import("@peppol/utils/pipelines/intake/models/usage");
const { PDFDocument } = await import("@cantoo/pdf-lib");
const { APICallError } = await import("ai");
const { classifyPdf, decideClassification, classifyStage } = await import("@peppol/utils/pipelines/intake/stages/classify");
const { extractStage } = await import("@peppol/utils/pipelines/intake/stages/extract");
const { checkStage } = await import("@peppol/utils/pipelines/intake/stages/check");
const { COMMON_UNIT_CODES, extractionSchema } = await import("@peppol/utils/pipelines/intake/schemas");
const { isUnitCode } = await import("@peppol/utils/pipelines/intake/normalize");
const { isSameMessage } = await import("@peppol/utils/pipelines/intake/pairing");
const { detectFileKind, xmlFormat } = await import("@peppol/utils/pipelines/intake/file-kind");
const { countPdfPages, readPdfEmbeddedFiles, readPdfText, readPdfTextAndEmbeddedFiles, PdfUnreadableError } = await import(
  "@peppol/utils/pipelines/intake/pdf"
);
const { excerptFilename, excerptPdf, PdfExcerptError } = await import("@peppol/utils/pipelines/intake/excerpt");
const { documentRanges, splitFromOutput } = await import("@peppol/utils/pipelines/intake/split");
const { SPLIT_SCHEMA } = await import("@peppol/utils/pipelines/intake/schemas");
const { aiIntakeTypes } = await import("@peppol/utils/pipelines/intake/document-types");
const { runResult } = await import("@peppol/utils/pipelines/intake");
const { storable, storableText } = await import("@peppol/utils/storable");
const { isDataException } = await import("@peppol/utils/db-errors");
const { parseIncomingXml, IncomingXmlDecodeError } = await import("@peppol/utils/pipelines/receiving/parse");
const { getDocumentFormat, getDocumentFormatsByDocumentTypeKey, resolveFormatProcessId } = await import(
  "@peppol/utils/type-repository/document-formats"
);
const { getDocumentType } = await import("@peppol/utils/type-repository/document-types");
const { resultEnvelope } = await import("@peppol/utils/pipelines/intake/envelope");
type ResultContext = import("@peppol/utils/pipelines/intake/types").ResultContext;
type Checkpoints = import("@peppol/utils/pipelines/intake/types").Checkpoints;
type SplitOutput = import("@peppol/utils/pipelines/intake/schemas").SplitOutput;

function file(id: string, mediaType: string, filename = id): ImportFile {
  return {
    id,
    teamId: "team_1",
    companyId: "cmp_1",
    importId: "imp_1",
    filename,
    mediaType,
    format: null,
    size: 1,
    sha256: id,
    s3Key: id,
    provenance: { kind: "source" },
    createdAt: new Date(),
  };
}

/** A result of one file, with its bytes in memory. */
function context(options: {
  bytes: Buffer | string;
  mediaType: string;
  filename?: string;
  checkpoints?: Checkpoints;
  importRow?: Partial<Import>;
}): ResultContext & { attempts: unknown[]; progressCalls: number } {
  const primary = file(
    "file_1",
    options.mediaType,
    options.filename ?? (options.mediaType === "application/pdf" ? "invoice.pdf" : "invoice.xml"),
  );
  const attempts: unknown[] = [];
  const bytes = Buffer.from(options.bytes);
  const files = new Map([[primary.id, primary]]);
  const result = {
    id: "res_1",
    importId: "imp_1",
    position: 0,
    sequence: null,
    locations: [{ fileId: primary.id, role: "primary" as const, range: null }],
    status: "pending" as const,
    checkpoints: {},
    documentId: null,
    error: null,
    publishedAt: null,
    createdAt: new Date(),
  };
  const run: ResultContext & { attempts: unknown[]; progressCalls: number } = {
    importRow: {
      id: "imp_1",
      teamId: "team_1",
      companyId: "cmp_1",
      channel: "api",
      direction: "incoming",
      expectedType: null,
      acceptedTypes: null,
      source: { channel: "api", requestId: "req_1" },
      ...options.importRow,
    } as Import,
    company: RECEIVING_COMPANY,
    result,
    checkpoints: options.checkpoints ?? {},
    files,
    primaryFile: primary,
    documentFile: primary,
    readFile: async () => bytes,
    addLocation: (location) => result.locations.push(location as never),
    addFile: (added) => files.set(added.id, added),
    recordAttempt: async (attempt) => {
      attempts.push(attempt);
    },
    progress: async () => {
      run.progressCalls++;
    },
    attempts,
    progressCalls: 0,
  };
  return run;
}

const invoice = sampleDocument("invoice");
const invoiceText = invoiceViewText(invoice.document, invoice.number);
const textPdf = buildPdf({ pages: [invoiceText] });
const scannedPdf = buildPdf({ pages: [""] });

beforeEach(() => {
  setIntakeDecisionModelFactory(() => forbiddenDecisionModel);
  setIntakeLanguageModelFactory(() => forbiddenLanguageModel());
  otherResults.length = 0;
  addedFindings.length = 0;
  derivedFiles.length = 0;
  validationAnswers.length = 0;
  validatedXml.length = 0;
  stubValidation = true;
});

afterAll(() => {
  stubValidation = false;
});

describe("files", () => {
  it("tells a PDF and well-formed XML from their content", () => {
    expect(detectFileKind(textPdf)).toBe("pdf");
    expect(detectFileKind(Buffer.from(invoice.xml))).toBe("xml");
    expect(detectFileKind(Buffer.from(`﻿${invoice.xml}`))).toBe("xml");
    expect(detectFileKind(Buffer.from("<Invoice><unclosed></Invoice>"))).toBeNull();
    expect(detectFileKind(Buffer.from("hello"))).toBeNull();
  });

  it("names the syntax of an XML document by its root namespace", () => {
    expect(xmlFormat(invoice.xml)).toBe("ubl");
    expect(xmlFormat(sampleDocument("invoice", "cii-d22b-en16931").xml)).toBe("cii");
    expect(xmlFormat(UNKNOWN_XML)).toBe("xml");
  });

  it("reads the text layer, the pages and the embedded files of a PDF", async () => {
    const pdf = buildPdf({ pages: ["first page", "second page"], attachments: [{ name: "factur-x.xml", content: "<a/>" }] });
    expect(await countPdfPages(pdf)).toBe(2);
    expect((await readPdfText(pdf)).text).toContain("second page");
    expect((await readPdfText(scannedPdf)).text).toBe("");
    const embedded = await readPdfEmbeddedFiles(pdf);
    expect(embedded.map((entry) => [entry.filename, entry.content.toString()])).toEqual([["factur-x.xml", "<a/>"]]);
    expect(readPdfText(Buffer.from("%PDF-1.7 damaged"))).rejects.toBeInstanceOf(PdfUnreadableError);
  });

  it("reads the text of each page next to the text of the whole PDF", async () => {
    const pdf = buildPdf({ pages: ["first page", "", "third page"] });
    const read = await readPdfTextAndEmbeddedFiles(pdf);
    expect(read.pages).toEqual(["first page", "", "third page"]);
    expect(read.pageCount).toBe(3);
    expect(read.text).toBe((await readPdfText(pdf)).text);
  });

  // Some PDFs draw a dash with a glyph whose text is NUL, which PostgreSQL cannot store.
  it("replaces the control characters of a text layer, and keeps the words apart", async () => {
    const pdf = buildPdf({ pages: ["Invoice number INV\u00000042", "Period Mar 1\u0000Mar 31\u0007 EUR 20"] });
    const { text } = await readPdfText(pdf);
    expect(text).toContain("Invoice number INV\uFFFD0042");
    expect(text).toContain("Period Mar 1\uFFFDMar 31\uFFFD EUR 20");
  });
});

describe("splitting", () => {
  const range = (firstPage: number, lastPage: number, kind: "document" | "other" = "document") => ({
    firstPage,
    lastPage,
    kind,
    description: `Pages ${firstPage} to ${lastPage}`,
  });
  const pages = (from: number, to: number) => ({ type: "pages" as const, from, to });

  it("accepts ranges that divide all pages in order", () => {
    const split = splitFromOutput({ ranges: [range(1, 2), range(3, 3, "other"), range(4, 5)], uncertain: false }, 5, "model");
    expect(split).toEqual({
      ranges: [
        { ...pages(1, 2), kind: "document", description: "Pages 1 to 2" },
        { ...pages(3, 3), kind: "other", description: "Pages 3 to 3" },
        { ...pages(4, 5), kind: "document", description: "Pages 4 to 5" },
      ],
      model: "model",
    });
    expect(documentRanges(split, 5)).toEqual([pages(1, 2), pages(4, 5)]);
  });

  it.each<{ label: string; output: SplitOutput }>([
    { label: "the model is not sure", output: { ranges: [range(1, 1), range(2, 2)], uncertain: true } },
    { label: "a page is left out", output: { ranges: [range(1, 1), range(3, 3)], uncertain: false } },
    { label: "two ranges share a page", output: { ranges: [range(1, 2), range(2, 3)], uncertain: false } },
    { label: "the last page is missing", output: { ranges: [range(1, 2)], uncertain: false } },
    { label: "a range is past the last page", output: { ranges: [range(1, 2), range(3, 4)], uncertain: false } },
    { label: "a range ends before it starts", output: { ranges: [range(1, 0), range(1, 3)], uncertain: false } },
    { label: "there are no ranges", output: { ranges: [], uncertain: false } },
  ])("keeps the PDF whole, without guessing boundaries, when $label", ({ output }) => {
    const split = splitFromOutput(output, 3, "model");
    expect(split).toEqual({ uncertain: expect.any(String), model: "model" });
    expect(documentRanges(split, 3)).toBeNull();
  });

  it("keeps a PDF whole when it has one document, or no document the split can name", () => {
    expect(documentRanges(splitFromOutput({ ranges: [range(1, 3)], uncertain: false }, 3, "m"), 3)).toBeNull();
    expect(documentRanges(splitFromOutput({ ranges: [range(1, 3, "other")], uncertain: false }, 3, "m"), 3)).toBeNull();
    // A cover sheet before the only document: the document is the pages after it.
    expect(documentRanges(splitFromOutput({ ranges: [range(1, 1, "other"), range(2, 3)], uncertain: false }, 3, "m"), 3)).toEqual([
      pages(2, 3),
    ]);
  });

  it("asks for ranges in page order, each a document or other pages", () => {
    expect(SPLIT_SCHEMA.required).toEqual(["ranges", "uncertain", "rotatedPages"]);
    const items = (SPLIT_SCHEMA.properties!.ranges as { items: { required: string[] } }).items;
    expect(items.required).toEqual(["firstPage", "lastPage", "kind", "description"]);
  });

  it("keeps the pages to turn upright, also when the boundaries are not clear, and leaves out an invalid direction", () => {
    const rotatedPages = [
      { page: 2, textReads: "bottom_to_top" },
      { page: 3, textReads: "diagonal" },
      { page: 4, textReads: "upside_down" },
      { page: 2, textReads: "top_to_bottom" },
    ] as never;
    expect(splitFromOutput({ ranges: [range(1, 3)], uncertain: false, rotatedPages }, 3, "m")).toMatchObject({
      rotations: [{ page: 2, rotation: 90 }],
    });
    expect(splitFromOutput({ ranges: [range(1, 3)], uncertain: true, rotatedPages }, 3, "m")).toMatchObject({
      uncertain: expect.any(String),
      rotations: [{ page: 2, rotation: 90 }],
    });
    expect(
      splitFromOutput({ ranges: [range(1, 4)], uncertain: false, rotatedPages: [{ page: 1, textReads: "top_to_bottom" }, { page: 4, textReads: "upside_down" }] }, 4, "m"),
    ).toMatchObject({ rotations: [{ page: 1, rotation: 270 }, { page: 4, rotation: 180 }] });
    // A split without pages to turn, also one from before rotations were asked, has none.
    expect(splitFromOutput({ ranges: [range(1, 3)], uncertain: false, rotatedPages: [] }, 3, "m")).not.toHaveProperty("rotations");
  });

  it("turns the pages of an excerpt upright, on top of the rotation they already have", async () => {
    const source = await PDFDocument.load(buildPdf({ pages: ["ORDER A", "ORDER A page 2", "ORDER B"] }));
    source.getPage(1).setRotation({ type: "degrees", angle: 270 } as never);
    const bytes = await source.save();
    const excerpt = await PDFDocument.load(
      await excerptPdf(bytes, pages(1, 2), [
        { page: 2, rotation: 90 },
        { page: 3, rotation: 180 },
      ]),
    );
    expect(excerpt.getPages().map((page) => page.getRotation().angle)).toEqual([0, 0]);
    const turned = await PDFDocument.load(await excerptPdf(bytes, pages(1, 1), [{ page: 1, rotation: 270 }]));
    expect(turned.getPage(0).getRotation().angle).toBe(270);
  });

  it("copies the pages of one document into a PDF of their own, with the same bytes each time", async () => {
    const pdf = buildPdf({ pages: ["INVOICE A", "INVOICE A page 2", "ORDER B"] });
    const excerpt = await excerptPdf(pdf, pages(1, 2));
    const read = await readPdfTextAndEmbeddedFiles(excerpt);
    expect(read.pageCount).toBe(2);
    expect(read.pages).toEqual(["INVOICE A", "INVOICE A page 2"]);
    expect(realFiles.sha256Hex(await excerptPdf(pdf, pages(1, 2)))).toBe(realFiles.sha256Hex(excerpt));
    expect((await readPdfTextAndEmbeddedFiles(await excerptPdf(pdf, pages(3, 3)))).pages).toEqual(["ORDER B"]);
  });

  it("copies the pages of a PDF that an owner password restricts, and refuses one that a password locks", async () => {
    const { PDFDocument } = await import("@cantoo/pdf-lib");
    const encrypted = async (passwords: { ownerPassword: string; userPassword: string }) => {
      const document = await PDFDocument.load(buildPdf({ pages: ["INVOICE A", "ORDER B"] }));
      document.encrypt(passwords);
      return document.save();
    };
    const restricted = await encrypted({ ownerPassword: "owner", userPassword: "" });
    // pdf.js reads it too, so the same PDF goes through every stage.
    expect((await readPdfTextAndEmbeddedFiles(restricted)).pages).toEqual(["INVOICE A", "ORDER B"]);
    expect((await readPdfTextAndEmbeddedFiles(await excerptPdf(restricted, pages(2, 2)))).pages).toEqual(["ORDER B"]);
    expect(excerptPdf(await encrypted({ ownerPassword: "owner", userPassword: "user" }), pages(1, 1))).rejects.toBeInstanceOf(
      PdfExcerptError,
    );
  });

  it("refuses a range outside the PDF, and a PDF it cannot read", async () => {
    const pdf = buildPdf({ pages: ["one", "two"] });
    expect(excerptPdf(pdf, pages(2, 3))).rejects.toBeInstanceOf(PdfExcerptError);
    expect(excerptPdf(Buffer.from("%PDF-1.7 damaged"), pages(1, 1))).rejects.toBeInstanceOf(PdfExcerptError);
  });

  it("names an excerpt after its file and its pages", () => {
    expect(excerptFilename("scan.PDF", pages(2, 3))).toBe("scan-pages-2-3.pdf");
    expect(excerptFilename("scan.pdf", pages(4, 4))).toBe("scan-page-4.pdf");
  });
});

describe("storable text", () => {
  it("replaces what PostgreSQL or XML refuses, in every string of a value", () => {
    expect(storableText("a\u0000b\u001Fc\td\ne\rf")).toBe("a\uFFFDb\uFFFDc\td\ne\rf");
    expect(storableText("lone \uD800 surrogate, pair \uD83D\uDE00")).toBe("lone \uFFFD surrogate, pair \uD83D\uDE00");
    const date = new Date();
    expect(storable<unknown>({ "k\u0000": ["x\u0000", 1, null, { y: "\u0000" }], date })).toEqual({
      "k\uFFFD": ["x\uFFFD", 1, null, { y: "\uFFFD" }],
      date,
    });
  });

  it("recognises a data exception of PostgreSQL, also when Drizzle wrapped it", () => {
    const wrapped = Object.assign(new Error("Failed query: update ..."), { cause: Object.assign(new Error("unsupported Unicode escape sequence"), { code: "22P05" }) });
    expect(isDataException(wrapped)).toBe(true);
    expect(isDataException(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    expect(isDataException(new Error("socket hang up"))).toBe(false);
  });
});

describe("parseIncomingXml", () => {
  it("parses XML with its format and type", () => {
    const format = getDocumentFormat("peppol-ubl-bis3-invoice")!;
    const parsed = parseIncomingXml(format, invoice.xml, format.supportedProcessIds[0]);
    expect(parsed.documentType.key).toBe("invoice");
  });

  it("throws with the recognised type when the document does not decode", () => {
    const format = getDocumentFormat("peppol-ubl-bis3-invoice")!;
    const broken = invoice.xml.replace(/<cbc:IssueDate>[^<]*<\/cbc:IssueDate>/, "<cbc:IssueDate>not a date</cbc:IssueDate>").replace(/<cac:InvoiceLine>[\s\S]*<\/cac:InvoiceLine>/, "");
    try {
      parseIncomingXml(format, broken, format.supportedProcessIds[0]);
      throw new Error("expected a decode error");
    } catch (error) {
      expect(error).toBeInstanceOf(IncomingXmlDecodeError);
      expect((error as InstanceType<typeof IncomingXmlDecodeError>).documentType.key).toBe("invoice");
    }
  });
});

describe("structured stage", () => {
  it("parses an XML file with its format, without a model", async () => {
    const outcome = await structuredStage.run(context({ bytes: invoice.xml, mediaType: "application/xml" }));
    expect(outcome).toMatchObject({ checkpoint: { method: "parsed", formatKey: "peppol-ubl-bis3-invoice", type: "invoice", xmlFileId: "file_1" } });
  });

  it("parses CII as well as UBL", async () => {
    const cii = sampleDocument("invoice", "cii-d22b-en16931");
    const outcome = await structuredStage.run(context({ bytes: cii.xml, mediaType: "application/xml" }));
    expect(outcome).toMatchObject({ checkpoint: { method: "parsed", type: "invoice" } });
  });

  it("fails XML that no format recognises, without falling back to AI", async () => {
    const outcome = await structuredStage.run(context({ bytes: UNKNOWN_XML, mediaType: "application/xml" }));
    expect(outcome).toMatchObject({ failure: { code: "unsupported_format" } });
  });

  it("fails XML that is not well-formed as unreadable", async () => {
    const outcome = await structuredStage.run(context({ bytes: "<Invoice><a></Invoice>", mediaType: "application/xml" }));
    expect(outcome).toMatchObject({ failure: { code: "file_unreadable" } });
  });

  it("fails XML of another type than the expected one", async () => {
    const creditNote = sampleDocument("creditNote");
    const outcome = await structuredStage.run(
      context({ bytes: creditNote.xml, mediaType: "application/xml", importRow: { expectedType: "invoice" } }),
    );
    expect(outcome).toMatchObject({ failure: { code: "type_mismatch", context: { detectedType: "creditNote" } } });
  });

  it("fails a type the receiving address does not accept", async () => {
    const outcome = await structuredStage.run(
      context({ bytes: invoice.xml, mediaType: "application/xml", importRow: { acceptedTypes: ["creditNote"] } }),
    );
    expect(outcome).toMatchObject({ failure: { code: "unsupported_document_type" } });
  });

  it("parses the XML embedded in a hybrid PDF and keeps it as a derived file", async () => {
    const cii = sampleDocument("invoice", "cii-d22b-en16931");
    const hybrid = buildPdf({ pages: ["Invoice"], attachments: [{ name: "factur-x.xml", content: cii.xml }] });
    const run = context({ bytes: hybrid, mediaType: "application/pdf" });
    const outcome = await structuredStage.run(run);
    expect(outcome).toMatchObject({ checkpoint: { method: "parsed", type: "invoice", xmlFileId: "file_derived_0" } });
    expect(derivedFiles[0].provenance).toEqual({ kind: "derived", operation: "unwrap", inputs: [{ fileId: "file_1", range: null }] });
    expect(run.result.locations).toEqual([
      { fileId: "file_1", role: "primary", range: null },
      { fileId: "file_derived_0", role: "supporting", range: null },
    ]);
  });

  it("sends a PDF without XML to the AI stages", async () => {
    expect(await structuredStage.run(context({ bytes: textPdf, mediaType: "application/pdf" }))).toEqual({ checkpoint: { method: null } });
  });

  it("fails a PDF that cannot be opened", async () => {
    const outcome = await structuredStage.run(context({ bytes: "%PDF-1.7 broken", mediaType: "application/pdf" }));
    expect(outcome).toMatchObject({ failure: { code: "file_unreadable" } });
  });
});

describe("text stage", () => {
  it("reads the text layer without a model call, and an empty one for a scanned PDF", async () => {
    const run = context({ bytes: scannedPdf, mediaType: "application/pdf", checkpoints: { structured: { method: null } } });
    expect(textStage.applies!(run)).toBe(true);
    const outcome = (await textStage.run(run)) as { checkpoint: { text: string; pageCount: number } };
    expect(outcome.checkpoint.text).toBe("");
    expect(outcome.checkpoint.pageCount).toBe(1);
  });

  it("stores and hashes the text with its control characters replaced", async () => {
    const pdf = buildPdf({ pages: ["Invoice number INV\u00000042"] });
    const run = context({ bytes: pdf, mediaType: "application/pdf", checkpoints: { structured: { method: null } } });
    const outcome = (await textStage.run(run)) as { checkpoint: { text: string; textHash: string } };
    expect(outcome.checkpoint.text).toBe("Invoice number INV\uFFFD0042");
    expect(outcome.checkpoint.textHash).toBe(realFiles.sha256Hex("Invoice number INV\uFFFD0042"));
  });

  it("fails a PDF over the page limit before any model call", async () => {
    const long = buildPdf({ pages: Array.from({ length: MAX_PDF_PAGES + 1 }, (_, page) => `Page ${page + 1}`) });
    const run = context({ bytes: long, mediaType: "application/pdf", checkpoints: { structured: { method: null } } });
    expect(await textStage.run(run)).toMatchObject({
      failure: { code: "page_limit_exceeded", context: { pageCount: MAX_PDF_PAGES + 1, maxPages: MAX_PDF_PAGES } },
    });
  });

  it("fails a PDF over the size limit without reading it", async () => {
    const run = context({ bytes: textPdf, mediaType: "application/pdf", checkpoints: { structured: { method: null } } });
    run.primaryFile.size = MAX_FILE_SIZE + 1;
    run.readFile = async () => {
      throw new Error("The file must not be read");
    };
    expect(await textStage.run(run)).toMatchObject({ failure: { code: "file_too_large", context: { maxSize: MAX_FILE_SIZE } } });
  });

  it("does not apply to a parsed result", () => {
    const run = context({ bytes: invoice.xml, mediaType: "application/xml", checkpoints: { structured: { method: "parsed" } as never } });
    expect(textStage.applies!(run)).toBe(false);
    expect(classifyStage.applies!(run)).toBe(false);
    expect(extractStage.applies!(run)).toBe(false);
  });
});

describe("classification", () => {
  const invoiceAnswer = () => ({ invoice: 0.9, creditNote: 0.05, none: 0.05 });

  it("gives Jev the text layer, not the PDF", async () => {
    const fake = fakeDecisionModel(invoiceAnswer);
    setIntakeDecisionModelFactory(() => fake.model);
    const result = await classifyPdf({ pdf: textPdf, text: "INVOICE 1", filename: "a.pdf", subject: "Invoice" });
    expect(result.probabilities.invoice).toBe(0.9);
    expect(fake.calls[0].state).toEqual([{ type: "json", value: { filename: "a.pdf", subject: "Invoice", text: "INVOICE 1" } }]);
    expect(fake.calls[0].options.map((option) => option.id)).toEqual([...aiIntakeTypes().map((type) => type.key), "other", "none"]);
  });

  it("classifies a scanned PDF with the extraction model", async () => {
    const model = fakeLanguageModel({ result: "Credit Note" });
    setIntakeLanguageModelFactory(() => model);
    const result = await classifyPdf({ pdf: scannedPdf, text: "", filename: "scan.pdf", subject: null });
    expect(result.probabilities).toEqual({ creditNote: 1 });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("is uncertain when the extraction model cannot tell the type of a scanned PDF", async () => {
    setIntakeLanguageModelFactory(() => fakeLanguageModel({ result: "Unclear" }));
    const result = await classifyPdf({ pdf: scannedPdf, text: "", filename: "scan.pdf", subject: null });
    expect(decideClassification(result, { expectedType: null, acceptedTypes: null })).toMatchObject({
      failure: { code: "classification_uncertain" },
    });
  });

  const decide = (probabilities: Record<string, number>, expectedType: string | null = null, acceptedTypes: string[] | null = null) =>
    decideClassification({ probabilities, model: "m" }, { expectedType, acceptedTypes });

  it("turns the probabilities into a type or a failure", () => {
    expect(decide({ invoice: 0.8, none: 0.2 })).toMatchObject({ type: { type: "invoice", probability: 0.8 } });
    expect(decide({ none: 0.9 })).toEqual({ ignored: "Not a business document" });
    expect(decide({ other: 0.7 })).toMatchObject({ failure: { code: "unsupported_document_type" } });
    expect(decide({ invoice: 0.4, creditNote: 0.35 })).toMatchObject({ failure: { code: "classification_uncertain" } });
    expect(decide({ invoice: 0.9 }, null, ["creditNote"])).toMatchObject({ failure: { code: "unsupported_document_type" } });
  });

  it("holds an expected type as a constraint", () => {
    expect(decide({ creditNote: 0.9 }, "invoice")).toMatchObject({ failure: { code: "type_mismatch", context: { detectedType: "creditNote" } } });
    expect(decide({ none: 0.9 }, "invoice")).toMatchObject({ failure: { code: "type_mismatch", context: { detectedType: null } } });
    expect(decide({ invoice: 0.3, creditNote: 0.3 }, "invoice")).toMatchObject({ type: { type: "invoice" } });
  });

  it("describes each type to the classifier, so that an order or a delivery note is not taken for an invoice", async () => {
    const fake = fakeDecisionModel(() => ({ despatchAdvice: 0.85, invoice: 0.1, none: 0.05 }));
    setIntakeDecisionModelFactory(() => fake.model);
    const result = await classifyPdf({ pdf: textPdf, text: "PAKBON DN-2026-118", filename: "pakbon.pdf", subject: null });
    const request = fake.calls[0];
    const descriptions = Object.fromEntries(request.options.map((option) => [option.id, option.description]));
    expect(descriptions.invoice).toContain("asks the buyer to pay");
    expect(descriptions.order).toContain("purchase order");
    expect(descriptions.despatchAdvice).toContain("delivery note");
    expect(descriptions.orderResponse).toBeUndefined();
    expect(request.instructions).toContain("A document that asks for payment is not the same as a document that orders or delivers goods");
    expect(request.instructions).not.toContain("such as an order, a delivery note");
    expect(decideClassification(result, { expectedType: null, acceptedTypes: null })).toMatchObject({
      type: { type: "despatchAdvice", probability: 0.85 },
    });
  });

  it("gives Jev the descriptions as the criteria of the options", async () => {
    const calls: { questions: Record<string, { criteria: Record<string, unknown> }> }[] = [];
    const jev = decisionModelOver(
      {
        specificationVersion: "v4",
        provider: "fake",
        modelId: "fake-jev",
        supportedQuestionTypes: ["choice"],
        doDecide: async (options: never) => {
          calls.push(options);
          return {
            answers: { answer: { type: "choice", choice: "Order", probabilities: { Order: 0.9, Invoice: 0.1 } } },
            warnings: [],
          };
        },
      } as never,
      "fake-jev",
    );
    const result = await jev.decide(
      {
        state: [{ type: "text", text: "PURCHASE ORDER" }],
        instructions: "Which document?",
        options: [
          { id: "order", label: "Order", description: "The buyer orders goods." },
          { id: "invoice", label: "Invoice" },
        ],
      },
      {},
    );
    expect(calls[0].questions.answer.criteria).toEqual({ Order: "The buyer orders goods.", Invoice: null });
    expect(result.probabilities).toEqual({ order: 0.9, invoice: 0.1 });
  });

  it("gives the extraction model the description of each option for a scanned PDF", async () => {
    const model = fakeLanguageModel({ result: "Order" });
    setIntakeLanguageModelFactory(() => model);
    const result = await classifyPdf({ pdf: scannedPdf, text: "", filename: "scan.pdf", subject: null });
    expect(result.probabilities).toEqual({ order: 1 });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("- Order: The buyer orders goods or services from the seller");
    expect(prompt).toContain("- Despatch Advice: The party that sends goods lists what it delivers");
  });

  it("decides on an order or a delivery note like on any other type", () => {
    expect(decide({ order: 0.8, invoice: 0.15 })).toMatchObject({ type: { type: "order", probability: 0.8 } });
    expect(decide({ despatchAdvice: 0.9 }, "invoice")).toMatchObject({
      failure: { code: "type_mismatch", context: { detectedType: "despatchAdvice", expectedType: "invoice" } },
    });
    expect(decide({ order: 0.9 }, null, ["invoice", "creditNote"])).toMatchObject({
      failure: { code: "unsupported_document_type", context: { detectedType: "order" } },
    });
  });

  it("records the model call as an attempt", async () => {
    setIntakeDecisionModelFactory(() => fakeDecisionModel(invoiceAnswer).model);
    const run = context({ bytes: textPdf, mediaType: "application/pdf", checkpoints: { structured: { method: null }, text: { text: "x", pageCount: 1, textHash: "h" } } });
    expect(await classifyStage.run(run)).toMatchObject({ checkpoint: { type: "invoice" } });
    expect(run.attempts).toEqual([
      expect.objectContaining({
        stage: "classify",
        purpose: "classify",
        model: "fake-decision-model",
        status: "succeeded",
        inputTokens: 100,
        costUsd: 0.0001,
        generationId: "gen_decision",
      }),
    ]);
  });

  it("records the model that classifies a scan also when its call fails", async () => {
    setIntakeLanguageModelFactory(() => forbiddenLanguageModel());
    const run = context({ bytes: scannedPdf, mediaType: "application/pdf", checkpoints: { structured: { method: null }, text: { text: "", pageCount: 1, textHash: "h" } } });
    await expect(classifyStage.run(run)).rejects.toThrow("must not be called");
    expect(run.attempts).toEqual([
      expect.objectContaining({ stage: "classify", purpose: "classify", model: EXTRACTION_MODEL_ID, status: "failed" }),
    ]);
  });
});

describe("model call errors", () => {
  const apiError = (statusCode: number) =>
    new APICallError({ message: `HTTP ${statusCode}`, url: "https://gateway.example", requestBodyValues: {}, statusCode });
  const run = () => context({ bytes: textPdf, mediaType: "application/pdf" });
  const extractCall = { stage: "extract", purpose: "extract", model: EXTRACTION_MODEL_ID } as const;

  it("fails the result at once when the model service refuses the request", async () => {
    for (const statusCode of [400, 413, 415, 422]) {
      const attempt = run();
      const call = withAttempt(attempt, extractCall, async () => {
        throw apiError(statusCode);
      });
      await expect(call).rejects.toBeInstanceOf(PermanentStageError);
      await expect(call).rejects.toMatchObject({ failure: { code: "input_rejected", context: { stage: "extract", statusCode } } });
      expect(attempt.attempts).toEqual([
        expect.objectContaining({
          stage: "extract",
          purpose: "extract",
          model: EXTRACTION_MODEL_ID,
          status: "failed",
          statusCode,
          error: `HTTP ${statusCode}`,
        }),
      ]);
    }
  });

  it("leaves service, rate limit and account errors to the retry schedule", async () => {
    for (const error of [apiError(429), apiError(503), apiError(401), apiError(404), new Error("fetch failed")]) {
      const call = withAttempt(run(), { stage: "classify", purpose: "classify", model: "m" }, async () => {
        throw error;
      });
      await expect(call).rejects.toBe(error);
    }
  });

  it("records a call that its own timeout aborted as timed out", async () => {
    const attempt = run();
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    await expect(
      withAttempt(attempt, extractCall, async () => {
        throw timeout;
      }),
    ).rejects.toBe(timeout);
    expect(attempt.attempts).toEqual([expect.objectContaining({ model: EXTRACTION_MODEL_ID, status: "timed_out", statusCode: null })]);
  });

  it("records the gateway's id of a failed call", async () => {
    const attempt = run();
    const error = Object.assign(new Error("Internal server error [gen_failed]"), { statusCode: 500, generationId: "gen_failed" });
    await expect(withAttempt(attempt, extractCall, async () => Promise.reject(error))).rejects.toBe(error);
    expect(attempt.attempts).toEqual([
      expect.objectContaining({ status: "failed", statusCode: 500, generationId: "gen_failed" }),
    ]);
  });
});

describe("model usage", () => {
  it("reads the cost, the generation id and the provider that the gateway reports", () => {
    expect(gatewayUsage({ gateway: { cost: "0.0045405", generationId: "gen_1", routing: { finalProvider: "bedrock" } } })).toEqual({
      costUsd: 0.0045405,
      generationId: "gen_1",
      provider: "bedrock",
    });
    expect(gatewayUsage({ gateway: { cost: 0.5, routing: { resolvedProvider: "anthropic" } } })).toEqual({
      costUsd: 0.5,
      generationId: null,
      provider: "anthropic",
    });
  });

  it("leaves out what the gateway does not report, or reports in a form it cannot read", () => {
    const unknown = { costUsd: null, generationId: null, provider: null };
    expect(gatewayUsage(undefined)).toEqual(unknown);
    expect(gatewayUsage({ anthropic: { cost: "1" } })).toEqual(unknown);
    expect(gatewayUsage({ gateway: { cost: "", generationId: 1, routing: "anthropic" } })).toEqual(unknown);
    expect(gatewayUsage({ gateway: { cost: "free" } })).toEqual(unknown);
  });
});

describe("running a result", () => {
  const run = () => context({ bytes: textPdf, mediaType: "application/pdf", checkpoints: { structured: { method: null } } });
  beforeEach(() => {
    savedCheckpoints.length = 0;
    publishedFailures.length = 0;
    saveError = null;
  });

  it("makes what a stage returns storable before the next stage reads it or it is saved", async () => {
    const decision = fakeDecisionModel(() => ({ invoice: 0.95 }));
    setIntakeDecisionModelFactory(() => ({ ...decision.model, id: "decision\u0000model" }));
    setIntakeLanguageModelFactory(() => null);
    const result = run();
    await expect(runResult(result)).rejects.toThrow("No extraction model is configured");
    expect(result.checkpoints.classify).toMatchObject({ model: "decision\uFFFDmodel" });
    expect(savedCheckpoints.at(-1)!.classify).toMatchObject({ model: "decision\uFFFDmodel" });
  });

  it("fails the result at once when the database refuses a value, instead of retrying it", async () => {
    saveError = Object.assign(new Error("Failed query: update ..."), {
      cause: Object.assign(new Error("unsupported Unicode escape sequence"), { code: "22P05" }),
    });
    await runResult(run());
    expect(publishedFailures).toEqual([{ code: "input_rejected", message: expect.any(String), context: { stage: "text" } }]);
  });

  it("publishes the failure that plan gave a result, without running a stage", async () => {
    const refused = { code: "input_rejected", message: "Refused", context: { stage: "split", statusCode: 400 } };
    const result = context({ bytes: textPdf, mediaType: "application/pdf", checkpoints: { plan: { failure: refused } } });
    await runResult(result);
    expect(publishedFailures).toEqual([refused]);
    expect(result.checkpoints.structured).toBeUndefined();
  });

  it("leaves any other database error to the retry schedule", async () => {
    saveError = new Error("Connection terminated unexpectedly");
    await expect(runResult(run())).rejects.toBe(saveError);
    expect(publishedFailures).toEqual([]);
  });
});

describe("pairing", () => {
  const xml = { documentType: invoice.documentType, document: invoice.document };

  it("pairs a PDF whose text shows the number, date, payable amount and seller VAT number", () => {
    expect(isSameMessage(xml, { sha256: "other", text: invoiceViewText(invoice.document, invoice.number) })).toBe(true);
  });

  it("pairs a PDF that prints the issue date with the name of the month", () => {
    const [year, month, day] = String(invoice.document.issueDate).split("-");
    const numeric = `Date: ${day}/${month}/${year}`;
    const view = invoiceViewText(invoice.document, invoice.number);
    const english = new Date(`${invoice.document.issueDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    const german = new Date(`${invoice.document.issueDate}T00:00:00Z`).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    expect(isSameMessage(xml, { sha256: "other", text: view.replace(numeric, `Date: ${english}`) })).toBe(true);
    expect(isSameMessage(xml, { sha256: "other", text: view.replace(numeric, `Datum: ${german}`) })).toBe(true);
    expect(isSameMessage(xml, { sha256: "other", text: view.replace(numeric, `Date: 31 ${english.split(" ")[1]} 1999`) })).toBe(false);
  });

  it("does not pair on the document number alone", () => {
    expect(isSameMessage(xml, { sha256: "other", text: `Invoice ${invoice.number}` })).toBe(false);
  });

  it("does not pair a scanned PDF, which has no text to prove it", () => {
    expect(isSameMessage(xml, { sha256: "other", text: "" })).toBe(false);
  });

  it("pairs a PDF whose bytes the XML embeds", () => {
    const pdf = Buffer.from("%PDF-1.7 view");
    const embedding = {
      ...xml,
      document: { ...invoice.document, attachments: [{ mimeCode: "application/pdf", embeddedDocument: pdf.toString("base64") }] },
    };
    expect(isSameMessage(embedding, { sha256: realFiles.sha256Hex(pdf), text: "" })).toBe(true);
  });
});

describe("extraction schema", () => {
  it("wraps the document schema of every AI intake type, without the fields a model must not fill", () => {
    for (const documentType of aiIntakeTypes()) {
      const schema = extractionSchema(documentType) as { properties: Record<string, any>; required: string[] };
      expect(schema.required).toEqual(["document", "findings", "multipleDocuments"]);
      expect(schema.properties.document.properties).toBeDefined();
      expect(schema.properties.document.properties.attachments).toBeUndefined();
      expect(JSON.stringify(schema)).not.toContain('"examples"');
    }
  });

  it("covers the invoice and credit note types, the order and the despatch advice, but not the order response", () => {
    const keys = aiIntakeTypes().map((type) => type.key);
    expect(keys).toEqual(expect.arrayContaining(["invoice", "creditNote", "order", "despatchAdvice"]));
    expect(keys).not.toContain("orderResponse");
    expect(Object.keys((extractionSchema(getDocumentType("despatchAdvice")!) as any).properties.document.properties)).not.toContain("totals");
  });

  it.each(["invoice", "creditNote", "order", "despatchAdvice"])("requires the quantity of each line of %s, without a default", (type) => {
    const schema = extractionSchema(getDocumentType(type)!) as { $defs: Record<string, any> };
    const lines = Object.values(schema.$defs).filter((definition) => definition.properties?.quantity);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.required).toContain("quantity");
      expect(line.properties.quantity).not.toHaveProperty("default");
    }
  });
});

/** Run extract and check for a classified PDF, with the given model outputs. */
/** What a result is read from in `extractAndCheck`: a PDF by default. */
type Source = { bytes: Buffer | string; mediaType: string; filename?: string; text: string };

async function extractAndCheck(
  type: string,
  outputs: unknown[],
  importRow: Partial<Import> = {},
  source: Source = { bytes: textPdf, mediaType: "application/pdf", text: "" },
) {
  const model = fakeLanguageModel(...outputs);
  setIntakeLanguageModelFactory(() => model);
  const run = context({
    bytes: source.bytes,
    mediaType: source.mediaType,
    filename: source.filename,
    importRow,
    checkpoints: {
      structured: { method: null },
      text: { text: source.text, ...(source.mediaType === "application/pdf" ? { pageCount: 1 } : {}), textHash: "h" },
      classify: { type, probability: 0.9, probabilities: {}, model: "m" },
    },
  });
  const extracted = await extractStage.run(run);
  if (!("checkpoint" in extracted)) {
    return { outcome: extracted, model, run };
  }
  run.checkpoints.extract = extracted.checkpoint as never;
  return { outcome: await checkStage.run(run), model, run };
}

describe("extract and check", () => {
  it.each(SAMPLE_TYPES)("runs the generic stages for %s", async (type) => {
    const sample = sampleDocument(type);
    const { outcome, model } = await extractAndCheck(type, [{ document: sample.document, findings: [], multipleDocuments: false }]);
    expect(outcome).toMatchObject({ checkpoint: { document: expect.any(Object) } });
    expect(model.doGenerateCalls).toHaveLength(1);
    const call = model.doGenerateCalls[0];
    expect(JSON.stringify(call.prompt)).toContain("application/pdf");
    // The rules of the billing class come with the rules for every type.
    expect(JSON.stringify(call.prompt)).toContain("Use VAT category S only with a rate above 0.");
    expect(call.responseFormat).toMatchObject({ type: "json" });
  });

  it("keeps the model's findings, pointing into the document content", async () => {
    const { outcome } = await extractAndCheck("invoice", [
      {
        document: invoice.document,
        findings: [
          { pointer: "/invoiceNumber", code: "uncertain_value", message: "Hard to read." },
          { pointer: "/document/seller/name", code: "uncertain_value", message: "Small print." },
          { pointer: "document", code: "missing_value", message: "No page 2." },
        ],
        multipleDocuments: false,
      },
    ]);
    const findings = (outcome as { checkpoint: { findings: { pointer: string; [key: string]: unknown }[] } }).checkpoint.findings;
    expect(findings).toContainEqual({
      code: "uncertain_value",
      severity: "warning",
      scope: "extraction",
      message: "Hard to read.",
      pointer: "/content/invoiceNumber",
    });
    // A pointer that starts with the document property of the output points into the content.
    expect(findings.map((finding) => finding.pointer)).toEqual(
      expect.arrayContaining(["/content/seller/name", "/content"]),
    );
  });

  it("fails a PDF with more than one document", async () => {
    const { outcome } = await extractAndCheck("invoice", [{ document: invoice.document, findings: [], multipleDocuments: true }]);
    expect(outcome).toMatchObject({ failure: { code: "multiple_messages_detected" } });
  });

  it("repairs an output that does not parse once", async () => {
    const { outcome, model } = await extractAndCheck("invoice", [
      { document: { ...invoice.document, issueDate: "15/01/2026" }, findings: [], multipleDocuments: false },
      { document: invoice.document, findings: [], multipleDocuments: false },
    ]);
    expect(outcome).toMatchObject({ checkpoint: { document: expect.any(Object) } });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("has these problems");
  });

  it("fails an output that still does not parse after three repairs", async () => {
    const invalid = { document: { ...invoice.document, lines: [] }, findings: [], multipleDocuments: false };
    const { outcome, model, run } = await extractAndCheck("invoice", [invalid, invalid, invalid, invalid]);
    expect(outcome).toMatchObject({ failure: { code: "extraction_invalid", issues: [expect.objectContaining({ pointer: "/content/lines" })] } });
    expect(model.doGenerateCalls).toHaveLength(1 + MAX_REPAIR_CALLS);
    expect(run.progressCalls).toBe(MAX_REPAIR_CALLS);
  });

  it("reads a document that the model wrote as a JSON string", async () => {
    const finding = { pointer: "/invoiceNumber", code: "uncertain_value", message: "Hard to read." };
    const { outcome, model } = await extractAndCheck("invoice", [
      { document: JSON.stringify(invoice.document), findings: [], multipleDocuments: false },
    ]);
    expect(outcome).toMatchObject({ checkpoint: { document: { invoiceNumber: invoice.number } } });
    expect(model.doGenerateCalls).toHaveLength(1);

    // The rest of the output can follow the document in the same string.
    const { outcome: withRest, run } = await extractAndCheck("invoice", [
      {
        document: `${JSON.stringify(invoice.document)},"findings":[${JSON.stringify(finding)},{"pointer":1}]}`,
        findings: [],
        multipleDocuments: false,
      },
    ]);
    expect(run.checkpoints.extract).toMatchObject({ document: { invoiceNumber: invoice.number } });
    expect((withRest as { checkpoint: { findings: unknown[] } }).checkpoint.findings).toContainEqual(
      expect.objectContaining({ code: "uncertain_value", pointer: "/content/invoiceNumber" }),
    );
  });

  it("reads a document string whose findings follow it without the closing brace, and a whole output written into the document", async () => {
    const finding = { pointer: "/document/invoiceNumber", code: "uncertain_value", message: "Hard to read." };
    const { run } = await extractAndCheck("invoice", [
      { document: `${JSON.stringify(invoice.document)},"findings":[${JSON.stringify(finding)}]`, findings: [], multipleDocuments: false },
    ]);
    expect(run.checkpoints.extract).toMatchObject({
      document: { invoiceNumber: invoice.number },
      findings: [expect.objectContaining({ pointer: "/content/invoiceNumber" })],
    });

    // Without the last brace of the document, and nothing after it.
    const json = JSON.stringify(invoice.document);
    const { run: unclosed } = await extractAndCheck("invoice", [{ document: json.slice(0, -1), findings: [], multipleDocuments: false }]);
    expect(unclosed.checkpoints.extract).toMatchObject({ document: { invoiceNumber: invoice.number } });
    // Cut off in a list: braces are not enough, and the output goes to the repair as it is.
    expect(withClosedObjects('{"a":1,"lines":[{"b":2}')).toBe('{"a":1,"lines":[{"b":2}');
    expect(withClosedObjects('{"a":"x}","b":{"c":[1]')).toBe('{"a":"x}","b":{"c":[1]}}');
    expect(withClosedObjects('{"a":"say \\"hi')).toBe('{"a":"say \\"hi');

    const { run: nested, model } = await extractAndCheck("invoice", [
      { document: { document: invoice.document, findings: [finding] }, findings: [], multipleDocuments: false },
    ]);
    expect(nested.checkpoints.extract).toMatchObject({
      document: { invoiceNumber: invoice.number },
      findings: [expect.objectContaining({ pointer: "/content/invoiceNumber" })],
    });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("repairs an output without a document", async () => {
    const { outcome, model } = await extractAndCheck("invoice", [
      { findings: [], multipleDocuments: false },
      { document: invoice.document, findings: [], multipleDocuments: false },
    ]);
    expect(outcome).toMatchObject({ checkpoint: { document: expect.any(Object) } });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("has these problems");
  });

  it("repairs a string that is not a document", async () => {
    const { outcome, model } = await extractAndCheck("invoice", [
      { document: "not a document", findings: [], multipleDocuments: false },
      { document: invoice.document, findings: [], multipleDocuments: false },
    ]);
    expect(outcome).toMatchObject({ checkpoint: { document: expect.any(Object) } });
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("writes one VAT breakdown per category and rate", async () => {
    const { lines, vat, totals } = invoice.document;
    const deposit = (netAmount: string) => ({
      ...lines[0],
      name: "Crate",
      netPriceAmount: netAmount.replace("-", ""),
      quantity: netAmount.startsWith("-") ? "-1" : "1",
      netAmount,
      vat: { category: "Z", percentage: "0" },
    });
    const document = {
      ...invoice.document,
      lines: [...lines, deposit("120.00"), deposit("-40.00")],
      vat: {
        ...vat,
        subtotals: [
          ...vat.subtotals,
          { category: "Z", percentage: "0", taxableAmount: "120.00", vatAmount: "0.00", exemptionReason: "Deposit" },
          { category: "Z", percentage: "0.00", taxableAmount: "-40.00", vatAmount: "0.00", exemptionReason: "Deposit returned" },
        ],
      },
      totals: {
        ...totals,
        linesAmount: totals.linesAmount && (Number(totals.linesAmount) + 80).toFixed(2),
        taxExclusiveAmount: (Number(totals.taxExclusiveAmount) + 80).toFixed(2),
        taxInclusiveAmount: (Number(totals.taxInclusiveAmount) + 80).toFixed(2),
        payableAmount: totals.payableAmount && (Number(totals.payableAmount) + 80).toFixed(2),
      },
    };
    const { outcome } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    const checked = (outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document;
    expect(checked.vat.subtotals).toHaveLength(vat.subtotals.length + 1);
    expect(checked.vat.subtotals.at(-1)).toMatchObject({
      category: "Z",
      taxableAmount: "80.00",
      vatAmount: "0.00",
      exemptionReason: "Deposit; Deposit returned",
    });
  });

  it("writes registration numbers and unit codes in the form the formats require", async () => {
    const document = {
      ...invoice.document,
      seller: { ...invoice.document.seller, vatNumber: "BE 0403.201.185", enterpriseNumber: "0403.201.185" },
      lines: invoice.document.lines.map((line: Record<string, unknown>, index: number) => ({
        ...line,
        unitCode: ["kgm", "H87", "FF"][index % 3],
      })),
    };
    const { outcome } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    const checked = (outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document;
    expect(checked.seller).toMatchObject({ vatNumber: "BE0403201185", enterpriseNumber: "0403201185" });
    // FF is a valid code (hundred cubic metre), so it stays.
    expect(checked.lines.map((line: { unitCode: string }) => line.unitCode)).toEqual(
      document.lines.map((_: unknown, index: number) => ["KGM", "H87", "FF"][index % 3]),
    );
  });

  it("empties a placeholder that the model wrote for a value that is not printed", async () => {
    const document = { ...invoice.document, buyer: { ...invoice.document.buyer, street: "<UNKNOWN>", city: "N/A" } };
    const { outcome } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    const checked = (outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document;
    expect(checked.buyer).toMatchObject({ street: "", city: "" });
  });

  it("empties a required text that the model wrote as null, without a repair", async () => {
    const document = { ...invoice.document, buyer: { ...invoice.document.buyer, street: null } };
    const { outcome, model } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    expect(model.doGenerateCalls).toHaveLength(1);
    expect((outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document.buyer.street).toBe("");
  });

  it("leaves out an optional object that states nothing, for every type, without a repair", async () => {
    const document = {
      ...invoice.document,
      billingPeriod: { startDate: null, endDate: "" },
      delivery: { date: null, location: { country: "" } },
      lines: invoice.document.lines.map((line: Record<string, unknown>) => ({ ...line, standardId: { scheme: "", identifier: "" } })),
    };
    const { outcome, model } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    expect(model.doGenerateCalls).toHaveLength(1);
    const checked = (outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document;
    expect(checked).toMatchObject({ billingPeriod: null, delivery: null, lines: [expect.objectContaining({ standardId: null })] });
  });

  it("keeps a required object that states nothing, so the schema reports it", async () => {
    const empty = { document: { ...invoice.document, buyer: { name: "", street: "", city: "", postalZone: "", country: "" } }, findings: [], multipleDocuments: false };
    const { outcome } = await extractAndCheck("invoice", [empty, empty, empty, empty]);
    expect(outcome).toMatchObject({ failure: { code: "extraction_invalid", issues: [expect.objectContaining({ pointer: "/content/buyer/country" })] } });
  });

  it("repairs a document without its sender, and sends it to the escalation model when the repair has none either", async () => {
    const noSender = {
      document: { ...invoice.document, seller: { name: "", street: "", city: "", postalZone: "", country: "" } },
      findings: [],
      multipleDocuments: false,
    };
    const { outcome, model } = await extractAndCheck("invoice", [noSender, consistent]);
    expect(outcome).toMatchObject({ checkpoint: { document: { seller: { name: invoice.document.seller.name } } } });
    expect(model.doGenerateCalls).toHaveLength(2);

    const standard = fakeLanguageModel(noSender, noSender);
    const escalation = fakeLanguageModel(consistent);
    setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : standard));
    const run = context({
      bytes: textPdf,
      mediaType: "application/pdf",
      checkpoints: {
        structured: { method: null },
        text: { text: invoiceText, pageCount: 1, textHash: "h" },
        classify: { type: "invoice", probability: 0.9, probabilities: {}, model: "m" },
      },
    });
    run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
    expect(await checkStage.run(run)).toMatchObject({ checkpoint: { document: { seller: { name: invoice.document.seller.name } } } });
    expect(standard.doGenerateCalls).toHaveLength(2);
    expect(escalation.doGenerateCalls).toHaveLength(1);
  });

  it("fails a document without its number as missing evidence, without a repair, also when it does not parse", async () => {
    const document = { ...invoice.document, invoiceNumber: "", lines: [] };
    const { outcome, model } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_document_number" }] } });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("asks the model to copy the printed totals when they are missing, and publishes the repair", async () => {
    const { totals: _totals, ...withoutTotals } = invoice.document;
    const { outcome, model } = await extractAndCheck("invoice", [
      { document: withoutTotals, findings: [], multipleDocuments: false },
      { document: invoice.document, findings: [], multipleDocuments: false },
    ]);
    const document = (outcome as { checkpoint: { document: Record<string, any> } }).checkpoint.document;
    expect(document.totals.payableAmount).toBe(invoice.document.totals.payableAmount);
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("totals: The totals are missing. Copy the totals that the document prints");
  });

  it("fails empty totals as missing evidence after the repairs", async () => {
    const document = { ...invoice.document, totals: { taxExclusiveAmount: "", taxInclusiveAmount: null, payableAmount: null } };
    const empty = { document, findings: [], multipleDocuments: false };
    const { outcome, model } = await extractAndCheck("invoice", [empty, empty, empty, empty]);
    expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_payable_amount" }] } });
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("totals: The totals are missing.");
  });

  /** The sample invoice with its one line at another amount, which its quantity and price do not give. */
  const misread = (netAmount: string) => ({
    document: { ...invoice.document, lines: [{ ...invoice.document.lines[0], netAmount }] },
    findings: [],
    multipleDocuments: false,
  });
  const consistent = { document: invoice.document, findings: [], multipleDocuments: false };

  it("does not encode or validate an extracted document", async () => {
    const { outcome } = await extractAndCheck("invoice", [consistent]);
    expect(validatedXml).toHaveLength(0);
    expect(outcome).toEqual({ checkpoint: { document: expect.any(Object), findings: [] } });
  });

  it("repairs a document whose amounts do not add up, pointing at the values", async () => {
    const { outcome, model } = await extractAndCheck("invoice", [misread("90.00"), consistent]);
    expect(outcome).toEqual({ checkpoint: { document: expect.objectContaining({ invoiceNumber: invoice.number }), findings: [] } });
    expect(model.doGenerateCalls).toHaveLength(2);
    const repairPrompt = JSON.stringify(model.doGenerateCalls[1].prompt);
    expect(repairPrompt).toContain("/lines/0/netAmount: The line amount is 90.00, but quantity 2 × price 50.00 gives 100.00.");
    expect(repairPrompt).toContain("Keep a value that the document prints in the field where it belongs");
  });

  it("publishes a document whose amounts still do not add up after the repairs, with findings", async () => {
    const { outcome, model } = await extractAndCheck("invoice", [misread("90.00"), misread("95.00"), misread("90.00")]);
    expect(model.doGenerateCalls).toHaveLength(1 + MAX_REPAIR_CALLS);
    const findings = (outcome as { checkpoint: { findings: Record<string, unknown>[] } }).checkpoint.findings;
    expect(findings).toContainEqual({
      code: "inconsistent_amounts",
      severity: "warning",
      scope: "business",
      message: "The line amount is 90.00, but quantity 2 × price 50.00 gives 100.00.",
      pointer: "/content/lines/0/netAmount",
    });
  });

  it("keeps the output with the fewest discrepancies when a repair makes it worse", async () => {
    const broken = { document: { ...invoice.document, lines: [] }, findings: [], multipleDocuments: false };
    const { outcome, model } = await extractAndCheck("invoice", [misread("90.00"), broken, broken, broken]);
    expect(model.doGenerateCalls).toHaveLength(1 + MAX_REPAIR_CALLS);
    expect(outcome).toMatchObject({ checkpoint: { document: { lines: [{ netAmount: "90.00" }] } } });
  });

  it("corrects a base quantity without a repair call, and reports the correction", async () => {
    const perHundred = {
      ...consistent,
      document: { ...invoice.document, lines: [{ ...invoice.document.lines[0], quantity: "200", baseQuantity: null }] },
    };
    const { outcome, model } = await extractAndCheck("invoice", [perHundred]);
    expect(model.doGenerateCalls).toHaveLength(1);
    const checkpoint = (outcome as { checkpoint: { document: Record<string, any>; findings: { code: string }[] } }).checkpoint;
    expect(checkpoint.document.lines[0].baseQuantity).toBe("100");
    expect(checkpoint.findings.map((finding) => finding.code)).toEqual(["corrected_value"]);
  });

  it("asks for an empty string instead of a placeholder for a value that is not printed", async () => {
    const { model } = await extractAndCheck("invoice", [consistent]);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("Write an empty string, never null, for a required text field whose value is not printed");
    expect(prompt).toContain("Never write a placeholder such as <UNKNOWN>");
  });

  it("reads an output without lines again with the escalation model, without a repair", async () => {
    const unread = { document: { ...invoice.document, lines: [] }, findings: [], multipleDocuments: false };
    const standard = fakeLanguageModel(unread);
    const escalation = fakeLanguageModel(consistent);
    setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : standard));
    const run = context({
      bytes: textPdf,
      mediaType: "application/pdf",
      checkpoints: {
        structured: { method: null },
        text: { text: invoiceText, pageCount: 1, textHash: "h" },
        classify: { type: "invoice", probability: 0.9, probabilities: {}, model: "m" },
      },
    });
    run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
    expect(await checkStage.run(run)).toMatchObject({ checkpoint: { document: { invoiceNumber: invoice.number } } });
    expect(standard.doGenerateCalls).toHaveLength(1);
    expect(escalation.doGenerateCalls).toHaveLength(1);
    // A new reading: the empty output and its problems are not in the prompt.
    expect(JSON.stringify(escalation.doGenerateCalls[0].prompt)).not.toContain("has these problems");
    expect(run.attempts).toEqual([
      expect.objectContaining({ stage: "extract", purpose: "extract", model: EXTRACTION_MODEL_ID }),
      expect.objectContaining({ stage: "check", purpose: "reread", model: ESCALATION_MODEL_ID }),
    ]);
    expect(escalation.doGenerateCalls[0].providerOptions).toMatchObject({ gateway: { tags: ["intake", "intake:reread"] } });
  });

  it("sends an output that still does not parse after a repair to the escalation model", async () => {
    const invalid = { document: { ...invoice.document, issueDate: "15/01/2026" }, findings: [], multipleDocuments: false };
    const standard = fakeLanguageModel(invalid, invalid);
    const escalation = fakeLanguageModel(consistent);
    setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : standard));
    const run = context({
      bytes: textPdf,
      mediaType: "application/pdf",
      checkpoints: {
        structured: { method: null },
        text: { text: invoiceText, pageCount: 1, textHash: "h" },
        classify: { type: "invoice", probability: 0.9, probabilities: {}, model: "m" },
      },
    });
    run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
    const outcome = await checkStage.run(run);
    expect(outcome).toMatchObject({ checkpoint: { document: { invoiceNumber: invoice.number } } });
    expect(standard.doGenerateCalls).toHaveLength(2);
    expect(escalation.doGenerateCalls).toHaveLength(1);
    expect(JSON.stringify(escalation.doGenerateCalls[0].prompt)).toContain("has these problems");
    expect(
      (run.attempts as { stage: string; purpose: string; model: string }[]).map((attempt) => [attempt.stage, attempt.purpose, attempt.model]),
    ).toEqual([
      ["extract", "extract", EXTRACTION_MODEL_ID],
      ["check", "repair", EXTRACTION_MODEL_ID],
      ["check", "repair", ESCALATION_MODEL_ID],
    ]);
    expect(escalation.doGenerateCalls[0].providerOptions).toMatchObject({ gateway: { tags: ["intake", "intake:repair"] } });
  });

  it("does not read a document with a text layer again for an uncertain value of a line other than its quantity", async () => {
    const uncertain = {
      ...consistent,
      findings: [{ pointer: "/lines/0/name", code: "uncertain_value", message: "Small print." }],
    };
    // The standard model can repair the totals that the text layer does not show; it is not read again.
    const model = fakeLanguageModel(uncertain, uncertain);
    setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? forbiddenLanguageModel() : model));
    const run = context({
      bytes: textPdf,
      mediaType: "application/pdf",
      checkpoints: {
        structured: { method: null },
        text: { text: "INVOICE", pageCount: 1, textHash: "h" },
        classify: { type: "invoice", probability: 0.9, probabilities: {}, model: "m" },
      },
    });
    run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
    expect(await checkStage.run(run)).toMatchObject({ checkpoint: { document: { invoiceNumber: invoice.number } } });
  });

  it("fails a document without the minimum evidence", async () => {
    const { totals: _totals, ...withoutTotals } = invoice.document;
    const output = { document: withoutTotals, findings: [], multipleDocuments: false };
    const { outcome } = await extractAndCheck("invoice", [output, output, output, output]);
    expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_payable_amount" }] } });
  });

  it("reports totals that do not add up and a receiver that is not the company", async () => {
    const document = {
      ...invoice.document,
      buyer: { ...invoice.document.buyer, name: "Somebody Else" },
      totals: { ...invoice.document.totals, taxInclusiveAmount: "999.99" },
    };
    const output = { document, findings: [], multipleDocuments: false };
    const { outcome } = await extractAndCheck("invoice", [output, output, output, output]);
    const codes = (outcome as { checkpoint: { findings: { code: string }[] } }).checkpoint.findings.map((finding) => finding.code);
    expect(codes).toContain("receiver_mismatch");
    expect(codes).toContain("inconsistent_amounts");
  });

  it("ignores a PDF that repeats a document published from the XML of the same import", async () => {
    otherResults.push({
      id: "res_xml",
      documentId: "doc_xml",
      checkpoints: { structured: { method: "parsed", type: "invoice", document: invoice.document } },
    } as never);
    const document = { ...invoice.document, totals: { ...invoice.document.totals, payableAmount: "1.00" } };
    const { outcome } = await extractAndCheck("invoice", [{ document, findings: [], multipleDocuments: false }]);
    expect(outcome).toEqual({ ignored: "Another representation of a document published from XML" });
    expect(addedFindings).toEqual([
      { documentId: "doc_xml", findings: [expect.objectContaining({ code: "conflicting_representation" })] },
    ]);
  });
});

describe("orders and delivery notes", () => {
  const order = sampleDocument("order");
  const despatchAdvice = sampleDocument("despatchAdvice");
  const output = (document: unknown) => ({ document, findings: [], multipleDocuments: false });
  type Checked = { document: Record<string, any>; findings: Record<string, unknown>[] };
  const checked = (outcome: unknown) => (outcome as { checkpoint: Checked }).checkpoint;

  it.each(OPERATIONAL_SAMPLE_TYPES)("runs the generic stages for %s, with its own rules and not those of billing", async (type) => {
    const sample = sampleDocument(type);
    const { outcome, model } = await extractAndCheck(type, [output(sample.document)]);
    expect(outcome).toEqual({ checkpoint: { document: expect.any(Object), findings: [] } });
    expect(sample.documentType.extractDocumentNumber(checked(outcome).document)).toBe(sample.number);
    expect(model.doGenerateCalls).toHaveLength(1);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).not.toContain("Use VAT category S only with a rate above 0.");
    expect(prompt).not.toContain("paymentMeans");
    expect(prompt).toContain(type === "order" ? "The buyer issues the order." : "A delivery note states no prices or amounts.");
  });

  describe("order", () => {
    it("swaps the buyer and the seller when the order names the receiving company as the buyer", async () => {
      const swapped = { ...order.document, buyer: order.document.seller, seller: order.document.buyer };
      const { outcome, model } = await extractAndCheck("order", [output(swapped)]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.buyer.name).toBe(order.document.buyer.name);
      expect(checked(outcome).document.seller.name).toBe(order.document.seller.name);
      expect(checked(outcome).findings).toEqual([
        {
          code: "corrected_value",
          severity: "info",
          scope: "extraction",
          message: `The buyer and the seller are swapped: ${RECEIVING_COMPANY.name} received the document, so it is the seller.`,
          pointer: "/content/buyer",
        },
      ]);
    });

    it("keeps the parties of an order that names the receiving company as both or as neither", async () => {
      const both = { ...order.document, buyer: order.document.seller };
      const { outcome } = await extractAndCheck("order", [output(both)]);
      expect(checked(outcome).document.seller.name).toBe(order.document.seller.name);
      expect(checked(outcome).findings.map((finding) => finding.code)).not.toContain("corrected_value");
    });

    it("publishes an order without a number, with a finding, without a repair", async () => {
      const { orderNumber: _number, ...withoutNumber } = order.document;
      const { outcome, model } = await extractAndCheck("order", [output({ ...withoutNumber, orderNumber: null })]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.orderNumber).toBeNull();
      expect(checked(outcome).findings).toContainEqual(
        expect.objectContaining({ code: "missing_document_number", severity: "warning" }),
      );
      // The send API still requires the number of an order.
      expect(getDocumentType("order")!.sendSchema.safeParse({ ...withoutNumber }).success).toBe(false);
    });

    it("reads a scan with the escalation model only, and does not read it again for an uncertain line", async () => {
      const lines = order.document.lines.map(({ netPriceAmount: _price, netAmount: _amount, vat: _vat, ...line }: Record<string, unknown>) => line);
      const unpriced = { ...order.document, lines, totals: null, vat: null };
      const escalation = fakeLanguageModel({
        ...output(unpriced),
        findings: [{ pointer: "/lines/0/quantity", code: "uncertain_value", message: "The quantity may be on another row." }],
      });
      setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : forbiddenLanguageModel()));
      const run = context({
        bytes: scannedPdf,
        mediaType: "application/pdf",
        checkpoints: {
          structured: { method: null },
          text: { text: "", pageCount: 1, textHash: "h" },
          classify: { type: "order", probability: 0.9, probabilities: {}, model: "m" },
        },
      });
      run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
      const outcome = await checkStage.run(run);
      expect(escalation.doGenerateCalls).toHaveLength(1);
      expect(run.attempts).toEqual([expect.objectContaining({ stage: "extract", purpose: "extract", model: ESCALATION_MODEL_ID })]);
      expect(checked(outcome).document.lines[0].quantity).toBe("40");
      expect(checked(outcome).findings).toContainEqual(
        expect.objectContaining({ code: "uncertain_value", severity: "warning", pointer: "/content/lines/0/quantity" }),
      );
    });

    it("repairs a scan with the escalation model", async () => {
      const lines = order.document.lines.map(({ netPriceAmount: _price, netAmount: _amount, vat: _vat, ...line }: Record<string, unknown>) => line);
      const unpriced = { ...order.document, lines, totals: null, vat: null };
      const escalation = fakeLanguageModel(output({ ...unpriced, issueDate: "15/01/2026" }), output(unpriced));
      setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : forbiddenLanguageModel()));
      const run = context({
        bytes: scannedPdf,
        mediaType: "application/pdf",
        checkpoints: {
          structured: { method: null },
          text: { text: "", pageCount: 1, textHash: "h" },
          classify: { type: "order", probability: 0.9, probabilities: {}, model: "m" },
        },
      });
      run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
      const outcome = await checkStage.run(run);
      expect(checked(outcome).document.lines).toHaveLength(lines.length);
      expect(
        (run.attempts as { stage: string; purpose: string; model: string }[]).map((attempt) => [attempt.stage, attempt.purpose, attempt.model]),
      ).toEqual([
        ["extract", "extract", ESCALATION_MODEL_ID],
        ["check", "repair", ESCALATION_MODEL_ID],
      ]);
    });

    it("reads a PDF with a text layer again with the escalation model when the quantity of a line is uncertain", async () => {
      const lines = order.document.lines.map(({ netPriceAmount: _price, netAmount: _amount, vat: _vat, ...line }: Record<string, unknown>) => line);
      const unpriced = { ...order.document, lines, totals: null, vat: null };
      const packages = { ...unpriced, lines: [{ ...lines[0], quantity: "176", unitCode: "XPX" }, ...lines.slice(1)] };
      const standard = fakeLanguageModel({
        ...output(packages),
        findings: [{ pointer: "/lines/0/quantity", code: "uncertain_value", message: "Printed as '1 Pallet (176)'." }],
      });
      const escalation = fakeLanguageModel(output(unpriced));
      setIntakeLanguageModelFactory((tier) => (tier === "escalation" ? escalation : standard));
      const run = context({
        bytes: textPdf,
        mediaType: "application/pdf",
        checkpoints: {
          structured: { method: null },
          text: { text: "PURCHASE ORDER", pageCount: 1, textHash: "h" },
          classify: { type: "order", probability: 0.9, probabilities: {}, model: "m" },
        },
      });
      run.checkpoints.extract = (await extractStage.run(run) as { checkpoint: never }).checkpoint;
      const outcome = await checkStage.run(run);
      expect(escalation.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.lines[0].quantity).toBe("40");
      expect(checked(outcome).findings).toContainEqual(
        expect.objectContaining({ code: "readings_disagree", severity: "error", pointer: "/content/lines/0/quantity" }),
      );
    });

    it("leaves out an optional delivery recipient written as null, without a repair", async () => {
      const document = { ...order.document, delivery: { ...order.document.delivery, recipientName: null } };
      const { outcome, model } = await extractAndCheck("order", [output(document)]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.delivery).toMatchObject({ location: { city: "Gent" } });
      expect(checked(outcome).document.delivery.recipientName).toBeUndefined();
    });

    it("lists the common unit codes with their meaning in the description of each unit code", () => {
      for (const type of ["order", "invoice", "despatchAdvice"]) {
        const schema = JSON.stringify(extractionSchema(getDocumentType(type)!));
        expect(schema).toContain("XPX = pallet;");
        expect(schema).toContain("LR = layer of a pallet (laag, couche, Lage);");
        expect(schema).toContain('C62 = one: a count without a printed unit, such as \\\"20x\\\"; never for a printed unit;');
      }
      // Each common code is a valid unit code, with a meaning.
      for (const [code, meaning] of Object.entries(COMMON_UNIT_CODES)) {
        expect(isUnitCode(code)).toBe(true);
        expect(meaning.length).toBeGreaterThan(2);
      }
    });

    it("repairs a printed unit that is not a unit code", async () => {
      const lines = order.document.lines.map((line: Record<string, unknown>) => ({ ...line, unitCode: "doosjes" }));
      const { outcome, model } = await extractAndCheck("order", [output({ ...order.document, lines }), output(order.document)]);
      expect(model.doGenerateCalls).toHaveLength(2);
      expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("doosjes is not a UN/ECE Recommendation 20 unit code.");
      expect(checked(outcome).document.lines[0].unitCode).toBe(order.document.lines[0].unitCode);
    });

    it("accepts an order without prices, VAT or totals, without a repair and without the checks of billing", async () => {
      const lines = order.document.lines.map(({ netPriceAmount: _price, netAmount: _amount, vat: _vat, ...line }: Record<string, unknown>) => line);
      const { outcome, model } = await extractAndCheck("order", [output({ ...order.document, lines, totals: null, vat: null })]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).findings).toEqual([]);
      expect(checked(outcome).document.lines[0]).toMatchObject({ quantity: "40", sellersId: "FL-55" });
      expect(checked(outcome).document.lines[0].netPriceAmount).toBeUndefined();
    });

    it("keeps the delivery address, the requested delivery date and the issuer as the buyer", async () => {
      const { outcome } = await extractAndCheck("order", [output(order.document)]);
      const document = checked(outcome).document;
      expect(document.delivery).toMatchObject({
        recipientName: "Bakkerij Janssens Atelier",
        location: { street: "Industrieweg 12", city: "Gent", country: "BE" },
        requestedPeriod: { startDate: "2026-11-27", endDate: "2026-11-27" },
      });
      expect(getDocumentType("order")!.extractCounterparties(document)).toEqual({
        senderName: "Bakkerij Janssens BV",
        receiverName: "Recommand E2E Buyer",
      });
    });

    it("leaves out a requested delivery period without a date and a VAT entry without a category, without a repair", async () => {
      const document = {
        ...order.document,
        delivery: { ...order.document.delivery, requestedPeriod: { startDate: null, endDate: "" } },
        lines: order.document.lines.map((line: Record<string, unknown>, index: number) =>
          index === 1 ? { ...line, vat: { category: null, percentage: null }, requestedDeliveryPeriod: {} } : line,
        ),
        vat: null,
        totals: { ...order.document.totals, taxInclusiveAmount: null, payableAmount: order.document.totals.taxExclusiveAmount },
      };
      const { outcome, model } = await extractAndCheck("order", [output(document)]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.delivery.requestedPeriod).toBeNull();
      expect(checked(outcome).document.lines[1]).toMatchObject({ vat: null, requestedDeliveryPeriod: null });
    });

    it("repairs a line amount that is not its quantity times its price, and reports it when it stays", async () => {
      const misread = output({
        ...order.document,
        lines: [{ ...order.document.lines[0], netAmount: "700.00" }, order.document.lines[1]],
      });
      const { outcome, model } = await extractAndCheck("order", [misread, misread, misread, misread]);
      // The standard model wrote the same output again, so it is not asked a second time.
      expect(model.doGenerateCalls).toHaveLength(2);
      expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(
        "/lines/0/netAmount: The line amount is 700.00, but quantity 40 × price 18.50 gives 740.00.",
      );
      expect(checked(outcome).findings).toContainEqual({
        code: "inconsistent_amounts",
        severity: "warning",
        scope: "business",
        message: "The line amount is 700.00, but quantity 40 × price 18.50 gives 740.00.",
        pointer: "/content/lines/0/netAmount",
      });
    });

    it("reports an order that is placed with another company", async () => {
      const document = { ...order.document, seller: { ...order.document.seller, name: "Other Supplier NV" } };
      const { outcome } = await extractAndCheck("order", [output(document)]);
      expect(checked(outcome).findings.map((finding) => finding.code)).toEqual(["receiver_mismatch"]);
    });

    it("fails an order without the name of its buyer, which issued it, after the repairs", async () => {
      const document = { ...order.document, buyer: { ...order.document.buyer, name: "" } };
      const { outcome, model } = await extractAndCheck("order", [output(document), output(document), output(document)], {}, {
        bytes: textPdf,
        mediaType: "application/pdf",
        text: "PURCHASE ORDER",
      });
      expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_sender" }] } });
      expect(model.doGenerateCalls).toHaveLength(1 + MAX_REPAIR_CALLS);
      expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(
        `The name of the party that sends the document is missing. Read it from the document. ${RECEIVING_COMPANY.name} received the document, so it is not the sender.`,
      );
    });

    it("keeps the company as buyer on an outgoing order, swaps when reversed, and sets the outgoing envelope", async () => {
      const ownOrder = { ...order.document, buyer: order.document.seller, seller: order.document.buyer };
      const { outcome, model, run } = await extractAndCheck("order", [output(ownOrder)], { direction: "outgoing" });
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(`The document was issued by ${RECEIVING_COMPANY.name}`);
      expect(checked(outcome).document.buyer.name).toBe(RECEIVING_COMPANY.name);
      expect(checked(outcome).document.seller.name).toBe(order.document.buyer.name);
      expect(checked(outcome).findings).toEqual([]);

      const envelope = await resultEnvelope(run, order.documentType, checked(outcome).document);
      expect(envelope.senderId).toBe("0000:0000");
      expect(envelope.receiverId).toBe("0208:0123456749");

      // If the model puts the company as seller on an outgoing order, partiesInPlace swaps them back.
      const reversed = await extractAndCheck("order", [output(order.document)], { direction: "outgoing" });
      expect(checked(reversed.outcome).document.buyer.name).toBe(RECEIVING_COMPANY.name);
      expect(checked(reversed.outcome).document.seller.name).toBe(order.document.buyer.name);
      expect(checked(reversed.outcome).findings).toEqual([
        {
          code: "corrected_value",
          severity: "info",
          scope: "extraction",
          message: `The buyer and the seller are swapped: ${RECEIVING_COMPANY.name} issued the document, so it is the buyer.`,
          pointer: "/content/seller",
        },
      ]);
    });

    it("reports sender_mismatch on an outgoing document issued by another company", async () => {
      const { outcome } = await extractAndCheck("invoice", [output(invoice.document)], { direction: "outgoing" });
      expect(checked(outcome).findings).toEqual([
        {
          code: "sender_mismatch",
          severity: "warning",
          scope: "business",
          message: `The document is issued by ${invoice.document.seller.name}, not by ${RECEIVING_COMPANY.name}.`,
        },
      ]);
    });

    it("tells the model the company is the sender when an outgoing order misses its buyer", async () => {
      const document = { ...order.document, buyer: { ...order.document.seller, name: "" }, seller: order.document.buyer };
      const { outcome, model } = await extractAndCheck(
        "order",
        [output(document), output(document), output(document)],
        { direction: "outgoing" },
        { bytes: textPdf, mediaType: "application/pdf", text: "PURCHASE ORDER" },
      );
      expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_sender" }] } });
      expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(
        `The name of the party that sends the document is missing. Read it from the document. ${RECEIVING_COMPANY.name} issued the document, so it is the sender.`,
      );
    });
  });

  describe("delivery note", () => {
    it("keeps the delivered and outstanding quantities and the references to the order, and states no amounts", async () => {
      const { outcome } = await extractAndCheck("despatchAdvice", [output(despatchAdvice.document)]);
      const document = checked(outcome).document;
      expect(document.orderReference).toBe("PO-2026-0042");
      expect(document.lines[0]).toMatchObject({
        quantity: "30",
        outstandingQuantity: "10",
        outstandingReason: "Out of stock",
        orderLineReference: "1",
        itemInstances: [expect.objectContaining({ lotNumber: "L2026-311" })],
      });
      expect(document.totals).toBeUndefined();
    });

    it("writes a registration number under a scheme without dots, and leaves out a carrier that states nothing", async () => {
      const document = {
        ...despatchAdvice.document,
        despatchParty: { ...despatchAdvice.document.despatchParty, partyIdentifiers: [{ identifier: "0403.201.185", scheme: "0208" }] },
        consignee: { ...despatchAdvice.document.consignee, partyIdentifiers: [{ identifier: "K-10.442" }] },
        shipment: { ...despatchAdvice.document.shipment, carrier: { name: "", identifier: null } },
      };
      const { outcome, model } = await extractAndCheck("despatchAdvice", [output(document)]);
      expect(model.doGenerateCalls).toHaveLength(1);
      const result = checked(outcome).document;
      expect(result.despatchParty.partyIdentifiers).toEqual([{ identifier: "0403201185", scheme: "0208" }]);
      // A number without a scheme, such as a customer number, stays as printed.
      expect(result.consignee.partyIdentifiers).toEqual([{ identifier: "K-10.442" }]);
      expect(result.shipment.carrier).toBeNull();
    });

    it("repairs a negative quantity", async () => {
      const negative = output({ ...despatchAdvice.document, lines: [{ ...despatchAdvice.document.lines[0], quantity: "-30" }] });
      const { outcome, model } = await extractAndCheck("despatchAdvice", [negative, output(despatchAdvice.document)]);
      expect(model.doGenerateCalls).toHaveLength(2);
      expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("/lines/0/quantity: The quantity -30 is negative.");
      expect(checked(outcome).findings).toEqual([]);
    });

    it("keeps a line without an article number, as a paper delivery note prints it, without a repair", async () => {
      const line = { ...despatchAdvice.document.lines[0], sellersId: null, standardId: null };
      const { outcome, model } = await extractAndCheck("despatchAdvice", [output({ ...despatchAdvice.document, lines: [line] })]);
      expect(model.doGenerateCalls).toHaveLength(1);
      expect(checked(outcome).document.lines[0]).toMatchObject({ sellersId: null, standardId: null });
    });

    it("fails a delivery note without the name of its despatch party, which issued it, after the repairs", async () => {
      const document = { ...despatchAdvice.document, despatchParty: { ...despatchAdvice.document.despatchParty, name: "" } };
      const { outcome } = await extractAndCheck("despatchAdvice", [output(document), output(document), output(document)]);
      expect(outcome).toMatchObject({ failure: { code: "insufficient_evidence", issues: [{ code: "missing_sender" }] } });
    });

    it("reports a delivery note for another consignee", async () => {
      const document = { ...despatchAdvice.document, consignee: { ...despatchAdvice.document.consignee, name: "Somebody Else" } };
      const { outcome } = await extractAndCheck("despatchAdvice", [output(document)]);
      expect(checked(outcome).findings.map((finding) => finding.code)).toEqual(["receiver_mismatch"]);
    });
  });

  describe("publication", () => {
    /** The envelope of an extracted document of a type, after extract and check. */
    async function envelopeOf(type: "order" | "despatchAdvice") {
      const sample = sampleDocument(type);
      const { outcome, run } = await extractAndCheck(type, [output(sample.document)]);
      return { envelope: await resultEnvelope(run, sample.documentType, checked(outcome).document), sample };
    }

    it("records an extracted order without XML, in the order format, from the buyer", async () => {
      const { envelope } = await envelopeOf("order");
      const format = getDocumentFormat("peppol-ubl-order")!;
      expect(envelope).toMatchObject({ xml: null, docTypeId: format.docTypeId, processId: format.supportedProcessIds[0] });
      expect(envelope.senderId).toBe("0208:0123456749");
      expect(envelope.sender).toMatchObject({ name: "Bakkerij Janssens BV", country: "BE" });
      expect((envelope.document as { attachments: { mimeCode: string }[] }).attachments).toEqual([
        expect.objectContaining({ mimeCode: "application/pdf" }),
      ]);
    });

    it("gives an extracted delivery note the address of the despatch party's identifier", async () => {
      const { envelope } = await envelopeOf("despatchAdvice");
      const format = getDocumentFormat("peppol-ubl-despatch-advice")!;
      expect(envelope).toMatchObject({ xml: null, docTypeId: format.docTypeId, senderId: "0208:0403201185" });
    });

    it.each(OPERATIONAL_SAMPLE_TYPES)("gives a %s that the UBL format of its type writes and reads back", async (type) => {
      const { envelope, sample } = await envelopeOf(type as "order" | "despatchAdvice");
      const format = getDocumentFormatsByDocumentTypeKey(type)[0];
      const processId = resolveFormatProcessId(format, envelope.document);
      const xml = format.encode(envelope.document as never, processId, {
        senderAddress: envelope.senderId,
        recipientAddress: "0208:0598726857",
        isDocumentValidationEnforced: true,
      });
      const decoded = sample.documentType.documentSchema.parse(format.decode(xml, processId));
      expect(sample.documentType.extractDocumentNumber(decoded)).toBe(sample.number);
      expect(decoded.lines).toHaveLength(sample.document.lines.length);
    });
  });
});

describe("spreadsheets and email bodies", () => {
  const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  const orderWorkbook = (rows: XlsxCell[][]) => buildXlsx([{ name: "Order", rows }]);

  const withText = (text: string) => ({ structured: { method: null }, text: { text, textHash: "h" } }) as Checkpoints;

  it("sends a spreadsheet, a CSV file and an email body to the AI stages without reading them as PDF", async () => {
    for (const mediaType of [XLSX, "text/csv", "text/html", "text/plain"]) {
      const run = context({ bytes: "not a pdf", mediaType });
      run.readFile = async () => {
        throw new Error("The file must not be read");
      };
      expect(await structuredStage.run(run)).toEqual({ checkpoint: { method: null } });
    }
  });

  it("reads a spreadsheet as text of cells, without pages", async () => {
    const xlsx = await orderWorkbook([["Order", "PO-1"], ["A-1", 20]]);
    const run = context({ bytes: xlsx, mediaType: XLSX, filename: "order.xlsx", checkpoints: { structured: { method: null } } });
    const outcome = (await textStage.run(run)) as { checkpoint: { text: string; pageCount?: number; textHash: string } };
    expect(outcome.checkpoint.text).toBe('Sheet "Order":\n```text\nA1="Order" B1="PO-1"\nA2="A-1" B2="20"\n```');
    expect(outcome.checkpoint.pageCount).toBeUndefined();
    expect(outcome.checkpoint.textHash).toBe(realFiles.sha256Hex(outcome.checkpoint.text));
  });

  it("ignores a file without text, and fails a damaged spreadsheet and a text over the limit", async () => {
    const run = (bytes: Buffer | string, mediaType: string) => textStage.run(context({ bytes, mediaType, checkpoints: { structured: { method: null } } }));
    expect(await run(await orderWorkbook([]), XLSX)).toEqual({ ignored: "The file has no content" });
    expect(await run("   ", "text/plain")).toEqual({ ignored: "The file has no content" });
    expect(await run(Buffer.from("PK\u0003\u0004 damaged"), XLSX)).toMatchObject({ failure: { code: "file_unreadable" } });
    expect(await run(`a,b\n${"x".repeat(MAX_SOURCE_TEXT_LENGTH)}\n`, "text/csv")).toMatchObject({
      failure: { code: "text_limit_exceeded", context: { maxLength: MAX_SOURCE_TEXT_LENGTH } },
    });
  });

  it("classifies the text with Jev, without the extraction model", async () => {
    const fake = fakeDecisionModel(() => ({ order: 0.9, none: 0.1 }));
    setIntakeDecisionModelFactory(() => fake.model);
    const model = fakeLanguageModel();
    setIntakeLanguageModelFactory(() => model);
    const run = context({
      bytes: "Order PO-1",
      mediaType: "text/plain",
      filename: "body.txt",
      checkpoints: withText("Order PO-1\n20 x A-1"),
      importRow: { source: { channel: "email", from: "a@b.example", to: "in@x", subject: "New order", receivedAt: null, authentication: { spf: null, dkim: null } } },
    });
    expect(await classifyStage.run(run)).toMatchObject({ checkpoint: { type: "order" } });
    expect(fake.calls[0].state).toEqual([{ type: "json", value: { filename: "body.txt", subject: "New order", text: "Order PO-1\n20 x A-1" } }]);
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("gives the extraction model the text of a spreadsheet in place of a PDF", async () => {
    const text = `Sheet "Invoice":\n\`\`\`text\n${invoiceViewText(invoice.document, invoice.number).split("\n").map((line, index) => `A${index + 1}="${line}"`).join("\n")}\n\`\`\``;
    const xlsx = await orderWorkbook([["x"]]);
    const { outcome, model, run } = await extractAndCheck("invoice", [{ document: invoice.document, findings: [], multipleDocuments: false }], {}, {
      bytes: xlsx,
      mediaType: XLSX,
      filename: "invoice.xlsx",
      text,
    });
    expect(outcome).toMatchObject({ checkpoint: { document: expect.any(Object) } });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).not.toContain("application/pdf");
    expect(prompt).toContain('The document is the spreadsheet \\"invoice.xlsx\\". The text has one block per sheet');
    expect(prompt).toContain('in the header row.\\n<document>\\nSheet \\"Invoice\\"');
    expect(prompt).toContain("The column of a value is the letter of its address");
    // A spreadsheet without an email gets no rule for an email.
    expect(prompt).not.toContain("Take a value from the email");
    expect(JSON.stringify(model.doGenerateCalls[0].prompt[0])).not.toContain("letter of its address");
    // The spreadsheet travels with the published document, as the PDF does.
    const envelope = await resultEnvelope(run, getDocumentType("invoice")!, (outcome as { checkpoint: { document: unknown } }).checkpoint.document);
    expect((envelope.document as { attachments: { mimeCode: string; filename: string }[] }).attachments).toEqual([
      expect.objectContaining({ mimeCode: XLSX, filename: "invoice.xlsx" }),
    ]);
  });

  it("names an email body and its subject to the extraction model, and does not attach the body", async () => {
    const text = invoiceViewText(invoice.document, invoice.number);
    const { outcome, model, run } = await extractAndCheck(
      "invoice",
      [{ document: invoice.document, findings: [], multipleDocuments: false }],
      { source: { channel: "email", from: "a@b.example", to: "in@x", subject: "Invoice 42", receivedAt: null, authentication: { spf: null, dkim: null } } },
      { bytes: text, mediaType: "text/plain", filename: "body.txt", text },
    );
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain('The document is the body of an email with the subject \\"Invoice 42\\".');
    const envelope = await resultEnvelope(run, getDocumentType("invoice")!, (outcome as { checkpoint: { document: unknown } }).checkpoint.document);
    expect((envelope.document as { attachments?: unknown[] }).attachments ?? []).toEqual(invoice.document.attachments ?? []);
  });

  it("gives the email that a file came with to the models, as context of the file", async () => {
    const eml = Buffer.from(
      "From: David <david@carry.example>\r\nSubject: VR 2026-10-30.xlsx\r\nContent-Type: text/html\r\n\r\n<p>Voici notre commande pour la semaine prochaine.</p><p>GERON David</p>",
    );
    const xlsx = await orderWorkbook([["CARRY"], ["P0000554", "Hamburger", 1]]);
    const run = context({ bytes: xlsx, mediaType: XLSX, filename: "VR 2026-10-30.xlsx", checkpoints: { structured: { method: null } } });
    // The body is not stored: the email has a document. It is read from the MIME source.
    const mime = file("file_eml", "message/rfc822", "message.eml");
    run.files.set(mime.id, mime);
    const bytes: Record<string, Buffer> = { file_1: xlsx, file_eml: eml };
    run.readFile = async (id) => bytes[id];

    const text = (await textStage.run(run)) as { checkpoint: { email: string } };
    expect(text.checkpoint.email).toBe(
      "From: David <david@carry.example>\nSubject: VR 2026-10-30.xlsx\n\nVoici notre commande pour la semaine prochaine.\n\nGERON David",
    );
    run.checkpoints.text = text.checkpoint as never;

    const fake = fakeDecisionModel(() => ({ order: 0.99 }));
    setIntakeDecisionModelFactory(() => fake.model);
    expect(await classifyStage.run(run)).toMatchObject({ checkpoint: { type: "order" } });
    expect(fake.calls[0].state).toEqual([{ type: "json", value: expect.objectContaining({ email: text.checkpoint.email }) }]);

    const model = fakeLanguageModel({ document: sampleDocument("order").document, findings: [], multipleDocuments: false });
    setIntakeLanguageModelFactory(() => model);
    run.checkpoints.classify = { type: "order", probability: 0.99, probabilities: {}, model: "m" };
    await extractStage.run(run);
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("The email that the file came with:\\n<email>\\nFrom: David");
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("Take a value from the email only when the file does not give it");
  });

  it("takes as context the email that the document came in: an attached email, also for the pages of its PDF", async () => {
    const { coverEmail } = await import("@peppol/utils/pipelines/intake/cover-email");
    const derived = (id: string, mediaType: string, filename: string, from: string, operation: "extract" | "excerpt" = "extract") => ({
      ...file(id, mediaType, filename),
      provenance: { kind: "derived" as const, operation, inputs: [{ fileId: from, range: null }] },
    });
    const files = [
      file("file_a_mime", "message/rfc822", "message.eml"),
      file("file_c_attached", "message/rfc822", "Invoice 42.eml"),
      derived("file_e_pdf", "application/pdf", "invoice.pdf", "file_c_attached"),
      derived("file_f_pages", "application/pdf", "invoice-pages-1-2.pdf", "file_e_pdf", "excerpt"),
      file("file_g_pdf", "application/pdf", "other.pdf"),
    ];
    const bytes: Record<string, string> = {
      file_a_mime: "From: colleague@example.com\r\nSubject: Fwd\r\n\r\nSee the attached mail.",
      file_c_attached: "From: supplier@example.com\r\nSubject: Invoice 42\r\n\r\nPlease find invoice 42.",
    };
    const run = context({ bytes: "", mediaType: "application/pdf" });
    run.files.clear();
    for (const added of files) run.files.set(added.id, added);
    run.readFile = async (id) => Buffer.from(bytes[id] ?? "");
    run.documentFile = run.files.get("file_f_pages")!;
    expect(await coverEmail(run)).toBe("From: supplier@example.com\nSubject: Invoice 42\n\nPlease find invoice 42.");
    // An attachment of the email itself gets the email itself.
    run.documentFile = run.files.get("file_g_pdf")!;
    expect(await coverEmail(run)).toBe("From: colleague@example.com\nSubject: Fwd\n\nSee the attached mail.");
  });

  it("gives no email as context of the body itself", async () => {
    const run = context({ bytes: "<p>Order PO-1</p>", mediaType: "text/html", filename: "body.html", checkpoints: { structured: { method: null } } });
    const outcome = (await textStage.run(run)) as { checkpoint: { text: string; textHash: string; email?: string } };
    expect(outcome.checkpoint).toEqual({ text: "Order PO-1", textHash: realFiles.sha256Hex("Order PO-1") });
  });

  it("fails a file with more than one document", async () => {
    const { outcome } = await extractAndCheck("invoice", [{ document: invoice.document, findings: [], multipleDocuments: true }], {}, {
      bytes: "two invoices",
      mediaType: "text/csv",
      text: "two invoices",
    });
    expect(outcome).toMatchObject({
      failure: { code: "multiple_messages_detected", message: "The file contains more than one document. Send each document as a separate file." },
    });
  });
});
