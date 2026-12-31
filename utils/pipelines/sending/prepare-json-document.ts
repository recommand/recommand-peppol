import { documentRenderContext } from "@peppol/utils/document-render-context";
import { isHybridProfile } from "@peppol/utils/type-repository/document-profiles/catalogue";
import type { RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import { generateAndAttachRepositoryPdf, pdfAttachment, pdfFilename } from "@peppol/utils/pdf-attachment-helper";
import { TEMPLATE_NOT_USED_WARNING } from "@peppol/utils/parsing/send-document";
import { UserFacingError } from "@peppol/utils/util";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { AnyDocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { AnyDocumentType, RenderContext } from "@peppol/utils/type-repository/document-types/types";
import { emailRecipientAddress } from "./email-recipient-address";
import { SendingFailure } from "./errors";
import { selectPeppolCodecAndProcess, type PeppolSelection } from "@peppol/utils/pipelines/sending/select-peppol-codec";
import type { PreparedDocument, SendingContext, SendingInput } from "./types";

const NULL_RECIPIENT_ADDRESS = "0000:0000";

async function addGeneratedPdf(
  input: SendingInput,
  documentType: AnyDocumentType,
  documentToRender: any,
  documentToAttachTo: any,
  context: RenderContext,
): Promise<{ document: any; pdf: Buffer }> {
  if (!documentType.pdfGeneration) {
    throw new SendingFailure(
      `PDF generation is not supported for ${documentType.key ?? "this document type"}.`,
      400,
    );
  }

  return generateAndAttachRepositoryPdf(
    context,
    documentType,
    documentToRender,
    documentToAttachTo,
    {
      customPdfFilename: input.pdfGeneration?.filename?.trim(),
      template: input.pdfGeneration?.template,
    },
  );
}

function parseEncodedDocument(
  documentType: AnyDocumentType,
  codec: AnyDocumentCodec,
  xml: string,
  processId: string,
  fallback: any,
): any {
  try {
    return documentType.documentSchema.parse(codec.decode(xml, processId));
  } catch (error) {
    console.error(`Failed to parse ${codec.translatableTitle} XML:`, error);
    return fallback;
  }
}

export async function prepareJsonDocument(options: {
  input: SendingInput;
  company: SendingContext["var"]["company"];
  senderAddress: string;
  recipientAddress: string | null;
  documentId: string;
  /** The language a PDF generated for the document is in. */
  language: DocumentLanguage;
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
    language,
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
    selectPeppolCodecAndProcess({
      documentType,
      document,
      recipientAddress,
      doctypeId: input.doctypeId,
      explicitProfile: !!input.documentProfile,
      processId: input.processId,
      company,
      isPlayground,
      capabilities,
    });
  const documentRecipientAddress = (selection: PeppolSelection, value: any) =>
    recipientAddress ??
    (structuredEmailTo
      ? emailRecipientAddress({
          documentType,
          document: value,
          codec: selection.codec,
          emailTo: structuredEmailTo,
        })
      : NULL_RECIPIENT_ADDRESS);
  const encodeAs = (selection: PeppolSelection, value: any) => {
    const hybrid = wrapContainer ? selection.codec.container?.splitLayout(value.attachments) : undefined;
    const billing = hybrid ? { ...value, attachments: hybrid.attachments } : value;
    const xml = selection.codec.encode(billing, {
      processId: selection.processId,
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
    const fallback = !input.documentProfile && recipientCapabilities && error instanceof UserFacingError ? await selectFormat(null) : null;
    if (!fallback || fallback.codec === selection.codec) {
      return asBadRequest(error);
    }
    const refusal = (error as UserFacingError).message;
    selection = {
      ...fallback,
      peppolRoutingFailure: `Recipient ${recipientAddress} only receives ${documentType.translatableTitle.toLowerCase()} documents as ${selection.codec.translatableTitle}, which this document cannot be written as. ${refusal}`,
    };
    try {
      initial = encodeAs(selection, document);
    } catch (fallbackError) {
      return asBadRequest(fallbackError);
    }
  }

  const { codec, processId, peppolRoutingFailure } = selection;
  const container = wrapContainer ? codec.container : undefined;

  const original = document;
  let { xml } = initial;
  let parsed = parseEncodedDocument(documentType, codec, xml, processId, initial.billing);
  let generatedPdf: Buffer | undefined;
  if (input.pdfGeneration?.enabled && !container) {
    ({ document, pdf: generatedPdf } = await addGeneratedPdf(
      input,
      documentType,
      parsed,
      document,
      await documentRenderContext(documentId, language),
    ));
    try {
      xml = encodeAs(selection, document).xml;
    } catch (error) {
      return asBadRequest(error);
    }
    parsed = parseEncodedDocument(documentType, codec, xml, processId, document);
  }

  let body: BodyInit = xml;
  let originalPayload: PreparedDocument["originalPayload"] = null;
  let warnings: string[] | undefined;
  let containerFilename: string | undefined;
  if (container) {
    const { layout } = initial;
    const hybrid = await container.wrap({
      xmlDocument: xml,
      layout,
      context: await documentRenderContext(documentId, language),
      type: documentType,
      parsed,
    });
    const { pdf } = hybrid;
    warnings = input.pdfGeneration?.template
      ? [...hybrid.warnings, TEMPLATE_NOT_USED_WARNING]
      : hybrid.warnings;
    const filename = input.pdfGeneration?.filename || layout?.filename || documentType.generateFilename(parsed);
    containerFilename = pdfFilename(filename);
    if (layout || input.pdfGeneration?.enabled) {
      const attachment = hybrid.rendered ? pdfAttachment(pdfFilename(filename), hybrid.rendered) : layout;
      if (attachment) {
        generatedPdf = hybrid.rendered;
        parsed = { ...parsed, attachments: [attachment, ...(parsed.attachments ?? [])] };
        if (input.pdfGeneration?.enabled) {
          document = { ...document, attachments: [attachment, ...(initial.billing.attachments ?? [])] };
        }
      }
    }
    const bytes = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    body = new Blob([bytes], { type: container.contentType });
    originalPayload = {
      content: pdf,
      containerFormat: container.containerFormat,
    };
  }

  const emailProfile = recipientAddress && input.email?.documentProfile;
  const emailSource = isHybridProfile(input.email?.documentProfile) ? original : document;
  return {
    type: documentType.key,
    emailSource: emailProfile ? emailSource : undefined,
    warnings,
    parsed,
    generatedPdf,
    xml,
    docTypeId: codec.peppol.docTypeId,
    processId,
    peppolRoutingFailure,
    body,
    contentType: container?.contentType ?? "application/xml",
    originalPayload,
    containerFilename,
  };
}
