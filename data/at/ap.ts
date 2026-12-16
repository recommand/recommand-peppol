import type { SendAs4Response } from "@peppol/data/phase4-ap/client";
import {
  DOCUMENT_SCHEME,
  PARTICIPANT_SCHEME,
  PROCESS_SCHEME,
} from "@peppol/data/phoss-smp/service-metadata";
import { SmlLookupError, SmpLookupError, verifyDocumentSupport } from "@peppol/data/recipient";
import {
  buildStandardBusinessDocument,
  extractStandardBusinessDocumentPayload,
  type SbdhPayload,
} from "@peppol/utils/sbdh";
import { UserFacingError } from "@peppol/utils/util";
import { claimOutgoingEnvelope } from "@peppol/data/provider-sent/claims";
import { ArratechHttpError, fetchArratech, fetchArratechJson, getArratechConfig } from "@peppol/data/at/client";

const UNCERTAIN_CLIENT_ERRORS = new Set([408, 409, 425, 429]);

function transactionRefused(error: unknown): boolean {
  return error instanceof ArratechHttpError && error.status >= 400 && error.status < 500 &&
    !UNCERTAIN_CLIENT_ERRORS.has(error.status);
}

// Raised when the recipient's SMP entry for the document cannot be resolved: the
// address is not registered, or not for this document type. Told apart from the
// other ways a send fails so the delivery can say the recipient was not found. An SML
// or SMP that gives no answer is not one of them: the recipient may well be registered,
// so that send fails as a transport error.
class RecipientLookupError extends UserFacingError {}

// Arratech does not synchronously check receiver support before accepting a transaction, so
// we perform the SMP-level document type and process check ourselves.
async function checkReceiverSupportsDocumentType(options: {
  receiverId: string;
  docTypeId: string;
  processId: string;
  useTestNetwork: boolean;
}): Promise<void> {
  const { receiverId, docTypeId, processId, useTestNetwork } = options;

  try {
    await verifyDocumentSupport({
      recipientAddress: receiverId,
      documentType: docTypeId,
      processId,
      useTestNetwork,
    });
  } catch (error) {
    const encodedProcessId = processId.includes("::")
      ? processId
      : `${PROCESS_SCHEME}::${processId}`;
    const endpoint = `${PARTICIPANT_SCHEME}::${receiverId}, ${DOCUMENT_SCHEME}::${docTypeId}, ${encodedProcessId}`;
    if (error instanceof SmlLookupError || error instanceof SmpLookupError) {
      const source = error instanceof SmlLookupError ? "the SML" : "the recipient's SMP";
      throw new UserFacingError(`Failed to resolve SMP endpoint (${endpoint}): ${source} gave no usable answer, try again later`);
    }
    throw new RecipientLookupError(`Failed to resolve SMP endpoint (${endpoint})`);
  }
}

async function toSbdhPayload(
  body: BodyInit,
  contentType: string | undefined
): Promise<SbdhPayload> {
  if (typeof body === "string") {
    return { kind: "xml", xml: body };
  }
  if (body instanceof Blob) {
    return {
      kind: "binary",
      base64Content: Buffer.from(await body.arrayBuffer()).toString("base64"),
      mimeType: contentType ?? body.type ?? "application/octet-stream",
    };
  }
  throw new Error("Unsupported document body type for AT access point");
}

export async function sendAs4(options: {
  senderId: string;
  receiverId: string;
  docTypeId: string;
  processId: string;
  countryC1: string;
  body: BodyInit;
  contentType?: string;
  useTestNetwork: boolean;
}): Promise<SendAs4Response> {
  const config = getArratechConfig(options.useTestNetwork);

  // The SBDH carries the process id and its scheme separately, so split a qualified id
  // rather than assuming the default scheme. Document type ids are left alone: they
  // contain "::" themselves and Peppol fixes their scheme.
  const processSchemeSeparator = options.processId.indexOf("::");
  const processIdScheme =
    processSchemeSeparator === -1
      ? PROCESS_SCHEME
      : options.processId.substring(0, processSchemeSeparator);
  const processId =
    processSchemeSeparator === -1
      ? options.processId
      : options.processId.substring(processSchemeSeparator + 2);

  let postedEnvelopeId: string | null = null;
  try {
    await checkReceiverSupportsDocumentType({
      receiverId: options.receiverId,
      docTypeId: options.docTypeId,
      processId: options.processId,
      useTestNetwork: options.useTestNetwork,
    });

    // Arratech expects a full Standard Business Document (SBDH envelope +
    // payload), not the bare business document.
    const standardBusinessDocument = buildStandardBusinessDocument({
      senderId: options.senderId,
      receiverId: options.receiverId,
      docTypeId: options.docTypeId,
      processId,
      countryC1: options.countryC1,
      documentIdScheme: DOCUMENT_SCHEME,
      processIdScheme,
      payload: await toSbdhPayload(options.body, options.contentType),
    });

    // Claimed before Arratech sees the document, so the transaction it reports back
    // for this envelope is already recognisable as one of our sends (see
    // data/provider-sent).
    await claimOutgoingEnvelope(standardBusinessDocument.instanceIdentifier);

    const searchParams = new URLSearchParams({ ap: config.apRef });
    postedEnvelopeId = standardBusinessDocument.instanceIdentifier;
    const { transactionId } = await fetchArratechJson<{ transactionId: string }>(
      `/orgs/${config.orgId}/transactions?${searchParams.toString()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/xml",
        },
        body: standardBusinessDocument.xml,
        useTestNetwork: options.useTestNetwork,
      }
    );

    return {
      ok: true,
      peppolMessageId: null,
      peppolConversationId: null,
      receivedPeppolSignalMessage: null,
      sbdhInstanceIdentifier: standardBusinessDocument.instanceIdentifier,
      apTransactionId: transactionId ?? null,
    };
  } catch (error) {
    if (transactionRefused(error)) {
      postedEnvelopeId = null;
    }
    console.error("Failed to send document via Arratech AP:", error);
    return {
      ok: false,
      peppolMessageId: null,
      peppolConversationId: null,
      receivedPeppolSignalMessage: null,
      sbdhInstanceIdentifier: postedEnvelopeId,
      apTransactionId: null,
      sendingException: {
        message:
          error instanceof Error
            ? error.message
            : "Failed to send document via AT access point",
        category:
          error instanceof RecipientLookupError ? "recipient_not_found" : "transport",
      },
      ...(postedEnvelopeId ? { outcomeUnknown: true as const } : {}),
    };
  }
}

/**
 * Downloads the business document of a transaction and unwraps it from its SBDH
 * envelope, for both the documents Arratech received for us and the ones it sent on
 * our behalf. Returns null when the document cannot be fetched, which is retried
 * rather than treated as an empty document.
 */
export async function downloadBusinessDocument(options: {
  transactionId: string;
  useTestNetwork: boolean;
}): Promise<{ body: string | Blob; contentType: string } | null> {
  const config = getArratechConfig(options.useTestNetwork);
  const response = await fetchArratech(
    `/orgs/${config.orgId}/transactions/${options.transactionId}/business_document`,
    { useTestNetwork: options.useTestNetwork }
  );
  if (!response.ok) {
    console.error("Failed to download Arratech business document:", response.status);
    return null;
  }

  const documentPayload = extractStandardBusinessDocumentPayload(
    await response.text()
  );
  if (documentPayload.kind === "binary") {
    return {
      contentType: documentPayload.mimeType,
      body: new Blob([new Uint8Array(documentPayload.content)], {
        type: documentPayload.mimeType,
      }),
    };
  }
  return { contentType: "application/xml", body: documentPayload.xml };
}
