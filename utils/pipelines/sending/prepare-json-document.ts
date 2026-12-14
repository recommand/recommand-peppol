import type { RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import { generateAndAttachRepositoryPdf } from "@peppol/utils/pdf-attachment-helper";
import { UserFacingError } from "@peppol/utils/util";
import type { AnyDocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { emailRecipientAddress } from "./email-recipient-address";
import { SendingFailure } from "./errors";
import { selectPeppolCodecAndProcess, type PeppolSelection } from "@peppol/utils/pipelines/sending/select-peppol-codec";
import type { PreparedDocument, SendingContext, SendingInput } from "./types";

const NULL_RECIPIENT_ADDRESS = "0000:0000";

async function addGeneratedPdf(
  input: SendingInput,
  documentType: AnyDocumentType,
  codec: AnyDocumentCodec,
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
      pdfa: codec.container?.requiresPdfA,
    },
  );
}

function parseEncodedDocument(
  documentType: AnyDocumentType,
  codec: AnyDocumentCodec,
  xml: string,
  fallback: any,
): any {
  try {
    return documentType.documentSchema.parse(codec.decode(xml));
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
    selectPeppolCodecAndProcess({
      documentType,
      document,
      recipientAddress,
      doctypeId: input.doctypeId,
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
  const encodeAs = (selection: PeppolSelection, value: any) =>
    selection.codec.encode(value, {
      processId: selection.processId,
      senderAddress,
      recipientAddress: documentRecipientAddress(selection, value),
      isDocumentValidationEnforced: true,
    });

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
  let initialXml: string;
  try {
    initialXml = encodeAs(selection, document);
  } catch (error) {
    // A format the recipient lookup chose, rather than the caller, can refuse a
    // document the default format would write, such as XRechnung without the seller's
    // contact details. The send then goes on as one to a recipient that takes nothing
    // this document can be written as, so email delivery, if configured, still applies.
    const fallback = recipientCapabilities && error instanceof UserFacingError ? await selectFormat(null) : null;
    if (!fallback || fallback.codec === selection.codec) {
      return asBadRequest(error);
    }
    const refusal = (error as UserFacingError).message;
    selection = {
      ...fallback,
      peppolRoutingFailure: `Recipient ${recipientAddress} only receives ${documentType.translatableTitle.toLowerCase()} documents as ${selection.codec.translatableTitle}, which this document cannot be written as. ${refusal}`,
    };
    try {
      initialXml = encodeAs(selection, document);
    } catch (fallbackError) {
      return asBadRequest(fallbackError);
    }
  }

  const { codec, processId, peppolRoutingFailure } = selection;
  const encode = (value: any) => {
    try {
      return encodeAs(selection, value);
    } catch (error) {
      return asBadRequest(error);
    }
  };

  const emailSource = input.email?.format === "zugferd" ? document : undefined;
  let xml = initialXml;
  let parsed = parseEncodedDocument(documentType, codec, xml, document);
  if (input.pdfGeneration?.enabled) {
    document = await addGeneratedPdf(
      input,
      documentType,
      codec,
      parsed,
      document,
      documentId,
    );
    xml = encode(document);
    parsed = parseEncodedDocument(documentType, codec, xml, document);
  }

  let body: BodyInit = xml;
  let originalPayload: PreparedDocument["originalPayload"] = null;
  if (codec.container && wrapContainer) {
    const container = await codec.container.wrap({
      xmlDocument: xml,
      sourceDocument: document,
    });
    const bytes = container.buffer.slice(
      container.byteOffset,
      container.byteOffset + container.byteLength,
    ) as ArrayBuffer;
    body = new Blob([bytes], { type: codec.container.contentType });
    originalPayload = {
      content: container,
      containerFormat: codec.container.containerFormat,
    };
  }

  return {
    type: documentType.key,
    emailSource,
    parsed,
    xml,
    docTypeId: codec.peppol.docTypeId,
    processId,
    peppolRoutingFailure,
    body,
    contentType: codec.container?.contentType ?? "application/xml",
    originalPayload,
  };
}
