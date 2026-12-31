import { beforeEach, describe, expect, it } from "bun:test";
import { company, useSendingPipeline } from "./utils/sending-pipeline";
import { frenchInvoiceDocument } from "./e2e/documents";
process.env.JWT_SECRET ??= "test_secret";

const teams = await import("../data/teams");
const companies = await import("../data/companies");
const integration = await import("../data/integrations/auth");
const renderer = await import("../utils/tailwind-pdf");
const { BILLING_DOCUMENT_TEMPLATE } = await import("../templates/billing-document");
const { default: preview } = await import("../api/preview-document");

const { stub } = useSendingPipeline({ transmission: () => ({ ok: true }) });
const template = "<html><head></head><body>{{documentNumber}}</body></html>";

const previewRequest = (pdfGeneration?: object) =>
  preview.request("/c_1/previewDocument/render/html", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-integration" },
    body: JSON.stringify({
      recipient: "0208:0598726857",
      documentType: "invoice",
      document: frenchInvoiceDocument(),
      language: "en",
      pdfGeneration,
    }),
  });

beforeEach(() => {
  stub(integration, "verifyIntegrationJwt").mockResolvedValue({ teamId: "team_1", companyId: company.id });
  stub(companies, "getCompanyById").mockResolvedValue({ ...company, teamId: "team_1" });
  stub(teams, "getExtendedTeam").mockResolvedValue({ id: "team_1", isPlayground: true });
});

describe("previewing a document", () => {
  it("shows the layout of the PDF that would be generated, as HTML", async () => {
    const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue("<html></html>");

    for (const [options, layout, strict] of [
      [{ enabled: true, template }, template, true],
      [{ enabled: true }, BILLING_DOCUMENT_TEMPLATE, false],
      [{ enabled: false, template }, BILLING_DOCUMENT_TEMPLATE, false],
      [undefined, BILLING_DOCUMENT_TEMPLATE, false],
    ] as const) {
      expect((await previewRequest(options)).status).toBe(200);
      expect(render.mock.lastCall![0]).toBe(layout);
      expect(render.mock.lastCall![2]).toMatchObject({ preview: true, strict });
    }
  });

  it("says what is wrong with a template under its field", async () => {
    const problems = ["<script> is not allowed."];
    stub(renderer, "renderTailwindTemplate").mockRejectedValue(new renderer.InvalidTemplateError(problems));

    const response = await previewRequest({ enabled: true, template });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ errors: { "pdfGeneration.template": problems } });
  });
});
