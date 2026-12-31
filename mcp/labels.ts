import { z } from "zod";
import "zod-openapi/extend";
import { McpToolError, registerTool } from "@core/lib/mcp/tools";
import { assignLabelToDocuments, unassignLabelFromDocuments } from "@peppol/data/document-labels";
import { getLabels } from "@peppol/data/labels";
import { reachableCompanyIds } from "@peppol/mcp/resource-scope";
import { UserFacingError } from "@peppol/utils/util";

/** The data functions refuse a document or label that isn't the team's before they change anything. */
const notTheTeams = (error: unknown) => {
  if (!(error instanceof UserFacingError)) {
    return error;
  }

  return error.message === "Label not found"
    ? new McpToolError("There's no such label in this team. list_labels lists them.", "not_found")
    : new McpToolError(
        "Not every one of these documents is in this team and within this connection's reach, so none was changed. Check their IDs with search_documents.",
        "not_found"
      );
};

const labelDocumentsInput = z.object({
  documentIds: z.array(z.string()).min(1).max(50).openapi({
    description: "The documents' IDs, as search_documents returns them, at most 50.",
  }),
  labelId: z.string().openapi({
    description: "The label's ID, as list_labels lists it.",
  }),
});

registerTool({
  annotations: { openWorldHint: false, readOnlyHint: true },
  description: "List the labels the team sorts its documents with, with their IDs: what add_label, remove_label and search_documents' `labelId` take.",
  handler: async ({ team }) => {
    const labels = await getLabels(team.id);

    return {
      labels: labels
        .map(({ colorHex, externalId, id, name }) => ({ colorHex, externalId, id, name }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    };
  },
  input: z.object({}),
  name: "list_labels",
  permissions: ["exchange.labels.read"],
  title: "List labels",
});

registerTool({
  annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false, readOnlyHint: false },
  description:
    "Add one of the team's labels to documents. A document that already has it keeps it. The team's rules and integrations can act on a label being added.",
  handler: async (context, { documentIds, labelId }) => {
    try {
      await assignLabelToDocuments(context.team.id, documentIds, labelId, reachableCompanyIds(context, "exchange.documents.write") ?? undefined);
    } catch (error) {
      throw notTheTeams(error);
    }

    return { documentIds: [...new Set(documentIds)], labelId };
  },
  input: labelDocumentsInput,
  name: "add_label",
  permissions: ["exchange.documents.write"],
  resourceScoped: true,
  title: "Add a label to documents",
});

registerTool({
  annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false, readOnlyHint: false },
  description:
    "Remove a label from documents. The label itself stays, for other documents; a document without it is left as it is. The team's rules and integrations can act on a label being removed.",
  handler: async (context, { documentIds, labelId }) => {
    try {
      await unassignLabelFromDocuments(context.team.id, documentIds, labelId, reachableCompanyIds(context, "exchange.documents.write") ?? undefined);
    } catch (error) {
      throw notTheTeams(error);
    }

    return { documentIds: [...new Set(documentIds)], labelId };
  },
  input: labelDocumentsInput,
  name: "remove_label",
  permissions: ["exchange.documents.write"],
  resourceScoped: true,
  title: "Remove a label from documents",
});
