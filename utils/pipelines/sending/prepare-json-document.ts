import type { RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import { splitHybridLayout } from "@peppol/utils/hybrid-pdf";
import { generateAndAttachRepositoryPdf, pdfAttachment, pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { UserFacingError } from "@peppol/utils/util";
import type { AnyDocumentFormat } from "@peppol/utils/type-repository/document-formats/types";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { emailRecipientAddress } from "./email-recipient-address";
import { SendingFailure } from "./errors";
import { selectFormatAndProcess, type FormatSelection } from "./select-format";
import type { PreparedDocument, SendingContext, SendingInput } from "./types";

const NULL_RECIPIENT_ADDRESS = "0000:0000";

async function addGeneratedPdf(
  input: SendingInput,
  documentType: AnyDocumentType,
  format: AnyDocumentFormat,
  documentToRender: any,
  documentToAttachTo: any,
  documentId: string,
): Promise<any> {
  if (!documentType.pdfGeneration) {
    throw new SendingFailure(
      `PDF generation is not supported for ${documentType.key ?? "this document type"}.`,
      400,
    );
  }

  return generateAndAttachRepositoryPdf(
    documentId,
    documentType,
    documentToRender,
    documentToAttachTo,
    {
      customPdfFilename: input.pdfGeneration?.filename?.trim(),
      pdfa: format.container?.requiresPdfA,
    },
  );
}

function parseEncodedDocument(
  documentType: AnyDocumentType,
  format: AnyDocumentFormat,
  xml: string,
  processId: string,
  fallback: any,
): any {
  try {
    return documentType.documentSchema.parse(format.decode(xml, processId));
  } catch (error) {
    console.error(`Failed to parse ${format.translatableTitle} XML:`, error);
    return fallback;
  }
}

export async function prepareJsonDocument(options: {
  input: SendingInput;
  company: SendingContext["var"]["company"];
  senderAddress: string;
  recipientAddress: string | null;
  documentId: string;
  wrapContainer?: boolean;
  isPlayground?: boolean;
  /**
   * What the recipient can receive, when it is a send that may be autorouted. Absent for
   * the endpoints that only generate a document, which have no transmission to route.
   */
  recipientCapabilities?: RecipientCapabilities | null;
  /**
   * Where a document without a Peppol recipient is emailed, when it is delivered as a
   * structured document. It then names its receiver by an address taken from the
   * document, or the first of these (see emailRecipientAddress), instead of the
   * placeholder a document nobody receives as XML is written with.
   */
  structuredEmailTo?: string[];
}): Promise<PreparedDocument> {
  const {
    input,
    company,
    senderAddress,
    recipientAddress,
    documentId,
    wrapContainer = true,
    isPlayground = false,
    recipientCapabilities = null,
    structuredEmailTo,
  } = options;
  const documentType = getDocumentType(input.documentType);
  if (!documentType) {
    throw new SendingFailure("Invalid document type provided.", 400);
  }

  let document: any;
  try {
    document = documentType.documentSchema.parse(
      documentType.preprocessFromSendAPI(input, { company }),
    );
  } catch (error) {
    if (error instanceof UserFacingError) throw error;
    throw new SendingFailure(
      `Invalid ${documentType.translatableTitle.toLowerCase()} data provided. The document you provided does not correspond to the required json object as laid out by our api reference. If unsure, don't hesitate to contact support@recommand.eu`,
      400,
    );
  }

  const selectFormat = (capabilities: RecipientCapabilities | null) =>
    selectFormatAndProcess({
      documentType,
      document,
      recipientAddress,
      doctypeId: input.doctypeId,
      processId: input.processId,
      company,
      isPlayground,
      capabilities,
    });
  const documentRecipientAddress = (selection: FormatSelection, value: any) =>
    recipientAddress ??
    (structuredEmailTo
      ? emailRecipientAddress({
          documentType,
          document: value,
          format: selection.format,
          emailTo: structuredEmailTo,
        })
      : NULL_RECIPIENT_ADDRESS);
  const encodeAs = (selection: FormatSelection, value: any) => {
    const hybrid = wrapContainer && selection.format.container
      ? splitHybridLayout(value.attachments)
      : undefined;
    const billing = hybrid ? { ...value, attachments: hybrid.attachments } : value;
    const xml = selection.format.encode(billing, selection.processId, {
      senderAddress,
      recipientAddress: documentRecipientAddress(selection, billing),
      isDocumentValidationEnforced: true,
    });
    return { xml, billing, layout: hybrid?.layout ?? null };
  };

  // A format refuses a document it cannot write in a way the recipient accepts, such
  // as a buyer reference a German public authority would reject or a field XRechnung
  // requires. That is the caller's to correct, so it is a bad request.
  const asBadRequest = (error: unknown): never => {
    if (error instanceof UserFacingError) {
      throw new SendingFailure(error.message, 400);
    }
    throw error;
  };

  let selection = await selectFormat(recipientCapabilities);
  let initial: ReturnType<typeof encodeAs>;
  try {
    initial = encodeAs(selection, document);
  } catch (error) {
    // A format the recipient lookup chose, rather than the caller, can refuse a
    // document the default format would write, such as XRechnung without the seller's
    // contact details. The send then goes on as one to a recipient that takes nothing
    // this document can be written as, so email delivery, if configured, still applies.
    const fallback = recipientCapabilities && error instanceof UserFacingError ? await selectFormat(null) : null;
    if (!fallback || fallback.format === selection.format) {
      return asBadRequest(error);
    }
    const refusal = (error as UserFacingError).message;
    selection = {
      ...fallback,
      peppolRoutingFailure: `Recipient ${recipientAddress} only receives ${documentType.translatableTitle.toLowerCase()} documents as ${selection.format.translatableTitle}, which this document cannot be written as. ${refusal}`,
    };
    try {
      initial = encodeAs(selection, document);
    } catch (fallbackError) {
      return asBadRequest(fallbackError);
    }
  }

  const { format, processId, peppolRoutingFailure } = selection;
  const container = wrapContainer ? format.container : undefined;

  const emailSource = input.email?.format === "zugferd" ? document : undefined;
  let { xml } = initial;
  let parsed = parseEncodedDocument(
    documentType,
    format,
    xml,
    processId,
    initial.billing,
  );
  if (input.pdfGeneration?.enabled && !container) {
    document = await addGeneratedPdf(
      input,
      documentType,
      format,
      parsed,
      document,
      documentId,
    );
    try {
      xml = encodeAs(selection, document).xml;
    } catch (error) {
      return asBadRequest(error);
    }
    parsed = parseEncodedDocument(
      documentType,
      format,
      xml,
      processId,
      document,
    );
  }

  let body: BodyInit = xml;
  let originalPayload: PreparedDocument["originalPayload"] = null;
  let warnings: string[] | undefined;
  if (container) {
    const { layout } = initial;
    const hybrid = await container.wrap({
      xmlDocument: xml,
      layout,
      render: () => renderPdfBytes(documentId, documentType, parsed, container.requiresPdfA),
    });
    const { pdf } = hybrid;
    warnings = hybrid.warnings;
    if (layout || input.pdfGeneration?.enabled) {
      const filename = input.pdfGeneration?.filename || layout?.filename || documentType.generateFilename(parsed);
      const attachment = hybrid.rendered ? pdfAttachment(pdfFilename(filename), hybrid.rendered) : layout;
      if (attachment) parsed = { ...parsed, attachments: [attachment, ...(parsed.attachments ?? [])] };
    }
    const bytes = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    body = new Blob([bytes], { type: container.contentType });
    originalPayload = {
      content: pdf,
      containerFormat: container.containerFormat,
    };
  }

  return {
    type: documentType.key,
    emailSource,
    warnings,
    parsed,
    xml,
    docTypeId: format.docTypeId,
    processId,
    peppolRoutingFailure,
    body,
    contentType: format.container?.contentType ?? "application/xml",
    originalPayload,
  };
}
