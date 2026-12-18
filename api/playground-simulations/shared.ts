import { actionFailure } from "@recommand/lib/utils";
import { UserFacingError } from "@peppol/utils/util";
import { SimulationNotAvailableError, type PlaygroundSimulation } from "@peppol/data/playground/simulations";
import { playgroundSimulationTypes } from "@peppol/db/schema";
import type { Context } from "hono";
import { z } from "zod";
import "zod-openapi/extend";

export const simulationResponse = z
  .object({
    id: z.string(),
    type: z.enum(playgroundSimulationTypes),
    outcome: z.string().openapi({
      description:
        "What happened: `received` for an incoming document; for an outgoing document `delivered`, the failure category, or `armed` for a failure that waits for the next send; the status code of an Invoice Response.",
    }),
    companyId: z.string(),
    companyName: z.string(),
    documentId: z.string().nullable().openapi({ description: "The document the simulation produced or acted on." }),
    documentNumber: z.string().nullable(),
    relatedDocumentId: z.string().nullable().openapi({ description: "The sent document a response answers." }),
    relatedDocumentNumber: z.string().nullable(),
    details: z.record(z.unknown()),
    runRules: z.boolean().openapi({ description: "Whether the team's rules and webhooks ran." }),
    webhookEvents: z.array(z.string()).openapi({ description: "The webhook events the simulation published." }),
    createdAt: z.string(),
  })
  .openapi({ ref: "PlaygroundSimulation" });

export function serializeSimulation(simulation: PlaygroundSimulation) {
  return { ...simulation, createdAt: simulation.createdAt.toISOString() };
}

export const runRulesField = z.boolean().default(true).openapi({
  description: "Whether the team's rules run for the simulation, so its webhooks are called and its notification emails sent.",
});

/**
 * The response for a simulation that failed: 403 with a stable code for a team that
 * cannot run simulations, 400 for a request the simulation cannot carry out.
 */
export function simulationFailure(c: Context, error: unknown) {
  if (error instanceof SimulationNotAvailableError) {
    return c.json({ ...actionFailure(error.message), code: error.code }, 403);
  }
  if (error instanceof UserFacingError) {
    return c.json(actionFailure(error.message), 400);
  }
  console.error("Playground simulation failed:", error);
  return c.json(actionFailure("The simulation failed."), 500);
}
