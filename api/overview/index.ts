import { Server } from "@recommand/lib/api";
import getOverviewHealthServer, { type GetOverviewHealth } from "./get-health";
import getOverviewStatsServer, { type GetOverviewStats } from "./get-stats";

export type Overview = GetOverviewStats | GetOverviewHealth;

const server = new Server();
server.route("/", getOverviewStatsServer);
server.route("/", getOverviewHealthServer);
export default server;
