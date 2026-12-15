import { setApiRequestObject } from "@core/lib/api-request-log";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";

/**
 * Ties a request about one document, such as reading or deleting it, to that
 * document in the API request log. Looks at the route that answered, so paths
 * like `/documents/export` are not taken for a document ID.
 */
export const tagDocumentRequests: MiddlewareHandler = async (c, next) => {
  await next();
  if (!routePath(c).includes(":documentId")) return;
  const documentId = c.req.param("documentId");
  if (documentId) setApiRequestObject(c, "document", documentId);
};

/** Ties a successful send to the document it created, whose ID is in the response. */
export const tagSentDocument: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.get("authenticationMethod") !== "apiKey" || c.res.status >= 300) return;
  const body = await c.res
    .clone()
    .json()
    .catch(() => null);
  if (typeof body?.id === "string") setApiRequestObject(c, "document", body.id);
};
