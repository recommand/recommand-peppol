import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import {
  detectPeppolCodec,
  getPeppolCodecByDocTypeId,
  resolvePeppolProcessId,
} from "@peppol/utils/type-repository/peppol";
import { withFranceBusinessProcess } from "@peppol/utils/type-repository/peppol/france-process";
import { selfDeclaredDocTypeId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import { assertDocTypeIdMatchesXml } from "./doctype-consistency";
import { SendingFailure } from "./errors";
import {
  assertProcessIdMatchesDocument,
  declaredProcessIdAmong,
} from "./process-id-consistency";
import type { PreparedDocument, SendingInput } from "./types";

export function prepareXmlDocument(input: SendingInput): PreparedDocument {
  const xml = input.document as string;
  if (input.doctypeId) {
    try {
      assertDocTypeIdMatchesXml(xml, input.doctypeId, input.processId);
    } catch (error) {
      // Only a contradiction it established refuses the send; a failure of the check
      // itself leaves the send as it would have been without it.
      if (error instanceof SendingFailure) throw error;
      console.error("Failed to compare the doctypeId with the XML document:", error);
    }
  }
  const requestedProcessId = input.processId ? normalizeProcessId(input.processId) : undefined;
  const codec = input.doctypeId
    ? getPeppolCodecByDocTypeId(input.doctypeId)
    : detectPeppolCodec(xml, { processId: requestedProcessId });
  
  const docTypeId =
    input.doctypeId ?? codec?.peppol.docTypeId ?? selfDeclaredDocTypeId(xml);
  if (!docTypeId) {
    throw new SendingFailure(
      "Document type could not be detected automatically from your XML document. Please provide the doctypeId manually.",
      400,
    );
  }
  if (input.processId) assertProcessIdMatchesDocument(xml, input.processId);

  const knownProcessId =
    requestedProcessId ??
    (codec && codec.peppol.supportedProcessIds.length > 1
      ? declaredProcessIdAmong(xml, codec.peppol.supportedProcessIds)
      : undefined);

  let type = "unknown";
  let parsed: any = null;
  if (codec) {
    try {
      const documentType = codec.detectDocumentType(xml);
      parsed = documentType.documentSchema.parse(codec.decode(xml, knownProcessId));
      type = documentType.key;
    } catch (error) {
      console.error("Failed to parse outgoing XML document:", error);
    }
  }

  let processId = input.processId;
  if (!processId && codec) {
    processId =
      knownProcessId ??
      (parsed
        ? resolvePeppolProcessId(codec, parsed)
        : codec.peppol.supportedProcessIds[0]);
  }
  if (!processId) {
    throw new SendingFailure(
      "Failed to detect process id. Please provide the processId manually.",
      400,
    );
  }
  if (parsed && !knownProcessId) parsed = withFranceBusinessProcess(parsed, normalizeProcessId(processId));

  return {
    type,
    parsed,
    xml,
    docTypeId,
    processId: normalizeProcessId(processId),
    body: xml,
    contentType: "application/xml",
    originalPayload: null,
  };
}
