import { Server } from "@recommand/lib/api";
import getOverviewOnboardingServer, { type GetOverviewOnboarding } from "./get-onboarding";
import getOverviewStatsServer, { type GetOverviewStats } from "./get-stats";

export type Overview = GetOverviewStats | GetOverviewOnboarding;

const server = new Server();
server.route("/", getOverviewStatsServer);
server.route("/", getOverviewOnboardingServer);
export default server;
