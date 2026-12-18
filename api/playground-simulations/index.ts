import { Server } from "@recommand/lib/api";
import { actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { SIMULATED_DELIVERY_FAILURES } from "@peppol/data/playground/delivery-failures";
import {
  armDeliveryFailure,
  listSimulations,
  simulateIncomingDocument,
  simulateInvoiceResponse,
  simulateMessageLevelResponse,
} from "@peppol/data/playground/simulations";
import {
  INVOICE_RESPONSE_ACTIONS,
  INVOICE_RESPONSE_REASONS,
  INVOICE_RESPONSE_STATUSES,
  describeKeys,
  keysOf,
} from "@peppol/utils/invoice-responses";
import { SAMPLE_DOCUMENT_KEYS } from "@peppol/data/playground/sample-documents";
import {
  requireIntegrationSupportedTeamAccess,
  requirePermission,
} from "@peppol/utils/auth-middleware";
import { runRulesField, serializeSimulation, simulationFailure, simulationResponse } from "./shared";

const server = new Server();

const teamParam = z.object({ teamId: z.string() });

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
    description: "The playground team's most recent simulations, newest first.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse(
        "Successfully listed the simulations",
        z.object({ simulations: z.array(simulationResponse) })
      ),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  async (c) => {
    try {
      const simulations = await listSimulations(c.var.team.id);
      return c.json(actionSuccess({ simulations: simulations.map(serializeSimulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

const incomingDocumentBody = z
  .object({
    companyId: z.string().openapi({ description: "The playground company that receives the document." }),
    senderId: z
      .string()
      .regex(/^[0-9]{4}:[^\s]+$/, "Use a Peppol address such as 0208:0999000030.")
      .openapi({ description: "The Peppol address of the counterparty that sends the document." }),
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

const answeredDocumentFields = {
  documentId: z.string().optional().openapi({
    description: "The sent document to answer. Leave it out to answer the team's most recent sent document.",
  }),
  companyId: z.string().optional().openapi({
    description: "Without `documentId`: answer the most recent document this company sent.",
  }),
};

const messageLevelResponseBody = z.object({
  ...answeredDocumentFields,
  responseCode: z.enum(["AP", "RE"]).openapi({
    description: "`AP` accepts the document, `RE` rejects it.",
  }),
  ruleViolations: z
    .array(
      z.object({
        ruleCode: z.string().min(1).max(100).openapi({ examples: ["BR-CO-15"] }),
        description: z.string().min(1).max(1000),
        location: z.string().max(1000).optional().openapi({
          description: "Where the rule failed, as an XPath. Leave it out for the whole document.",
        }),
      }),
    )
    .max(50)
    .optional()
    .openapi({ description: "The rules a rejected document broke, at most 50. A rejection without them reports BR-CO-15." }),
  runRules: runRulesField,
});

const _simulateMessageLevelResponse = server.post(
  "/:teamId/playground/simulations/message-level-response",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.documents.send"),
  describeRoute({
    hide: true,
    operationId: "simulateMessageLevelResponse",
    summary: "Simulate a Message Level Response",
    description:
      "The receiving access point answers a sent document with a message level response, accepting it or rejecting it with rule codes. It is received by the company that sent the document and announced with `document.received`. As in production, it does not change the sent document's delivery status.",
    tags: ["Playgrounds"],
    responses: {
      ...describeSuccessResponse("The response was received", z.object({ simulation: simulationResponse })),
      ...describeErrorResponse(400, "Invalid request data, or no sent document to answer"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...notAvailable,
    },
  }),
  zodValidator("param", teamParam),
  zodValidator("json", messageLevelResponseBody),
  async (c) => {
    try {
      const body = c.req.valid("json");
      const simulation = await simulateMessageLevelResponse({ teamId: c.var.team.id, ...body });
      return c.json(actionSuccess({ simulation: serializeSimulation(simulation) }));
    } catch (error) {
      return simulationFailure(c, error);
    }
  }
);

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
  | typeof _listSimulations
  | typeof _simulateIncomingDocument
  | typeof _simulateMessageLevelResponse
  | typeof _simulateInvoiceResponse;

export default server;
