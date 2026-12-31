import { documentRenderContext } from "@peppol/utils/document-render-context";
import type { Company } from "@peppol/data/companies";
import { groupValidationErrors, validateXmlDocument } from "@peppol/data/validation/client";
import { partyElectronicAddress } from "@peppol/utils/identifiers/electronic-address";
import { pdfFilename } from "@peppol/utils/pdf-attachment-helper";
import { TEMPLATE_NOT_USED_WARNING } from "@peppol/utils/parsing/send-document";
import { ciiD22bEn16931Codec as cii } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import { facturXEn16931Codec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-en16931";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { Invoice } from "@peppol/utils/parsing/invoice/schemas";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import type { PreparedDocument, SendingInput } from "@peppol/utils/pipelines/sending/types";

function supportsHybridInvoice(type: string | undefined) {
  return type === "invoice" || type === "creditNote";
}

export function hybridInvoiceSource(input: SendingInput, company: Company) {
  const type = getDocumentType(input.documentType);
  if (!type || !supportsHybridInvoice(input.documentType)) {
    throw new SendingFailure("A hybrid invoice requires an invoice or credit note in JSON.", 400);
  }
  const normalized = type.documentSchema.safeParse(type.preprocessFromSendAPI(input, { company }));
  if (!normalized.success) {
    throw new SendingFailure("Invalid invoice or credit note data for a hybrid invoice.", 400);
  }
  return normalized.data;
}

export async function prepareHybridInvoice(options: {
  type: string;
  parsed: Invoice | CreditNote;
  documentId: string;
  senderAddress: string;
  recipientAddress: string | null;
  emailAddress?: string;
  filename?: string;
  language: DocumentLanguage;
  /** Whether the request brought a layout of its own, which a hybrid invoice doesn't use. */
  hasTemplate?: boolean;
}) {
  const { documentId, language, senderAddress, recipientAddress, parsed: document } = options;
  const type = getDocumentType(options.type);
  if (!type || !supportsHybridInvoice(type.key)) {
    throw new SendingFailure("A hybrid invoice requires an invoice or credit note in JSON.", 400);
  }
  const { container } = facturXEn16931Codec;
  const { layout, attachments } = container.splitLayout(document.attachments);
  const processId = cii.peppol.supportedProcessIds[0];
  const email = document.buyer.email?.trim() || options.emailAddress?.trim();
  const xml = facturXEn16931Codec.encode({ ...document, attachments }, {
    senderAddress,
    recipientAddress:
      recipientAddress ?? partyElectronicAddress(document.buyer) ?? (email ? `EM:${email}` : ""),
    isDocumentValidationEnforced: true,
  });
  const validation = await validateXmlDocument(xml, { profile: facturXEn16931Codec.validationProfile });
  if (validation.result === "invalid") {
    const { root = [], ...fields } = groupValidationErrors(validation);
    throw new SendingFailure({ root: ["Hybrid invoice validation failed.", ...root], ...fields }, 400);
  }
  if (validation.result !== "valid") {
    throw new SendingFailure("Hybrid invoice validation unavailable. Try again later.", 503, {
      outcomeUnknown: false,
    });
  }

  const parsed = type.documentSchema.parse(facturXEn16931Codec.decode(xml));
  return async () => {
    const { pdf, warnings: layoutWarnings } = await container.wrap({
      xmlDocument: xml,
      layout,
      context: await documentRenderContext(documentId, language),
      type,
      parsed,
    });

    const warnings = options.hasTemplate ? [...layoutWarnings, TEMPLATE_NOT_USED_WARNING] : layoutWarnings;
    const filename = pdfFilename(options.filename || layout?.filename || type.generateFilename(parsed));
    const prepared: PreparedDocument = {
      type: type.key,
      parsed,
      xml,
      docTypeId: cii.peppol.docTypeId,
      processId,
      body: xml,
      contentType: "application/xml",
      originalPayload: { content: pdf, containerFormat: container.containerFormat },
    };
    return { prepared, validation, pdf, filename, warnings, attachments };
  };
}

export async function buildHybridInvoice(options: Parameters<typeof prepareHybridInvoice>[0]) {
  const render = await prepareHybridInvoice(options);
  return render();
}
