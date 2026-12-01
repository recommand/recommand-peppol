import { MockLanguageModelV4 } from "ai/test";
import JSZip from "jszip";
import type { Company } from "@peppol/data/companies";
import type { DecisionModel, DecisionRequest } from "@peppol/utils/pipelines/intake/models/decision";
import {
  getDocumentFormat,
  getDocumentFormatsByDocumentTypeKey,
  resolveFormatProcessId,
} from "@peppol/utils/type-repository/document-formats";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import {
  creditNoteDocument,
  invoiceDocument,
  selfBillingCreditNoteDocument,
  selfBillingInvoiceDocument,
} from "../e2e/documents";

// Fixtures for document intake: PDFs built in memory, documents of every type that AI
// intake supports, and fake models that record their calls. No test calls a real model.
// The receiving company is the buyer of the billing documents, the seller of the order
// and the consignee of the despatch advice.

/**
 * A minimal PDF: one page per entry of `pages`, each line of a page as text, and
 * optional embedded files, like the XML of a Factur-X invoice. A page with an empty
 * string has no text layer, as a scanned page has none.
 */
export function buildPdf(options: { pages: string[]; attachments?: { name: string; content: string }[] }): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const contentIds = options.pages.map((text) => {
    const lines = text
      .split("\n")
      .filter(Boolean)
      .map((line, index) => `BT /F1 11 Tf 50 ${750 - index * 16} Td (${line.replace(/[()\\]/g, "\\$&")}) Tj ET`)
      .join("\n");
    return add(`<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`);
  });
  const pagesId = objects.length + options.pages.length + 1;
  const pageIds = contentIds.map((contentId) =>
    add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 1 0 R >> >> >>`),
  );
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  let names = "";
  if (options.attachments?.length) {
    const specs = options.attachments.map((attachment) => {
      const fileId = add(
        `<< /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${Buffer.byteLength(attachment.content)} >>\nstream\n${attachment.content}\nendstream`,
      );
      return { name: attachment.name, id: add(`<< /Type /Filespec /F (${attachment.name}) /UF (${attachment.name}) /EF << /F ${fileId} 0 R >> >>`) };
    });
    names = ` /Names << /EmbeddedFiles << /Names [${specs.map((spec) => `(${spec.name}) ${spec.id} 0 R`).join(" ")}] >> >>`;
  }
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R${names} >>`);
  let pdf = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** The company that receives the documents: the buyer of the sample documents. */
export const RECEIVING_COMPANY = {
  name: "Recommand E2E Buyer",
  vatNumber: "BE0598726857",
  country: "BE",
  address: "Teststraat 2",
  city: "Antwerp",
  postalCode: "2000",
  enterpriseNumber: null,
  enterpriseNumberScheme: null,
  email: null,
  phone: null,
} as unknown as Company;

/** An order that a customer sends to the receiving company, which is its seller. */
function orderDocument() {
  return {
    orderNumber: "PO-2026-0042",
    issueDate: "2026-11-20",
    buyerReference: "Atelier",
    buyer: {
      name: "Bakkerij Janssens BV",
      street: "Markt 5",
      city: "Gent",
      postalZone: "9000",
      country: "BE",
      vatNumber: "BE0123456749",
      enterpriseNumber: "0123456749",
      enterpriseNumberScheme: "0208",
    },
    seller: { name: "Recommand E2E Buyer", street: "Teststraat 2", city: "Antwerp", postalZone: "2000", country: "BE" },
    delivery: {
      recipientName: "Bakkerij Janssens Atelier",
      location: { street: "Industrieweg 12", city: "Gent", postalZone: "9000", country: "BE" },
      requestedPeriod: { startDate: "2026-11-27", endDate: "2026-11-27" },
    },
    paymentTerms: { note: "30 days end of month" },
    lines: [
      { id: "1", name: "Flour type 55, 25 kg", sellersId: "FL-55", quantity: "40", unitCode: "C62", netPriceAmount: "18.50", vat: { category: "S", percentage: "6" } },
      { id: "2", name: "Butter block, 10 kg", sellersId: "BT-10", quantity: "12", unitCode: "C62", netPriceAmount: "64.00", vat: { category: "S", percentage: "6" } },
    ],
  };
}

/** A despatch advice (a delivery note) of a supplier, for goods it delivers to the receiving company. */
function despatchAdviceDocument() {
  return {
    despatchAdviceNumber: "DN-2026-118",
    issueDate: "2026-11-26",
    orderReference: "PO-2026-0042",
    despatchParty: {
      name: "Molens Van Damme NV",
      street: "Kaai 3",
      city: "Brugge",
      postalZone: "8000",
      country: "BE",
      partyIdentifiers: [{ identifier: "0403201185", scheme: "0208" }],
    },
    consignee: { name: "Recommand E2E Buyer", street: "Teststraat 2", city: "Antwerp", postalZone: "2000", country: "BE" },
    shipment: {
      trackingId: "3SABC123456789",
      grossWeight: { value: "1200", unitCode: "KGM" },
      handlingUnitCount: 2,
      actualDespatchDate: "2026-11-26",
    },
    lines: [
      {
        id: "1",
        name: "Flour type 55, 25 kg",
        sellersId: "FL-55",
        quantity: "30",
        unitCode: "C62",
        outstandingQuantity: "10",
        outstandingReason: "Out of stock",
        orderLineReference: "1",
        itemInstances: [{ lotNumber: "L2026-311" }],
      },
      { id: "2", name: "Butter block, 10 kg", sellersId: "BT-10", quantity: "12", unitCode: "C62", orderLineReference: "2" },
    ],
  };
}

const SEND_DOCUMENTS = {
  invoice: invoiceDocument,
  creditNote: creditNoteDocument,
  selfBillingInvoice: selfBillingInvoiceDocument,
  selfBillingCreditNote: selfBillingCreditNoteDocument,
  order: orderDocument,
  despatchAdvice: despatchAdviceDocument,
} as const;

export type SampleType = keyof typeof SEND_DOCUMENTS;
/** The billing types, which share their AI intake rules. */
export const SAMPLE_TYPES: SampleType[] = ["invoice", "creditNote", "selfBillingInvoice", "selfBillingCreditNote"];
/** The operational types that AI intake supports: an order and a despatch advice (a delivery note). */
export const OPERATIONAL_SAMPLE_TYPES: SampleType[] = ["order", "despatchAdvice"];

/**
 * A document of a type, as its preferred UBL format writes it, and as that XML reads
 * back: with the totals the XML states, as a model would copy them from a PDF.
 */
export function sampleDocument(type: SampleType, formatKey?: string) {
  const documentType = getDocumentType(type)!;
  const canonical = documentType.documentSchema.parse(
    documentType.preprocessFromSendAPI({ documentType: type, document: SEND_DOCUMENTS[type]() } as never, {
      company: RECEIVING_COMPANY,
    }),
  );
  const format = formatKey ? getDocumentFormat(formatKey)! : getDocumentFormatsByDocumentTypeKey(type)[0];
  const processId = resolveFormatProcessId(format, canonical);
  const xml = format.encode(canonical, processId, {
    senderAddress: "0208:1234567894",
    recipientAddress: "0208:0598726857",
    isDocumentValidationEnforced: false,
  });
  const document = documentType.documentSchema.parse(format.decode(xml, processId)) as Record<string, any>;
  return { xml, document, documentType, number: documentType.extractDocumentNumber(document)! };
}

/** The text a PDF view of a sample invoice shows: number, date, total and seller VAT number. */
export function invoiceViewText(document: Record<string, any>, number: string) {
  const [year, month, day] = String(document.issueDate).split("-");
  return [
    `INVOICE ${number}`,
    `Date: ${day}/${month}/${year}`,
    `${document.seller.name}`,
    `VAT ${document.seller.vatNumber}`,
    `Total to pay: EUR ${document.totals.payableAmount ?? document.totals.taxInclusiveAmount}`,
  ].join("\n");
}

export const UNKNOWN_XML = `<?xml version="1.0" encoding="UTF-8"?><Catalogue xmlns="urn:example:catalogue"><Item>1</Item></Catalogue>`;

/** A decision model that answers from a function and records every request. */
export function fakeDecisionModel(answer: (request: DecisionRequest) => Record<string, number>) {
  const calls: DecisionRequest[] = [];
  const model: DecisionModel = {
    id: "fake-decision-model",
    decide: async (request) => {
      calls.push(request);
      return {
        probabilities: answer(request),
        usage: { inputTokens: 100, outputTokens: 1, costUsd: 0.0001, generationId: "gen_decision", provider: "typesafe-ai" },
      };
    },
  };
  return { model, calls };
}

/** A decision model that fails the test when it is called. */
export const forbiddenDecisionModel: DecisionModel = {
  id: "forbidden",
  decide: async () => {
    throw new Error("The decision model must not be called");
  },
};

/** What the fake language model reports through the gateway for each call, as the AI Gateway does. */
export const FAKE_GATEWAY_METADATA = {
  gateway: { cost: "0.0012345", generationId: "gen_fake", routing: { finalProvider: "anthropic" } },
};

/** A language model that returns the given outputs as JSON text, in order, and records each call. */
export function fakeLanguageModel(...outputs: unknown[]) {
  const results = outputs.map((output) => ({
    content: [{ type: "text" as const, text: typeof output === "string" ? output : JSON.stringify(output) }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: {
      inputTokens: { total: 1000, noCache: 800, cacheRead: 150, cacheWrite: 50 },
      outputTokens: { total: 200, text: 160, reasoning: 40 },
    },
    providerMetadata: FAKE_GATEWAY_METADATA,
    warnings: [],
  }));
  return new MockLanguageModelV4({ modelId: "fake-language-model", doGenerate: results as never });
}

/** A language model that fails the test when it is called. */
export function forbiddenLanguageModel() {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      throw new Error("The language model must not be called");
    },
  });
}

/** A cell of a test workbook: text, a number, a date, or a formula with its cached result. */
export type XlsxCell = string | number | Date | { formula: string; result: number } | null;

/** A sheet of a test workbook. `merges` are ranges such as "A8:C8". */
export type XlsxSheet = { name: string; rows: XlsxCell[][]; hidden?: boolean; merges?: string[] };

const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIP_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const xmlEscape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/**
 * A minimal xlsx workbook, written by hand as Excel writes it: shared strings, a date
 * style (number format 14) and cached formula results. `extraParts` adds or replaces parts.
 */
export async function buildXlsx(sheets: XlsxSheet[], extraParts: Record<string, string> = {}): Promise<Buffer> {
  const strings: string[] = [];
  const stringIndex = (value: string) => (strings.includes(value) ? strings.indexOf(value) : strings.push(value) - 1);
  const cellXml = (cell: XlsxCell, ref: string) => {
    if (cell === null) return "";
    if (typeof cell === "string") return `<c r="${ref}" t="s"><v>${stringIndex(cell)}</v></c>`;
    if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
    if (cell instanceof Date) return `<c r="${ref}" s="1"><v>${(cell.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000}</v></c>`;
    return `<c r="${ref}"><f>${xmlEscape(cell.formula)}</f><v>${cell.result}</v></c>`;
  };
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIP_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><sheets>${sheets.map((sheet, i) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}"${sheet.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONSHIP_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${RELATIONSHIP_NS}/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${RELATIONSHIP_NS}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${SPREADSHEET_NS}"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  );
  sheets.forEach((sheet, i) => {
    const rows = sheet.rows
      .map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => cellXml(cell, `${columnName(c)}${r + 1}`)).join("")}</row>`)
      .join("");
    const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>` : "";
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${SPREADSHEET_NS}"><sheetData>${rows}</sheetData>${merges}</worksheet>`);
  });
  zip.file(
    "xl/sharedStrings.xml",
    `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${SPREADSHEET_NS}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((value) => `<si><t xml:space="preserve">${xmlEscape(value)}</t></si>`).join("")}</sst>`,
  );
  for (const [path, content] of Object.entries(extraParts)) zip.file(path, content);
  return await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
