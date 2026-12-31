import { UserFacingError } from "@peppol/utils/util";
import { getCompanyById, type Company, type InsertCompany } from "@peppol/data/companies";
import { deleteServiceGroup, registerServiceGroup } from "./service-group";
import { deleteServiceMetadata, registerServiceMetadata } from "./service-metadata";
import { registerBusinessCard } from "./business-card";
import { canUpsertCompanyIdentifier, getCompanyIdentifiers, isIdentifierPublishedByAnotherCompany, type CompanyIdentifier } from "../company-identifiers";
import { getCompanyDocumentTypes, type CompanyDocumentType } from "../company-document-types";
import { verifyRecipient } from "../recipient";
import { migrateInbound } from "./migration";
import { completeParticipantMigration, failParticipantMigration, getPendingInboundMigration } from "../participant-migrations";

type MinimalCompanyIdentifier = {
  scheme: string;
  identifier: string;
}

export async function upsertCompanyRegistrations({companyId, useTestNetwork}: {companyId: string, useTestNetwork: boolean}) {
  const company = await getCompanyById(companyId);
  if(company && !company.isSmpRecipient){
    return;
  }
  const identifiers = await getCompanyIdentifiers(companyId);
  const documentTypes = await getCompanyDocumentTypes(companyId);
  if(!company || !identifiers || !documentTypes){
    throw new UserFacingError("Company or identifiers or document types not found, could not upsert company registration");
  }

  // A migration key can be used only once. When registering the company fails further
  // on, the caller rolls back by unregistering every identifier, including a participant
  // just claimed with a key, and no SMP publishes that one afterwards. Registering the
  // identifiers without a key first makes a participant that is still held elsewhere
  // fail before any key is spent.
  const withKey = new Set<string>();
  for (const identifier of identifiers) {
    if(await getPendingInboundMigration({companyId, scheme: identifier.scheme, identifier: identifier.identifier, useTestNetwork})){
      withKey.add(identifier.id);
    }
  }
  const ordered = [
    ...identifiers.filter((identifier) => !withKey.has(identifier.id)),
    ...identifiers.filter((identifier) => withKey.has(identifier.id)),
  ];

  for (const identifier of ordered) {
    await registerCompanyIdentifier({company, identifier, documentTypes, useTestNetwork});
  }
}

export async function unregisterCompanyRegistrations({companyId, useTestNetwork}: {companyId: string, useTestNetwork: boolean}) {
  const identifiers = await getCompanyIdentifiers(companyId);
  if(!identifiers){
    throw new UserFacingError("Identifiers not found, could not unregister company registration");
  }

  for (const identifier of identifiers) {
    await unregisterCompanyIdentifier({identifier, useTestNetwork});
  }
}

export async function upsertCompanyRegistration({companyId, identifier, useTestNetwork}: {companyId: string, identifier: MinimalCompanyIdentifier, useTestNetwork: boolean}) {
  const company = await getCompanyById(companyId);
  const documentTypes = await getCompanyDocumentTypes(companyId);
  if(!company || !documentTypes){
    throw new UserFacingError("Company or document types not found, could not upsert company registration");
  }

  await registerCompanyIdentifier({company, identifier, documentTypes, useTestNetwork});
}

export async function unregisterCompanyDocumentType({documentType, useTestNetwork}: {documentType: CompanyDocumentType, useTestNetwork: boolean}) {
  const identifiers = await getCompanyIdentifiers(documentType.companyId);

  for (const identifier of identifiers) {
    if(await isIdentifierPublishedByAnotherCompany({identifier, smpProvider: "recommand-smp1", useTestNetwork})){
      continue;
    }
    await deleteServiceMetadata({
      peppolIdentifierEas: identifier.scheme,
      peppolIdentifierAddress: identifier.identifier,
      documentTypeCode: documentType.docTypeId,
      useTestNetwork,
    });
  }
}

async function registerCompanyIdentifier({company, identifier, documentTypes, useTestNetwork}: {company: Company | InsertCompany, identifier: MinimalCompanyIdentifier, documentTypes: CompanyDocumentType[], useTestNetwork: boolean}) {

  if(!company.isSmpRecipient || !company.id){
    return;
  }

  if(!await canUpsertCompanyIdentifier(identifier.scheme, identifier.identifier, undefined, company.id, company.id)){
    throw new UserFacingError("Company cannot be registered as SMP recipient, it has identifiers that are already registered as recipient with another company.");
  }

  const address = `${company.address}, ${company.postalCode} ${company.city}, ${company.country}`;

  // A participant that is still published by another SMP can only be taken over with
  // the migration key that SMP handed out. When the customer stored one, claim the
  // participant with it instead of creating the service group ourselves; the SML would
  // refuse a plain create for a participant that belongs to another SMP.
  const pendingMigration = await getPendingInboundMigration({
    companyId: company.id,
    scheme: identifier.scheme,
    identifier: identifier.identifier,
    useTestNetwork,
  });
  let claimedByMigration = false;
  if(pendingMigration){
    try{
      const outcome = await migrateInbound({
        peppolIdentifierEas: identifier.scheme,
        peppolIdentifierAddress: identifier.identifier,
        migrationKey: pendingMigration.migrationKey,
        useTestNetwork,
      });
      if(outcome === "migrated"){
        await completeParticipantMigration(pendingMigration.id);
        claimedByMigration = true;
      }else{
        await failParticipantMigration(pendingMigration.id, `${identifier.scheme}:${identifier.identifier} is already published through Recommand, so there was nothing to migrate.`);
      }
    }catch(error){
      console.error(error);
      await failParticipantMigration(pendingMigration.id, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  if(!claimedByMigration){
    try{
      await registerServiceGroup({
        peppolIdentifierEas: identifier.scheme,
        peppolIdentifierAddress: identifier.identifier,
        useTestNetwork,
      });
    }catch(error){
      console.error(error);
      // Try to get the SMP hostnames so we can make a more descriptive error message
      let smpHostnames: string[] = [];
      try{
        const recipientVerification = await verifyRecipient({recipientAddress: identifier.scheme + ":" + identifier.identifier, useTestNetwork});
        smpHostnames = recipientVerification.smpHostnames;
      }catch(error){
        // Ignore the error
      }
      const migrationHint = "If that provider gives you a migration key, submit it through the company identifier migration endpoint and the registration moves over without a gap.";
      if(smpHostnames.length > 0){
        throw new UserFacingError(`Failed to register company identifier ${identifier.scheme}:${identifier.identifier}, it might already be registered with another SMP (${smpHostnames.join(", ")}). Please revoke your registration with the other SMP and try again. ${migrationHint} Feel free to contact support@recommand.eu if you are unsure about how to proceed.`);
      }else{
        // No other SMP publishes the identifier, so nothing points to a registration elsewhere.
        throw new UserFacingError(`Failed to register company identifier ${identifier.scheme}:${identifier.identifier} on the Peppol network. Please check that the identifier is correct for its scheme. Feel free to contact support@recommand.eu if you are unsure about how to proceed.`);
      }
    }
  }

  for (const documentType of documentTypes) {
    await registerServiceMetadata({
      peppolIdentifierEas: identifier.scheme,
      peppolIdentifierAddress: identifier.identifier,
      documentTypeCode: documentType.docTypeId,
      documentProcessIdCode: documentType.processId,
      useTestNetwork,
    });
  }

  await registerBusinessCard({
    peppolIdentifierEas: identifier.scheme,
    peppolIdentifierAddress: identifier.identifier,
    name: company.name,
    countryCode: company.country,
    geographicalInformation: address,
    vatNumber: company.vatNumber,
    useTestNetwork,
  });

}

export async function unregisterCompanyIdentifier({identifier, useTestNetwork}: {identifier: CompanyIdentifier, useTestNetwork: boolean}) {
  if(await isIdentifierPublishedByAnotherCompany({identifier, smpProvider: "recommand-smp1", useTestNetwork})){
    return;
  }
  await deleteServiceGroup({
    peppolIdentifierEas: identifier.scheme,
    peppolIdentifierAddress: identifier.identifier,
    useTestNetwork,
  });
}
