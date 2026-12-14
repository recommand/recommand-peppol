import type { Company } from "@peppol/data/companies";
import { embedZugferd } from "@peppol/data/factur-x/client";
import { groupValidationErrors, validateXmlDocument } from "@peppol/data/validation/client";
import { partyElectronicAddress } from "@peppol/utils/identifiers/electronic-address";
import { supportsZugferd } from "@peppol/utils/parsing/send-document";
import { pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { ciiD22bEn16931Codec as cii } from "@peppol/utils/type-repository/document-formats/cii-d22b-en16931";
import { facturXEn16931Codec, splitFacturXAttachments } from "@peppol/utils/type-repository/document-formats/facturx-en16931";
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
  const { layout: base, attachments } = splitFacturXAttachments(document.attachments);
  const processId = cii.peppol.supportedProcessIds[0];
  const email = document.buyer.email?.trim() || options.emailAddress?.trim();
  const xml = facturXEn16931Codec.encode(document, {
    senderAddress,
    recipientAddress:
      recipientAddress ?? partyElectronicAddress(document.buyer) ?? (email ? `EM:${email}` : ""),
    isDocumentValidationEnforced: true,
  });
  const validation = await validateXmlDocument(xml, { profile: facturXEn16931Codec.validationProfile });
  if (validation.result === "invalid") {
    const { root = [], ...fields } = groupValidationErrors(validation);
    throw new SendingFailure({ root: ["ZUGFeRD validation failed.", ...root], ...fields }, 400);
  }
  if (validation.result !== "valid") {
    throw new SendingFailure("ZUGFeRD validation unavailable. Try again later.", 503, {
      outcomeUnknown: false,
    });
  }

  const parsed = type.documentSchema.parse(facturXEn16931Codec.decode(xml));
  let pdf = base?.embeddedDocument
    ? await embedZugferd(xml, Buffer.from(base.embeddedDocument, "base64"))
    : null;
  const warnings: string[] = [];
  if (!pdf) {
    if (base) warnings.push("The supplied PDF could not be used. The generated layout was used instead.");
    const layout = await renderPdfBytes(documentId, type, parsed, true);
    pdf = await embedZugferd(xml, layout);
    if (!pdf) {
      throw new SendingFailure("The generated PDF failed PDF/A-3 verification.", 422, {
        outcomeUnknown: false,
      });
    }
  }

  const filename = pdfFilename(options.filename || base?.filename || type.generateFilename(parsed));
  const prepared: PreparedDocument = {
    type: type.key,
    parsed,
    xml,
    docTypeId: cii.peppol.docTypeId,
    processId,
    body: xml,
    contentType: "application/xml",
    originalPayload: { content: pdf, containerFormat: "pdf" },
  };
  return { prepared, validation, pdf, filename, warnings, attachments };
}
