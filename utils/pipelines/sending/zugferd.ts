import type { Company } from "@peppol/data/companies";
import { buildHybridPdf, splitHybridLayout } from "@peppol/utils/hybrid-pdf";
import { groupValidationErrors, validateXmlDocument } from "@peppol/data/validation/client";
import { partyElectronicAddress } from "@peppol/utils/identifiers/electronic-address";
import { supportsZugferd } from "@peppol/utils/parsing/send-document";
import { pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { ciiD22bEn16931Format as cii } from "@peppol/utils/type-repository/document-formats/cii-d22b-en16931";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { Invoice } from "@peppol/utils/parsing/invoice/schemas";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import type { PreparedDocument, SendingInput } from "@peppol/utils/pipelines/sending/types";

export function zugferdSource(input: SendingInput, company: Company) {
  const type = getDocumentType(input.documentType);
  if (!type || !supportsZugferd(input.documentType)) {
    throw new SendingFailure("ZUGFeRD requires an invoice or credit note in JSON.", 400);
  }
  const normalized = type.documentSchema.safeParse(type.preprocessFromSendAPI(input, { company }));
  if (!normalized.success) {
    throw new SendingFailure("Invalid invoice or credit note data for ZUGFeRD.", 400);
  }
  return normalized.data;
}

export async function buildZugferd(options: {
  type: string;
  parsed: Invoice | CreditNote;
  documentId: string;
  senderAddress: string;
  recipientAddress: string | null;
  emailAddress?: string;
  filename?: string;
}) {
  const { documentId, senderAddress, recipientAddress, parsed: document } = options;
  const type = getDocumentType(options.type);
  if (!type || !supportsZugferd(type.key)) {
    throw new SendingFailure("ZUGFeRD requires an invoice or credit note in JSON.", 400);
  }
  const { layout, attachments } = splitHybridLayout(document.attachments);
  const billing = { ...document, attachments };
  const processId = cii.supportedProcessIds[0];
  const email = billing.buyer.email?.trim() || options.emailAddress?.trim();
  const xml = cii.encode(billing, processId, {
    senderAddress,
    recipientAddress:
      recipientAddress ?? partyElectronicAddress(billing.buyer) ?? (email ? `EM:${email}` : ""),
    isDocumentValidationEnforced: true,
  });
  const validation = await validateXmlDocument(xml, { profile: "de-zugferd-en16931" });
  if (validation.result === "invalid") {
    const { root = [], ...fields } = groupValidationErrors(validation);
    throw new SendingFailure({ root: ["ZUGFeRD validation failed.", ...root], ...fields }, 400);
  }
  if (validation.result !== "valid") {
    throw new SendingFailure("ZUGFeRD validation unavailable. Try again later.", 503, {
      outcomeUnknown: false,
    });
  }

  const parsed = type.documentSchema.parse(cii.decode(xml, processId));
  const { pdf, warnings } = await buildHybridPdf({
    xmlDocument: xml,
    layout,
    render: () => renderPdfBytes(documentId, type, parsed, true),
  });

  const filename = pdfFilename(options.filename || layout?.filename || type.generateFilename(parsed));
  const prepared: PreparedDocument = {
    type: type.key,
    parsed,
    xml,
    docTypeId: cii.docTypeId,
    processId,
    body: xml,
    contentType: "application/xml",
    originalPayload: { content: pdf, containerFormat: "pdf" },
  };
  return { prepared, validation, pdf, filename, warnings, attachments };
}
