import type { McpToolContext } from "@core/lib/mcp/tools";
import { McpToolError } from "@core/lib/mcp/tools";
import { COMPANY_RESOURCE_SCOPE_TYPE } from "@peppol/lib/permissions";

/**
 * The companies one of a tool's permissions reaches for the call's credential, or `null` when it
 * reaches every company of the team. For a tool that sets `resourceScoped`, which narrows what it
 * reads or changes to them.
 */
export const reachableCompanyIds = ({ resourceScopes }: McpToolContext, permissionId: string): string[] | null => {
  const resourceScope = resourceScopes[permissionId];
  if (!resourceScope) {
    throw new Error(`The tool doesn't list the ${permissionId} permission`);
  }

  if (resourceScope.access === "all") {
    return null;
  }

  // Limited to another kind of resource, it reaches no company
  return resourceScope.resourceType === COMPANY_RESOURCE_SCOPE_TYPE ? resourceScope.resourceIds : [];
};

/**
 * Whether the permission reaches the company for the call's credential. A tool that is handed a
 * company, or a document of one, answers for one out of reach exactly as for one that doesn't
 * exist, so a call can't learn that it does.
 */
export const reachesCompany = (context: McpToolContext, permissionId: string, companyId: string): boolean =>
  reachableCompanyIds(context, permissionId)?.includes(companyId) ?? true;

/**
 * Refuses a call that asks for the documents of a company the permission doesn't reach, or sends what
 * the credential prepared for one it has since lost. Neither says whether a company exists: the first
 * is refused for a company that doesn't as well, and the second names one the credential knew.
 */
export const requireCompanyReach = (context: McpToolContext, permissionId: string, companyId: string) => {
  if (!reachesCompany(context, permissionId, companyId)) {
    throw new McpToolError(
      `This connection holds the ${permissionId} permission, but not for company ${companyId}. list_companies lists the companies it reaches.`,
      "outside_resource_scope"
    );
  }
};
