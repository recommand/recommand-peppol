import "zod-openapi/extend";
import { Server } from "@recommand/lib/api";
import getApiRequestServer, { type GetApiRequest } from "./get-api-request";
import listApiRequestsServer, { type ListApiRequests } from "./list-api-requests";

export type ApiActivity = ListApiRequests | GetApiRequest;

const server = new Server();
server.route("/", listApiRequestsServer);
server.route("/", getApiRequestServer);
export default server;
