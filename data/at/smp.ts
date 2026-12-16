import { UserFacingError } from "@peppol/utils/util";
import { type Company, getCompanyById, type InsertCompany } from "@peppol/data/companies";
import { type CompanyDocumentType, getCompanyDocumentTypes } from "@peppol/data/company-document-types";
import { type CompanyIdentifier, anotherFrenchCompanyUsesParticipant, canUpsertCompanyIdentifier, getCompanyIdentifiers, isIdentifierPublishedByAnotherCompany } from "@peppol/data/company-identifiers";
import { DOCUMENT_SCHEME, PROCESS_SCHEME } from "@peppol/data/phoss-smp/service-metadata";
import { type ArratechDocumentType, getArratechDocumentTypes } from "./document-types";
import { fetchArratech, fetchArratechJson, getArratechConfig } from "./client";
import { findOrganisationParticipant } from "./external-participant";
import type { UnregisterCompanyOptions } from "../smp-providers";
import { isSiren } from "@peppol/utils/identifier-validation";
import {
  type ArratechSupportedDocumentType,
  mergeSupportedDocumentTypes,
} from "./supported-document-types";

type MinimalCompanyIdentifier = {
  scheme: string;
  identifier: string;
};

type ArratechBusinessCard = {
  legalName: string;
  legalIdentifier?: string;
  legalIdentifierCode?: string;
  countryCode: string;
  taxIdentifier?: string;
  businessAddress: {
    streetAddress: string;
    postalCode: string;
    city: string;
    country: string;
  };
};

type ArratechParticipant = {
  participantClass?: string;
  id: string;
  status?: string;
  name: string;
  participantIdentifier: string;
  environment?: "PROD" | "TEST";
  smpRef?: string;
  apRef?: string;
  supportedDocumentTypes?: ArratechSupportedDocumentType[] | null;
};

function participantIdentifier(identifier: MinimalCompanyIdentifier): string {
  return `${identifier.scheme}:${identifier.identifier}`;
}

function documentTypeIdentifier(documentTypeCode: string): string {
  return `${DOCUMENT_SCHEME}::${documentTypeCode}`;
}

function processIdentifier(processId: string): string {
  return processId.includes("::") ? processId : `${PROCESS_SCHEME}::${processId}`;
}

function businessCard(company: Company | InsertCompany): ArratechBusinessCard {
  return {
    legalName: company.name,
    legalIdentifier: company.enterpriseNumber ?? undefined,
    legalIdentifierCode: company.enterpriseNumberScheme ?? undefined,
    countryCode: company.country,
    taxIdentifier: company.vatNumber ?? undefined,
    businessAddress: {
      streetAddress: company.address,
      postalCode: company.postalCode,
      city: company.city,
      country: company.country,
    },
  };
}

function arratechEnvironment(useTestNetwork: boolean): "PROD" | "TEST" {
  return useTestNetwork ? "TEST" : "PROD";
}

function getDocumentTypeValue(documentType: ArratechDocumentType): string | null {
  if (documentType["document-type-id"]) {
    return documentType["document-type-id"];
  }

  if (documentType.scheme && documentType.value) {
    return `${documentType.scheme}::${documentType.value}`;
  }

  return null;
}

function supportsProcess(documentType: ArratechDocumentType, processId: string): boolean {
  const processIds = documentType["process-ids"] ?? [];
  if (processIds.length === 0) {
    return true;
  }

  return processIds.some((process) => {
    if (!process.scheme || !process.value) {
      return false;
    }
    return `${process.scheme}::${process.value}` === processId;
  });
}

async function resolveArratechDocumentType(
  documentType: CompanyDocumentType,
  useTestNetwork: boolean
): Promise<ArratechSupportedDocumentType> {
  const docTypeId = documentTypeIdentifier(documentType.docTypeId);
  const processId = processIdentifier(documentType.processId);
  const matches = (arratechDocumentType: ArratechDocumentType) =>
    getDocumentTypeValue(arratechDocumentType) === docTypeId && supportsProcess(arratechDocumentType, processId);
  // A type the cached list lacks may have been added since it was read, so a miss
  // reads the list again before the type is refused.
  const matchingDocumentType = (await getArratechDocumentTypes(useTestNetwork)).find(matches)
    ?? (await getArratechDocumentTypes(useTestNetwork, { maxAgeMs: 60_000 })).find(matches);

  const documentId = matchingDocumentType?.id;
  if (!documentId) {
    throw new UserFacingError(`Document type ${documentType.docTypeId} is not supported by Arratech SMP`);
  }

  return {
    documentId,
    processId,
  };
}

async function resolveArratechDocumentTypes(
  documentTypes: CompanyDocumentType[],
  useTestNetwork: boolean
): Promise<ArratechSupportedDocumentType[]> {
  const resolvedDocumentTypes = await Promise.all(
    documentTypes.map((documentType) => resolveArratechDocumentType(documentType, useTestNetwork))
  );

  if (resolvedDocumentTypes.length > 20) {
    throw new UserFacingError("AT SMP supports at most 20 document types per participant update");
  }

  return resolvedDocumentTypes;
}

export async function getParticipantByIdentifier({
  identifier,
  useTestNetwork,
}: {
  identifier: MinimalCompanyIdentifier;
  useTestNetwork: boolean;
}): Promise<ArratechParticipant | null> {
  const config = getArratechConfig(useTestNetwork);
  const peppolIdentifier = participantIdentifier(identifier);
  const searchParams = new URLSearchParams({
    search: peppolIdentifier,
    limit: "10",
  });
  searchParams.append("filter", `environment:eq:${arratechEnvironment(useTestNetwork)}`);
  searchParams.append("filter", `smpRef:eq:${config.smpRef}`);
  searchParams.append("filter", `apRef:eq:${config.apRef}`);

  const result = await fetchArratechJson<{ items: ArratechParticipant[] }>(
    `/orgs/${config.orgId}/participants?${searchParams.toString()}`,
    {
      method: "GET",
      useTestNetwork,
      signal: AbortSignal.timeout(30_000),
    }
  );

  return result.items.find((participant) => {
    return participant.participantIdentifier === peppolIdentifier
      && (!participant.environment || participant.environment === arratechEnvironment(useTestNetwork))
      && (!participant.smpRef || participant.smpRef === config.smpRef)
      && (!participant.apRef || participant.apRef === config.apRef);
  }) ?? null;
}

async function updateSupportedDocumentTypes({
  participantId,
  documentTypes,
  useTestNetwork,
}: {
  participantId: string;
  documentTypes: ArratechSupportedDocumentType[];
  useTestNetwork: boolean;
}): Promise<void> {
  if (documentTypes.length > 20) {
    throw new UserFacingError("AT SMP supports at most 20 document types per participant");
  }

  const config = getArratechConfig(useTestNetwork);
  await fetchArratechJson<ArratechParticipant>(
    `/orgs/${config.orgId}/participants/${participantId}/supported_document_types`,
    {
      method: "PUT",
      body: JSON.stringify({ supportedDocumentTypes: documentTypes }),
      useTestNetwork,
      signal: AbortSignal.timeout(30_000),
    }
  );
}

async function getSupportedDocumentTypes({
  participantId,
  useTestNetwork,
}: {
  participantId: string;
  useTestNetwork: boolean;
}): Promise<ArratechSupportedDocumentType[]> {
  const config = getArratechConfig(useTestNetwork);
  return await fetchArratechJson<ArratechSupportedDocumentType[]>(
    `/orgs/${config.orgId}/participants/${participantId}/supported_document_types`,
    {
      method: "GET",
      useTestNetwork,
      signal: AbortSignal.timeout(30_000),
    },
  );
}

async function publishParticipant({
  participantId,
  useTestNetwork,
}: {
  participantId: string;
  useTestNetwork: boolean;
}): Promise<void> {
  const config = getArratechConfig(useTestNetwork);
  const result = await fetchArratechJson<PdPublishResult>(
    `/orgs/${config.orgId}/participants/request-pd-publish`,
    {
      method: "POST",
      body: JSON.stringify({ ids: [participantId] }),
      useTestNetwork,
      signal: AbortSignal.timeout(30_000),
    }
  );
  assertPublished(result, participantId);
}

type PdPublishResult = {
  succeeded?: string[];
  failed?: Array<{ id: string; error?: { code?: number | string; message?: string } }>;
};

/** The provider's code for a participant the Directory already lists. */
const ALREADY_PUBLISHED = 1149;
/**
 * The provider's code for a participant it cannot publish yet, such as one whose
 * activation is still pending. It is published again once it is active.
 */
const NOT_YET_PUBLISHABLE = 2402;

/**
 * The provider answers a publication request with 200 and reports each participant's
 * outcome in the body, so a refusal has to be read from there. A participant that is
 * already listed is published, and one that is not active yet is published by its
 * activation; any other refusal is an error, because the company would otherwise be
 * registered without ever appearing in the Peppol Directory. A request that succeeded
 * is still asynchronous: the listing follows minutes later.
 */
export function assertPublished(result: PdPublishResult | null | undefined, participantId: string): void {
  const failure = result?.failed?.find((item) => item.id === participantId);
  const code = Number(failure?.error?.code);
  if (!failure || code === ALREADY_PUBLISHED) {
    return;
  }
  if (code === NOT_YET_PUBLISHABLE) {
    console.warn("Peppol Directory publication deferred until the participant is active:", participantId, failure.error?.message);
    return;
  }
  throw new UserFacingError(
    `Peppol Directory publication was refused (${failure.error?.code ?? "no code"}): ${failure.error?.message ?? "no reason given"}`
  );
}

async function registerCompanyIdentifier({
  company,
  identifier,
  documentTypes,
  useTestNetwork,
  includeCapabilities = true,
  siret,
}: {
  company: Company | InsertCompany;
  identifier: MinimalCompanyIdentifier;
  documentTypes: CompanyDocumentType[];
  useTestNetwork: boolean;
  includeCapabilities?: boolean;
  siret?: string;
}) {
  if (!company.isSmpRecipient || !company.id) {
    return;
  }

  if (!await canUpsertCompanyIdentifier(identifier.scheme, identifier.identifier, undefined, company.id, company.id)) {
    throw new UserFacingError("Company cannot be registered as SMP recipient, it has identifiers that are already registered as recipient with another company.");
  }

  const config = getArratechConfig(useTestNetwork);
  const peppolIdentifier = participantIdentifier(identifier);
  const existingParticipant = await getParticipantByIdentifier({
    identifier,
    useTestNetwork,
  });

  if (existingParticipant && siret && existingParticipant.status !== "ACTIVE") {
    if (includeCapabilities) {
      throw new UserFacingError(`Arratech participant is not active (${existingParticipant.status})`);
    }
    return;
  }

  const participant = existingParticipant
    ? await fetchArratechJson<ArratechParticipant>(
      `/orgs/${config.orgId}/participants/${existingParticipant.id}`,
      {
        method: "PUT",
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          name: company.name,
          businessCard: businessCard(company),
        }),
        useTestNetwork,
      }
    )
    : await fetchArratechJson<ArratechParticipant>(
      `/orgs/${config.orgId}/participants`,
      {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          name: company.name,
          participantIdentifier: peppolIdentifier,
          ...(siret && identifier.scheme === "0225" ? { siret } : {}),
          smpRef: config.smpRef,
          apRef: config.apRef,
          transportProfile: "peppol-transport-as4-v2_0",
          businessCard: businessCard(company),
        }),
        useTestNetwork,
      }
    );

  if (!includeCapabilities) {
    return;
  }

  const requestedDocumentTypes = await resolveArratechDocumentTypes(documentTypes, useTestNetwork);
  const currentDocumentTypes = existingParticipant
    ? await getSupportedDocumentTypes({
      participantId: participant.id,
      useTestNetwork,
    })
    : participant.supportedDocumentTypes ?? [];
  const supportedDocumentTypes = mergeSupportedDocumentTypes(
    currentDocumentTypes,
    requestedDocumentTypes,
  );
  await updateSupportedDocumentTypes({
    participantId: participant.id,
    documentTypes: supportedDocumentTypes,
    useTestNetwork,
  });
  await publishParticipant({ participantId: participant.id, useTestNetwork });
}

export async function upsertCompanyRegistrations({
  companyId,
  useTestNetwork,
  includeCapabilities = true,
  siret,
}: {
  companyId: string;
  useTestNetwork: boolean;
  includeCapabilities?: boolean;
  siret?: string;
}) {
  const company = await getCompanyById(companyId);
  if (company && !company.isSmpRecipient) {
    return;
  }

  const identifiers = await getCompanyIdentifiers(companyId);
  const documentTypes = await getCompanyDocumentTypes(companyId);
  if (!company || !identifiers || !documentTypes) {
    throw new UserFacingError("Company or identifiers or document types not found, could not upsert company registration");
  }

  for (const identifier of identifiers) {
    await registerCompanyIdentifier({ company, identifier, documentTypes, useTestNetwork, includeCapabilities, siret });
  }
}

export async function upsertCompanyRegistration({
  companyId,
  identifier,
  useTestNetwork,
}: {
  companyId: string;
  identifier: MinimalCompanyIdentifier;
  useTestNetwork: boolean;
}) {
  const company = await getCompanyById(companyId);
  const documentTypes = await getCompanyDocumentTypes(companyId);
  if (!company || !documentTypes) {
    throw new UserFacingError("Company or document types not found, could not upsert company registration");
  }

  await registerCompanyIdentifier({ company, identifier, documentTypes, useTestNetwork });
}

export async function unregisterCompanyRegistrations({
  companyId,
  useTestNetwork,
  deletingCompany,
}: UnregisterCompanyOptions) {
  const identifiers = await getCompanyIdentifiers(companyId, deletingCompany?.tx);
  if (!identifiers) {
    throw new UserFacingError("Identifiers not found, could not unregister company registration");
  }

  if (deletingCompany && !deletingCompany.isSmpRecipient) {
    // Send-only onboarding creates just one EXTERNAL participant, under the SIREN.
    // Other addresses may belong to a receiving company still undergoing verification.
    if (deletingCompany.accessPointProvider !== "at-shared-ap-fr") return;
    const siren = identifiers.find(i => i.scheme === "0225" && isSiren(i.identifier));
    if (!siren || await anotherFrenchCompanyUsesParticipant(deletingCompany.tx, siren, useTestNetwork, "sender")) return;
    const { orgId, smpRef, apRef } = getArratechConfig(useTestNetwork);
    const signal = AbortSignal.timeout(30_000);
    const participant = await findOrganisationParticipant(
      (path, options) => fetchArratech(path, { ...options, useTestNetwork, signal }),
      orgId,
      participantIdentifier(siren),
      { environment: arratechEnvironment(useTestNetwork), smpRef, apRef },
    );
    if (participant?.participantClass === "EXTERNAL") await deleteParticipant(participant.id, useTestNetwork);
    return;
  }

  for (const identifier of identifiers) {
    await unregisterCompanyIdentifier({ identifier, useTestNetwork }, deletingCompany?.tx);
  }
}

export async function unregisterCompanyDocumentType({
  documentType,
  useTestNetwork,
}: {
  documentType: CompanyDocumentType;
  useTestNetwork: boolean;
}) {
  const identifiers = await getCompanyIdentifiers(documentType.companyId);
  const documentTypeToRemove = await resolveArratechDocumentType(documentType, useTestNetwork);

  for (const identifier of identifiers) {
    if (await isIdentifierPublishedByAnotherCompany({ identifier, smpProvider: "at-shared-smp-fr", useTestNetwork })) {
      continue;
    }
    const participant = await getParticipantByIdentifier({ identifier, useTestNetwork });
    if (!participant) {
      continue;
    }

    const currentDocumentTypes = await getSupportedDocumentTypes({
      participantId: participant.id,
      useTestNetwork,
    });
    const nextDocumentTypes = currentDocumentTypes.filter((currentDocumentType) => {
      return currentDocumentType.documentId !== documentTypeToRemove.documentId
        || currentDocumentType.processId !== documentTypeToRemove.processId;
    });

    await updateSupportedDocumentTypes({
      participantId: participant.id,
      documentTypes: nextDocumentTypes,
      useTestNetwork,
    });
  }
}

export async function unregisterCompanyIdentifier({
  identifier,
  useTestNetwork,
}: {
  identifier: CompanyIdentifier;
  useTestNetwork: boolean;
}, tx?: NonNullable<UnregisterCompanyOptions["deletingCompany"]>["tx"]) {
  // On deletion another receiver can still be in verification. Ordinary
  // unregistration (including registration rollback) keeps its publication rule.
  const shared = tx
    ? await anotherFrenchCompanyUsesParticipant(tx, identifier, useTestNetwork, "receiver")
    : await isIdentifierPublishedByAnotherCompany({ identifier, smpProvider: "at-shared-smp-fr", useTestNetwork });
  if (shared) return;
  const participant = await getParticipantByIdentifier({ identifier, useTestNetwork });
  if (!participant || participant.participantClass === "EXTERNAL") return;
  await deleteParticipant(participant.id, useTestNetwork);
}

async function deleteParticipant(id: string, useTestNetwork: boolean) {
  const config = getArratechConfig(useTestNetwork);
  await fetchArratechJson(
    `/orgs/${config.orgId}/participants/batch-delete`,
    {
      method: "POST",
      body: JSON.stringify({ ids: [id] }),
      signal: AbortSignal.timeout(30_000),
      useTestNetwork,
    }
  );
}
