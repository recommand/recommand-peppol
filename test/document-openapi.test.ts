import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateSpecs } from "hono-openapi";
import { createSchema } from "zod-openapi";
import { transmittedDocumentResponse } from "../api/documents/shared";

test("document OpenAPI includes invoice delivery details and document delivery status", () => {
  const result = createSchema(transmittedDocumentResponse);
  const components = result.components as Record<string, any>;
  expect(components.Delivery.properties).toHaveProperty("location");
  expect(components.DocumentDelivery.properties).toHaveProperty("status");
  expect(components.DocumentDelivery.properties).toHaveProperty("references");
  expect(JSON.stringify(result)).toContain("#/components/schemas/DocumentDelivery");
});

const defaults = {
  DATABASE_URL: "postgres://openapi-test/openapi-test",
  JWT_SECRET: "openapi-test",
};
const missing = Object.entries(defaults).filter(([name]) => process.env[name] === undefined);

beforeAll(() => {
  for (const [name, value] of missing) process.env[name] = value;
});

afterAll(() => {
  for (const [name] of missing) delete process.env[name];
});

function documentVariants(mapping: Record<string, string>) {
  return {
    oneOf: Object.values(mapping).map(($ref) => ({ $ref })),
    discriminator: { propertyName: "documentType", mapping },
  };
}

test("generate names each request after its document type", async () => {
  const { default: api } = await import("../api/generate-document");
  const { paths } = await generateSpecs(api);
  const schema = documentVariants({
    invoice: "#/components/schemas/InvoiceGenerateRequest",
    creditNote: "#/components/schemas/CreditNoteGenerateRequest",
    selfBillingInvoice: "#/components/schemas/SelfBillingInvoiceGenerateRequest",
    selfBillingCreditNote: "#/components/schemas/SelfBillingCreditNoteGenerateRequest",
    messageLevelResponse: "#/components/schemas/MessageLevelResponseGenerateRequest",
    invoiceResponse: "#/components/schemas/InvoiceResponseGenerateRequest",
    frenchInvoicingCdar: "#/components/schemas/FrenchInvoicingCdarGenerateRequest",
  });
  expect(paths["/{companyId}/generate"]?.post?.requestBody).toMatchObject({
    content: { "application/json": { schema } },
  });
});

test("ParseResponse covers every parseable document type", async () => {
  const { default: api } = await import("../api/parse-document");
  const { paths, components } = await generateSpecs(api);
  expect(paths["/{companyId}/parse"]?.post?.responses?.[200]).toMatchObject({
    content: { "application/json": { schema: { $ref: "#/components/schemas/ParseResponse" } } },
  });
  expect(components?.schemas?.ParseResponse).toMatchObject(documentVariants({
    invoice: "#/components/schemas/InvoiceParseResponse",
    creditNote: "#/components/schemas/CreditNoteParseResponse",
    selfBillingInvoice: "#/components/schemas/SelfBillingInvoiceParseResponse",
    selfBillingCreditNote: "#/components/schemas/SelfBillingCreditNoteParseResponse",
    invoiceResponse: "#/components/schemas/InvoiceResponseParseResponse",
    messageLevelResponse: "#/components/schemas/MessageLevelResponseParseResponse",
    frenchInvoicingCdar: "#/components/schemas/FrenchInvoicingCdarParseResponse",
  }));
  expect(components?.schemas?.ParsedDocumentFormat).toMatchObject({
    enum: ["ubl", "cii", "cdar", "pdf"],
  });
  // Each document type lists only the profiles it can be read as.
  expect(components?.schemas?.BillingParsedDocumentProfile?.enum).toEqual(
    expect.arrayContaining(["en16931-ubl", "factur-x-en16931", "fr-extended-ubl", "fr-extended-cii"]),
  );
  expect(components?.schemas?.BillingParsedDocumentProfile?.enum).not.toContain("fr-cdar");
  expect(components?.schemas?.InvoiceResponseParsedDocumentProfile).toMatchObject({
    enum: ["peppol-bis-invoice-response-3"],
  });
  expect(components?.schemas?.MessageLevelResponseParsedDocumentProfile).toMatchObject({
    enum: ["peppol-bis-message-level-response-3"],
  });
  expect(components?.schemas?.FrenchInvoicingCdarParsedDocumentProfile).toMatchObject({ enum: ["fr-cdar"] });
  expect(JSON.stringify(components?.schemas?.InvoiceParseResponse?.properties?.documentProfile)).toContain(
    "#/components/schemas/BillingParsedDocumentProfile",
  );
});

test("a response publishes the enums the API may add to as open, while a request and the format that tells responses apart keep them closed", async () => {
  const { default: generate } = await import("../api/generate-document");
  const { default: parse } = await import("../api/parse-document");
  const generated = await generateSpecs(generate);
  const parsed = await generateSpecs(parse);
  const open = (name: string) => ({ anyOf: [{ $ref: `#/components/schemas/${name}` }, { type: "string" as const }] });

  expect(parsed.components?.schemas?.InvoiceParseResponse?.properties?.format).toEqual(open("ParsedDocumentFormat"));
  expect(parsed.components?.schemas?.InvoiceParseResponse?.properties?.documentProfile).toMatchObject({
    anyOf: [...open("BillingParsedDocumentProfile").anyOf, { type: "null" }],
  });
  expect(generated.components?.schemas?.XMLGenerateResponse?.properties?.format).toEqual({
    $ref: "#/components/schemas/GeneratedXMLFormat",
  });
  expect(JSON.stringify(generated.components?.schemas?.InvoiceGenerateRequest?.properties?.documentProfile)).not.toContain(
    "anyOf",
  );
});

test("parse publishes the code of an upload error as open", async () => {
  const { default: parse } = await import("../api/parse-document");
  const { components } = await generateSpecs(parse);

  expect(components?.schemas?.FileTooLargeErrorResponse?.properties?.code).toEqual({
    anyOf: [{ enum: ["file_too_large"], type: "string" }, { type: "string" }],
  });
  expect(components?.schemas?.InvalidUploadErrorResponse?.properties?.code).toEqual({
    anyOf: [{ enum: ["invalid_upload"], type: "string" }, { type: "string" }],
  });
});

test("send leaves the profile out of raw XML, which keeps its doc type id", async () => {
  const { default: api } = await import("../api/send-document");
  const { components } = await generateSpecs(api);
  const xml = components?.schemas?.XMLSendDocumentRequest as { properties?: Record<string, unknown> };
  expect(xml?.properties).not.toHaveProperty("documentProfile");
  expect(xml?.properties).toHaveProperty("doctypeId");
  const invoice = components?.schemas?.InvoiceSendDocumentRequest as { properties?: Record<string, unknown> };
  expect(invoice?.properties).toHaveProperty("documentProfile");
});
