import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import {
  countTransmittedDocuments,
  DOCUMENT_COUNT_CAP,
  getTransmittedDocuments,
  getTransmittedDocumentsFeed,
  InvalidDocumentCursorError,
  TRANSMITTED_DOCUMENT_OUTCOMES,
  TRANSMITTED_DOCUMENT_SORTS,
  type TransmittedDocumentOutcome,
  type TransmittedDocumentSort,
} from "@peppol/data/transmitted-documents";
import {
  booleanQuerySchema,
  describeErrorResponse,
  describeSuccessResponse,
  paginationQuery,
  paginationResponse,
  outsideResourceScope,
} from "@core/lib/api-docs";
import { type CompanyAccessContext, requireDocumentAccess, requireIntegrationSupportedTeamAccess, requirePermission, narrowToReachableCompanies } from "@peppol/utils/auth-middleware";
import {
  transmittedDocumentFilters,
  transmittedDocumentResponse,
} from "./shared";
import { withFrenchReportingStatus } from "@peppol/data/fr-reporting-submissions";
import { withDocumentDeliveries } from "@peppol/data/deliveries";

const server = new Server();

/** A document as the list returns it, without the XML it was built from. */
const transmittedDocumentSummaryResponse = transmittedDocumentResponse
  .omit({ xml: true })
  .openapi({ ref: "TransmittedDocumentSummary" });

const getTransmittedDocumentsRouteDescription = describeRoute({
  operationId: "getDocuments",
  description: "Get a list of transmitted documents with pagination",
  summary: "List Documents",
  tags: ["Documents"],
  responses: {
    ...describeSuccessResponse("Successfully retrieved transmitted documents", z.object({
      documents: z.array(transmittedDocumentSummaryResponse).openapi({ description: "The documents on this page." }),
      pagination: paginationResponse,
    })),
    ...describeErrorResponse(500, "Failed to fetch transmitted documents"),
  },
});

const transmittedDocumentSortSchema = z.enum(TRANSMITTED_DOCUMENT_SORTS).openapi({
  description: "The order documents are sorted in; a leading `-` sorts descending.",
  ref: "TransmittedDocumentSort",
});

const transmittedDocumentOutcomeSchema = z.enum(TRANSMITTED_DOCUMENT_OUTCOMES).openapi({
  description: "Filter outgoing documents by their summarised delivery outcome.",
  ref: "TransmittedDocumentOutcome",
});

const transmittedDocumentValidationFilterSchema = z.enum(["invalid", "not_supported", "error"]).openapi({
  description: "Filter documents by their validation outcome.",
  ref: "TransmittedDocumentValidationFilter",
});

const sharedDocumentListQueryFields = transmittedDocumentFilters.extend({
  companyId: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .openapi({
      description: "Filter documents by company ID",
    }),
  labelId: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .openapi({
      description: "Filter documents by label ID",
    }),
  isUnread: booleanQuerySchema.optional().openapi({
    description: "Filter documents by read status: true for unread documents (readAt is null), false for read documents.",
  }),
  envelopeId: z.string().optional().openapi({
    description: "Filter documents by envelope ID (Standard Business Document Header Instance Identifier)",
  }),
  deliveryFailed: booleanQuerySchema.optional().openapi({
    description: "When true, only documents with at least one failed delivery, whatever their other deliveries did. Use it to find the sends that need attention.",
  }),
  excludeAttachments: z
    .preprocess(
      (value) => {
        if (value === undefined) return undefined;
        if (value === "true" || value === "") return true;
        if (value === "false") return false;
        return value;
      },
      z.boolean()
    )
    .optional()
    .default(false)
    .openapi({
    description: "When true, excludes attachments from the parsed object to reduce payload size. Can be passed as a flag without a value (e.g. ?excludeAttachments).",
    examples: [false],
  }),
});

const getTransmittedDocumentsQuerySchema = paginationQuery({ defaultLimit: 10, maxLimit: 200 }).merge(sharedDocumentListQueryFields);

/**
 * The web app's own list, which also sorts and filters on the status its
 * documents view shows. Not part of the documented API.
 */
const getConsoleDocumentsQuerySchema = getTransmittedDocumentsQuerySchema.extend({
  sort: transmittedDocumentSortSchema.optional(),
  outcome: transmittedDocumentOutcomeSchema.optional(),
  validation: transmittedDocumentValidationFilterSchema.optional(),
  // For the top bar search: "ranked" puts the documents whose ID, number or
  // Peppol ID is exactly the search first; "exact" returns only those.
  searchMode: z.enum(["ranked", "exact"]).optional(),
});

const getDocumentsFeedQuerySchema = sharedDocumentListQueryFields.extend({
  limit: z.coerce.number().int().min(1).max(200).default(50).openapi({
    description: "The maximum number of documents to return in this batch.",
    examples: [50],
  }),
  cursor: z.string().optional().openapi({
    description: "Opaque cursor returned by the previous batch to fetch the next set of documents.",
  }),
  sort: transmittedDocumentSortSchema.optional(),
  outcome: transmittedDocumentOutcomeSchema.optional(),
  validation: transmittedDocumentValidationFilterSchema.optional(),
  includeTotal: booleanQuerySchema.optional().default(true).openapi({
    description: `Whether the first batch counts the matching documents, up to ${DOCUMENT_COUNT_CAP}. Leave it out of a request that shows no total, because counting a large team's documents takes time.`,
  }),
});

const getDocumentsCountQuerySchema = sharedDocumentListQueryFields
  .omit({ excludeAttachments: true })
  .extend({
    outcome: transmittedDocumentOutcomeSchema.optional(),
    validation: transmittedDocumentValidationFilterSchema.optional(),
  });

const documentCountResponse = z.object({
  count: z.number().int().openapi({
    description: `The number of matching documents, or ${DOCUMENT_COUNT_CAP} when more match.`,
  }),
  isCapped: z.boolean().openapi({ description: `Whether more than ${DOCUMENT_COUNT_CAP} documents match.` }),
});

const getDocumentsCountRouteDescription = describeRoute({
  hide: true,
  operationId: "countDocuments",
  summary: "Count Documents",
  description: `Count the documents that match the list filters, up to ${DOCUMENT_COUNT_CAP}: past that it only says that more match.`,
  tags: ["Documents"],
  responses: {
    ...describeSuccessResponse("Successfully counted transmitted documents", documentCountResponse),
    ...describeErrorResponse(500, "Failed to count transmitted documents"),
  },
});

const getDocumentsFeedRouteDescription = describeRoute({
  hide: true,
  operationId: "listDocumentsFeed",
  summary: "List Documents Feed",
  description: "Get a cursor-paginated feed of transmitted documents for infinite scrolling.",
  tags: ["Documents"],
  responses: {
    ...describeSuccessResponse(
      "Successfully retrieved transmitted documents feed",
      z.object({
        documents: z.array(transmittedDocumentSummaryResponse).openapi({ description: "The documents in this batch." }),
        nextCursor: z.string().nullable().openapi({ description: "Cursor for the next batch, or null when no more documents remain." }),
        hasMore: z.boolean().openapi({ description: "Whether more documents exist after this batch." }),
        total: z.number().int().nullable().openapi({
          description: `Total matching documents up to ${DOCUMENT_COUNT_CAP}, returned on the initial request without a cursor unless includeTotal is false.`,
        }),
        isTotalCapped: z.boolean().openapi({ description: `Whether more than ${DOCUMENT_COUNT_CAP} documents match, so that total is a lower bound.` }),
      })
    ),
    ...describeErrorResponse(400, "Invalid cursor"),
    ...describeErrorResponse(500, "Failed to fetch transmitted documents"),
  },
});

type ListContext<Schema extends z.ZodTypeAny> = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, {in: { query: z.input<Schema> }, out: { query: z.infer<Schema> } }>;

const _transmittedDocumentsMinimal = server.get(
    "/documents",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    getTransmittedDocumentsRouteDescription,
    zodValidator("query", getTransmittedDocumentsQuerySchema),
    (c: ListContext<typeof getTransmittedDocumentsQuerySchema>) =>
      _getTransmittedDocumentsImplementation(c, c.req.valid("query")),
);

const _transmittedDocumentsFeed = server.get(
    "/:teamId/documents/feed",
    requireIntegrationSupportedTeamAccess(),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    getDocumentsFeedRouteDescription,
    zodValidator("query", getDocumentsFeedQuerySchema),
    (c: ListContext<typeof getDocumentsFeedQuerySchema>) =>
      _getTransmittedDocumentsFeedImplementation(c, c.req.valid("query")),
);

const _transmittedDocumentsCount = server.get(
    "/:teamId/documents/count",
    requireIntegrationSupportedTeamAccess(),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    getDocumentsCountRouteDescription,
    zodValidator("query", getDocumentsCountQuerySchema),
    async (c: ListContext<typeof getDocumentsCountQuerySchema>) => {
      try {
        const { companyId, labelId, ...filters } = c.req.valid("query");
        const companies = narrowToReachableCompanies(c, toList(companyId));
        if (!companies.allowed) {
          return c.json(outsideResourceScope("exchange.documents.read"), 403);
        }

        const { count, isCapped } = await countTransmittedDocuments(c.var.team.id, {
          ...filters,
          companyId: companies.companyIds,
          labelId: toList(labelId),
        });
        return c.json(actionSuccess({ count, isCapped }));
      } catch {
        return c.json(actionFailure("Failed to count transmitted documents"), 500);
      }
    },
);

const _transmittedDocuments = server.get(
    "/:teamId/documents",
    requireIntegrationSupportedTeamAccess(),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    describeRoute({hide: true}),
    zodValidator("query", getConsoleDocumentsQuerySchema),
    (c: ListContext<typeof getConsoleDocumentsQuerySchema>) =>
      _getTransmittedDocumentsImplementation(c, c.req.valid("query")),
);

function toList(value: string | string[] | undefined): string[] | undefined {
  return Array.isArray(value) ? value : value ? [value] : undefined;
}

async function _getTransmittedDocumentsFeedImplementation(
  c: Context,
  query: z.infer<typeof getDocumentsFeedQuerySchema>
) {
  try {
    const {
      limit,
      cursor,
      companyId,
      labelId,
      direction,
      search,
      type,
      from,
      to,
      isUnread,
      envelopeId,
      deliveryStatus,
      deliveryFailed,
      excludeAttachments,
      sort,
      outcome,
      validation,
      includeTotal,
    } = query;
    const companies = narrowToReachableCompanies(c, toList(companyId));
    if (!companies.allowed) {
      return c.json(outsideResourceScope("exchange.documents.read"), 403);
    }

    const { documents, nextCursor, hasMore, total, isTotalCapped } = await getTransmittedDocumentsFeed(
      (c as ListContext<typeof getDocumentsFeedQuerySchema>).var.team.id,
      {
        limit,
        cursor,
        companyId: companies.companyIds,
        labelId: Array.isArray(labelId)
          ? labelId
          : labelId
            ? [labelId]
            : undefined,
        direction,
        search,
        type,
        from,
        to,
        isUnread,
        envelopeId,
        deliveryStatus,
        deliveryFailed,
        outcome,
        validation,
        excludeAttachments,
        sort,
        includeTotal,
      }
    );

    return c.json(
      actionSuccess({
        documents: await withDocumentDeliveries(await withFrenchReportingStatus(documents)),
        nextCursor,
        hasMore,
        total,
        isTotalCapped,
      })
    );
  } catch (error) {
    if (error instanceof InvalidDocumentCursorError) {
      return c.json(actionFailure(error.message), 400);
    }
    return c.json(
      actionFailure("Failed to fetch transmitted documents"),
      500
    );
  }
}

async function _getTransmittedDocumentsImplementation(
  c: Context,
  query: z.infer<typeof getTransmittedDocumentsQuerySchema> & {
    sort?: TransmittedDocumentSort;
    outcome?: TransmittedDocumentOutcome;
    validation?: "invalid" | "not_supported" | "error";
    searchMode?: "ranked" | "exact";
  }
) {
  try {
    const { page, limit, companyId, labelId, direction, search, type, from, to, isUnread, envelopeId, deliveryStatus, deliveryFailed, excludeAttachments, sort, outcome, validation, searchMode } = query;
    const companies = narrowToReachableCompanies(c, toList(companyId));
    if (!companies.allowed) {
      return c.json(outsideResourceScope("exchange.documents.read"), 403);
    }

    const { documents, total } = await getTransmittedDocuments(
      (c as ListContext<typeof getTransmittedDocumentsQuerySchema>).var.team.id,
      {
        page,
        limit,
        companyId: companies.companyIds,
        labelId: Array.isArray(labelId)
          ? labelId
          : labelId
            ? [labelId]
            : undefined,
        direction,
        search,
        type,
        from,
        to,
        isUnread,
        envelopeId,
        deliveryStatus,
        deliveryFailed,
        outcome,
        validation,
        excludeAttachments,
        sort,
        searchMatch: searchMode === "exact" ? "exact" : "contains",
        rankExactMatches: searchMode !== undefined,
      }
    );

    return c.json(
      actionSuccess({
        documents: await withDocumentDeliveries(await withFrenchReportingStatus(documents)),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      })
    );
  } catch (error) {
    return c.json(
      actionFailure("Failed to fetch transmitted documents"),
      500
    );
  }
}

export type ListTransmittedDocuments =
  | typeof _transmittedDocuments
  | typeof _transmittedDocumentsFeed
  | typeof _transmittedDocumentsCount
  | typeof _transmittedDocumentsMinimal;

export default server;
