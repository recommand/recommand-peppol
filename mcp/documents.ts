import { z } from "zod";
import "zod-openapi/extend";
import type { Team } from "@core/data/teams";
import { McpToolError, registerTool } from "@core/lib/mcp/tools";
import { transmittedDocumentFilters } from "@peppol/api/documents/shared";
import { withDocumentDeliveries } from "@peppol/data/deliveries";
import { withFrenchReportingStatus } from "@peppol/data/fr-reporting-submissions";
import { resolveDocumentParsedWithAttachments } from "@peppol/data/offload/storage";
import { reachableCompanyIds, reachesCompany, requireCompanyReach } from "@peppol/mcp/resource-scope";
import { getTransmittedDocument, getTransmittedDocuments, markDocumentsAsRead } from "@peppol/data/transmitted-documents";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import { documentDetails } from "@peppol/mcp/document-details";
import { appDocumentUrl } from "@peppol/utils/app-urls";

/** As the document routes do: a team without document access keeps receiving, but can't read what it has. */
export const requireDocumentAccess = async (team: Team) => {
  const entitlement = await checkPeppolEntitlementForTeamId(team.id, PEPPOL_ENTITLEMENTS.DOCUMENT_ACCESS);
  if (!entitlement.allowed) {
    throw new McpToolError(entitlement.message ?? "This team cannot access its documents", "no_document_access");
  }
};

type SummarizedDocument = {
  companyId: string;
  createdAt: Date | string;
  deliveryStatus?: string | null;
  direction: string;
  id: string;
  parsed: unknown;
  readAt: Date | string | null;
  receiverId: string | null;
  senderId: string;
  type: string;
};

/** What a model needs to tell documents apart: who, what, how much, and where it stands. */
const summarize = (document: SummarizedDocument) => {
  const { amount, currency, documentNumber, receiverName, senderName } = documentDetails(document.type, document.parsed);

  return {
    amount,
    appUrl: appDocumentUrl(document.id),
    companyId: document.companyId,
    createdAt: document.createdAt,
    currency,
    deliveryStatus: document.deliveryStatus ?? null,
    direction: document.direction,
    documentNumber,
    id: document.id,
    readAt: document.readAt,
    receiverId: document.receiverId,
    receiverName,
    senderId: document.senderId,
    senderName,
    type: document.type,
  };
};

/** Attachments' contents are left out: they're base64 and of no use to the model as text. */
const withoutAttachmentContents = (parsed: unknown) => {
  if (!parsed || typeof parsed !== "object" || !("attachments" in parsed) || !Array.isArray(parsed.attachments)) {
    return parsed;
  }

  return {
    ...parsed,
    attachments: parsed.attachments.map(({ embeddedDocument, ...attachment }: Record<string, unknown>) => ({
      ...attachment,
      hasContents: !!embeddedDocument,
    })),
  };
};

/** A long document's lines, a page at a time, so it can be read however many lines it has. */
const withLinePage = (parsed: unknown, { limit, page }: { limit: number; page: number }) => {
  if (!parsed || typeof parsed !== "object" || !("lines" in parsed) || !Array.isArray(parsed.lines)) {
    return { linePagination: null, parsed };
  }

  const total = parsed.lines.length;

  return {
    linePagination: { limit, page, total, totalPages: Math.ceil(total / limit) },
    parsed: { ...parsed, lines: parsed.lines.slice((page - 1) * limit, page * limit) },
  };
};

registerTool({
  annotations: { openWorldHint: false, readOnlyHint: true },
  description:
    "Find documents the team's companies sent or received: invoices, credit notes and other Peppol documents. Filter by direction, type, company, label, date, delivery status or unread ones (the inbox), or search by number, name or Peppol ID. Returns a summary per document, with an `appUrl` that opens it in the app; use get_document for one document's full contents and delivery details.",
  handler: async (context, { companyId, deliveryStatus, direction, from, labelId, limit, page, search, to, type, unreadOnly }) => {
    const { team } = context;
    await requireDocumentAccess(team);
    // The inbox holds received documents only, whether or not sent ones were marked as read
    if (unreadOnly && direction === "outgoing") {
      throw new McpToolError("Only received documents are in the inbox: leave `direction` out, or set it to `incoming`.", "invalid_input");
    }

    if (companyId) {
      requireCompanyReach(context, "exchange.documents.read", companyId);
    }
    // Without a company named, only the documents of the companies the permission reaches
    const companyIds = companyId ? [companyId] : (reachableCompanyIds(context, "exchange.documents.read") ?? undefined);
    if (companyIds?.length === 0) {
      return { documents: [], pagination: { limit, page, total: 0, totalPages: 0 } };
    }

    const { documents, total } = await getTransmittedDocuments(team.id, {
      companyId: companyIds,
      deliveryStatus,
      direction: unreadOnly ? "incoming" : direction,
      excludeAttachments: true,
      from,
      isUnread: unreadOnly || undefined,
      labelId: labelId ? [labelId] : undefined,
      limit,
      page,
      search,
      to,
      type,
    });

    return {
      documents: (await withDocumentDeliveries(documents)).map(summarize),
      pagination: { limit, page, total, totalPages: Math.ceil(total / limit) },
    };
  },
  input: z.object({
    companyId: z.string().optional().openapi({
      description: "Only documents of this company, as list_companies lists it.",
    }),
    deliveryStatus: transmittedDocumentFilters.shape.deliveryStatus.openapi({
      description: "Only outgoing documents whose delivery is `delivered`, `failed` or still `pending`.",
    }),
    direction: transmittedDocumentFilters.shape.direction.openapi({
      description: "Only received (`incoming`) or sent (`outgoing`) documents.",
    }),
    from: transmittedDocumentFilters.shape.from.openapi({
      description: "Only documents sent or received from this moment on.",
    }),
    labelId: z.string().optional().openapi({
      description: "Only documents with this label, as list_labels lists it.",
    }),
    limit: z.number().int().min(1).max(50).default(20).openapi({
      description: "How many documents per page, at most 50.",
    }),
    page: z.number().int().min(1).default(1).openapi({
      description: "The page to return, from 1.",
    }),
    search: transmittedDocumentFilters.shape.search.openapi({
      description: "Words to look for in the document number, the sender's or receiver's name or Peppol ID.",
    }),
    to: transmittedDocumentFilters.shape.to.openapi({
      description: "Only documents sent or received before this moment.",
    }),
    type: transmittedDocumentFilters.shape.type.openapi({
      description: "Only documents of this type.",
    }),
    unreadOnly: z.boolean().optional().openapi({
      description: "Only received documents not marked as read yet: the inbox.",
    }),
  }),
  name: "search_documents",
  permissions: ["exchange.documents.read"],
  resourceScoped: true,
  title: "Search documents",
});

registerTool({
  annotations: { openWorldHint: false, readOnlyHint: true },
  description:
    "Get one document by ID: its contents (lines, totals, parties, payment details), and for a sent document whether it was delivered, and why not if a delivery failed. A long document's lines come a page at a time: `linePagination` says how many there are. `appUrl` opens the document in the app, for the user to look at it there: it opens in the team they have selected in the app, so tell them which team it's in when they use more than one.",
  handler: async (context, { documentId, limit, page }) => {
    const { team } = context;
    await requireDocumentAccess(team);
    const document = await getTransmittedDocument(team.id, documentId);
    // A document of a company out of reach answers as one that doesn't exist
    if (!document || !reachesCompany(context, "exchange.documents.read", document.companyId)) {
      throw new McpToolError(`There's no document ${documentId} in this team.`, "not_found");
    }

    const [withStatus] = await withDocumentDeliveries(await withFrenchReportingStatus([document]));
    const { attachmentsLocation, deliveries, labels, parsed, reporting, s3KeyPrefix, validation } = withStatus!;
    // Attachments moved to storage are left out of the stored contents, as the documents API reads them back
    const withAttachments = await resolveDocumentParsedWithAttachments({ attachmentsLocation, parsed, s3KeyPrefix });
    const linePage = withLinePage(withoutAttachmentContents(withAttachments), { limit, page });

    return {
      ...summarize(withStatus!),
      deliveries,
      labels: (labels ?? []).map(({ id, name }) => ({ id, name })),
      linePagination: linePage.linePagination,
      parsed: linePage.parsed,
      reporting,
      validation,
    };
  },
  input: z.object({
    documentId: z.string().openapi({
      description: "The document's ID, as search_documents returns it.",
    }),
    limit: z.number().int().min(1).max(100).default(50).openapi({
      description: "How many of the document's lines to include, at most 100.",
    }),
    page: z.number().int().min(1).default(1).openapi({
      description: "The page of lines to include, from 1.",
    }),
  }),
  name: "get_document",
  permissions: ["exchange.documents.read"],
  resourceScoped: true,
  title: "Get a document",
});

registerTool({
  // Not idempotent: marking a document as read again moves the time it was read to now
  annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false, readOnlyHint: false },
  description:
    "Mark documents as read, received and sent ones alike, or as unread with `read: false`. A received document marked as read leaves the inbox, and marking it as unread puts it back. Reading a document with the other tools doesn't mark it: do it once the user is done with it.",
  handler: async (context, { documentIds, read }) => {
    const { team } = context;
    await requireDocumentAccess(team);
    try {
      // None of them is marked when one isn't the team's, or is of a company the permission doesn't reach
      await markDocumentsAsRead(team.id, documentIds, read, reachableCompanyIds(context, "exchange.documents.mark_as_read") ?? undefined);
    } catch (error) {
      if (error instanceof Error && error.message === "Document not found") {
        throw new McpToolError(
          "Not every one of these documents is in this team and within this connection's reach, so none was marked. Check their IDs with search_documents.",
          "not_found"
        );
      }

      throw error;
    }

    return { documentIds: [...new Set(documentIds)], read };
  },
  input: z.object({
    documentIds: z.array(z.string()).min(1).max(50).openapi({
      description: "The documents' IDs, as search_documents returns them, at most 50.",
    }),
    read: z.boolean().default(true).openapi({
      description: "`true` to mark them as read, the default, or `false` to mark them as unread.",
    }),
  }),
  name: "mark_documents_read",
  permissions: ["exchange.documents.mark_as_read"],
  resourceScoped: true,
  title: "Mark documents as read",
});
