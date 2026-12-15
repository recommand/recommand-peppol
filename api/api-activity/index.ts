import "zod-openapi/extend";
import { Server } from "@recommand/lib/api";
import getApiRequestServer, { type GetApiRequest } from "./get-api-request";
import getApiRequestSummaryServer, { type GetApiRequestSummary } from "./get-api-request-summary";
import listApiRequestsServer, { type ListApiRequests } from "./list-api-requests";

export type ApiActivity = ListApiRequests | GetApiRequest | GetApiRequestSummary;

const server = new Server();
server.route("/", listApiRequestsServer);
// Before the request route, whose `/:teamId/api-activity/:requestId` would take "summary" for an ID
server.route("/", getApiRequestSummaryServer);
server.route("/", getApiRequestServer);
export default server;
