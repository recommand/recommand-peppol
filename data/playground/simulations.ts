import { getEventTypeDefinition } from "@core/data/rules/events";
import { findCompanyByPeppolId, getCompany } from "@peppol/data/companies";
import { getCompanyIdentifiers } from "@peppol/data/company-identifiers";
import { getTeamExtension } from "@peppol/data/teams";
import {
  companies,
  playgroundSimulations,
  transmittedDocuments,
  type PlaygroundSimulationType,
} from "@peppol/db/schema";
import { receivingPipeline } from "@peppol/utils/pipelines/receiving";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { detectPeppolCodec, resolvePeppolProcessId } from "@peppol/utils/type-repository/peppol";
import { selfDeclaredDocTypeId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import { UserFacingError } from "@peppol/utils/util";
import { db } from "@recommand/db";
import { alias } from "drizzle-orm/pg-core";
import { and, desc, eq } from "drizzle-orm";
import { buildSampleDocument, type SampleDocumentKey } from "./sample-documents";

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

/** A team's most recent simulations, newest first. */
export async function listSimulations(teamId: string, limit = 20) {
  await assertCanSimulate(teamId);
  return await selectSimulations()
    .where(eq(playgroundSimulations.teamId, teamId))
    .orderBy(desc(playgroundSimulations.createdAt))
    .limit(limit);
}

export type PlaygroundSimulation = Awaited<ReturnType<typeof listSimulations>>[number];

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
        buyer: company,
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

  const received = await receivingPipeline({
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
  });

  const simulation = await recordSimulation({
    teamId: input.teamId,
    companyId: company.id,
    type: "incoming_document",
    outcome: "received",
    documentId: received.transmittedDocumentId,
    details: { senderId: input.senderId, receiverId, sample },
    runRules: input.runRules,
    webhookEvents: webhookEventNames(received.publishedEventTypes),
  });
  return await getSimulation(input.teamId, simulation.id);
}
