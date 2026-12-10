import { Server } from "@recommand/lib/api";
import getOverviewHealthServer, { type GetOverviewHealth } from "./get-health";
import getOverviewOnboardingServer, { type GetOverviewOnboarding } from "./get-onboarding";
import getOverviewStatsServer, { type GetOverviewStats } from "./get-stats";

export type Overview = GetOverviewStats | GetOverviewHealth | GetOverviewOnboarding;

const server = new Server();
server.route("/", getOverviewStatsServer);
server.route("/", getOverviewHealthServer);
server.route("/", getOverviewOnboardingServer);
export default server;
