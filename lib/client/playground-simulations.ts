import { rc } from "@recommand/lib/client";
import type { PlaygroundSimulations } from "@peppol/api/playground-simulations";
import type { InferRequestType, InferResponseType } from "hono/client";

export const simulationsClient = rc<PlaygroundSimulations>("v1");

type ListSuccess = Extract<
  InferResponseType<(typeof simulationsClient)[":teamId"]["playground"]["simulations"]["$get"]>,
  { success: true }
>;

export type PlaygroundSimulation = ListSuccess["simulations"][number];
export type PlaygroundSimulationType = PlaygroundSimulation["type"];

type SimulationRoutes = (typeof simulationsClient)[":teamId"]["playground"]["simulations"];
type RequestBody<Route extends { $post: (...args: any[]) => any }> = InferRequestType<Route["$post"]>["json"];

export type SampleDocument = NonNullable<RequestBody<SimulationRoutes["incoming-document"]>["sample"]>;
export type SimulatedInvoiceResponseStatus = RequestBody<SimulationRoutes["invoice-response"]>["status"];
export type SimulatedDeliveryOutcome = NonNullable<RequestBody<SimulationRoutes["outgoing-document"]>["outcome"]>;
