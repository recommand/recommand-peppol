import { registerResourceScopeType } from "@core/lib/permissions";
import { getCompanies } from "@peppol/data/companies";
import { COMPANY_RESOURCE_SCOPE_TYPE } from "./permissions";

// Lets an API key or an app be limited to some of the team's companies
registerResourceScopeType({
  description: "Choose which companies' documents and settings can be accessed. Labels, customers and suppliers are shared by the whole team, so this choice doesn't limit them.",
  id: COMPANY_RESOURCE_SCOPE_TYPE,
  listResources: async (teamId) => (await getCompanies(teamId)).map(({ id, name }) => ({ id, name })),
  name: "Companies",
  notLimitedLabel: "Not restricted by the company selection",
  readPermissionId: "exchange.companies.read",
});
