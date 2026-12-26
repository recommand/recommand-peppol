import { describe, expect, mock, test } from "bun:test";
import { Hono } from "hono";
import { generateSpecs } from "hono-openapi";

// The authentication middlewares document the `401` they answer, so a route they
// guard documents it without describing it itself.

process.env.JWT_SECRET ??= "test_secret";

mock.module("@recommand/db", () => ({ db: {} }));
const {
  requireCompanyAccess,
  requireIntegrationSupportedAuth,
  requireIntegrationSupportedCompanyAccess,
  requireIntegrationSupportedTeamAccess,
  requireInternalToken,
  requireTeamAccess,
  requireTransactionEntitlement,
} = await import("@peppol/utils/auth-middleware");

const ok = () => new Response();

describe("authentication middlewares", () => {
  test("document the 401 on every route they guard", async () => {
    const { paths } = await generateSpecs(
      new Hono()
        .get("/:companyId/company", requireCompanyAccess(), ok)
        .get("/:companyId/integration-company", requireIntegrationSupportedCompanyAccess(), ok)
        .get("/:companyId/send", requireTransactionEntitlement(), ok)
        .get("/integration", requireIntegrationSupportedAuth(), ok)
        .get("/:teamId/integration-team", requireIntegrationSupportedTeamAccess(), ok)
        .get("/:teamId/team", requireTeamAccess(), ok)
        .get("/internal", requireInternalToken(), ok),
    );

    [
      "/{companyId}/company",
      "/{companyId}/integration-company",
      "/{teamId}/integration-team",
      "/{teamId}/team",
      "/integration",
      "/internal",
    ].forEach((path) => {
      expect(paths[path]?.get?.responses?.[401]).toMatchObject({ description: "Unauthorized" });
    });
  });

  test("name both causes of the 401 once the entitlement check runs after the access check", async () => {
    const { paths } = await generateSpecs(
      new Hono().post("/:companyId/send", requireCompanyAccess(), requireTransactionEntitlement(), ok),
    );

    expect(paths["/{companyId}/send"]?.post?.responses?.[401]).toMatchObject({
      description: "Unauthorized\n\nThis team cannot exchange documents",
    });
  });

  test("keep the `Recommand-Team` header's answers beside the 401", async () => {
    const { paths } = await generateSpecs(new Hono().get("/documents", requireTeamAccess({ documentTeamHeader: true }), ok));

    expect(Object.keys(paths["/documents"]?.get?.responses ?? {})).toEqual(["400", "401", "403", "404"]);
    expect(paths["/documents"]?.get?.parameters).toContainEqual(expect.objectContaining({ in: "header", name: "Recommand-Team" }));
  });
});
