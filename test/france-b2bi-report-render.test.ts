import { fallbackT } from "@core/lib/translations";
import { describe, expect, it } from "bun:test";
import {
  buildFranceB2BiReportTemplateData,
  isRenderableDocumentType,
} from "../utils/document-renderer";
import type { PublicTransmittedDocument } from "../data/transmitted-documents";
import type { FrenchB2BiReport } from "../utils/parsing/b2bi-reporting/france";
import { getDocumentType } from "../utils/type-repository/document-types";
import { FRANCE_B2BI_REPORT_TEMPLATE } from "../templates/france-b2bi-report";
import {
  getFrenchB2BiReportDocumentProfile,
  storedFrenchB2BiReportSchema,
} from "../utils/parsing/b2bi-reporting/france";

/**
 * Documents are read back through the stored shape, which is what rows on file carry:
 * reports filed before the invoicing framework existed have none.
 */
function documentFor(report: unknown): PublicTransmittedDocument {
  const parsed = storedFrenchB2BiReportSchema.parse(report);
  return {
    id: "doc_report",
    type: getFrenchB2BiReportDocumentProfile(parsed.type).type,
    parsed,
  } as unknown as PublicTransmittedDocument;
}

function templateDataFor(document: PublicTransmittedDocument) {
  return buildFranceB2BiReportTemplateData(document.parsed as FrenchB2BiReport, {
    documentId: document.id,
    type: document.type,
    language: "en",
    t: fallbackT,
  });
}

const invoiceDocument = documentFor({
  reference: "acme-inv-2026-000431",
  type: "invoice",
  documentNumber: "INV-2026-000431",
  billingMode: "B1",
  issueDate: "2026-01-15",
  dueDate: "2026-02-14",
  buyer: {
    name: "Rossi Forniture S.r.l.",
    enterpriseNumber: "IT00987654321",
    enterpriseNumberScheme: "0223",
    vatNumber: "IT00987654321",
    country: "IT",
  },
  taxExclusiveAmount: "10000.00",
  taxAmount: "0.00",
  vatBreakdown: [
    {
      percentage: "0.00",
      taxableAmount: "10000.00",
      taxAmount: "0.00",
      category: "K",
      exemptionReason: "Intra-Community supply",
      exemptionReasonCode: "VATEX-EU-IC",
    },
  ],
});

const paymentDocument = documentFor({
  reference: "acme-pay-2026-000431",
  action: "correct",
  type: "payment",
  invoiceNumber: "INV-2026-000431",
  issueDate: "2026-01-15",
  date: "2026-02-10",
  vatBreakdown: [{ percentage: "20.00", amount: "12000.00" }],
});

describe("French cross-border report rendering", () => {
  it("renders both report types like any other document", () => {
    expect(isRenderableDocumentType("frenchB2BiInvoiceReport")).toBe(true);
    expect(isRenderableDocumentType("frenchB2BiPaymentReport")).toBe(true);
  });

  it("uses the document type the report was filed as", () => {
    expect(invoiceDocument.type).toBe("frenchB2BiInvoiceReport");
    expect(paymentDocument.type).toBe("frenchB2BiPaymentReport");
  });

  it("lays out an invoice report with its buyer and VAT breakdown", () => {
    const data = templateDataFor(invoiceDocument);

    expect(data).toMatchObject({
      reference: "acme-inv-2026-000431",
      reportTypeLabel: "Cross-border invoice",
      dateLabel: "Issue date",
      date: "Jan 15, 2026",
      actionLabel: "Submission",
      isInvoice: true,
      isPayment: false,
      documentKindLabel: "Invoice",
      documentNumber: "INV-2026-000431",
      dueDate: "Feb 14, 2026",
      buyerName: "Rossi Forniture S.r.l.",
      buyerScheme: "0223",
      buyerCompanyId: "IT00987654321",
      buyerVatNumber: "IT00987654321",
      buyerCountry: "Italy",
      currency: "EUR",
      billingMode: "B1",
    });
    expect(data.invoiceVatBreakdown).toEqual([
      {
        percentage: "0%",
        taxableAmount: "10,000.00",
        taxAmount: "0.00",
        category: "VAT exempt for EEA intra-community supply",
        exemptionReason: "Intra-Community supply",
        currency: "EUR",
      },
    ]);
    expect(data.paymentVatBreakdown).toEqual([]);
    expect(data.invoiceNumber).toBeUndefined();
  });

  it("lays out a payment report against the invoice it belongs to", () => {
    const data = templateDataFor(paymentDocument);

    expect(data).toMatchObject({
      reference: "acme-pay-2026-000431",
      reportTypeLabel: "Cross-border payment received",
      dateLabel: "Payment date",
      date: "Feb 10, 2026",
      actionLabel: "Correction",
      isCorrection: true,
      isInvoice: false,
      isPayment: true,
      invoiceNumber: "INV-2026-000431",
      issueDate: "Jan 15, 2026",
    });
    // A payment report names no buyer and no document totals of its own.
    expect(data.buyerCompanyId).toBeUndefined();
    expect(data.taxExclusiveAmount).toBeUndefined();
    expect(data.invoiceVatBreakdown).toEqual([]);
    expect(data.paymentVatBreakdown).toEqual([
      { percentage: "20%", amount: "12,000.00", currency: "EUR" },
    ]);
  });

  it("only uses placeholders the template data provides", () => {
    // The template is an untyped string, so a typo would silently render a blank.
    const data = templateDataFor(invoiceDocument);
    const available = new Set([
      ...Object.keys(data),
      ...Object.keys(data.labels).map((label) => `labels.${label}`),
      ...Object.keys(data.invoiceVatBreakdown[0] ?? {}),
      ...Object.keys(
        templateDataFor(paymentDocument).paymentVatBreakdown[0] ?? {}
      ),
    ]);

    const opened: string[] = [];
    for (const [, marker, name] of FRANCE_B2BI_REPORT_TEMPLATE.matchAll(
      /\{\{([#/]?)\s*([\w.]+)\s*\}\}/g
    )) {
      expect(available).toContain(name!);
      if (marker === "#") {
        opened.push(name!);
      } else if (marker === "/") {
        // Sections must close in the order they were opened.
        expect(opened.pop()).toBe(name!);
      }
    }
    expect(opened).toEqual([]);
  });

  it("lays out a report filed before the invoicing framework without inventing one", () => {
    const legacyDocument = documentFor({
      reference: "acme-inv-2026-000200",
      type: "invoice",
      documentNumber: "INV-2026-000200",
      issueDate: "2026-01-15",
      buyer: { name: "Rossi Forniture S.r.l.", country: "IT", vatNumber: "IT00987654321" },
      taxExclusiveAmount: "10000.00",
      taxAmount: "0.00",
      vatBreakdown: [
        { percentage: "0.00", taxableAmount: "10000.00", taxAmount: "0.00", category: "K" },
      ],
    });

    const data = templateDataFor(legacyDocument);
    expect(data.documentNumber).toBe("INV-2026-000200");
    expect(data.billingMode).toBeUndefined();
    // The layout drops the row rather than showing an empty framework.
    expect(FRANCE_B2BI_REPORT_TEMPLATE).toContain("{{#billingMode}}");
  });

  it("names no counterparty for a report, only the filing authority", () => {
    const details = getDocumentType(invoiceDocument.type)!.email!
      .extractDocumentDetails(invoiceDocument.parsed);

    expect(details.receiverName).toBe("French tax administration");
    expect(details.documentNumber).toBe("acme-inv-2026-000431");
    expect(details.amount).toBe("10000.00");
    expect(details.currency).toBe("EUR");
  });
});
