import { Server } from "@recommand/lib/api";
import getOverviewStatsServer, { type GetOverviewStats } from "./get-stats";

export type Overview = GetOverviewStats;

const server = new Server();
server.route("/", getOverviewStatsServer);
export default server;
