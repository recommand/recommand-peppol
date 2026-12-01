import type { ArratechOnboarding } from "@peppol/data/at/kyc-onboarding-state";
import type { VerificationCountrySpecific } from '@peppol/types/verification-country-specific';
import type { VerificationPayment } from "@peppol/data/verification-payment";
import { apiKeys, oauthGrants, teams, users } from "@core/db/schema";
import {
  timestamp,
  pgTable,
  text,
  jsonb,
  pgEnum,
  boolean,
  type AnyPgColumn,
  index,
  primaryKey,
  date,
  integer,
  numeric,
} from "drizzle-orm/pg-core";
import { ulid } from "ulid";
import { isNotNull, SQL, sql } from "drizzle-orm";
import { uniqueIndex } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autoUpdateTimestamp } from "@recommand/db/custom-types";
import { COUNTRIES } from "@peppol/utils/countries";
import type {
  IntegrationConfiguration,
  IntegrationManifest,
  IntegrationState,
} from "@peppol/types/integration";
import { validationResponse, validationResult } from "@peppol/types/validation";
import { STORED_DOCUMENT_TYPE_KEYS } from "@peppol/utils/type-repository/document-types/keys";
import type { ParsedDocument } from "@peppol/utils/type-repository/document-types/parsed";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import type { DocumentFileFormat } from "@peppol/utils/document-files";
import { zodValidIsoIcdSchemeIdentifiers } from "@peppol/utils/iso-icd-scheme-identifiers";
import type { Representative } from "@peppol/data/cbe-public-search/types";
import type { EmailFallbackRequest } from "@peppol/data/deliveries/email-fallback";
import {
  documentSourceChannels,
  importChannels,
  importResultStatuses,
  importStatuses,
  inboundAddressStatuses,
  processingMethods,
  type Failure,
  type FileFormat,
  type FileProvenance,
  type Finding,
  type ImportPlanCheckpoint,
  type ImportSource,
  type SourceLocation,
} from "@peppol/types/intake";

export const zodValidCountryCodes = z.enum(
  COUNTRIES.map((c) => c.code) as [string, ...string[]]
);
export const validCountryCodes = pgEnum(
  "peppol_valid_country_codes",
  zodValidCountryCodes.options
);


export const zodVerificationRequirements = z.enum(["strict", "trusted", "lax"]);
export const verificationRequirementsEnum = pgEnum("verification_requirements", zodVerificationRequirements.options);

export const validIsoIcdSchemeIdentifiers = pgEnum(
  "peppol_valid_iso_icd_scheme_identifiers",
  zodValidIsoIcdSchemeIdentifiers.options
);

export const supportedDocumentTypes = z.enum(STORED_DOCUMENT_TYPE_KEYS);
export const supportedDocumentTypeEnum = pgEnum(
  "peppol_supported_document_type",
  supportedDocumentTypes.options
);

export const transferEventDirectionEnum = pgEnum(
  "peppol_transfer_event_direction",
  ["incoming", "outgoing"]
);

export const transferEventTypeEnum = pgEnum("peppol_transfer_event_type", [
  "peppol",
  "email",
  "reporting",
  "api",
]);

// Document intake (see the tables at the end of this file).
export const documentSourceChannelEnum = pgEnum("peppol_document_source_channel", documentSourceChannels);
export const processingMethodEnum = pgEnum("peppol_processing_method", processingMethods);
export const importChannelEnum = pgEnum("peppol_import_channel", importChannels);
export const importStatusEnum = pgEnum("peppol_import_status", importStatuses);
export const importResultStatusEnum = pgEnum("peppol_import_result_status", importResultStatuses);
export const inboundAddressStatusEnum = pgEnum("peppol_inbound_address_status", inboundAddressStatuses);

export const validationResultEnum = pgEnum(
  "peppol_validation_result",
  validationResult.options
);

export const accessPointProviderIds = [
  "recommand-ap1",
  "at-shared-ap-fr",
] as const;
export const zodAccessPointProviderIds = z.enum(accessPointProviderIds);
export const accessPointProviderEnum = pgEnum(
  "peppol_access_point_provider",
  accessPointProviderIds
);

export const smpProviderIds = ["recommand-smp1", "at-shared-smp-fr", "elma-smp-no"] as const;
export const zodSmpProviderIds = z.enum(smpProviderIds);
export const smpProviderEnum = pgEnum("peppol_smp_provider", smpProviderIds);

// Where a document payload (xml / parsed attachments) currently lives.
// "none" = the payload was never kept, "db" = stored in this row, "s3" = offloaded to S3.
export const payloadLocationEnum = pgEnum("peppol_payload_location", [
  "none",
  "db",
  "s3",
]);

export const originalPayloadContainerFormats = ["none", "pdf"] as const;
export const originalPayloadContainerFormatEnum = pgEnum(
  "peppol_original_payload_container_format",
  originalPayloadContainerFormats
);

export function lower(email: AnyPgColumn): SQL {
  return sql`lower(${email})`;
}

export const companies = pgTable("peppol_companies", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => "c_" + ulid()),
  teamId: text("team_id")
    .references(() => teams.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  postalCode: text("postal_code").notNull(),
  city: text("city").notNull(),
  country: validCountryCodes("country").notNull(),
  enterpriseNumberScheme: validIsoIcdSchemeIdentifiers("enterprise_number_scheme"),
  enterpriseNumber: text("enterprise_number"),
  vatNumber: text("vat_number"),
  email: text("email"),
  phone: text("phone"),
  isSmpRecipient: boolean("is_smp_recipient").notNull().default(true),
  accessPointProvider: accessPointProviderEnum("access_point_provider")
    .notNull()
    .default("recommand-ap1"),
  smpProvider: smpProviderEnum("smp_provider")
    .notNull()
    .default("recommand-smp1"),
  isVerified: boolean("is_verified").notNull().default(false),
  verificationProofReference: text("verification_proof_reference"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: autoUpdateTimestamp(),
});

/** Who withdrew a verification session, when, why and for which earlier session. */
export type VerificationWithdrawal = {
  withdrawnAt: string;
  inFavorOf: string;
  byUserId: string;
  reason: string;
};

export const verificationStatusEnum = pgEnum("verification_status", ["opened", "idVerificationRequested", "inReview", "verified", "rejected", "error"]);

export const companyVerificationLog = pgTable(
  "company_verification_log",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "cvl_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    status: verificationStatusEnum("status").notNull().default("opened"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    companyName: text("company_name"),
    enterpriseNumber: text("enterprise_number"),
    countrySpecific: jsonb('country_specific').$type<VerificationCountrySpecific>(),
    address: text("address"),
    postalCode: text("postal_code"),
    city: text("city"),
    country: validCountryCodes("country"),
    verificationProofReference: text("verification_proof_reference"),
    // When the representative signed the mandate that is filed with the KYC.
    mandateAcceptedAt: timestamp("mandate_accepted_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    arratechOnboarding: jsonb("arratech_onboarding").$type<ArratechOnboarding>(),
    // Set when support withdrew this session so that an earlier one, which already
    // holds the representative's identity check, stays the company's current session.
    withdrawal: jsonb("withdrawal").$type<VerificationWithdrawal>(),
    // The €0.01 iDEAL payment by which a Dutch company shows that the representative
    // can pay from its bank account; see data/verification-payment.ts.
    verificationPayment: jsonb("verification_payment").$type<VerificationPayment>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
);

// French e-reporting (DGFiP Flux 10) is filed through our reporting partner, which
// only accepts events for a SIREN that was registered to us as a declarant first.
// One registration per company and environment: the partner keeps TEST and PROD
// registrations apart, and a SIREN can be held by a single organisation per
// environment.
export const frReportingEnvironments = ["PROD", "TEST"] as const;
export const zodFrReportingEnvironments = z.enum(frReportingEnvironments);
export const frReportingEnvironmentEnum = pgEnum(
  "peppol_fr_reporting_environment",
  frReportingEnvironments
);

// The VAT regime drives the filing cadence and period boundaries of the declarant.
export const frVatRegimes = [
  "REEL_NORMAL_MENSUEL",
  "REEL_SIMPLIFIE",
  "FRANCHISE_EN_BASE",
] as const;
export const zodFrVatRegimes = z.enum(frVatRegimes);
export const frVatRegimeEnum = pgEnum("peppol_fr_vat_regime", frVatRegimes);

// VAT point of taxation. Payment events (sub-fluxes 10.2 and 10.4) only exist under
// ENCAISSEMENTS; under DEBITS they are out of scope.
export const frVatExigibilities = ["ENCAISSEMENTS", "DEBITS"] as const;
export const zodFrVatExigibilities = z.enum(frVatExigibilities);
export const frVatExigibilityEnum = pgEnum(
  "peppol_fr_vat_exigibility",
  frVatExigibilities
);

// pending: waiting for (or retrying) the registration with the partner.
// registered: the partner accepted the registration, or the registration is
// simulated because the team never reaches the partner.
// blocked: the partner refused it or retries ran out; support has to intervene.
export const frReportingDeclarantStates = ["pending", "registered", "blocked"] as const;
export const zodFrReportingDeclarantStates = z.enum(frReportingDeclarantStates);
export const frReportingDeclarantStateEnum = pgEnum(
  "peppol_fr_reporting_declarant_state",
  frReportingDeclarantStates
);

export const frReportingDeclarants = pgTable(
  "peppol_fr_reporting_declarants",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "frd_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    environment: frReportingEnvironmentEnum("environment").notNull(),
    siren: text("siren").notNull(),
    // Legal name carried as the issuer on every report filed for this declarant.
    issuerName: text("issuer_name").notNull(),
    vatRegime: frVatRegimeEnum("vat_regime").notNull(),
    vatExigibility: frVatExigibilityEnum("vat_exigibility").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    // Playground and test-network teams never reach the partner: their registration
    // is recorded here only, and their reports are simulated.
    simulated: boolean("simulated").notNull().default(false),
    state: frReportingDeclarantStateEnum("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastError: text("last_error"),
    registeredAt: timestamp("registered_at", { withTimezone: true }),
    // The partner's last view of the registration, kept for support.
    partnerSnapshot: jsonb("partner_snapshot").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_fr_reporting_declarants_company_environment_idx").on(
      table.companyId,
      table.environment
    ),
    index("peppol_fr_reporting_declarants_due_idx").on(
      table.state,
      table.nextAttemptAt
    ),
  ]
);

export const enterpriseDataCache = pgTable(
  "enterprise_data_cache",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "edc_" + ulid()),
    enterpriseNumber: text("enterprise_number").notNull(),
    country: validCountryCodes("country").notNull(),
    name: text("name"),
    beginDate: date("begin_date"),
    street: text("street"),
    number: text("number"),
    postalCode: text("postal_code"),
    city: text("city"),
    juridicalFormCode: text("juridical_form_code"),
    juridicalFormDescription: text("juridical_form_description"),
    juridicalFormBeginDate: date("juridical_form_begin_date"),
    denominationCode: text("denomination_code"),
    denominationDescription: text("denomination_description"),
    denominationBeginDate: date("denomination_begin_date"),
    representatives: jsonb("representatives").$type<Representative[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("enterprise_data_cache_unique").on(table.enterpriseNumber, table.country),
  ]
);

export const companyIdentifiers = pgTable(
  "peppol_company_identifiers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "ci_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    scheme: text("scheme").notNull(),
    identifier: text("identifier").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_company_identifiers_unique").on(
      table.companyId,
      lower(table.scheme),
      lower(table.identifier)
    ),
  ]
);

export const participantMigrationDirections = ["inbound", "outbound"] as const;
export const zodParticipantMigrationDirections = z.enum(participantMigrationDirections);
export const participantMigrationDirectionEnum = pgEnum(
  "peppol_participant_migration_direction",
  participantMigrationDirections
);

// A participant moves between SMPs with a one-time migration key from the Peppol SML.
// pending: an inbound key is stored and waits for the moment the company is registered
// in the SMP. inProgress: an outbound key was handed out and the SML waits for the
// receiving SMP to claim the participant. The other statuses are final.
export const participantMigrationStatuses = [
  "pending",
  "inProgress",
  "completed",
  "cancelled",
  "failed",
] as const;
export const zodParticipantMigrationStatuses = z.enum(participantMigrationStatuses);
export const participantMigrationStatusEnum = pgEnum(
  "peppol_participant_migration_status",
  participantMigrationStatuses
);

export const participantMigrations = pgTable(
  "peppol_participant_migrations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "pm_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    scheme: text("scheme").notNull(),
    identifier: text("identifier").notNull(),
    direction: participantMigrationDirectionEnum("direction").notNull(),
    status: participantMigrationStatusEnum("status").notNull(),
    migrationKey: text("migration_key").notNull(),
    useTestNetwork: boolean("use_test_network").notNull().default(false),
    errorMessage: text("error_message"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("peppol_participant_migrations_company_idx").on(table.companyId),
    // One open migration per participant per network.
    uniqueIndex("peppol_participant_migrations_open_unique")
      .on(table.companyId, table.scheme, table.identifier, table.useTestNetwork)
      .where(sql`${table.status} in ('pending', 'inProgress')`),
  ]
);

export const companyDocumentTypes = pgTable(
  "peppol_company_document_types",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "cdt_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    docTypeId: text("doc_type_id").notNull(),
    processId: text("process_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_company_document_types_unique").on(
      table.companyId,
      table.docTypeId,
      table.processId
    ),
  ]
);

export const companyNotificationEmailAddresses = pgTable(
  "peppol_company_notification_email_addresses",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "cnea_" + ulid()),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    email: text("email").notNull(),
    notifyIncoming: boolean("notify_incoming").notNull().default(false),
    notifyOutgoing: boolean("notify_outgoing").notNull().default(false),
    includeAutoGeneratedPdfIncoming: boolean(
      "include_auto_generated_pdf_incoming"
    )
      .notNull()
      .default(false),
    includeAutoGeneratedPdfOutgoing: boolean(
      "include_auto_generated_pdf_outgoing"
    )
      .notNull()
      .default(false),
    includeDocumentJsonIncoming: boolean("include_document_json_incoming")
      .notNull()
      .default(false),
    includeDocumentJsonOutgoing: boolean("include_document_json_outgoing")
      .notNull()
      .default(false),
    // Set when the mail service stopped accepting mail for the address: it refused a
    // notification outright, or deactivated the address after a bounce. Cleared when
    // a notification to it is delivered again, or when the address is changed.
    unreachableSince: timestamp("unreachable_since", { withTimezone: true }),
    unreachableReason: text("unreachable_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_company_notification_email_addresses_unique").on(
      table.companyId,
      lower(table.email)
    ),
  ]
);

export const webhooks = pgTable("peppol_webhooks", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => "wh_" + ulid()),
  teamId: text("team_id")
    .references(() => teams.id, { onDelete: "cascade" })
    .notNull(),
  companyId: text("company_id").references(() => companies.id, {
    onDelete: "cascade",
  }),
  url: text("url").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: autoUpdateTimestamp(),
});

export const transferEvents = pgTable("peppol_transfer_events", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => "te_" + ulid()),
  teamId: text("team_id") // Not linked to teams table, as we don't want to delete the transfer events when the team is deleted
    .notNull(),
  companyId: text("company_id").notNull(),
  type: transferEventTypeEnum("type").notNull().default("peppol"),
  transmittedDocumentId: text("transmitted_document_id"),
  direction: transferEventDirectionEnum("direction").notNull(),
  // Whether a model extracted the document's content from a PDF. A subscription can
  // price these documents at their own rate.
  aiProcessed: boolean("ai_processed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const transmittedDocuments = pgTable(
  "peppol_transmitted_documents",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "doc_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    direction: transferEventDirectionEnum("direction").notNull(),

    senderId: text("sender_id").notNull(), // e.g. 0208:1012081766
    receiverId: text("receiver_id"), // e.g. 0208:1012081766 (can be null for email-only documents)
    docTypeId: text("doc_type_id").notNull(), // e.g. urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1
    processId: text("process_id").notNull(), // e.g. urn:fdc:peppol.eu:2017:poacc:billing:01:1.0
    countryC1: text("country_c1").notNull(), // e.g. BE
    accessPointProvider: accessPointProviderEnum("access_point_provider")
      .notNull()
      .default("recommand-ap1"),
    smpProvider: smpProviderEnum("smp_provider")
      .notNull()
      .default("recommand-smp1"),
    xml: text("xml"), // XML body of the document. Null when xmlLocation is "none" (not kept) or "s3" (offloaded).
    // Single source of truth for where the xml body lives. See data/offload.
    xmlLocation: payloadLocationEnum("xml_location").notNull().default("db"),
    // Single source of truth for where the parsed attachments live. When "s3" the
    // attachments are stored as JSON next to the xml; when "none" there are none.
    attachmentsLocation: payloadLocationEnum("attachments_location")
      .notNull()
      .default("db"),
    originalPayloadLocation: payloadLocationEnum("original_payload_location")
      .notNull()
      .default("none"),
    originalPayloadContainerFormat: originalPayloadContainerFormatEnum(
      "original_payload_container_format"
    )
      .notNull()
      .default("none"),
    // The exact S3 key prefix used when this document's payloads were offloaded,
    // without a suffix. Resolve a payload by appending ".xml" or
    // ".attachments.json". Original binary payloads use ".original". Null until
    // a document payload is stored in S3. Stored (rather
    // than re-derived) so reads/deletes are immune to changes in the key scheme.
    s3KeyPrefix: text("s3_key_prefix"),
    // Set when an offload worker claims this row, so other workers/instances
    // skip it while it is being uploaded. A stale claim (older than the worker's
    // threshold) is treated as abandoned and the row becomes eligible again.
    offloadClaimedAt: timestamp("offload_claimed_at", { withTimezone: true }),

    sentOverPeppol: boolean("sent_over_peppol").notNull().default(true),
    sentOverEmail: boolean("sent_over_email").notNull().default(false),
    emailRecipients: text("email_recipients").notNull().array().default([]),
    // The email the sender asked for in case the Peppol transmission fails, when the
    // access point accepted the transmission and has not yet said whether it arrived.
    // Marked started when it is acted on and cleared when that is done, so a failure
    // reported twice sends it once and a run that stops can be resumed (see
    // data/deliveries/email-fallback).
    emailFallback: jsonb("email_fallback").$type<EmailFallbackRequest>(),

    type: supportedDocumentTypeEnum("type").notNull().default("unknown"),
    parsed: jsonb("parsed").$type<ParsedDocument>(),
    validation: jsonb("validation").$type<z.infer<typeof validationResponse>>(),

    senderName: text("sender_name"),
    receiverName: text("receiver_name"),
    documentNumber: text("document_number"),
    // Important: after applying the migration for these columns, run
    // scripts/backfill-transmitted-document-search.ts to backfill search data
    // and create the trigram index on search_text. That index is managed outside
    // Drizzle migrations because it must be created concurrently on this large
    // table.
    searchText: text("search_text"),

    peppolMessageId: text("peppol_message_id"),
    peppolConversationId: text("peppol_conversation_id"),
    receivedPeppolSignalMessage: text("received_peppol_signal_message"),
    envelopeId: text("envelope_id"),
    // The sending access point provider's own transaction reference (e.g. the
    // Arratech transaction id), used to correlate provider callbacks/webhooks
    // with this document. Null for providers that don't expose one.
    apTransactionId: text("ap_transaction_id"),
    // Identifier assigned by an external filing service to a document that was not
    // exchanged over Peppol (e.g. the reporting partner's flow id for a French B2C
    // report). Null for documents sent over Peppol or email.
    externalReferenceId: text("external_reference_id"),

    // How the document entered: null for the Peppol network, or the import that
    // produced it from an uploaded or emailed file, and how its content was read.
    sourceChannel: documentSourceChannelEnum("source_channel"),
    // No foreign key: adding one would scan this large table under a lock.
    importId: text("import_id"),
    processingMethod: processingMethodEnum("processing_method"),
    findings: jsonb("findings").$type<Finding[]>(),

    readAt: timestamp("read_at"), // defaults to null, set when the document is read
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("peppol_transmitted_documents_offload_idx").on(
      table.xmlLocation,
      table.createdAt,
      table.offloadClaimedAt
    ),
    // A team's documents by date: the document list, exports and statistics all
    // read one team's documents over a range of dates. Its migration creates it
    // only where it does not exist yet, because databases that ran
    // scripts/backfill-transmitted-document-search.ts already have it under this
    // name. A large table without it should get it from that script first
    // (`--indexes-only`), which builds it concurrently instead of blocking writes
    // while the migration builds it.
    index("peppol_transmitted_documents_team_created_at_idx").on(
      table.teamId,
      table.createdAt.desc().nullsLast()
    ),
    // A team's sent or received documents by date: the documents list's Sent and
    // Received tabs, and their counts. Without it a direction filter reads every
    // one of the team's documents to find the ones going that way.
    // A team's documents of one company by date: the list and the overview
    // filtered to a company.
    // Like the index above, their migration creates them only where they do not
    // exist yet, so that a large table can get them concurrently first. Queries
    // that page through these indexes order by `created_at desc nulls last`, as
    // they are built: PostgreSQL uses an index for an order only when the nulls
    // come in the same place, even though created_at is never null.
    index("peppol_transmitted_documents_team_direction_created_at_idx").on(
      table.teamId,
      table.direction,
      table.createdAt.desc().nullsLast()
    ),
    index("peppol_transmitted_documents_team_company_created_at_idx").on(
      table.teamId,
      table.companyId,
      table.createdAt.desc().nullsLast()
    ),
    // Unique: one transmitted document per access point transaction. Both the
    // sending pipeline and the provider webhooks write this id, and the
    // constraint is what makes a transaction impossible to record twice
    // instead of merely unlikely to be.
    // The few documents with a fallback waiting or under way, for the drain that
    // resumes stopped runs.
    index("peppol_transmitted_documents_email_fallback_idx")
      .on(table.id)
      .where(isNotNull(table.emailFallback)),
    uniqueIndex("peppol_transmitted_documents_ap_transaction_id_idx")
      .on(table.apTransactionId)
      .where(isNotNull(table.apTransactionId)),
    // Unique: one document per filing. A report retried under the same reference
    // comes back from the filing service with the same reference id, and the
    // constraint is what turns that retry into the existing document instead of a
    // second one with its own billing.
    uniqueIndex("peppol_transmitted_documents_external_reference_id_idx")
      .on(table.externalReferenceId)
      .where(isNotNull(table.externalReferenceId)),
  ]
);

// Where a filed e-reporting event stands with the tax administration. The first two
// are the states an event is accepted into; the other four are reached later and
// are terminal. `pending_rectificative` means the event arrived after its period
// was filed and will be carried by a corrective filing: it is not on any report yet.
export const frReportingStatuses = [
  "accepted",
  "pending_rectificative",
  "filed",
  "filed_rectificative",
  "superseded",
  "rejected",
] as const;
export const zodFrReportingStatuses = z.enum(frReportingStatuses);
export const frReportingStatusEnum = pgEnum(
  "peppol_fr_reporting_status",
  frReportingStatuses
);

// One row per e-reporting event we filed, keyed by the partner's flow id. The
// partner sends no webhook for reporting, so the status is polled from here until
// it is terminal; the document itself only knows the flow id.
export const frReportingSubmissions = pgTable(
  "peppol_fr_reporting_submissions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "frs_" + ulid()),
    transmittedDocumentId: text("transmitted_document_id")
      .references(() => transmittedDocuments.id, { onDelete: "cascade" })
      .notNull(),
    declarantId: text("declarant_id").references(() => frReportingDeclarants.id, {
      onDelete: "set null",
    }),
    teamId: text("team_id").notNull(),
    companyId: text("company_id").notNull(),
    environment: frReportingEnvironmentEnum("environment").notNull(),
    // The partner's handle for the event; the document's external reference id.
    flowId: text("flow_id").notNull(),
    reference: text("reference").notNull(),
    subFlux: text("sub_flux").notNull(),
    operation: text("operation").notNull(),
    transmissionType: text("transmission_type").notNull(),
    // Simulated filings never reach the partner and are never polled.
    simulated: boolean("simulated").notNull().default(false),
    // The partner's internal ledger state, kept for support.
    ledgerStatus: text("ledger_status"),
    reportingStatus: frReportingStatusEnum("reporting_status").notNull().default("accepted"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    operationDate: text("operation_date"),
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    submissionId: text("submission_id"),
    outcomeCode: text("outcome_code"),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    // Null once there is nothing left to learn: terminal status, simulated, or
    // given up on.
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }),
    checkAttempts: integer("check_attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_fr_reporting_submissions_flow_id_idx").on(table.flowId),
    uniqueIndex("peppol_fr_reporting_submissions_document_idx").on(
      table.transmittedDocumentId
    ),
    index("peppol_fr_reporting_submissions_due_idx").on(table.nextCheckAt),
  ]
);

// Queue of S3 key prefixes whose objects must be deleted. Rows are enqueued in
// the same transaction that deletes documents (or a whole company), so the
// HTTP request returns as soon as the database rows are gone and a background
// worker removes the S3 objects afterwards (see data/s3-deletion). One row
// covers everything under its prefix, so deleting a company with 100k
// offloaded documents enqueues a single row.
export const pendingS3Deletions = pgTable(
  "pending_s3_deletions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "psd_" + ulid()),
    prefix: text("prefix").notNull(),
    // Set when a worker claims this row, so other workers/instances skip it
    // while its prefix is being drained. A stale claim (older than the worker's
    // threshold) is treated as abandoned and the row becomes eligible again.
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("pending_s3_deletions_claim_idx").on(
      table.claimedAt,
      table.createdAt
    ),
  ]
);

// The SBDH envelopes our sending pipeline handed to an access point. The row is
// written before the document is sent, so by the time the access point can report the
// transaction back to us the claim is already there: it is what tells the handler of
// that report whether the transaction belongs to a send of ours or to a document the
// provider sent on our behalf (see data/provider-sent). Rows are pruned once they are
// far older than any send can be.
export const outgoingEnvelopeClaims = pgTable("peppol_outgoing_envelope_claims", {
  // The SBDH instance identifier, which the access point echoes back as the
  // transaction's document instance id.
  instanceIdentifier: text("instance_identifier").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  index("peppol_outgoing_envelope_claims_created_at_idx").on(table.createdAt),
]);

// How a document was handed to one recipient. A document is the content; a delivery
// is one attempt to get it to one address over one channel, so a document sent over
// Peppol and to two email addresses has three. New channels are added here.
export const deliveryChannels = ["peppol", "email"] as const;
export const deliveryChannelEnum = pgEnum("peppol_delivery_channel", deliveryChannels);

// Where a delivery stands, in the same words for every channel. `pending` means the
// channel accepted the document and has not said whether it arrived; `delivered`
// means it confirmed arrival (for Peppol the recipient's access point acknowledged
// the message, for email the recipient's mail server accepted it); `failed` is final.
// A recipient-side rejection, reported after delivery, is a later addition.
export const deliveryStatuses = ["pending", "delivered", "failed"] as const;
export const deliveryStatusEnum = pgEnum("peppol_delivery_status", deliveryStatuses);

// Why a delivery failed, in the channel's own terms rather than a provider's. The
// provider's own code is kept next to it.
export const deliveryFailureCategories = [
  "recipient_not_found",
  "document_not_supported",
  "validation",
  "transport",
  "recipient_rejected",
  "duplicate",
  "other",
] as const;
export const deliveryFailureCategoryEnum = pgEnum(
  "peppol_delivery_failure_category",
  deliveryFailureCategories
);

// One row per delivery of an outgoing document (see data/deliveries). Written with
// the document, and moved on by what the channel reports afterwards: an access point
// that only confirms or fails a transmission later does so through its webhook or
// the reconciliation poll. Incoming documents and filed reports have none. The
// transport references (message, conversation and envelope ids) stay on the document.
export const documentDeliveries = pgTable(
  "peppol_document_deliveries",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "dlv_" + ulid()),
    transmittedDocumentId: text("transmitted_document_id")
      .references(() => transmittedDocuments.id, { onDelete: "cascade" })
      .notNull(),
    teamId: text("team_id").notNull(),
    companyId: text("company_id").notNull(),
    channel: deliveryChannelEnum("channel").notNull(),
    // The Peppol address or email address the document was delivered to.
    address: text("address").notNull(),
    status: deliveryStatusEnum("status").notNull(),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    failureCategory: deliveryFailureCategoryEnum("failure_category"),
    failureMessage: text("failure_message"),
    failureProviderCode: text("failure_provider_code"),
    // The service that carried the delivery: the access point provider for Peppol,
    // the mail service for email. Null for a simulated transmission.
    provider: text("provider"),
    useTestNetwork: boolean("use_test_network").notNull().default(false),
    // The provider's own reference for the transmission, which is what its later
    // reports are matched on: the access point's transaction id, the mail service's
    // message id. Unique within a provider so a report can only ever land on one
    // delivery.
    providerTransactionId: text("provider_transaction_id"),
    // The provider's id and name for the last report applied, and that report's
    // payload as received, for support.
    providerEventId: text("provider_event_id"),
    providerEventType: text("provider_event_type"),
    providerPayload: jsonb("provider_payload").$type<Record<string, unknown>>(),
    // When the provider was last asked about a delivery that was still pending.
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    // When the asking stopped: a delivery still pending after the provider had every
    // chance to settle it is left as it is, and reported once, instead of being asked
    // about forever. Null while it is still asked about.
    reconciliationEndedAt: timestamp("reconciliation_ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("peppol_document_deliveries_document_idx").on(table.transmittedDocumentId),
    uniqueIndex("peppol_document_deliveries_provider_reference_idx")
      .on(table.provider, table.providerTransactionId)
      .where(isNotNull(table.providerTransactionId)),
    index("peppol_document_deliveries_pending_idx").on(
      table.status,
      table.channel,
      table.statusChangedAt
    ),
  ]
);

// A delivery outcome a provider reported for a transaction that has no delivery yet.
// The report can arrive before the send that produced the transaction has recorded
// its document, so it waits here, keyed by the transaction, and is applied when the
// document's deliveries are written (see data/deliveries). One row per transaction
// of a provider, however many times the provider retries the report.
export const providerDeliveryReports = pgTable(
  "peppol_provider_delivery_reports",
  {
    provider: text("provider").notNull(),
    providerTransactionId: text("provider_transaction_id").notNull(),
    channel: deliveryChannelEnum("channel").notNull(),
    useTestNetwork: boolean("use_test_network").notNull().default(false),
    status: deliveryStatusEnum("status").notNull(),
    failureCategory: deliveryFailureCategoryEnum("failure_category"),
    failureMessage: text("failure_message"),
    failureProviderCode: text("failure_provider_code"),
    eventId: text("event_id"),
    eventType: text("event_type"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    reportedAt: timestamp("reported_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "peppol_provider_delivery_reports_pkey",
      columns: [table.provider, table.providerTransactionId],
    }),
  ]
);

// One row per notification email about a document to one of its company's configured
// addresses (see data/document-notifications). Unlike a delivery, a notification goes
// to the company itself, not to the other party, so it is kept apart: it is not billed
// and says nothing about whether the document arrived. A notification sent again is a
// new row, so the latest row per document and address says where that address stands.
export const documentNotifications = pgTable(
  "peppol_document_notifications",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "dntf_" + ulid()),
    transmittedDocumentId: text("transmitted_document_id")
      .references(() => transmittedDocuments.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id").notNull(),
    direction: transferEventDirectionEnum("direction").notNull(),
    // Stored as configured, which is lowercase.
    address: text("address").notNull(),
    status: deliveryStatusEnum("status").notNull(),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    failureCategory: deliveryFailureCategoryEnum("failure_category"),
    failureMessage: text("failure_message"),
    failureProviderCode: text("failure_provider_code"),
    // The mail service's message id, once it accepted the message.
    providerMessageId: text("provider_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("peppol_document_notifications_document_idx").on(table.transmittedDocumentId),
    index("peppol_document_notifications_address_idx").on(table.address, table.createdAt),
  ]
);

export const transmittedDocumentLabels = pgTable(
  "peppol_transmitted_document_labels",
  {
    transmittedDocumentId: text("transmitted_document_id")
      .references(() => transmittedDocuments.id, { onDelete: "cascade" })
      .notNull(),
    labelId: text("label_id")
      .references(() => labels.id, { onDelete: "cascade" })
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "peppol_transmitted_document_labels_pkey",
      columns: [table.transmittedDocumentId, table.labelId],
    }),
  ]
);

export const teamExtensions = pgTable("peppol_team_extensions", {
  id: text("id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  isPlayground: boolean("is_playground").notNull().default(false),
  useTestNetwork: boolean("use_test_network").notNull().default(false),
  verificationRequirements: verificationRequirementsEnum("verification_requirements").notNull().default("lax"),
  companyVerificationExtensionUntil: timestamp("company_verification_extension_until", { withTimezone: true }),
  canVerifyCompaniesByContract: boolean("can_verify_companies_by_contract").notNull().default(false),
  supportEmailAddress: text("support_email_address"),
});

export const labels = pgTable(
  "peppol_labels",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "lbl_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    externalId: text("external_id"),
    name: text("name").notNull(),
    colorHex: text("color_hex").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    uniqueIndex("peppol_labels_external_id_unique")
      .on(table.teamId, table.externalId)
      .where(isNotNull(table.externalId)),
  ]
);

export const supportingDataSuppliers = pgTable(
  "supporting_data_suppliers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "sd_supp_" + ulid()), // Supporting Data Supplier
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    externalId: text("external_id"),
    name: text("name").notNull(),
    vatNumber: text("vat_number"),
    peppolAddresses: text("peppol_addresses").notNull().array().default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("supporting_suppliers_team_id_idx").on(table.teamId),
    uniqueIndex("supporting_suppliers_external_id_unique")
      .on(table.teamId, table.externalId)
      .where(isNotNull(table.externalId)),
  ]
);

export const supportingDataSupplierLabels = pgTable(
  "supporting_data_supplier_labels",
  {
    supportingDataSupplierId: text("supporting_data_supplier_id")
      .references(() => supportingDataSuppliers.id, { onDelete: "cascade" })
      .notNull(),
    labelId: text("label_id")
      .references(() => labels.id, { onDelete: "cascade" })
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "supporting_data_supplier_labels_pkey",
      columns: [table.supportingDataSupplierId, table.labelId],
    }),
  ]
);

export const supportingDataCustomers = pgTable(
  "supporting_data_customers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "sd_cust_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    externalId: text("external_id"),
    name: text("name").notNull(),
    vatNumber: text("vat_number"),
    enterpriseNumber: text("enterprise_number"),
    peppolAddresses: text("peppol_addresses").notNull().array().default([]),
    address: text("address").notNull(),
    city: text("city").notNull(),
    postalCode: text("postal_code").notNull(),
    country: text("country").notNull(),
    email: text("email"),
    phone: text("phone"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [
    index("supporting_customers_team_id_idx").on(table.teamId),
    uniqueIndex("supporting_customers_external_id_unique")
      .on(table.teamId, table.externalId)
      .where(isNotNull(table.externalId)),
  ]
);

export const activatedIntegrations = pgTable(
  "activated_integrations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "itg_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    manifest: jsonb("manifest").$type<IntegrationManifest>().notNull(),
    configuration: jsonb("configuration").$type<IntegrationConfiguration>(),
    state: jsonb("state").$type<IntegrationState>().notNull(),
    // Scheduled runs that failed as a whole in a row, and when the team was told: a
    // failure is only reported once it outlasts a few runs, and once per incident.
    consecutiveFailedRuns: integer("consecutive_failed_runs").notNull().default(0),
    failureNotifiedAt: timestamp("failure_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: autoUpdateTimestamp(),
  },
  (table) => [index("activated_integrations_team_id_idx").on(table.teamId)]
);

export const integrationTaskLogs = pgTable("integration_task_logs", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => "itl_" + ulid()),
  integrationId: text("integration_id")
    .references(() => activatedIntegrations.id, { onDelete: "cascade" })
    .notNull(),
  event: text("event").notNull(),
  task: text("task").notNull(),
  success: boolean("success").notNull(),
  message: text("message").notNull(),
  context: text("context").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: autoUpdateTimestamp(),
});

// A document an assistant prepared to send through MCP, as it was checked, for the team and company it
// was prepared for. Its ID is the handle the assistant gets for it.
export const preparedSends = pgTable(
  "peppol_prepared_sends",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "prs_" + ulid()),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // Whether the format and process in `input` are the ones the recipient was asked for when it was prepared
    fixedRoute: boolean("fixed_route").notNull().default(false),
    input: jsonb("input").$type<SendDocument>().notNull(),

    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),

    // Who prepared the document, and the API key or OAuth grant they prepared it with, if any: only that
    // credential sends it, and deleting the key or revoking the grant deletes it
    apiKeyId: text("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    grantId: text("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  // The hourly purge looks the expired ones up
  (table) => [index("peppol_prepared_sends_expires_at_idx").on(table.expiresAt)]
);

// A link an assistant handed its user through MCP, which downloads one document of the team in one format
// until it expires. The link holds a random token, and only the token's hash is kept here, so the links
// can't be read back from the database.
export const documentDownloadLinks = pgTable(
  "peppol_document_download_links",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "dlk_" + ulid()),
    tokenHash: text("token_hash").notNull().unique(),
    format: text("format").$type<DocumentFileFormat>().notNull(),
    // Which of the document's attachments, by position, for the `attachment` format
    attachmentIndex: integer("attachment_index"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

    documentId: text("document_id")
      .references(() => transmittedDocuments.id, { onDelete: "cascade" })
      .notNull(),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),

    // Who made the link, and the API key or OAuth grant they made it with, if any: opening the link checks
    // they still hold the access, and deleting the key or revoking the grant deletes the link
    apiKeyId: text("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    grantId: text("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  // The hourly purge looks the expired ones up
  (table) => [index("peppol_document_download_links_expires_at_idx").on(table.expiresAt)]
);

// ---------------------------------------------------------------------------
// Document intake: PDF and XML files uploaded through the API or received by
// email, processed in the background into incoming documents.
// ---------------------------------------------------------------------------

// An email address that turns the mail it receives into imports for one company. A
// deleted address keeps its row, so its local part is never given to another company.
export const inboundAddresses = pgTable(
  "peppol_inbound_addresses",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "iad_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    localPart: text("local_part").notNull(),
    address: text("address").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    status: inboundAddressStatusEnum("status").notNull().default("active"),
    // The document types the address accepts; null accepts every supported type.
    acceptedTypes: text("accepted_types").array(),
    error: jsonb("error").$type<Failure>(),
    revision: integer("revision").notNull().default(1),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    // The body of the response that created the address, replayed for the same key.
    idempotencyResponse: jsonb("idempotency_response").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("peppol_inbound_addresses_local_part_idx").on(table.localPart),
    uniqueIndex("peppol_inbound_addresses_idempotency_idx")
      .on(table.companyId, table.idempotencyKey)
      .where(isNotNull(table.idempotencyKey)),
    index("peppol_inbound_addresses_company_idx").on(table.companyId, table.id),
  ]
);

export const imports = pgTable(
  "peppol_imports",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "imp_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    channel: importChannelEnum("channel").notNull(),
    inboundAddressId: text("inbound_address_id").references(() => inboundAddresses.id, { onDelete: "set null" }),
    status: importStatusEnum("status").notNull().default("queued"),
    revision: integer("revision").notNull().default(1),
    expectedType: text("expected_type"),
    // The types the receiving address accepted when the email arrived; null for all.
    acceptedTypes: text("accepted_types").array(),
    direction: transferEventDirectionEnum("direction").notNull().default("incoming"),
    metadata: jsonb("metadata").$type<Record<string, string>>().notNull().default({}),
    labelIds: text("label_ids").array().notNull().default([]),
    source: jsonb("source").$type<ImportSource>().notNull(),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    // The body of the response that accepted the import, replayed for the same key.
    idempotencyResponse: jsonb("idempotency_response").$type<Record<string, unknown>>(),
    providerMessageId: text("provider_message_id"),
    rawSha256: text("raw_sha256"),
    // The output of the import-level plan step: the split of each PDF, then the results
    // it created. The import is planned once it has result ids.
    planCheckpoint: jsonb("plan_checkpoint").$type<ImportPlanCheckpoint>(),
    // The sequence the next published result gets.
    resultSequence: integer("result_sequence").notNull().default(0),
    documentCount: integer("document_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    error: jsonb("error").$type<Failure>(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("peppol_imports_idempotency_idx")
      .on(table.companyId, table.idempotencyKey)
      .where(isNotNull(table.idempotencyKey)),
    uniqueIndex("peppol_imports_provider_message_idx")
      .on(table.inboundAddressId, table.providerMessageId)
      .where(isNotNull(table.providerMessageId)),
    index("peppol_imports_company_idx").on(table.companyId, table.id),
    index("peppol_imports_team_idx").on(table.teamId, table.id),
    // The imports a worker can claim.
    index("peppol_imports_waiting_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} in ('queued', 'processing')`),
  ]
);

// The v2 File resource: immutable bytes in S3, received or derived by an import.
export const files = pgTable(
  "peppol_files",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "file_" + ulid()),
    teamId: text("team_id")
      .references(() => teams.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    importId: text("import_id").references(() => imports.id, { onDelete: "set null" }),
    filename: text("filename").notNull(),
    mediaType: text("media_type").notNull(),
    format: text("format").$type<FileFormat>(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    s3Key: text("s3_key").notNull(),
    provenance: jsonb("provenance").$type<FileProvenance>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("peppol_files_import_idx").on(table.importId)]
);

// One unit of processing of an import: one business document, or one failure. It is
// public once it has a sequence; an ignored result never gets one.
export const importResults = pgTable(
  "peppol_import_results",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "res_" + ulid()),
    importId: text("import_id")
      .references(() => imports.id, { onDelete: "cascade" })
      .notNull(),
    // The order the plan step created the result in, which is the order it is processed in.
    position: integer("position").notNull(),
    sequence: integer("sequence"),
    locations: jsonb("locations").$type<SourceLocation[]>().notNull(),
    status: importResultStatusEnum("status").notNull().default("pending"),
    checkpoints: jsonb("checkpoints").$type<Record<string, unknown>>().notNull().default({}),
    documentId: text("document_id").references(() => transmittedDocuments.id, { onDelete: "set null" }),
    error: jsonb("error").$type<Failure>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("peppol_import_results_import_idx").on(table.importId, table.position),
    uniqueIndex("peppol_import_results_sequence_idx")
      .on(table.importId, table.sequence)
      .where(isNotNull(table.sequence)),
  ]
);

// Execution history of the pipeline: one row per model call, also a failed one, with what
// it used and cost. Internal: no API response or page shows it. A call of the split step of
// the plan has no result yet; it names the file it read.
export const importAttempts = pgTable(
  "peppol_import_attempts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => "ima_" + ulid()),
    importId: text("import_id")
      .references(() => imports.id, { onDelete: "cascade" })
      .notNull(),
    resultId: text("result_id").references(() => importResults.id, { onDelete: "cascade" }),
    fileId: text("file_id").references(() => files.id, { onDelete: "set null" }),
    stage: text("stage").notNull(),
    // classify, split, extract, repair or reread. Null on rows recorded before it was.
    purpose: text("purpose"),
    // Null on failed calls recorded before the model was known up front.
    model: text("model"),
    status: text("status").$type<"succeeded" | "failed" | "timed_out">().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    // As the AI Gateway charges it. Null when the gateway did not report it.
    costUsd: numeric("cost_usd", { precision: 14, scale: 10, mode: "number" }),
    generationId: text("generation_id"),
    provider: text("provider"),
    statusCode: integer("status_code"),
    error: text("error"),
  },
  (table) => [
    index("peppol_import_attempts_import_idx").on(table.importId),
    index("peppol_import_attempts_started_idx").on(table.startedAt),
  ]
);
