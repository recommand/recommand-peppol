import { Server } from "@recommand/lib/api";
import { actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { listSimulations, simulateIncomingDocument } from "@peppol/data/playground/simulations";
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

export type PlaygroundSimulations =
  | typeof _listSimulations
  | typeof _simulateIncomingDocument;

export default server;
