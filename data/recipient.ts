import { createHash } from "crypto";
import { PARTICIPANT_SCHEME, DOCUMENT_SCHEME, PROCESS_SCHEME } from "./phoss-smp/service-metadata";
import { XMLParser } from "fast-xml-parser";
import { base32Encode } from "@peppol/utils/base32";
import { resolveNaptr, smlResolver } from "@peppol/utils/naptr";
import { resolveDocTypeId } from "@peppol/utils/type-repository/receiving-capabilities";
import { getDocumentTypeName } from "@peppol/utils/document-type-lookup";
import { parseCertificateExpiry } from "@peppol/utils/certificate";
import { UserFacingError } from "@peppol/utils/util";

const SML_ZONE = "participant.sml.prod.tech.peppol.org";
const SML_TEST_ZONE = "participant.sml.test.tech.peppol.org";

function stripTrailingEquals(str: string): string {
  return str.replace(/=+$/, "");
}

/** The name the SML publishes a participant's NAPTR record under. */
export function getNaptrDomain({recipientAddress, useTestNetwork}: {recipientAddress: string, useTestNetwork: boolean}): string {
  const dnsZone = useTestNetwork ? SML_TEST_ZONE : SML_ZONE;

  const sha256Hash = createHash("sha256")
    .update(recipientAddress.toLowerCase())
    .digest();

  const base32Hash = stripTrailingEquals(base32Encode(sha256Hash));
  return `${base32Hash}.${PARTICIPANT_SCHEME}.${dnsZone}`.toLowerCase();
}

/** A participant's URL on an SMP: its service group, which the service metadata paths extend. */
function participantUrl(smpBaseUrl: string, recipientAddress: string): string {
  const baseUrl = smpBaseUrl.endsWith("/") ? smpBaseUrl.slice(0, -1) : smpBaseUrl;
  return `${baseUrl}/${PARTICIPANT_SCHEME}::${encodeURIComponent(recipientAddress)}`;
}

export type SmpLookup = { status: "found"; smpUrl: string } | { status: "absent" } | { status: "unknown" };

/**
 * Where the SML points a participant: `found` with the participant's URL on its SMP,
 * `absent` when DNS answered that the SML holds no entry for it, and `unknown` when no
 * such answer came (a timeout, a failing DNS server, a record that names no usable SMP).
 *
 * Only the participant's NAPTR record is consulted. Peppol has forbidden looking up an
 * SMP through the older CNAME records since November 2025, and the SML no longer has to
 * publish them.
 */
export async function lookUpSmpUrl(
  {recipientAddress, useTestNetwork}: {recipientAddress: string, useTestNetwork: boolean},
  resolver: Parameters<typeof resolveNaptr>[1] = smlResolver,
): Promise<SmpLookup> {
  const naptr = await resolveNaptr(getNaptrDomain({recipientAddress, useTestNetwork}), resolver);
  if (naptr.status === "found") {
    return { status: "found", smpUrl: participantUrl(naptr.smpUrl, recipientAddress) };
  }
  return naptr;
}

/**
 * Whether the SML answers that it holds no entry for a participant: DNS says there is no
 * NAPTR record for it. The access point resolves a recipient through the same record, so
 * a transmission to such a participant cannot be delivered.
 *
 * Only that answer counts. A lookup that fails in any other way (a timeout, a failing
 * DNS server) returns false, so a caller treats the participant as possibly registered.
 */
export async function isParticipantUnregistered(
  {recipientAddress, useTestNetwork}: {recipientAddress: string, useTestNetwork: boolean},
  resolver: Parameters<typeof resolveNaptr>[1] = smlResolver,
): Promise<boolean> {
  return (await lookUpSmpUrl({recipientAddress, useTestNetwork}, resolver)).status === "absent";
}

/**
 * Raised when the SML gives no answer about a participant, as opposed to answering that
 * it holds no entry for it. The participant may well be registered, so a caller retries
 * or refuses rather than concluding either way.
 */
export class SmlLookupError extends UserFacingError {
  constructor(recipientAddress: string) {
    super(`Could not look up ${PARTICIPANT_SCHEME}::${recipientAddress} in the SML: DNS gave no usable answer. Try again later.`);
    this.name = "SmlLookupError";
  }
}

/** The participant's URL on its SMP. Throws when the SML has no entry for it, or gives no answer (SmlLookupError). */
export async function getSmpUrl({recipientAddress, useTestNetwork}: {recipientAddress: string, useTestNetwork: boolean}): Promise<string> {
  const lookup = await lookUpSmpUrl({recipientAddress, useTestNetwork});
  if (lookup.status === "unknown") {
    throw new SmlLookupError(recipientAddress);
  }
  if (lookup.status === "absent") {
    throw new Error(`${PARTICIPANT_SCHEME}::${recipientAddress} is not registered in the SML`);
  }
  return lookup.smpUrl;
}

const smpXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseAttributeValue: true,
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
});

/**
 * Read the document type id out of a ServiceMetadataReference URL, whose path ends in
 * `/services/{scheme}::{docTypeId}`. Returns null for a reference that is not shaped
 * that way, which is all an SMP tells us about a document type we cannot address.
 */
export function docTypeIdFromServiceMetadataRef(ref: string): string | null {
  try {
    const url = new URL(ref);
    const servicesIdx = url.pathname.lastIndexOf("/services/");
    if (servicesIdx === -1) return null;

    const rawDocType = url.pathname.substring(servicesIdx + "/services/".length);
    const decoded = decodeURIComponent(rawDocType);
    // Strip the scheme prefix (e.g. "busdox-docid-qns::")
    const schemeEnd = decoded.indexOf("::");
    return schemeEnd !== -1 ? decoded.substring(schemeEnd + 2) : decoded;
  } catch {
    return null;
  }
}

/**
 * Raised when a participant's SMP gives no usable answer: an error status other than
 * 404, a network error, a timeout or a response that cannot be read. Like an SML that
 * gives no answer, it says nothing about whether the participant is registered.
 */
export class SmpLookupError extends UserFacingError {
  /** Why the SMP gave no usable answer, such as "it answered 500". */
  readonly reason: string;

  constructor(url: string, reason: string) {
    super(`Could not read ${url} from the participant's SMP: ${reason}. Try again later.`);
    this.name = "SmpLookupError";
    this.reason = reason;
  }
}

// How long an SMP may take to answer. A send waits for its recipient's SMP, so one that
// hangs must not hold the send up indefinitely.
const SMP_TIMEOUT_MS = 10_000;

/** Fetch from a participant's SMP, giving up after SMP_TIMEOUT_MS. */
function fetchFromSmp(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(SMP_TIMEOUT_MS) });
}

export type ServiceGroup = {
  serviceMetadataReferences: string[];
  smpHostnames: string[];
  supportedDocuments: { name: string; docTypeId: string }[];
};

/**
 * Read a participant's service group from its SMP: the document types it is registered
 * for. Throws SmpLookupError when the SMP gives no usable answer, including a 404 for a
 * participant the SML points to it for.
 */
export async function readServiceGroup(smpUrl: string): Promise<ServiceGroup> {
  let data: string;
  try {
    const response = await fetchFromSmp(smpUrl);
    if (!response.ok) {
      throw new SmpLookupError(smpUrl, `it answered ${response.status}`);
    }
    data = await response.text();
  } catch (error) {
    if (error instanceof SmpLookupError) throw error;
    const reason = error instanceof Error && error.name === "TimeoutError" ? "it did not answer in time" : `the request failed (${error})`;
    throw new SmpLookupError(smpUrl, reason);
  }

  const serviceMetadataRefs: string[] = [];
  const smpHostnames: Set<string> = new Set();

  // An answer that cannot be read lists no document types.
  try {
    const xmlDoc = smpXmlParser.parse(data);
    const serviceGroup = xmlDoc.ServiceGroup || xmlDoc["smp:ServiceGroup"];
    const refCollection = serviceGroup?.ServiceMetadataReferenceCollection || serviceGroup?.["smp:ServiceMetadataReferenceCollection"];
    const references = refCollection?.ServiceMetadataReference || refCollection?.["smp:ServiceMetadataReference"];
    if (references) {
      const refArray = Array.isArray(references) ? references : [references];
      for (const ref of refArray) {
        if (ref && ref["@_href"]) {
          serviceMetadataRefs.push(ref["@_href"]);
          smpHostnames.add(new URL(ref["@_href"]).hostname);
        }
      }
    }
  } catch {
  }

  const supportedDocuments = serviceMetadataRefs
    .map((ref) => {
      const docTypeId = docTypeIdFromServiceMetadataRef(ref);
      return docTypeId ? { name: getDocumentTypeName(docTypeId), docTypeId } : null;
    })
    .filter((d): d is { name: string; docTypeId: string } => d !== null);

  return {
    serviceMetadataReferences: serviceMetadataRefs,
    smpHostnames: Array.from(smpHostnames),
    supportedDocuments,
  };
}

export async function verifyRecipient({recipientAddress, useTestNetwork}: {recipientAddress: string, useTestNetwork: boolean}) {
  const smpUrl = await getSmpUrl({recipientAddress, useTestNetwork});

  try {
    return { smpUrl, ...(await readServiceGroup(smpUrl)) };
  } catch (error: unknown) {
    if (error instanceof Error) {
      throw new Error(`Failed to verify recipient: ${error.message}`);
    }
    throw new Error("Failed to verify recipient: Unknown error occurred");
  }
}

export type ServiceMetadataResult = {
  serviceProvider: string | null;
  serviceEndpoint: string | null;
  technicalContact: string | null;
  certificateExpiry: string | null;
};

/**
 * Bring a process id to its `scheme::value` form, so a caller-supplied id and an SMP
 * ProcessIdentifier (which carries its scheme in an attribute) can be compared. An
 * unqualified id is assumed to use the default process scheme.
 */
function qualifiedProcessId(value: unknown): string | null {
  if (typeof value === "string") {
    const processId = value.trim();
    return processId.includes("::") ? processId : `${PROCESS_SCHEME}::${processId}`;
  }
  const node = value as { "#text"?: unknown; "@_scheme"?: unknown } | undefined;
  if (typeof node?.["#text"] !== "string") return null;
  return `${node["@_scheme"] ?? PROCESS_SCHEME}::${node["#text"].trim()}`;
}

/**
 * Fetch a ServiceMetadata XML from an SMP and parse endpoint details.
 * When a processId is given, only the matching process is considered.
 *
 * Returns null when the SMP answers that it has no such registration: a 404, or service
 * metadata without the process or an endpoint for it. Throws SmpLookupError when the
 * SMP gives no usable answer, such as an error status or a page that is not service
 * metadata, which says nothing about the registration.
 */
export async function fetchServiceMetadata(serviceMetadataUrl: string, options?: { processId?: string }): Promise<ServiceMetadataResult | null> {
  let xml: string;
  try {
    const response = await fetchFromSmp(serviceMetadataUrl);
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new SmpLookupError(serviceMetadataUrl, `it answered ${response.status}`);
    }
    xml = await response.text();
  } catch (error) {
    if (error instanceof SmpLookupError) throw error;
    const reason = error instanceof Error && error.name === "TimeoutError" ? "it did not answer in time" : `the request failed (${error})`;
    throw new SmpLookupError(serviceMetadataUrl, reason);
  }

  // The parser does not reject malformed input; it yields no ServiceMetadata element.
  const doc = smpXmlParser.parse(xml);

  // Navigate: ServiceMetadata > ServiceInformation > ProcessList > Process > ServiceEndpointList > Endpoint
  const serviceMetadata = doc?.ServiceMetadata || doc?.SignedServiceMetadata?.ServiceMetadata;
  if (!serviceMetadata) {
    throw new SmpLookupError(serviceMetadataUrl, "its answer is not service metadata");
  }
  const serviceInfo = serviceMetadata?.ServiceInformation;
  const processList = serviceInfo?.ProcessList;
  const processes = Array.isArray(processList?.Process)
    ? processList.Process
    : processList?.Process
      ? [processList.Process]
      : [];
  const expectedProcessId = options?.processId ? qualifiedProcessId(options.processId) : null;
  const process = expectedProcessId
    ? processes.find((p: any) => qualifiedProcessId(p?.ProcessIdentifier) === expectedProcessId)
    : processes[0];
  const endpointList = process?.ServiceEndpointList;
  const endpoint = Array.isArray(endpointList?.Endpoint) ? endpointList.Endpoint[0] : endpointList?.Endpoint;

  if (!endpoint) return null;

  const endpointRef = endpoint.EndpointReference;
  const serviceEndpoint: string | null = endpointRef?.Address ?? null;

  const rawCert: string | null = endpoint.Certificate ?? null;
  const certificateExpiry = rawCert ? parseCertificateExpiry(rawCert) : null;

  return {
    serviceProvider: endpoint.ServiceDescription ?? null,
    serviceEndpoint,
    technicalContact: endpoint.TechnicalContactUrl ?? null,
    certificateExpiry,
  };
}

/**
 * List the process ids a ServiceMetadata registration is addressable over, in the order
 * the SMP states them. The scheme is dropped so the ids compare against the ones the
 * document format registry declares, which are written unqualified.
 */
export async function fetchServiceProcessIds(serviceMetadataUrl: string): Promise<string[]> {
  const response = await fetchFromSmp(serviceMetadataUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch service metadata: ${response.statusText}`);
  }

  const doc = smpXmlParser.parse(await response.text());
  const serviceMetadata = doc.ServiceMetadata || doc.SignedServiceMetadata?.ServiceMetadata;
  const processList = serviceMetadata?.ServiceInformation?.ProcessList;
  const processes = Array.isArray(processList?.Process)
    ? processList.Process
    : processList?.Process
      ? [processList.Process]
      : [];

  return processes
    .map((process: any) => qualifiedProcessId(process?.ProcessIdentifier))
    .filter((processId: string | null): processId is string => processId !== null)
    .map((processId: string) => processId.substring(processId.indexOf("::") + 2));
}

/**
 * The URL of a participant's service metadata for one document type, given its service
 * group URL. A simplified document type such as "invoice" is resolved to its full id.
 */
export function serviceMetadataUrl(smpUrl: string, documentType: string): string {
  return `${smpUrl}/services/${DOCUMENT_SCHEME}::${encodeURIComponent(resolveDocTypeId(documentType))}`;
}

export async function verifyDocumentSupport({recipientAddress, documentType, processId, useTestNetwork}: {recipientAddress: string, documentType: string, processId?: string, useTestNetwork: boolean}) {
  const smpUrl = await getSmpUrl({recipientAddress, useTestNetwork});

  const smpUrlWithDocumentType = serviceMetadataUrl(smpUrl, documentType);

  const endpointDetails = await fetchServiceMetadata(smpUrlWithDocumentType, { processId });

  if (!endpointDetails) {
    throw new Error("Failed to verify document type capabilities: no endpoint found");
  }

  return {
    smpUrl: smpUrlWithDocumentType,
    endpointDetails,
  };
}

/**
 * Fetch business card from an SMP server.
 * Returns null if the SMP doesn't support business cards (404).
 */
export async function fetchBusinessCard({smpUrl, participantId}: {smpUrl: string, participantId: string}): Promise<{
  companyName: string | null;
  countryCode: string | null;
} | null> {
  try {
    // Extract SMP base URL (everything before the participant identifier path)
    const url = new URL(smpUrl);
    const baseUrl = `${url.protocol}//${url.host}`;

    const bcUrl = `${baseUrl}/businesscard/${PARTICIPANT_SCHEME}::${encodeURIComponent(participantId)}`;
    const response = await fetchFromSmp(bcUrl);
    if (!response.ok) return null;

    const xml = await response.text();
    const doc = smpXmlParser.parse(xml);

    const businessCard = doc.BusinessCard;
    if (!businessCard) return null;

    const entity = Array.isArray(businessCard.BusinessEntity)
      ? businessCard.BusinessEntity[0]
      : businessCard.BusinessEntity;

    if (!entity) return null;

    const nameObj = Array.isArray(entity.Name) ? entity.Name[0] : entity.Name;
    const companyName: string | null = (typeof nameObj === "string" ? nameObj : nameObj?.["#text"]) ?? null;
    const countryCode: string | null = entity.CountryCode ?? null;

    return { companyName, countryCode };
  } catch {
    return null;
  }
}
