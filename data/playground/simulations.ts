import { getEventTypeDefinition } from "@core/data/rules/events";
import { findCompanyByPeppolId, getCompany } from "@peppol/data/companies";
import { getCompanyIdentifiers, getSendingCompanyIdentifier } from "@peppol/data/company-identifiers";
import { recordOutgoingDocument } from "@peppol/data/record-outgoing-document";
import { prepareXmlDocument } from "@peppol/utils/pipelines/sending/prepare-xml-document";
import { ulid } from "ulid";
import { getTeamExtension } from "@peppol/data/teams";
import {
  companies,
  documentDeliveries,
  playgroundSimulations,
  transmittedDocuments,
  type PlaygroundSimulationType,
} from "@peppol/db/schema";
import { receivingPipeline } from "@peppol/utils/pipelines/receiving";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { detectPeppolCodec, resolvePeppolProcessId } from "@peppol/utils/type-repository/peppol";
import { selfDeclaredDocTypeId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import { UserFacingError } from "@peppol/utils/util";
import type { EventEnvelope } from "@core/lib/rules/types";
import { captureEvents } from "./event-capture";
import { db } from "@recommand/db";
import { alias } from "drizzle-orm/pg-core";
import { and, desc, eq, exists, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { getInvoiceResponseStatusCodeByKey, type InvoiceResponseStatusKey } from "@peppol/utils/invoice-responses";
import {
  buildInvoiceResponse,
  buildSampleDocument,
  type SampleDocumentKey,
  type SimulatedClarification,
} from "./sample-documents";
import {
  ARMED_OUTCOME,
  reportSimulatedDeliveryOutcome,
  simulatedDeliveryFailure,
  type SimulatedDeliveryFailure,
  type SimulatedDeliveryOutcome,
} from "./delivery-failures";

/** The error code a team that cannot run simulations gets, whatever the simulation. */
export const SIMULATION_NOT_AVAILABLE = "simulation_not_available";

/**
 * Refuses a simulation for a team that is not a simulated playground. A production
 * team would put simulated documents next to real ones, and a playground on the Peppol
 * test network next to real test traffic.
 */
export class SimulationNotAvailableError extends UserFacingError {
  readonly code = SIMULATION_NOT_AVAILABLE;
}

export async function assertCanSimulate(teamId: string): Promise<void> {
  const extension = await getTeamExtension(teamId);
  if (!extension?.isPlayground) {
    throw new SimulationNotAvailableError("Simulations are only available in playground teams.");
  }
  if (extension.useTestNetwork) {
    throw new SimulationNotAvailableError(
      "Simulations are not available in a playground on the Peppol test network, which sends real test traffic.",
    );
  }
}

/** The webhook event names a simulation published, from the event types it published. */
export function webhookEventNames(eventTypes: string[]): string[] {
  return eventTypes
    .map((type) => getEventTypeDefinition(type)?.webhook?.eventType)
    .filter((name): name is string => Boolean(name));
}

export type SimulationRecord = {
  teamId: string;
  companyId: string;
  type: PlaygroundSimulationType;
  outcome: string;
  documentId?: string | null;
  relatedDocumentId?: string | null;
  details?: Record<string, unknown>;
  runRules: boolean;
  webhookEvents: string[];
  /** The rule events the simulation published. */
  events?: EventEnvelope[];
};

export async function recordSimulation(record: SimulationRecord) {
  return await db
    .insert(playgroundSimulations)
    .values({
      teamId: record.teamId,
      companyId: record.companyId,
      type: record.type,
      outcome: record.outcome,
      documentId: record.documentId ?? null,
      relatedDocumentId: record.relatedDocumentId ?? null,
      details: record.details ?? {},
      runRules: record.runRules,
      webhookEvents: record.webhookEvents,
      events: record.events ?? [],
    })
    .returning()
    .then((rows) => rows[0]);
}

const relatedDocuments = alias(transmittedDocuments, "related_documents");

/** Simulations with the names the page shows: the company and the documents' numbers. */
function selectSimulations() {
  return db
    .select({
      id: playgroundSimulations.id,
      type: playgroundSimulations.type,
      outcome: playgroundSimulations.outcome,
      companyId: playgroundSimulations.companyId,
      companyName: companies.name,
      documentId: playgroundSimulations.documentId,
      documentNumber: transmittedDocuments.documentNumber,
      relatedDocumentId: playgroundSimulations.relatedDocumentId,
      relatedDocumentNumber: relatedDocuments.documentNumber,
      details: playgroundSimulations.details,
      runRules: playgroundSimulations.runRules,
      webhookEvents: playgroundSimulations.webhookEvents,
      createdAt: playgroundSimulations.createdAt,
    })
    .from(playgroundSimulations)
    .innerJoin(companies, eq(companies.id, playgroundSimulations.companyId))
    .leftJoin(transmittedDocuments, eq(transmittedDocuments.id, playgroundSimulations.documentId))
    .leftJoin(relatedDocuments, eq(relatedDocuments.id, playgroundSimulations.relatedDocumentId));
}

export type PlaygroundSimulation = Awaited<ReturnType<typeof selectSimulations>>[number];

/** How many simulations a page of the list holds when the caller does not say. */
export const DEFAULT_SIMULATIONS_PAGE_SIZE = 25;

/**
 * A page of a team's simulations, newest first. `cursor` is the id of the last
 * simulation of the previous page; `nextCursor` is the one to pass for the page
 * after this one, or null when this is the last page.
 */
export async function listSimulations(
  teamId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<{ simulations: PlaygroundSimulation[]; nextCursor: string | null }> {
  await assertCanSimulate(teamId);
  const limit = options.limit ?? DEFAULT_SIMULATIONS_PAGE_SIZE;
  const conditions = [eq(playgroundSimulations.teamId, teamId)];
  if (options.cursor) {
    // Compared in the database, so the timestamp keeps its microseconds. A cursor that
    // is not one of the team's simulations matches no row, which ends the list.
    conditions.push(
      sql`(${playgroundSimulations.createdAt}, ${playgroundSimulations.id}) < (
        select cursor_row.created_at, cursor_row.id
        from peppol_playground_simulations as cursor_row
        where cursor_row.id = ${options.cursor} and cursor_row.team_id = ${teamId}
      )`,
    );
  }
  // One more than the page holds tells whether another page follows.
  const rows = await selectSimulations()
    .where(and(...conditions))
    .orderBy(desc(playgroundSimulations.createdAt), desc(playgroundSimulations.id))
    .limit(limit + 1);
  const simulations = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? simulations[simulations.length - 1]!.id : null;
  return { simulations, nextCursor };
}

async function getSimulation(teamId: string, id: string): Promise<PlaygroundSimulation> {
  const [simulation] = await selectSimulations().where(
    and(eq(playgroundSimulations.teamId, teamId), eq(playgroundSimulations.id, id)),
  );
  return simulation;
}

/** The company a simulation acts for, which has to be one of the team's own. */
async function getSimulationCompany(teamId: string, companyId: string) {
  const company = await getCompany(teamId, companyId);
  if (!company) {
    throw new UserFacingError("Company not found in this team.");
  }
  return company;
}

/** The Peppol address a company receives on: its first identifier. */
async function getReceivingAddress(companyId: string): Promise<string> {
  const [identifier] = await getCompanyIdentifiers(companyId);
  if (!identifier) {
    throw new UserFacingError("The company has no Peppol identifier to receive the document on.");
  }
  return `${identifier.scheme}:${identifier.identifier}`;
}

/**
 * Refuses a document that no company of the playground would receive, before the
 * receiving side refuses it: the company is not registered to receive, or no longer
 * holds the address the document is sent to.
 */
async function assertReceivedAt(teamId: string, address: string): Promise<void> {
  const company = await findCompanyByPeppolId({ peppolId: address, playgroundTeamId: teamId });
  if (!company) {
    throw new UserFacingError(
      `No company in this playground receives documents on ${address}. Check that the company is registered to receive documents and still holds this Peppol identifier.`,
    );
  }
}

export type SimulateIncomingDocumentInput = {
  teamId: string;
  companyId: string;
  /** The counterparty's Peppol address, which sends the document. */
  senderId: string;
  /** A sample document, or the caller's own XML. */
  document: { sample: SampleDocumentKey } | { xml: string };
  runRules: boolean;
};

/**
 * A document arrives for one of the team's companies, as if a counterparty sent it
 * over the network: it goes through the receiving pipeline, so it is stored, parsed,
 * validated and announced like any incoming document.
 */
export async function simulateIncomingDocument(input: SimulateIncomingDocumentInput) {
  await assertCanSimulate(input.teamId);
  const company = await getSimulationCompany(input.teamId, input.companyId);
  const receiverId = await getReceivingAddress(company.id);
  await assertReceivedAt(input.teamId, receiverId);

  const { xml, docTypeId, processId, sample } = (() => {
    if ("sample" in input.document) {
      const built = buildSampleDocument(input.document.sample, {
        senderId: input.senderId,
        receiverId,
        company,
        companyRole: "buyer",
      });
      return { ...built, sample: input.document.sample };
    }
    const xml = input.document.xml;
    const codec = detectPeppolCodec(xml);
    const docTypeId = codec?.peppol.docTypeId ?? selfDeclaredDocTypeId(xml);
    if (!codec || !docTypeId) {
      throw new UserFacingError("The document type could not be detected from the XML.");
    }
    let processId: string;
    try {
      processId = resolvePeppolProcessId(codec, codec.decode(xml));
    } catch {
      processId = codec.peppol.supportedProcessIds[0];
    }
    return { xml, docTypeId, processId: normalizeProcessId(processId), sample: null };
  })();

  const { result: received, events } = await captureEvents(() =>
    receivingPipeline({
      senderId: input.senderId,
      receiverId,
      docTypeId,
      processId,
      countryC1: company.country,
      body: xml,
      contentType: "application/xml",
      skipBilling: true,
      playgroundTeamId: input.teamId,
      announce: input.runRules,
    }),
  );

  const simulation = await recordSimulation({
    teamId: input.teamId,
    companyId: company.id,
    type: "incoming_document",
    outcome: "received",
    documentId: received.transmittedDocumentId,
    details: { senderId: input.senderId, receiverId, sample },
    runRules: input.runRules,
    webhookEvents: webhookEventNames(events.map((event) => event.type)),
    events,
  });
  return await getSimulation(input.teamId, simulation.id);
}

export type SimulateOutgoingDocumentInput = {
  teamId: string;
  companyId: string;
  /** The counterparty's Peppol address, which receives the document. */
  recipientId: string;
  sample: SampleDocumentKey;
  outcome: SimulatedDeliveryOutcome;
  runRules: boolean;
};

/**
 * One of the team's companies sends a sample document to the counterparty, and its
 * delivery ends as chosen. The document is stored as a sent one is, but never leaves
 * the platform: the counterparty is outside the playground, where a real send would
 * not find it. With the team's rules, the delivery starts pending and is settled by a
 * report as an access point's would be, which fires document.delivery_status_changed.
 * Without them, the delivery is stored with its outcome and nothing is announced. A
 * delivery whose outcome is never confirmed stays pending either way.
 */
export async function simulateOutgoingDocument(input: SimulateOutgoingDocumentInput) {
  await assertCanSimulate(input.teamId);
  const company = await getSimulationCompany(input.teamId, input.companyId);
  const sender = await getSendingCompanyIdentifier(company, input.recipientId).catch(() => null);
  if (!sender) {
    throw new UserFacingError("The company has no Peppol identifier to send the document from.");
  }
  const senderId = `${sender.scheme}:${sender.identifier}`;
  if (senderId === input.recipientId) {
    throw new UserFacingError("The counterparty has to be another party than the company itself.");
  }

  const built = buildSampleDocument(input.sample, {
    senderId,
    receiverId: input.recipientId,
    company,
    companyRole: "seller",
  });
  // Prepared as a send of the same XML would be, so it is stored the same way.
  const prepared = prepareXmlDocument({
    documentType: "xml",
    document: built.xml,
    doctypeId: built.docTypeId,
    processId: built.processId,
  } as Parameters<typeof prepareXmlDocument>[0]);

  const reported = input.runRules && input.outcome !== "unknown_outcome";
  const failedOnRecord = !reported && input.outcome !== "delivered" && input.outcome !== "unknown_outcome";
  const { result: document, events: recordedEvents } = await captureEvents(() => recordOutgoingDocument({
    c: null,
    id: `doc_${ulid()}`,
    teamId: input.teamId,
    company,
    isPlayground: true,
    useTestNetwork: false,
    inputFormat: "xml",
    document: {
      senderId,
      receiverId: input.recipientId,
      docTypeId: prepared.docTypeId,
      processId: prepared.processId,
      countryC1: company.country,
      type: prepared.type as any,
      parsed: prepared.parsed,
      xml: prepared.xml,
    },
    delivery: {
      kind: "peppol",
      sentPeppol: !failedOnRecord,
      emailRecipients: [],
      as4Response: null,
      peppolFailure: failedOnRecord ? simulatedDeliveryFailure(input.outcome as "transport" | "recipient_rejected") : null,
      simulatedOutcomePending: reported || input.outcome === "unknown_outcome",
    },
    announce: input.runRules,
  }));

  const { events: reportedEvents } = await captureEvents(
    async () => reported && (await reportSimulatedDeliveryOutcome(document.id, input.outcome)),
  );
  const events = [...recordedEvents, ...reportedEvents];
  const simulation = await recordSimulation({
    teamId: input.teamId,
    companyId: company.id,
    type: "outgoing_document",
    outcome: input.outcome,
    documentId: document.id,
    details: {
      recipientId: input.recipientId,
      sample: input.sample,
      summary: `${input.recipientId} · ${input.outcome}`,
    },
    runRules: input.runRules,
    webhookEvents: webhookEventNames(events.map((event) => event.type)),
    events,
  });
  return await getSimulation(input.teamId, simulation.id);
}

/** Documents that answer another document: a response is never itself answered. */
const RESPONSE_DOCUMENT_TYPES = ["messageLevelResponse", "invoiceResponse"] as const;

/**
 * The sent document a response answers: the one named, or else the team's most recent
 * one, from the given company when one is given. Its Peppol delivery has to be
 * confirmed: a recipient never answers a document it did not get, and one whose
 * delivery failed or is still pending may not have arrived.
 */
async function findSentDocument(
  teamId: string,
  options: { documentId?: string; companyId?: string; types?: string[] },
) {
  const conditions = [
    eq(transmittedDocuments.teamId, teamId),
    eq(transmittedDocuments.direction, "outgoing"),
    isNotNull(transmittedDocuments.receiverId),
    notInArray(transmittedDocuments.type, [...RESPONSE_DOCUMENT_TYPES]),
    exists(
      db
        .select({ id: documentDeliveries.id })
        .from(documentDeliveries)
        .where(
          and(
            eq(documentDeliveries.transmittedDocumentId, transmittedDocuments.id),
            eq(documentDeliveries.channel, "peppol"),
            eq(documentDeliveries.status, "delivered"),
          ),
        ),
    ),
  ];
  if (options.documentId) conditions.push(eq(transmittedDocuments.id, options.documentId));
  if (options.companyId) conditions.push(eq(transmittedDocuments.companyId, options.companyId));
  if (options.types) conditions.push(inArray(transmittedDocuments.type, options.types as any));

  const [document] = await db
    .select()
    .from(transmittedDocuments)
    .where(and(...conditions))
    .orderBy(desc(transmittedDocuments.createdAt))
    .limit(1);
  if (!document) {
    throw new UserFacingError(
      options.documentId
        ? "No document with this id was sent and delivered over Peppol by this team."
        : "Send a document first: there is no delivered document to answer.",
    );
  }
  return document as typeof document & { receiverId: string };
}

/** Delivers a response to the company that sent the answered document. */
async function receiveResponse(
  teamId: string,
  sent: Awaited<ReturnType<typeof findSentDocument>>,
  built: { xml: string; docTypeId: string; processId: string },
  runRules: boolean,
) {
  const company = await getSimulationCompany(teamId, sent.companyId);
  await assertReceivedAt(teamId, sent.senderId);
  return await receivingPipeline({
    senderId: sent.receiverId,
    receiverId: sent.senderId,
    docTypeId: built.docTypeId,
    processId: built.processId,
    countryC1: company.country,
    body: built.xml,
    contentType: "application/xml",
    skipBilling: true,
    playgroundTeamId: teamId,
    announce: runRules,
  });
}

/** What a buyer typically says with a status, for a status that needs a clarification. */
const DEFAULT_CLARIFICATIONS: Partial<Record<InvoiceResponseStatusKey, SimulatedClarification[]>> = {
  under_query: [
    { type: "reason", code: "references_incorrect", description: "The purchase order number is missing." },
    { type: "action", code: "provide_information" },
  ],
  conditionally_accepted: [
    { type: "reason", code: "prices_incorrect", description: "The delivery is charged twice; we pay the invoice without it." },
  ],
  rejected: [
    { type: "reason", code: "references_incorrect", description: "The purchase order number is missing." },
    { type: "action", code: "issue_new_invoice" },
  ],
};

export type SimulateInvoiceResponseInput = {
  teamId: string;
  documentId?: string;
  companyId?: string;
  status: InvoiceResponseStatusKey;
  /** Why the invoice has the status. A status that needs one and has none gets a typical one. */
  clarifications?: SimulatedClarification[];
  runRules: boolean;
};

/**
 * The buyer answers a sent invoice or credit note with an Invoice Response. It is
 * written as a response sent through Recommand is, and arrives as one from the network
 * does: received by the seller's company and announced with document.received.
 */
export async function simulateInvoiceResponse(input: SimulateInvoiceResponseInput) {
  await assertCanSimulate(input.teamId);
  const sent = await findSentDocument(input.teamId, { ...input, types: ["invoice", "creditNote"] });
  const parsed = (sent.parsed ?? {}) as {
    invoiceNumber?: string;
    creditNoteNumber?: string;
    issueDate?: string;
    seller?: { name?: string };
    buyer?: { name?: string };
  };
  const isCreditNote = sent.type === "creditNote";
  const clarifications =
    input.clarifications && input.clarifications.length > 0
      ? input.clarifications
      : (DEFAULT_CLARIFICATIONS[input.status] ?? []);

  let built: ReturnType<typeof buildInvoiceResponse>;
  try {
    built = buildInvoiceResponse({
      senderId: sent.receiverId,
      receiverId: sent.senderId,
      buyerName: parsed.buyer?.name ?? sent.receiverId,
      sellerName: parsed.seller?.name ?? sent.senderId,
      documentReference: {
        id: (isCreditNote ? parsed.creditNoteNumber : parsed.invoiceNumber) ?? sent.documentNumber ?? sent.id,
        issueDate: parsed.issueDate ?? null,
        documentTypeCode: isCreditNote ? "381" : "380",
      },
      status: input.status,
      clarifications,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      throw new UserFacingError(`The Invoice Response is not valid: ${error.message}`);
    }
    throw error;
  }
  const { result: received, events } = await captureEvents(() =>
    receiveResponse(input.teamId, sent, built, input.runRules),
  );

  const simulation = await recordSimulation({
    teamId: input.teamId,
    companyId: sent.companyId,
    type: "invoice_response",
    outcome: getInvoiceResponseStatusCodeByKey(input.status),
    documentId: received.transmittedDocumentId,
    relatedDocumentId: sent.id,
    details: {
      status: input.status,
      clarifications,
      summary: `status ${getInvoiceResponseStatusCodeByKey(input.status)}`,
    },
    runRules: input.runRules,
    webhookEvents: webhookEventNames(events.map((event) => event.type)),
    events,
  });
  return await getSimulation(input.teamId, simulation.id);
}

export type ArmDeliveryFailureInput = {
  teamId: string;
  companyId: string;
  failure: SimulatedDeliveryFailure;
  /** Fail only the send of the document with this number, instead of the next send. */
  documentNumber?: string;
};

/**
 * Makes a coming Peppol send from the company fail: its next send, or the send of
 * the named document. It is an outgoing document simulation that waits for a send
 * the integration makes itself. That send is accepted, and its delivery then fails as the
 * access point reports it, firing document.delivery_status_changed. Only that send
 * fails; the sends after it are delivered as usual.
 */
export async function armDeliveryFailure(input: ArmDeliveryFailureInput) {
  await assertCanSimulate(input.teamId);
  const company = await getSimulationCompany(input.teamId, input.companyId);
  const documentNumber = input.documentNumber?.trim() || null;
  const simulation = await recordSimulation({
    teamId: input.teamId,
    companyId: company.id,
    type: "outgoing_document",
    outcome: ARMED_OUTCOME,
    details: {
      failure: input.failure,
      documentNumber,
      summary: documentNumber ? `${input.failure} · ${documentNumber}` : `${input.failure} · next send`,
    },
    // The failure is reported as an access point reports it, which always runs the
    // team's rules.
    runRules: true,
    webhookEvents: [],
  });
  return await getSimulation(input.teamId, simulation.id);
}
