import { API_REQUEST_RETENTION_DAYS, API_REQUEST_SORTS } from "@core/data/api-requests";
import { paginationQuery } from "@core/lib/api-docs";
import { z } from "zod";
import "zod-openapi/extend";

const stringOrList = z.union([z.string(), z.array(z.string())]);
// A string in, so clients pass ISO 8601 rather than a `Date` that a query string would spell its own way
const isoDate = z.string().pipe(z.coerce.date());
const statusValue = z.string().regex(/^([1-5]xx|[1-5][0-9]{2})$/i, "Use a status such as 404, or a class such as 4xx");

export const apiRequestResponse = z
  .object({
    id: z.string().openapi({
      description: "The request ID, as returned in the request's `Recommand-Request-Id` response header.",
      examples: ["req_01JFB3Q4ZK8M2N6P7R9S0T1V2W"],
    }),
    occurredAt: z.string().datetime().openapi({ description: "When the request was received." }),
    method: z.string().openapi({ description: "The HTTP method.", examples: ["POST"] }),
    route: z.string().openapi({
      description: "The endpoint that answered, with its path parameters as placeholders.",
      examples: ["/api/v1/{companyId}/send"],
    }),
    path: z.string().openapi({ description: "The path that was requested, without the query string.", examples: ["/api/v1/c_01JFB3/send"] }),
    status: z.number().int().openapi({ description: "The HTTP status of the response.", examples: [200] }),
    durationMs: z.number().int().openapi({ description: "How long the request took to answer, in milliseconds.", examples: [182] }),
    apiKeyId: z.string().openapi({ description: "The API key the request was made with." }),
    apiKeyName: z.string().nullable().openapi({ description: "The API key's name. Null once the key has been deleted." }),
    documentId: z.string().nullable().openapi({
      description: "The document the request sent or concerned, when there is one.",
    }),
    errorMessage: z.string().nullable().openapi({
      description: "The error messages of a failed request, joined. Null for a request that succeeded.",
      examples: ["Not found"],
    }),
  })
  .openapi({ ref: "ApiRequest" });

export const listApiRequestsQuerySchema = paginationQuery({ defaultLimit: 50, maxLimit: 200 }).extend({
  apiKeyId: stringOrList.optional().openapi({ description: "Only requests made with this API key. Repeat to match any of several." }),
  status: z.union([statusValue, z.array(statusValue)]).optional().openapi({
    description: "Only requests answered with this status, as a number (`404`) or a class (`4xx`). Repeat to match any of several.",
    examples: ["4xx"],
  }),
  method: stringOrList.optional().openapi({ description: "Only requests with this HTTP method. Repeat to match any of several.", examples: ["POST"] }),
  route: z.string().optional().openapi({
    description: "Only requests to this endpoint, as returned in `route`.",
    examples: ["/api/v1/{companyId}/send"],
  }),
  documentId: z.string().optional().openapi({ description: "Only requests that sent or concerned this document." }),
  from: isoDate.optional().openapi({
    description: "Only requests received from this time on (inclusive).",
    format: "date-time",
    examples: ["2026-12-01T00:00:00Z"],
  }),
  to: isoDate.optional().openapi({
    description: "Only requests received before this time (exclusive).",
    format: "date-time",
    examples: ["2026-12-31T23:59:59Z"],
  }),
  sort: z
    .enum(API_REQUEST_SORTS)
    .default("-occurredAt")
    .openapi({
      description: "The order requests are sorted in: by `occurredAt` or `durationMs`, with a leading `-` for descending. Newest first by default.",
      ref: "ApiRequestSort",
    }),
});

export const requestIdParamSchema = z.object({
  requestId: z.string().openapi({ description: "The request ID, from the `Recommand-Request-Id` response header." }),
});

export const retentionNote = `Requests are kept for ${API_REQUEST_RETENTION_DAYS} days. Only requests made with an API key are recorded; requests that failed authentication are not.`;

const toList = (value: string | string[] | undefined) => (value === undefined ? undefined : Array.isArray(value) ? value : [value]);

/** The route as the API reference writes it: `{companyId}` for Hono's `:companyId`. */
export const toOpenApiRoute = (route: string) => route.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
const fromOpenApiRoute = (route: string) => route.replace(/\{([A-Za-z0-9_]+)\}/g, ":$1");

export const toApiRequestFilters = (query: z.infer<typeof listApiRequestsQuerySchema>) => ({
  apiKeyId: toList(query.apiKeyId),
  status: toList(query.status) as `${number}`[] | undefined,
  method: toList(query.method),
  route: query.route ? fromOpenApiRoute(query.route) : undefined,
  objectType: query.documentId ? "document" : undefined,
  objectId: query.documentId,
  from: query.from,
  to: query.to,
});

export const toApiRequestResponse = (entry: {
  id: string;
  occurredAt: Date;
  method: string;
  route: string;
  path: string;
  status: number;
  durationMs: number;
  apiKeyId: string;
  apiKeyName: string | null;
  objectType: string | null;
  objectId: string | null;
  errorMessage: string | null;
}): z.infer<typeof apiRequestResponse> => ({
  id: entry.id,
  occurredAt: entry.occurredAt.toISOString(),
  method: entry.method,
  route: toOpenApiRoute(entry.route),
  path: entry.path,
  status: entry.status,
  durationMs: entry.durationMs,
  apiKeyId: entry.apiKeyId,
  apiKeyName: entry.apiKeyName,
  documentId: entry.objectType === "document" ? entry.objectId : null,
  errorMessage: entry.errorMessage,
});
