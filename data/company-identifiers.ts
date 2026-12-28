import { companyIdentifiers, teamExtensions } from "@peppol/db/schema";
import { companies } from "@peppol/db/schema";
import { derivedDefaultIdentifiers, hasOptionalPrefix, isSiren, normalizeIdentifierValue, sameIdentifierValue, validateIdentifier, validateIdentifierBelongsToCompany } from "@peppol/utils/identifier-validation";
import { LEITWEG_ID_SCHEME } from "@peppol/utils/parsing/buyer-reference";
import { sameParticipant, type PeppolParticipant } from "@peppol/utils/parsing/peppol-address";
import { UserFacingError } from "@peppol/utils/util";
import { shouldInteractWithPeppolNetwork, shouldRegisterWithSmp } from "@peppol/utils/playground";
import { db } from "@recommand/db";
import { eq, and, asc, ne, or, isNull, like, inArray, sql } from "drizzle-orm";
import { unregisterCompanyIdentifier, upsertCompanyRegistration } from "./smp-providers";
import { getTeamExtensionAndCompanyByCompanyId } from "./teams";
import type { Company } from "./companies";
import type { AccessPointProviderId } from "./peppol-providers";
import { assertIdentifierSchemeAllowed, assertIdentifiersAllowed } from "./company-identifier-policy";
import { lockCompanyRow, sameCompanyIdentity, type CompanyIdentitySnapshot } from "./company-row-lock";
import { notifyIdentifierRemoved, type IdentifierRemovalReason } from "./notifications/registration-problems";
import { assertNotMigratingOut, cancelPendingInboundMigration, createPendingInboundMigration } from "./participant-migrations";

export type CompanyIdentifier = typeof companyIdentifiers.$inferSelect;
export type InsertCompanyIdentifier = typeof companyIdentifiers.$inferInsert;

export const cleanScheme = (scheme: string): string => {
  const cleanScheme = scheme.toLowerCase().trim().replace(/[^0-9]/g, "");
  if(cleanScheme.length === 0){
    throw new UserFacingError("Invalid scheme. The scheme must be a non-empty string.");
  }
  return cleanScheme;
}

export const cleanIdentifier = (identifier: string): string => {
  const cleanIdentifier = identifier.toLowerCase().trim().replace(/[^a-zA-Z0-9\-._~]/g, "");
  if(cleanIdentifier.length === 0){
    throw new UserFacingError("Invalid identifier. The identifier must be a non-empty string.");
  }
  return cleanIdentifier;
}

export async function getCompanyIdentifiers(companyId: string, reader: Pick<typeof db, "select"> = db): Promise<CompanyIdentifier[]> {
  return await reader
    .select()
    .from(companyIdentifiers)
    .where(eq(companyIdentifiers.companyId, companyId))
    .orderBy(asc(companyIdentifiers.scheme), asc(companyIdentifiers.identifier));
}

/** The identifiers of several companies in one query, in the same order as `getCompanyIdentifiers`. */
export const getCompaniesIdentifiers = async (companyIds: string[]): Promise<CompanyIdentifier[]> =>
  companyIds.length === 0
    ? []
    : await db
        .select()
        .from(companyIdentifiers)
        .where(inArray(companyIdentifiers.companyId, companyIds))
        .orderBy(asc(companyIdentifiers.scheme), asc(companyIdentifiers.identifier));

/**
 * Refuses to go on when the company holds an identifier its SMP would not register.
 * Called before a verification or mandate is built on the identifiers, so a
 * customer corrects the addresses first instead of being blocked afterwards.
 */
export async function assertCompanyIdentifiersAllowed(
  company: Pick<Company, "id" | "smpProvider">,
  teamExtension: { isPlayground?: boolean | null; useTestNetwork?: boolean | null } | null | undefined
): Promise<void> {
  const identifiers = await getCompanyIdentifiers(company.id);
  assertIdentifiersAllowed(
    {
      smpProvider: company.smpProvider,
      isPlayground: teamExtension?.isPlayground,
      useTestNetwork: teamExtension?.useTestNetwork,
    },
    identifiers
  );
}

export async function getCompanyIdentifier(
  companyId: string,
  identifierId: string
): Promise<CompanyIdentifier | undefined> {
  return await db
    .select()
    .from(companyIdentifiers)
    .where(
      and(
        eq(companyIdentifiers.companyId, companyId),
        eq(companyIdentifiers.id, identifierId)
      )
    )
    .then((rows) => rows[0]);
}

export async function getCompanyIdentifierBySchemeAndValue(
  companyId: string,
  scheme: string,
  identifier: string
): Promise<CompanyIdentifier | undefined> {
  return await db
    .select()
    .from(companyIdentifiers)
    .where(
      and(
        eq(companyIdentifiers.companyId, companyId),
        eq(companyIdentifiers.scheme, cleanScheme(scheme)),
        eq(companyIdentifiers.identifier, cleanIdentifier(identifier))
      )
    )
    .then((rows) => rows[0]);
}

/**
 * The company's first identifier by scheme: the address a document of the company is
 * attributed to when nothing about how it travels decides otherwise.
 */
export async function getDefaultCompanyIdentifier(companyId: string): Promise<CompanyIdentifier> {
  const identifiers = await db
    .select()
    .from(companyIdentifiers)
    .where(and(eq(companyIdentifiers.companyId, companyId)))
    .orderBy(asc(companyIdentifiers.scheme))
    .limit(1);

  if(identifiers.length === 0){
    throw new UserFacingError("No sending company identifier found. Ensure you have added a company identifier to your company.");
  }

  return identifiers[0];
}

/** The access point that sends for French companies, and requires a particular sender address. */
const FRENCH_ACCESS_POINT_PROVIDER: AccessPointProviderId = "at-shared-ap-fr";

/**
 * The sender schemes German federal invoice reception names for documents addressed to
 * a Leitweg-ID, in order of preference: the VAT number, then the GLN.
 */
const LEITWEG_ID_ROUTE_SENDER_SCHEMES = ["9930", "0088"];

/**
 * The address a company sends under: the sender of the transport envelope and the
 * seller's endpoint in the documents we write for it.
 *
 * Through the French access point the sender has to be the company's SIREN under the
 * French electronic address scheme (0225), whatever other identifiers the company
 * registered: that is the address the access point recognises the sender by. A
 * SIRET or a suffixed electronic address under that scheme names an establishment
 * rather than the company and is not accepted in its place. Every other access point
 * takes the company's default identifier; see chooseSendingCompanyIdentifier.
 */
export async function getSendingCompanyIdentifier(
  company: Pick<Company, "id" | "accessPointProvider">,
  recipientAddress?: string | null,
  documentSender?: PeppolParticipant | null
): Promise<CompanyIdentifier> {
  return chooseSendingCompanyIdentifier(
    company,
    await getCompanyIdentifiers(company.id),
    recipientAddress,
    documentSender
  );
}

type SenderCandidate = Pick<CompanyIdentifier, "scheme" | "identifier">;

/**
 * Identifiers a company can add next to the one it has always sent from, each with the
 * identifier it gives way to as the sender. Adding one leaves the address the company
 * sends from as it was, even where it sorts first; without the other it is sent from as
 * any identifier would be.
 */
const SENDER_ADDITIONS: { addition: (identifier: SenderCandidate) => boolean; givesWayTo: (identifier: SenderCandidate) => boolean }[] = [
  // A GEBA (0246) gives way to the German VAT number (9930).
  {
    addition: (identifier) => identifier.scheme === "0246",
    givesWayTo: (identifier) => identifier.scheme === "9930",
  },
  // A Luxembourg matricule under 9938 gives way to a VAT number under the same scheme.
  {
    addition: (identifier) => identifier.scheme === "9938" && /^\d{11}$/.test(identifier.identifier),
    givesWayTo: (identifier) => identifier.scheme === "9938" && /^lu\d{8}$/i.test(identifier.identifier),
  },
  // A Luxembourg matricule under 0240 gives way to 9938, the scheme a company
  // registered before Luxembourg moved to 0240 has always sent from.
  {
    addition: (identifier) => identifier.scheme === "0240",
    givesWayTo: (identifier) => identifier.scheme === "9938",
  },
];

function givesWayAsSender(candidate: SenderCandidate, identifiers: readonly SenderCandidate[]): boolean {
  return SENDER_ADDITIONS.some((rule) => rule.addition(candidate) && identifiers.some(rule.givesWayTo));
}

/**
 * The choice getSendingCompanyIdentifier makes, given the company's identifiers in
 * the order getCompanyIdentifiers lists them. Separate so the choice can be asserted
 * without a database.
 *
 * Outside the French access point:
 * - A raw XML document that names its own sender goes out under that address when
 *   it is one of the company's identifiers: a receiving access point may hold the
 *   envelope's sender against the document's. Addressed to a Leitweg-ID, only a VAT
 *   number or GLN named that way is followed, the senders listed below; any other
 *   leaves the choice below as it is.
 * - A document addressed to a Leitweg-ID goes out under the company's VAT number
 *   (9930) or GLN (0088), the senders German federal reception lists, when the company
 *   has one. A company without either, such as a supplier from another country, sends
 *   as it otherwise would.
 * - Otherwise the lowest scheme, as before, except that a Leitweg-ID is passed over
 *   while the company has any other identifier: it names an authority's invoice
 *   reception, which is never the address a supplier sends from.
 * - An identifier a company adds next to the one it sends from, such as a GEBA
 *   beside the German VAT number or a Luxembourg matricule beside the VAT
 *   number or under 0240, is passed over as well; see SENDER_ADDITIONS.
 */
export function chooseSendingCompanyIdentifier<T extends Pick<CompanyIdentifier, "scheme" | "identifier">>(
  company: Pick<Company, "accessPointProvider">,
  identifiers: T[],
  recipientAddress?: string | null,
  documentSender?: PeppolParticipant | null
): T {
  if (identifiers.length === 0) {
    throw new UserFacingError("No sending company identifier found. Ensure you have added a company identifier to your company.");
  }

  if (company.accessPointProvider === FRENCH_ACCESS_POINT_PROVIDER) {
    const sirenAddress = identifiers.find(
      (identifier) => identifier.scheme === "0225" && isSiren(identifier.identifier)
    );
    if (!sirenAddress) {
      throw new UserFacingError(
        "Sending through the French access point requires a company identifier with scheme 0225 and the company's 9 digit SIREN as identifier (for example 0225:123456789). Add it to your company to send documents."
      );
    }
    return sirenAddress;
  }

  const toLeitwegId = recipientAddress?.split(":")[0]?.trim() === LEITWEG_ID_SCHEME;

  if (documentSender && (!toLeitwegId || LEITWEG_ID_ROUTE_SENDER_SCHEMES.includes(documentSender.scheme.trim()))) {
    const named = identifiers.find((identifier) => sameParticipant(identifier, documentSender));
    if (named) {
      return named;
    }
  }

  if (toLeitwegId) {
    for (const scheme of LEITWEG_ID_ROUTE_SENDER_SCHEMES) {
      const accepted = identifiers.find((identifier) => identifier.scheme === scheme);
      if (accepted) {
        return accepted;
      }
    }
  }

  return (
    identifiers.find((identifier) => identifier.scheme !== LEITWEG_ID_SCHEME && !givesWayAsSender(identifier, identifiers)) ??
    identifiers[0]!
  );
}

/**
 * Holds an identifier against the company it is registered for: the SMP's scheme
 * policy first, then the schemes whose value has to be the company's own number
 * (see validateIdentifierBelongsToCompany).
 * Pure so a planned change to the company can be checked against its identifiers
 * before anything is written.
 */
export function validateIdentifierAgainstCompany({
  scheme,
  identifier,
  company,
  teamExtension,
}: {
  scheme: string;
  identifier: string;
  company: Pick<Company, "smpProvider" | "enterpriseNumber" | "vatNumber"> & Partial<Pick<Company, "country">>;
  teamExtension: { isPlayground?: boolean | null; useTestNetwork?: boolean | null } | null | undefined;
}): void {
  const cleanedScheme = cleanScheme(scheme);

  // The company's SMP decides which schemes it registers at all; checked before the
  // value is held against the company so a refused scheme is named as such.
  assertIdentifierSchemeAllowed(
    {
      smpProvider: company.smpProvider,
      isPlayground: teamExtension?.isPlayground,
      useTestNetwork: teamExtension?.useTestNetwork,
    },
    cleanedScheme
  );

  validateIdentifierBelongsToCompany({ scheme: cleanedScheme, identifier, company });
}

/** Validates against the company as it is now and returns what it validated against. */
async function validateProtectedIdentifier({
  scheme,
  identifier,
  companyId,
}: {
  scheme: string;
  identifier: string;
  companyId: string;
}): Promise<CompanyIdentitySnapshot> {
  const teamInfo = await getTeamExtensionAndCompanyByCompanyId(companyId);
  if (!teamInfo) {
    throw new Error("Company is not associated with a team");
  }

  validateIdentifierAgainstCompany({
    scheme,
    identifier,
    company: teamInfo.company,
    teamExtension: teamInfo.teamExtension,
  });
  return teamInfo.company;
}

/**
 * Runs an identifier write while holding the company row for share, after making
 * sure the company still is what the identifier was validated against. A country
 * change holds the same row for update, so the write either lands before the move
 * or is refused once the move has changed what is allowed.
 */
async function writeIdentifierAgainst<T>(
  validatedAgainst: CompanyIdentitySnapshot,
  companyId: string,
  write: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>
): Promise<T> {
  return await db.transaction(async (tx) => {
    const current = await lockCompanyRow(tx, companyId, "share");
    if (!current || !sameCompanyIdentity(current, validatedAgainst)) {
      throw new UserFacingError("The company changed while the identifier was being saved. Please try again.");
    }
    return await write(tx);
  });
}

/** Whether an identifier is one the company's country derives for it by default, such as the Finnish OVT code. */
export function isDerivedDefaultIdentifier(
  company: Pick<Company, "country" | "enterpriseNumber" | "vatNumber">,
  scheme: string,
  identifier: string
): boolean {
  return derivedDefaultIdentifiers(company.country, company).some(
    (derived) =>
      cleanScheme(derived.scheme) === cleanScheme(scheme) &&
      normalizeIdentifierValue(cleanScheme(scheme), cleanIdentifier(derived.identifier)) === normalizeIdentifierValue(cleanScheme(scheme), cleanIdentifier(identifier))
  );
}

export async function createCompanyIdentifier({
  companyIdentifier,
  skipSmpRegistration,
  useTestNetwork,
  migrationKey,
}:{
  companyIdentifier: InsertCompanyIdentifier;
  skipSmpRegistration: boolean;
  useTestNetwork: boolean;
  /** A migration key from the SMP that currently publishes the identifier; the registration then takes the identifier over instead of creating it. */
  migrationKey?: string;
}): Promise<CompanyIdentifier> {
  const cleanedScheme = cleanScheme(companyIdentifier.scheme);
  const cleanedIdentifierValue = normalizeIdentifierValue(cleanedScheme, cleanIdentifier(companyIdentifier.identifier));
  // What is checked, registered with the SMP and stored is the same value.
  const cleanedIdentifier = { ...companyIdentifier, scheme: cleanedScheme, identifier: cleanedIdentifierValue };

  validateIdentifier(cleanedScheme, cleanedIdentifierValue);

  const validatedAgainst = await validateProtectedIdentifier({
    scheme: cleanedScheme,
    identifier: cleanedIdentifierValue,
    companyId: companyIdentifier.companyId,
  });

  // A company now gets this identifier by default, so a request that adds it as it
  // had to before finds it there and gets it back rather than a refusal.
  if (!migrationKey && isDerivedDefaultIdentifier(validatedAgainst, cleanedScheme, cleanedIdentifierValue)) {
    const existing = await getCompanyIdentifierBySchemeAndValue(companyIdentifier.companyId, cleanedScheme, cleanedIdentifierValue);
    if (existing) {
      return existing;
    }
  }

  const canUpsert = await canUpsertCompanyIdentifier(cleanedScheme, cleanedIdentifierValue, undefined, companyIdentifier.companyId);
  if(!canUpsert){
    throw new UserFacingError(
      `Company identifier with scheme '${companyIdentifier.scheme}' and value '${companyIdentifier.identifier}' already exists`
    );
  }

  if(migrationKey){
    await createPendingInboundMigration({
      companyId: companyIdentifier.companyId,
      scheme: cleanedScheme,
      identifier: cleanedIdentifierValue,
      migrationKey,
      useTestNetwork,
    });
  }

  if(!skipSmpRegistration){
    await upsertCompanyRegistration({companyId: companyIdentifier.companyId, identifier: cleanedIdentifier, useTestNetwork: useTestNetwork});
  }

  const createdIdentifier = await writeIdentifierAgainst(validatedAgainst, companyIdentifier.companyId, (tx) => tx
    .insert(companyIdentifiers)
    .values({
      companyId: companyIdentifier.companyId,
      scheme: cleanedScheme,
      identifier: cleanedIdentifierValue,
    })
    .returning()
    .then((rows) => rows[0]));
  
  return createdIdentifier;
}

export async function updateCompanyIdentifier({
  companyIdentifier,
  skipSmpRegistration,
  useTestNetwork,
}:{
  companyIdentifier: InsertCompanyIdentifier & { id: string },
  skipSmpRegistration: boolean,
  useTestNetwork: boolean,
}): Promise<CompanyIdentifier> {
  const oldIdentifier = await getCompanyIdentifier(
    companyIdentifier.companyId,
    companyIdentifier.id
  );
  
  if (!oldIdentifier) {
    throw new UserFacingError("Company identifier not found");
  }

  const cleanedScheme = cleanScheme(companyIdentifier.scheme);
  const cleanedIdentifierValue = normalizeIdentifierValue(cleanedScheme, cleanIdentifier(companyIdentifier.identifier));
  // What is checked, registered with the SMP and stored is the same value.
  const cleanedIdentifier = { ...companyIdentifier, scheme: cleanedScheme, identifier: cleanedIdentifierValue };

  validateIdentifier(cleanedScheme, cleanedIdentifierValue);

  const validatedAgainst = await validateProtectedIdentifier({
    scheme: cleanedScheme,
    identifier: cleanedIdentifierValue,
    companyId: companyIdentifier.companyId,
  });

  // Check if the company identifier can be upserted
  const canUpsert = await canUpsertCompanyIdentifier(cleanedScheme, cleanedIdentifierValue, companyIdentifier.id, companyIdentifier.companyId);
  if (!canUpsert) {
    throw new UserFacingError(
      `Company identifier with scheme '${companyIdentifier.scheme}' and value '${companyIdentifier.identifier}' already exists`
    );
  }

  // Return if there is no change (taking lowercase and an optional prefix into account,
  // so repeating the stored identifier in another accepted form changes nothing)
  if(oldIdentifier.scheme === cleanedScheme && sameIdentifierValue(cleanedScheme, oldIdentifier.identifier, cleanedIdentifierValue)){
    return oldIdentifier;
  }

  const oldParticipant = {companyId: oldIdentifier.companyId, scheme: oldIdentifier.scheme, identifier: oldIdentifier.identifier, useTestNetwork};
  await assertNotMigratingOut(oldParticipant);

  if(!skipSmpRegistration){
    await upsertCompanyRegistration({companyId: companyIdentifier.companyId, identifier: cleanedIdentifier, useTestNetwork: useTestNetwork}); // Register the new identifier
    await unregisterCompanyIdentifier({identifier: oldIdentifier, useTestNetwork: useTestNetwork}); // Unregister the old identifier
  }

  await cancelPendingInboundMigration(oldParticipant);

  const updatedIdentifier = await writeIdentifierAgainst(validatedAgainst, companyIdentifier.companyId, (tx) => tx
    .update(companyIdentifiers)
    .set({
      scheme: cleanedScheme,
      identifier: cleanedIdentifierValue,
    })
    .where(
      and(
        eq(companyIdentifiers.companyId, companyIdentifier.companyId),
        eq(companyIdentifiers.id, companyIdentifier.id)
      )
    )
    .returning()
    .then((rows) => rows[0]));

  return updatedIdentifier;
}

export async function deleteCompanyIdentifier({
  companyId,
  identifierId,
  skipSmpRegistration,
  useTestNetwork,
  tellTeam,
}:{
  companyId: string;
  identifierId: string;
  skipSmpRegistration: boolean;
  useTestNetwork: boolean;
  /** For a removal the team did not ask for: what to tell its members. */
  tellTeam?: { companyName: string; reason: IdentifierRemovalReason; teamId: string };
}): Promise<void> {
  const identifier = await getCompanyIdentifier(companyId, identifierId);
  if (!identifier) {
    throw new UserFacingError("Company identifier not found");
  }

  const participant = {companyId, scheme: identifier.scheme, identifier: identifier.identifier, useTestNetwork};
  await assertNotMigratingOut(participant);

  if(!skipSmpRegistration){
    await unregisterCompanyIdentifier({identifier, useTestNetwork});
  }

  await cancelPendingInboundMigration(participant);

  await db.transaction(async (tx) => {
    await tx
      .delete(companyIdentifiers)
      .where(
        and(
          eq(companyIdentifiers.companyId, companyId),
          eq(companyIdentifiers.id, identifierId)
        )
      );
    if (tellTeam) {
      const company = { id: companyId, name: tellTeam.companyName, teamId: tellTeam.teamId };
      await notifyIdentifierRemoved(company, identifier, tellTeam.reason, tx);
    }
  });
}

/**
 * Check if a company identifier can be upserted.
 * Whether a company identifier can be upserted depends on whether we're in a playground or production context:
 * - In a playground context without test network, we can upsert a company identifier as long as it doesn't already exist on the same playground team as a SMP registered company.
 * - In a playground context with test network, we can upsert a company identifier as long as it is not already registered with any SMP registered playground company.
 * - In a production context, we can upsert a company identifier as long as it is not already registered with any SMP registered production company.
 * @param scheme 
 * @param identifier 
 * @param currentIdentifierId 
 * @param companyId
 * @returns 
 */
export async function canUpsertCompanyIdentifier(scheme: string, identifier: string, currentIdentifierId: string | undefined, companyId: string, excludeCompanyId?: string): Promise<boolean> {
  const teamInfo = await getTeamExtensionAndCompanyByCompanyId(companyId);
  if(!teamInfo){
    console.error("Company is not associated with a team", companyId);
    // This should never happen, a company is always associated with a team
    throw new Error("Company is not associated with a team");
  }
  const isPlaygroundTeam = teamInfo.teamExtension?.isPlayground ?? false;
  const useTestNetwork = teamInfo.teamExtension?.useTestNetwork ?? false;
  const cleanedScheme = scheme.toLowerCase().trim();
  const cleanedIdentifier = identifier.toLowerCase().trim();
  // Under a scheme with an optional prefix a stored value may still carry it (it predates
  // normalisation, or is the other's form), so every stored value ending in the
  // normalised one is a candidate and the comparison is made without the prefix.
  const normalizedIdentifier = normalizeIdentifierValue(cleanedScheme, cleanedIdentifier);
  const identifierCondition = hasOptionalPrefix(cleanedScheme)
    ? or(
        eq(companyIdentifiers.identifier, cleanedIdentifier),
        like(companyIdentifiers.identifier, "%" + normalizedIdentifier.replace(/[\\%_]/g, "\\$&")),
      )
    : eq(companyIdentifiers.identifier, cleanedIdentifier);
  // Look for collisions
  return await db
    .select({ identifier: companyIdentifiers.identifier })
    .from(companyIdentifiers)
    .innerJoin(companies, eq(companies.id, companyIdentifiers.companyId))
    .leftJoin(teamExtensions, eq(companies.teamId, teamExtensions.id))
    .where(
      and(
        currentIdentifierId ? ne(companyIdentifiers.id, currentIdentifierId) : undefined, // Exclude the current identifier from the check
        excludeCompanyId ? ne(companies.id, excludeCompanyId) : undefined, // Exclude the provided company from the check
        // Look for duplicates within the same company. For SMP recipients, also look for collisions with other smp recipients
        or(
          eq(companies.id, companyId), // Include the current company (the same identifier cannot be added to the same company more than once)
          teamInfo.company.isSmpRecipient ? eq(companies.isSmpRecipient, true) : undefined, // Only include companies that are registered as SMP recipient (the same identifier can be used multiple times for sending)
        ),
        // Scope the search depending on the class (playground, playground with test network, production)
        or(
          eq(companies.teamId, teamInfo.company.teamId), // Include all companies on the same team
          isPlaygroundTeam
            ? (useTestNetwork ? eq(teamExtensions.useTestNetwork, true) : undefined) // Include all test network companies when on a playground team with test network
            : or(
              // Include all production companies when not on a playground team
              isNull(teamExtensions.isPlayground),
              eq(teamExtensions.isPlayground, false)
            )
        ),
        // The identifier and scheme must be the same for there to be a match
        and(
          eq(companyIdentifiers.scheme, cleanedScheme),
          identifierCondition,
        )
      )
    )
    .then((rows) => !rows.some((row) => sameIdentifierValue(cleanedScheme, row.identifier, cleanedIdentifier)));
}

/**
 * Refuses a registration before anything is written to the SMP when another
 * recipient already holds one of the company's identifiers. A registration refused
 * halfway would be rolled back by unregistering, and that rollback must not touch
 * the other company's participant.
 */
export async function assertIdentifiersFreeForRecipient(companyId: string): Promise<void> {
  const identifiers = await getCompanyIdentifiers(companyId);
  for (const identifier of identifiers) {
    if (!await canUpsertCompanyIdentifier(identifier.scheme, identifier.identifier, identifier.id, companyId)) {
      throw new UserFacingError("Company cannot be registered as SMP recipient, it has identifiers that are already registered as recipient with another company.");
    }
  }
}

/**
 * Whether another company is published on the same SMP and network with this
 * identifier. An SMP keeps one participant per identifier, whichever company holds
 * it, so that participant is the other company's registration: unregistering this
 * company, for instance a send-only one with the same identifiers or one whose own
 * registration was refused, must leave it alone.
 */
export async function isIdentifierPublishedByAnotherCompany({
  identifier,
  smpProvider,
  useTestNetwork,
}: {
  identifier: CompanyIdentifier;
  smpProvider: Company["smpProvider"];
  useTestNetwork: boolean;
}): Promise<boolean> {
  const holders = await db
    .select({
      isSmpRecipient: companies.isSmpRecipient,
      isVerified: companies.isVerified,
      isPlayground: teamExtensions.isPlayground,
      useTestNetwork: teamExtensions.useTestNetwork,
      verificationRequirements: teamExtensions.verificationRequirements,
      smpProvider: companies.smpProvider,
    })
    .from(companyIdentifiers)
    .innerJoin(companies, eq(companies.id, companyIdentifiers.companyId))
    .leftJoin(teamExtensions, eq(companies.teamId, teamExtensions.id))
    .where(
      and(
        ne(companies.id, identifier.companyId),
        eq(companies.smpProvider, smpProvider),
        eq(companies.isSmpRecipient, true),
        eq(companyIdentifiers.scheme, identifier.scheme.toLowerCase().trim()),
        eq(companyIdentifiers.identifier, identifier.identifier.toLowerCase().trim()),
      )
    );

  const published = holders.some((holder) =>
    (holder.useTestNetwork ?? false) === useTestNetwork &&
    shouldRegisterWithSmp({
      isPlayground: holder.isPlayground ?? false,
      useTestNetwork: holder.useTestNetwork ?? false,
      isSmpRecipient: holder.isSmpRecipient,
      isVerified: holder.isVerified,
      verificationRequirements: holder.verificationRequirements ?? undefined,
      smpProvider: holder.smpProvider,
    })
  );
  if (published) {
    console.warn(`Left ${identifier.scheme}:${identifier.identifier} on the SMP for company ${identifier.companyId}: another published company holds it`);
  }
  return published;
}

/**
 * A participant can exist before a receiver is verified. For deletion, check
 * every holder of the same kind on this network, including pending receivers
 * and senders using a shared external participant.
 */
export async function anotherFrenchCompanyUsesParticipant(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  identifier: CompanyIdentifier,
  useTestNetwork: boolean,
  kind: "receiver" | "sender",
): Promise<boolean> {
  // Serialize deletion on each address. getCompanyIdentifiers sorts by scheme
  // and value so two companies with several shared addresses lock in order.
  const key = `arratech-participant:${useTestNetwork}:${identifier.scheme}:${identifier.identifier}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  const holders = await tx
    .select({ isPlayground: teamExtensions.isPlayground, useTestNetwork: teamExtensions.useTestNetwork })
    .from(companyIdentifiers)
    .innerJoin(companies, eq(companies.id, companyIdentifiers.companyId))
    .leftJoin(teamExtensions, eq(companies.teamId, teamExtensions.id))
    .where(and(
      ne(companies.id, identifier.companyId),
      kind === "receiver"
        ? eq(companies.smpProvider, "at-shared-smp-fr")
        : eq(companies.accessPointProvider, "at-shared-ap-fr"),
      eq(companies.isSmpRecipient, kind === "receiver"),
      eq(companyIdentifiers.scheme, identifier.scheme),
      eq(companyIdentifiers.identifier, identifier.identifier),
    ));
  return holders.some(holder =>
    (holder.useTestNetwork ?? false) === useTestNetwork && shouldInteractWithPeppolNetwork(holder)
  );
}
