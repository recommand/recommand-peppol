import { Server } from "@recommand/lib/api";
import getOverviewOnboardingServer, { type GetOverviewOnboarding } from "./get-onboarding";
import getOverviewStatsServer, { type GetOverviewStats } from "./get-stats";
import getOverviewAttentionServer, { type GetOverviewAttention } from "./get-attention";

export type Overview = GetOverviewStats | GetOverviewOnboarding | GetOverviewAttention;

const server = new Server();
server.route("/", getOverviewStatsServer);
server.route("/", getOverviewOnboardingServer);
server.route("/", getOverviewAttentionServer);
export default server;
