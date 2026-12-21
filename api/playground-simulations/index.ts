import { Server } from "@recommand/lib/api";
import { actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { SIMULATED_DELIVERY_FAILURES, SIMULATED_DELIVERY_OUTCOMES } from "@peppol/data/playground/delivery-failures";
import {
  armDeliveryFailure,
  DEFAULT_SIMULATIONS_PAGE_SIZE,
  listSimulations,
  simulateIncomingDocument,
  simulateInvoiceResponse,
  simulateOutgoingDocument,
} from "@peppol/data/playground/simulations";
import {
  INVOICE_RESPONSE_ACTIONS,
  INVOICE_RESPONSE_REASONS,
  INVOICE_RESPONSE_STATUSES,
  describeKeys,
  keysOf,
} from "@peppol/utils/invoice-responses";
import { SAMPLE_DOCUMENT_KEYS } from "@peppol/data/playground/sample-documents";
import { getSimulationActivity } from "@peppol/data/playground/simulation-activity";
import {
  requireIntegrationSupportedTeamAccess,
  requirePermission,
} from "@peppol/utils/auth-middleware";
import { runRulesField, serializeSimulation, simulationFailure, simulationResponse } from "./shared";

const server = new Server();

const teamParam = z.object({ teamId: z.string() });

const listSimulationsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_SIMULATIONS_PAGE_SIZE).openapi({
    description: "How many simulations to return.",
  }),
  cursor: z.string().optional().openapi({
    description: "The `nextCursor` of the previous page. Leave it out for the most recent simulations.",
  }),
});

const MAX_XML_LENGTH = 5_000_000;

const notAvailable = describeErrorResponse(
  403,
  "The team is not a playground, or is a playground on the Peppol test network. The response carries `code: \"simulation_not_available\"`.",
);

const _listSimulations = server.get(
  "/:teamId/playground/simulations",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.read"),
  describeRoute({
    hide: true,
    operationId: "listPlaygroundSimulations",
    summary: "List Playground Simulations",
    description: "The playground team's simulations, newest first, a page at a time.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse(
        "Successfully listed the simulations",
        z.object({
          simulations: z.array(simulationResponse),
          nextCursor: z.string().nullable().openapi({
            description: "The cursor for the next page, or null when there are no older simulations.",
          }),
        })
      ),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("query", listSimulationsQuery),
  async (c) => {
    try {
      const { limit, cursor } = c.req.valid("query");
      const page = await listSimulations(c.var.team.id, { limit, cursor });
      return c.json(
        actionSuccess({ simulations: page.simulations.map(serializeSimulation), nextCursor: page.nextCursor }),
      );
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

const simulationParam = z.object({ teamId: z.string(), simulationId: z.string() });

const simulationRuleDelivery = z.object({
  id: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  actionType: z.enum(["webhook", "email"]),
  target: z.string().nullable().openapi({ description: "A webhook's host and path, or an email's recipients." }),
  status: z.enum(["pending", "in_flight", "succeeded", "failed", "giving_up"]),
  attempts: z.number(),
  lastResponseStatus: z.number().nullable(),
  lastError: z.string().nullable(),
  processedAt: z.string().nullable(),
});

const simulationEvent = z.object({
  eventId: z.string(),
  type: z.string().openapi({ description: "The event as rules know it, such as `peppol.document.received.v1`." }),
  webhookEventType: z.string().nullable().openapi({
    description: "The webhook event name, such as `document.received`, or null for an event webhooks do not carry.",
  }),
  createdAt: z.string(),
  body: z.record(z.unknown()).openapi({
    description: "The JSON body a webhook of the event receives, whether or not a rule sent one.",
  }),
  deliveries: z.array(simulationRuleDelivery).openapi({ description: "What the team's rules did with the event." }),
});

const _getSimulationActivity = server.get(
  "/:teamId/playground/simulations/:simulationId/activity",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.read"),
  requirePermission("core.rules.read"),
  describeRoute({
    hide: true,
    operationId: "getPlaygroundSimulationActivity",
    summary: "Get a Playground Simulation's Activity",
    description:
      "What the simulation set off: each event it published, with the body a webhook of it receives, and what the team's rules did with it (the webhooks and emails it was sent as, and how each went).",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse(
        "The simulation's activity",
        z.object({ runRules: z.boolean(), events: z.array(simulationEvent) }),
      ),
      ...describeErrorResponse(400, "The simulation is not one of the team's"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", simulationParam),
  async (c) => {
    try {
      const activity = await getSimulationActivity(c.var.team.id, c.req.valid("param").simulationId);
      return c.json(
        actionSuccess({
          runRules: activity.runRules,
          events: activity.events.map((event) => ({
            ...event,
            deliveries: event.deliveries.map((delivery) => ({
              ...delivery,
              processedAt: delivery.processedAt?.toISOString() ?? null,
            })),
          })),
        }),
      );
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

const peppolAddress = z.string().regex(/^[0-9]{4}:[^\s]+$/, "Use a Peppol address such as 0208:0999000030.");

const incomingDocumentBody = z
  .object({
    companyId: z.string().openapi({ description: "The playground company that receives the document." }),
    senderId: peppolAddress.openapi({ description: "The Peppol address of the counterparty that sends the document." }),
    sample: z.enum(SAMPLE_DOCUMENT_KEYS).optional().openapi({
      description: "A sample document to send: an invoice or a credit note. Leave it out to send your own `xml`.",
    }),
    xml: z
      .string()
      .min(1)
      .max(MAX_XML_LENGTH)
      .optional()
      .openapi({ description: "Your own UBL or CII document, instead of a sample. At most 5 MB." }),
    runRules: runRulesField,
  })
  .refine((body) => Boolean(body.sample) !== Boolean(body.xml), {
    message: "Give either a sample or your own xml.",
    path: ["sample"],
  });

const _simulateIncomingDocument = server.post(
  "/:teamId/playground/simulations/incoming-document",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.send"),
  describeRoute({
    hide: true,
    operationId: "simulateIncomingDocument",
    summary: "Simulate an Incoming Document",
    description:
      "A counterparty sends a document to one of the playground team's companies. It is received as a document from the network would be: stored, validated, and announced with `document.received` unless `runRules` is false. Nothing reaches the Peppol network.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse(
        "The document was received",
        z.object({ simulation: simulationResponse })
      ),
      ...describeErrorResponse(400, "Invalid request data"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("json", incomingDocumentBody),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const simulation = await simulateIncomingDocument({
        teamId: c.var.team.id,
        companyId: body.companyId,
        senderId: body.senderId,
        document: body.sample ? { sample: body.sample } : { xml: body.xml! },
        runRules: body.runRules,
      });
      return c.json(actionSuccess({ simulation: serializeSimulation(simulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);


const outgoingDocumentBody = z.object({
  companyId: z.string().openapi({ description: "The playground company that sends the document." }),
  recipientId: peppolAddress.openapi({
    description: "The Peppol address of the counterparty that receives the document. It stands for a party outside the playground.",
  }),
  sample: z.enum(SAMPLE_DOCUMENT_KEYS).default("invoice").openapi({
    description: "The sample document to send: an invoice or a credit note.",
  }),
  outcome: z.enum(SIMULATED_DELIVERY_OUTCOMES).default("delivered").openapi({
    description:
      "How the delivery ends: `delivered`, `transport` (the receiving access point cannot be reached), `recipient_rejected` (it refuses the message) or `unknown_outcome` (the delivery stays pending).",
  }),
  runRules: runRulesField,
});

const _simulateOutgoingDocument = server.post(
  "/:teamId/playground/simulations/outgoing-document",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.send"),
  describeRoute({
    hide: true,
    operationId: "simulateOutgoingDocument",
    summary: "Simulate an Outgoing Document",
    description:
      "One of the playground team's companies sends a sample document to the counterparty, and its delivery ends as chosen. The document is stored as a sent document is. With `runRules`, its Peppol delivery starts pending and is then settled as an access point reports it, firing `document.delivery_status_changed`; without, it is stored with its outcome and nothing is announced. With `unknown_outcome` the delivery stays pending. Nothing reaches the Peppol network.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse("The document was sent", z.object({ simulation: simulationResponse })),
      ...describeErrorResponse(400, "Invalid request data"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("json", outgoingDocumentBody),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const simulation = await simulateOutgoingDocument({ teamId: c.var.team.id, ...body });
      return c.json(actionSuccess({ simulation: serializeSimulation(simulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

const answeredDocumentFields = {
  documentId: z.string().optional().openapi({
    description: "The sent document to answer. Leave it out to answer the team's most recent sent document.",
  }),
  companyId: z.string().optional().openapi({
    description: "Without `documentId`: answer the most recent document this company sent.",
  }),
};

const invoiceResponseBody = z.object({
  ...answeredDocumentFields,
  status: z.enum(keysOf(INVOICE_RESPONSE_STATUSES)).openapi({
    description: `The status the buyer gives the invoice: ${describeKeys(INVOICE_RESPONSE_STATUSES)}.`,
  }),
  clarifications: z
    .array(
      z.discriminatedUnion("type", [
        z.object({
          type: z.literal("reason"),
          code: z.enum(keysOf(INVOICE_RESPONSE_REASONS)),
          description: z.string().nullish(),
        }),
        z.object({
          type: z.literal("action"),
          code: z.enum(keysOf(INVOICE_RESPONSE_ACTIONS)),
          description: z.string().nullish(),
        }),
      ]),
    )
    .optional()
    .openapi({
      description:
        "Why the invoice has the status and what the buyer asks. `under_query`, `conditionally_accepted` and `rejected` need one: without it, a typical one is used.",
    }),
  runRules: runRulesField,
});

const _simulateInvoiceResponse = server.post(
  "/:teamId/playground/simulations/invoice-response",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.send"),
  describeRoute({
    hide: true,
    operationId: "simulateInvoiceResponse",
    summary: "Simulate an Invoice Response",
    description:
      "The buyer answers a sent invoice or credit note with an Invoice Response in the chosen status. It is received by the company that sent the invoice and announced with `document.received`. Responses only arrive when simulated: the playground never answers an invoice by itself.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse("The response was received", z.object({ simulation: simulationResponse })),
      ...describeErrorResponse(400, "Invalid request data, or no sent invoice to answer"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("json", invoiceResponseBody),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const simulation = await simulateInvoiceResponse({ teamId: c.var.team.id, ...body });
      return c.json(actionSuccess({ simulation: serializeSimulation(simulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

const deliveryFailureBody = z.object({
  companyId: z.string().openapi({ description: "The playground company whose send fails." }),
  failure: z.enum(SIMULATED_DELIVERY_FAILURES).openapi({
    description:
      "How the send fails: `transport` (the receiving access point cannot be reached), `recipient_rejected` (it refuses the message) or `unknown_outcome` (the delivery stays pending).",
  }),
  documentNumber: z.string().trim().min(1).max(200).optional().openapi({
    description: "Fail only the send of the document with this number. Leave it out to fail the company's next send.",
    examples: ["INV-2026-0042"],
  }),
});

const _armDeliveryFailure = server.post(
  "/:teamId/playground/simulations/delivery-failure",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.send"),
  describeRoute({
    hide: true,
    operationId: "simulateDeliveryFailure",
    summary: "Simulate a Delivery Failure",
    description:
      "Makes a coming Peppol send from the company fail: its next send, or the send of the named document. The send itself succeeds with a pending delivery, which then fails as the access point reports it: the delivery is recorded as `failed` with the failure category, and `document.delivery_status_changed` fires. With `unknown_outcome` the delivery stays pending. Only that send fails.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse("The failure waits for its send", z.object({ simulation: simulationResponse })),
      ...describeErrorResponse(400, "Invalid request data"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("json", deliveryFailureBody),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const simulation = await armDeliveryFailure({ teamId: c.var.team.id, ...body });
      return c.json(actionSuccess({ simulation: serializeSimulation(simulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

export type PlaygroundSimulations =
  | typeof _armDeliveryFailure
  | typeof _getSimulationActivity
  | typeof _listSimulations
  | typeof _simulateIncomingDocument
  | typeof _simulateOutgoingDocument
  | typeof _simulateInvoiceResponse;

export default server;
