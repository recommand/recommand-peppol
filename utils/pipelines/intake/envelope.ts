import { getDefaultCompanyIdentifier } from "@peppol/data/company-identifiers";
import { partyElectronicAddress } from "@peppol/utils/identifiers/electronic-address";
import type { PreparedIncomingDocument } from "@peppol/utils/pipelines/receiving/types";
import {
  getDocumentFormat,
  getDocumentFormatsByDocumentTypeKey,
  resolveFormatProcessId,
} from "@peppol/utils/type-repository/document-formats";
import type { PartyIdentifier } from "@peppol/utils/parsing/invoice/schemas";
import { identifiedParty } from "@peppol/utils/type-repository/document-types/party-identifiers";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { MEDIA_TYPES, xmlText } from "./file-kind";
import type { ResultContext } from "./types";

type Party = {
  name?: string | null;
  country?: string | null;
  vatNumber?: string | null;
  partyIdentifiers?: PartyIdentifier[] | null;
};

/** The document of a result as it is recorded: the XML it came as, if any, and the Peppol envelope values. */
export type ResultEnvelope = {
  /** The received XML; null for a document extracted from a PDF, which has none. */
  xml: string | null;
  docTypeId: string;
  processId: string;
  document: unknown;
  originalPayload: PreparedIncomingDocument["originalPayload"];
  sender: Party | null;
  senderId: string;
  receiverId: string | null;
};

/** The address of a party that has none: the address the send path uses for an unknown recipient. */
const UNKNOWN_ADDRESS = "0000:0000";

/** Find the party object on `document` matching `name`. */
function partyByName(document: unknown, name: string | null): Party | null {
  if (!name || !document || typeof document !== "object") {
    return null;
  }
  const parties = Object.values(document).filter(
    (value): value is Party => !!value && typeof value === "object" && "name" in value,
  );
  return parties.find((party) => party.name?.trim() === name.trim()) ?? null;
}

/**
 * Electronic address of a party from its VAT/enterprise number, or its first party
 * identifier with a scheme (e.g. the despatch party of a despatch advice).
 */
function partyAddress(party: Party | null): string | null {
  return partyElectronicAddress(party) ?? partyElectronicAddress(identifiedParty(party?.partyIdentifiers));
}

async function companyAddress(companyId: string): Promise<string | null> {
  try {
    const identifier = await getDefaultCompanyIdentifier(companyId);
    return `${identifier.scheme}:${identifier.identifier}`;
  } catch {
    return null;
  }
}

/**
 * The document to record and its envelope. Received XML is kept as it came. A document
 * extracted from a PDF is recorded as its content only, without XML: it never was a
 * message in a format, so no XML would be its own. Its envelope names the type's
 * preferred format, the sender's own registration or VAT number, and the company's
 * Peppol identifier.
 */
export async function resultEnvelope(
  context: ResultContext,
  documentType: AnyDocumentType,
  document: unknown,
): Promise<ResultEnvelope> {
  const { senderName, receiverName } = documentType.extractCounterparties(document);
  const sender = partyByName(document, senderName);
  const outgoing = context.importRow.direction === "outgoing";
  // The Peppol column keeps only a registered identifier of the company.
  const ownAddress = await companyAddress(context.company.id);
  const senderId = outgoing ? ownAddress ?? UNKNOWN_ADDRESS : partyAddress(sender) ?? UNKNOWN_ADDRESS;
  const receiverId = outgoing ? partyAddress(partyByName(document, receiverName)) : ownAddress;
  const envelope = { sender, senderId, receiverId };

  const structured = context.checkpoints.structured;
  // The PDF of exactly this document: the excerpt of its pages for a document of a split PDF.
  const pdfFile = context.documentFile;
  const pdf = pdfFile.mediaType === MEDIA_TYPES.pdf ? await context.readFile(pdfFile.id) : null;
  if (structured?.method === "parsed") {
    // The XML stays as received. A hybrid PDF is kept as the container it came in.
    const format = getDocumentFormat(structured.formatKey)!;
    return {
      ...envelope,
      xml: xmlText(await context.readFile(structured.xmlFileId)),
      docTypeId: format.docTypeId,
      processId: structured.processId,
      document,
      originalPayload: pdf ? { content: pdf, containerFormat: "pdf" } : null,
    };
  }

  // The PDF, spreadsheet or CSV file travels with the content, as an embedded attachment,
  // like a PDF in a Peppol document. An email body does not: it is no business file.
  const spreadsheet = pdfFile.mediaType === MEDIA_TYPES.xlsx || pdfFile.mediaType === MEDIA_TYPES.csv;
  const original = pdf ?? (spreadsheet ? await context.readFile(pdfFile.id) : null);
  const withPdf =
    original && documentType.pdfGeneration
      ? documentType.pdfGeneration.attachGeneratedPdf(document, {
          id: pdfFile.filename,
          filename: pdfFile.filename,
          mimeCode: pdfFile.mediaType,
          description: pdf ? "The PDF the document was extracted from" : "The spreadsheet the document was extracted from",
          embeddedDocument: original.toString("base64"),
          url: null,
        })
      : document;
  const format = getDocumentFormatsByDocumentTypeKey(documentType.key)[0];
  return {
    ...envelope,
    xml: null,
    docTypeId: format.docTypeId,
    processId: resolveFormatProcessId(format, withPdf),
    document: withPdf,
    originalPayload: null,
  };
}
