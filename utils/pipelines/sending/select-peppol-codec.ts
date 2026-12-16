import { getDocumentProfileId } from "@peppol/utils/type-repository/document-profiles";
import type { AccessPointProviderId } from "@peppol/data/peppol-providers";
import type { RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import {
  getPeppolCodecByDocTypeId,
  getPeppolCodecsForType,
  resolvePeppolProcessId,
  resolvePeppolProcessIdCandidates,
} from "@peppol/utils/type-repository/peppol";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { buyerLeitwegId } from "@peppol/utils/parsing/buyer-reference";
import { SendingFailure } from "./errors";
import { isSendingSupported } from "./sending-policy";

export type PeppolSelection = {
  codec: AnyCodecWithPeppolBinding;
  processId: string;
  /**
   * Set when the recipient was looked up and turned out not to be registered for
   * anything we can send this document as. The selection then falls back to the default
   * format, so the document still exists for email delivery, and the caller skips the
   * Peppol transmission that would only fail at the far end.
   */
  peppolRoutingFailure?: string;
};

/**
 * Decide which document type identifier and process a JSON document is sent as.
 *
 * A caller that names both is taken at its word. Where either is left open, and the
 * recipient's receiving capabilities could be looked up, the first combination the
 * recipient is actually registered for wins: document formats are tried in the order the
 * registry declares them and processes in the order the format declares them, both of
 * which state their priority. Without a lookup, the first format and the process the
 * document selects are used, which is what sending did before autorouting existed.
 *
 * One recipient changes that order: a German public authority, addressed by its
 * Leitweg-ID, gets XRechnung first. See orderCodecsForRecipient.
 */
export async function selectPeppolCodecAndProcess(options: {
  documentType: AnyDocumentType;
  document: unknown;
  recipientAddress: string | null;
  doctypeId?: string;
  explicitProfile?: boolean;
  processId?: string;
  company: { country: string; accessPointProvider: AccessPointProviderId };
  isPlayground: boolean;
  capabilities: RecipientCapabilities | null;
}): Promise<PeppolSelection> {
  const { documentType, document, company, isPlayground, capabilities } = options;

  const codecs = getPeppolCodecsForType(documentType.key);
  const requestedCodec = options.doctypeId
    ? getPeppolCodecByDocTypeId(options.doctypeId)
    : undefined;
  if (options.doctypeId && (!requestedCodec || !codecs.includes(requestedCodec))) {
    throw new SendingFailure(
      `Document type identifier is not supported for ${documentType.key}.`,
      400,
    );
  }

  const requestedProcessId = options.processId
    ? normalizeProcessId(options.processId)
    : undefined;

  let candidateCodecs = requestedCodec
    ? [requestedCodec]
    : orderCodecsForRecipient(codecs, options.recipientAddress);
  if (requestedProcessId) {
    // Unlike raw XML, where the process id only names the process the document travels
    // over, here it is written into the document we generate as its profile identifier.
    // An unsupported one therefore produces a document the network refuses, so say which
    // field is at fault instead of letting it come back as a list of failed validation
    // rules.
    candidateCodecs = candidateCodecs.filter((codec) =>
      codec.peppol.supportedProcessIds.includes(requestedProcessId),
    );
    if (candidateCodecs.length === 0) {
      throw new SendingFailure(
        `Process identifier is not supported for ${documentType.key}.`,
        400,
      );
    }
  }

  const defaultCodec = candidateCodecs[0];
  if (!defaultCodec) {
    throw new SendingFailure(
      `Document type identifier is not supported for ${documentType.key}.`,
      400,
    );
  }
  const defaultSelection: PeppolSelection = {
    codec: defaultCodec,
    processId:
      requestedProcessId ?? resolvePeppolProcessId(defaultCodec, document),
  };

  if ((requestedCodec && requestedProcessId && !options.explicitProfile) || !capabilities) {
    return defaultSelection;
  }

  for (const codec of candidateCodecs) {
    if (codec.key === "cii-d22b-en16931") continue;
    if (!capabilities.supportsDocType(codec.peppol.docTypeId)) continue;

    const registeredProcessIds = await capabilities.getProcessIds(
      codec.peppol.docTypeId,
    );
    if (registeredProcessIds === null) {
      // A lookup outage cannot justify email fallback. For a fixed profile, let
      // the access point attempt the exact pair, just as when discovery is down.
      if (options.explicitProfile) return defaultSelection;
      continue;
    }
    const processIds = requestedProcessId
      ? [requestedProcessId]
      : resolvePeppolProcessIdCandidates(codec, document);

    for (const processId of processIds) {
      if (!registeredProcessIds.includes(processId)) continue;
      // A combination this company may not send over is not one to route it over: it
      // would be turned down before it ever reached the recipient.
      if (
        !isSendingSupported({
          docTypeId: codec.peppol.docTypeId,
          processId,
          company,
          isPlayground,
        })
      ) {
        continue;
      }
      return { codec, processId };
    }
  }

  return {
    ...defaultSelection,
    peppolRoutingFailure: options.explicitProfile
      ? `Recipient ${options.recipientAddress} is not registered for the requested document profile and process.`
      : `Recipient ${options.recipientAddress} is not registered to receive ${documentType.translatableTitle.toLowerCase()} documents in any format this company can send.`,
  };
}

/**
 * The formats to try for this recipient, most preferred first. German public
 * authorities, addressed by a Leitweg-ID (scheme 0204), require invoices in XRechnung:
 * the federal invoice portal refuses Peppol BIS documents, although an authority's
 * Peppol registration may list them. For such a recipient the XRechnung formats go
 * first, in registry order, followed by the rest. Every other recipient keeps the
 * registry order, which puts Peppol BIS first.
 */
function orderCodecsForRecipient(
  codecs: AnyCodecWithPeppolBinding[],
  recipientAddress: string | null,
): AnyCodecWithPeppolBinding[] {
  if (buyerLeitwegId(recipientAddress) === null) {
    return codecs;
  }
  const isXRechnung = (codec: AnyCodecWithPeppolBinding) => {
    const profile = getDocumentProfileId(codec);
    return profile === "de-xrechnung-3-ubl" || profile === "de-xrechnung-3-cii";
  };
  return [
    ...codecs.filter(isXRechnung),
    ...codecs.filter((codec) => !isXRechnung(codec)),
  ];
}
