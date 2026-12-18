import { afterAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { Hono } from "hono";
import type { TeamExtension } from "@peppol/data/teams";

// Only a playground team that simulates the network can run simulations. Every
// simulation refuses any other team before it reads or writes anything, and the API
// answers that refusal with 403 and a stable code.

mock.module("@recommand/db", () => ({ db: {} }));
const teams = await import("@peppol/data/teams");
const companies = await import("@peppol/data/companies");
const receiving = await import("@peppol/utils/pipelines/receiving");
const simulations = await import("@peppol/data/playground/simulations");
const { simulationFailure } = await import("../api/playground-simulations/shared");

let extension: TeamExtension | null = null;
const extensionSpy = spyOn(teams, "getTeamExtension").mockImplementation(async () => extension);
// What a simulation reaches once it is allowed: none of it may run for a refused team.
const companySpy = spyOn(companies, "getCompany").mockRejectedValue(new Error("read a company"));
const pipelineSpy = spyOn(receiving, "receivingPipeline").mockRejectedValue(new Error("received a document"));

afterAll(() => {
  for (const spy of [extensionSpy, companySpy, pipelineSpy]) spy.mockRestore();
});
beforeEach(() => {
  companySpy.mockClear();
  pipelineSpy.mockClear();
});

const runs: [string, () => Promise<unknown>][] = [
  ["listing simulations", () => simulations.listSimulations("team_under_test")],
  [
    "an incoming document",
    () =>
      simulations.simulateIncomingDocument({
        teamId: "team_under_test",
        companyId: "c_1",
        senderId: "0208:0750000040",
        document: { sample: "invoice" },
        runRules: true,
      }),
  ],
  [
    "an outgoing document",
    () =>
      simulations.simulateOutgoingDocument({
        teamId: "team_under_test",
        companyId: "c_1",
        recipientId: "0208:0750000040",
        sample: "invoice",
        outcome: "delivered",
        runRules: true,
      }),
  ],
  [
    "an Invoice Response",
    () => simulations.simulateInvoiceResponse({ teamId: "team_under_test", status: "paid", runRules: true }),
  ],
  [
    "a failure of the next send",
    () => simulations.armDeliveryFailure({ teamId: "team_under_test", companyId: "c_1", failure: "transport" }),
  ],
];

const refusedTeams: [string, TeamExtension | null][] = [
  ["a production team", { isPlayground: false, useTestNetwork: false }],
  ["a team without a Peppol extension", null],
  ["a playground on the Peppol test network", { isPlayground: true, useTestNetwork: true }],
];

describe("playground simulations", () => {
  for (const [team, teamExtension] of refusedTeams) {
    for (const [name, run] of runs) {
      it(`refuse ${name} for ${team}`, async () => {
        extension = teamExtension;
        const error = await run().then(() => null, (error: unknown) => error);
        expect(error).toBeInstanceOf(simulations.SimulationNotAvailableError);
        expect(companySpy).not.toHaveBeenCalled();
        expect(pipelineSpy).not.toHaveBeenCalled();
      });
    }
  }

  it("are answered with 403 and a stable code when refused", async () => {
    const app = new Hono().get("/", (c) =>
      simulationFailure(c, new simulations.SimulationNotAvailableError("Not here.")),
    );
    const response = await app.request("/");
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ success: false, code: "simulation_not_available" });
  });
});
