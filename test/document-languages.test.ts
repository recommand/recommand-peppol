import { parseCSV } from "@core/lib/translations-server";
import { createT, fallbackT, type TranslationFunction } from "@core/lib/translations";
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BILLING_DOCUMENT_TEMPLATE } from "@peppol/templates/billing-document";
import { FRANCE_B2BI_REPORT_TEMPLATE } from "@peppol/templates/france-b2bi-report";
import { FRANCE_B2C_REPORT_TEMPLATE } from "@peppol/templates/france-b2c-report";
import { FRANCE_CDAR_TEMPLATE } from "@peppol/templates/france-cdar";
import { INVOICE_RESPONSE_TEMPLATE } from "@peppol/templates/invoice-response";
import { MESSAGE_LEVEL_RESPONSE_TEMPLATE } from "@peppol/templates/message-level-response";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import * as codeLists from "@peppol/utils/document-code-lists";
import { formatDecimal, formatDocumentDate, formatDocumentPeriod, formatPercentage } from "@peppol/utils/document-format";
import * as documentLabels from "@peppol/utils/document-labels";
import { DOCUMENT_LANGUAGES, toDocumentLanguage, type DocumentLanguage } from "@peppol/utils/document-language";
import {
  buildBillingTemplateData,

  type ParsedBillingDocument,
} from "@peppol/utils/document-renderer";
import { franceCdarSchema } from "@peppol/utils/parsing/france-cdar/schemas";
import { creditNoteSchema } from "@peppol/utils/parsing/creditnote/schemas";
import { invoiceSchema } from "@peppol/utils/parsing/invoice/schemas";
import { PAYMENT_MEANS } from "@peppol/utils/payment-means";
import { VAT_CATEGORIES } from "@peppol/utils/parsing/invoice/schemas";
import { getUnitCodeName } from "@peppol/utils/unit-codes";

const TRANSLATIONS = join(import.meta.dir, "../translations");
const translations = (language: string) => parseCSV(readFileSync(join(TRANSLATIONS, `${language}.csv`), "utf8"));
const documentT = (language: DocumentLanguage) =>
  language === "en" ? fallbackT : createT(translations(language));
const translated = DOCUMENT_LANGUAGES.filter((language) => language !== "en");

const TEMPLATES = {
  billing: BILLING_DOCUMENT_TEMPLATE,
  franceB2BiReport: FRANCE_B2BI_REPORT_TEMPLATE,
  franceB2CReport: FRANCE_B2C_REPORT_TEMPLATE,
  franceCdar: FRANCE_CDAR_TEMPLATE,
  invoiceResponse: INVOICE_RESPONSE_TEMPLATE,
  messageLevelResponse: MESSAGE_LEVEL_RESPONSE_TEMPLATE,
};

/** Every term the layouts can ask for, recorded by a translation function that notes its keys. */
function layoutTerms(): Set<string> {
  const terms = new Set<string>();
  const t = ((term: string | TemplateStringsArray, ...values: unknown[]) => {
    const key = typeof term === "string"
      ? term
      : term.reduce((text, part, index) => text + part + (index < values.length ? `{${index}}` : ""), "");
    terms.add(key);
    return key;
  }) as TranslationFunction;
  const { franceCdarLabels, ...labels } = documentLabels;
  for (const build of Object.values(labels)) build(t);
  franceCdarLabels(t, true);
  franceCdarLabels(t, false);
  for (const [name, list] of Object.entries(codeLists)) {
    if (name.endsWith("Names")) (list as (t: TranslationFunction) => unknown)(t);
  }
  getDocumentTypeLabel(t, "invoice");
  // The terms written where they are used rather than in a list
  for (const file of ["utils/document-renderer.ts", "data/email/send-email.ts"]) {
    const source = readFileSync(join(import.meta.dir, "..", file), "utf8");
    for (const [, term] of source.matchAll(/\bt\("([^"]+)"\)/g)) terms.add(term!);
    for (const [, term] of source.matchAll(/\bt`([^`]*)`/g)) {
      let index = 0;
      terms.add(term!.replace(/\$\{[^}]*\}/g, () => `{${index++}}`));
    }
  }
  return terms;
}

describe("document languages", () => {
  it("are English and the languages there are translations for", () => {
    const files = readdirSync(TRANSLATIONS).filter((file) => file.endsWith(".csv")).map((file) => file.slice(0, -4));
    expect([...DOCUMENT_LANGUAGES].sort()).toEqual(["en", ...files].sort() as DocumentLanguage[]);
  });

  it("reads a stored language tag, and none for a language without translations", () => {
    expect(toDocumentLanguage("nl-BE")).toBe("nl");
    expect(toDocumentLanguage("FR")).toBe("fr");
    expect(toDocumentLanguage("es")).toBeNull();
    expect(toDocumentLanguage(null)).toBeNull();
  });

  it.each(translated)("has every term the layouts and emails use in %s", (language) => {
    const known = translations(language);
    expect([...layoutTerms()].filter((term) => !known.get(term)?.trim())).toEqual([]);
  });

  it.each(Object.entries(TEMPLATES))("keeps text out of the %s template", (_name, template) => {
    const text = template
      .replace(/<style>[\s\S]*?<\/style>/g, "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\{\{[^}]*\}\}/g, " ")
      .replace(/&\w+;/g, " ")
      // French reports state VAT in euros, whatever their own currency
      .replace(/\bEUR\b/g, " ");
    expect(text.match(/\p{L}{2,}/gu) ?? []).toEqual([]);
    expect(template).toContain('<html lang="{{language}}">');
  });

  it("names codes as the lists they stand for do", () => {
    expect(codeLists.paymentMeansNames(fallbackT)).toEqual(
      Object.fromEntries(PAYMENT_MEANS.map(({ key, name }) => [key, name])),
    );
    expect(codeLists.vatCategoryNames(fallbackT)).toEqual(
      Object.fromEntries(Object.entries(VAT_CATEGORIES)) as ReturnType<typeof codeLists.vatCategoryNames>,
    );
  });

  it("names an uncommon unit in English and an unknown one by its code", () => {
    const t = documentT("nl");
    expect(codeLists.unitName(t, "HUR")).toBe("uur");
    expect(codeLists.unitName(t, "BLL")).toBe(getUnitCodeName("BLL"));
    expect(codeLists.unitName(t, "??")).toBe("??");
  });
});

describe("document values", () => {
  const plain = (value: string | null) => value?.replace(/[\u00a0\u202f]/g, " ");

  it("writes decimals in the language's notation, with the decimals they were given", () => {
    expect(formatDecimal("1234.50", "en")).toBe("1,234.50");
    expect(formatDecimal("1234.50", "nl")).toBe("1.234,50");
    expect(plain(formatDecimal("1234.50", "fr"))).toBe("1 234,50");
    expect(formatDecimal("0.123456", "de")).toBe("0,123456");
    expect(formatDecimal("10", "nl")).toBe("10");
    expect(formatDecimal("90071992547409931.25", "en")).toBe("90,071,992,547,409,931.25");
    expect(formatDecimal("n/a", "nl")).toBe("n/a");
    expect(formatDecimal(undefined, "nl")).toBe("");
  });

  it("writes a VAT rate without trailing zeros", () => {
    expect(formatPercentage("21.00", "nl")).toBe("21%");
    expect(plain(formatPercentage("5.50", "fr"))).toBe("5,5 %");
    expect(plain(formatPercentage("0", "de"))).toBe("0 %");
  });

  it("writes a date as the calendar date it is, and other text as it was", () => {
    for (const language of DOCUMENT_LANGUAGES) {
      expect(formatDocumentDate("2026-07-01", language)).toMatch(/\b0?1\b.*2026|2026.*\b0?1\b/);
      expect(formatDocumentDate("2026-12-31", language)).toContain("31");
    }
    expect(formatDocumentDate("soon", "nl")).toBe("soon");
    expect(formatDocumentDate(null, "nl")).toBe("");
  });

  it("writes a period with either end open", () => {
    expect(formatDocumentPeriod({ startDate: "2026-07-01", endDate: null }, "nl")).toEndWith("– …");
    expect(formatDocumentPeriod({ startDate: null, endDate: "2026-07-31" }, "nl")).toStartWith("… –");
    expect(formatDocumentPeriod({}, "nl")).toBeNull();
  });
});

const party = { name: "Acme", street: "Kerkstraat 1", city: "Gent", postalZone: "9000", country: "BE" };
const invoice = (overrides: object = {}) =>
  ({
    invoiceNumber: "INV-1",
    issueDate: "2026-07-01",
    dueDate: "2026-07-31",
    currency: "EUR",
    seller: { ...party, vatNumber: "BE0123456789", enterpriseNumber: "0123456789" },
    buyer: { ...party, name: "Buyer", country: "DE" },
    lines: [{ name: "Work", quantity: "2.00", unitCode: "HUR", netPriceAmount: "0.12345", netAmount: "0.25", vat: { category: "S", percentage: "21.00" } }],
    totals: { taxExclusiveAmount: "1000.00", taxInclusiveAmount: "1210.00", discountAmount: "0.00", surchargeAmount: "0.00", payableAmount: "1210.00", paidAmount: "0.00" },
    vat: { totalVatAmount: "210.00", subtotals: [{ taxableAmount: "1000.00", vatAmount: "210.00", category: "S", percentage: "21.00" }] },
    ...overrides,
  }) as unknown as ParsedBillingDocument;

const dataIn = (language: DocumentLanguage, parsed: ParsedBillingDocument) =>
  buildBillingTemplateData(parsed, { documentId: "doc_1", language, t: documentT(language), type: "invoice" });

describe("the billing layout", () => {
  it("translates labels, codes and countries, and writes values in the language", () => {
    const data = dataIn("nl", invoice());
    expect(data.documentTypeLabel).toBe("Factuur");
    expect(data.labels.dueDate).toBe("Vervaldatum");
    expect(data.buyer?.country).toBe("Duitsland");
    expect(data.lines[0]).toMatchObject({ netPriceAmount: "0,12345", unitCodeName: "uur", vatPercentage: "21%" });
    expect(data.totals?.taxInclusiveAmount).toBe("1.210,00");
    expect(data.vatSubtotals[0]?.categoryName).toBe("Standaardtarief");
  });

  it("leaves the sender's own text as it is", () => {
    const data = dataIn("fr", invoice({ note: "Thank you", paymentTerms: { note: "Within 30 days" } }));
    expect(data.note).toBe("Thank you");
    expect(data.paymentTerms).toBe("Within 30 days");
    expect(data.lines[0]?.name).toBe("Work");
  });

  it("has no section to show for what a plain invoice leaves out", () => {
    const data = dataIn("en", invoice());
    expect(data).toMatchObject({ delivery: null, hasPaymentInformation: false, hasReferences: false });
    expect(data.totals).toMatchObject({ discountAmount: null, paidAmount: null, payableAmount: null, surchargeAmount: null });
  });

  it("shows references, delivery, item numbers, properties and the reasons of discounts", () => {
    const data = dataIn("en", invoice({
      buyerReference: "BR-1",
      purchaseOrderReference: "PO-1",
      salesOrderReference: "SO-1",
      contractReference: "C-1",
      despatchReference: "D-1",
      delivery: { date: "2026-06-30", recipientName: "Depot", location: { ...party, country: "BE" }, locationIdentifier: { scheme: "0088", identifier: "123" } },
      discounts: [{ amount: "10.00", reasonCode: "95" }],
      totals: { taxExclusiveAmount: "990.00", taxInclusiveAmount: "1197.90", discountAmount: "10.00", payableAmount: "1197.90" },
      lines: [{
        name: "Work", quantity: "1", unitCode: "C62", netPriceAmount: "10", netAmount: "10", vat: { category: "S", percentage: "21" },
        sellersId: "S-1", buyersId: "B-1", additionalItemProperties: [{ name: "Color", value: "Red" }],
        surcharges: [{ amount: "1.00", reason: "Rush" }],
      }],
    }));
    expect(data).toMatchObject({
      buyerReference: "BR-1", purchaseOrderReference: "PO-1", salesOrderReference: "SO-1", contractReference: "C-1", despatchReference: "D-1",
      hasReferences: true,
      delivery: { recipientName: "Depot", address: "Kerkstraat 1, 9000 Gent, Belgium", locationIdentifier: "0088:123" },
      discounts: [{ amount: "-10.00", reason: "95" }],
      seller: { enterpriseNumber: "0123456789" },
    });
    expect(data.lines[0]).toMatchObject({
      buyerItemNumber: "B-1", sellerItemNumber: "S-1",
      properties: [{ name: "Color", value: "Red" }],
      surcharges: [{ amount: "+1.00", reason: "Rush" }],
    });
  });

  it("shows which invoices a credit note credits", () => {
    const { invoiceNumber: _, ...rest } = invoice() as unknown as Record<string, unknown>;
    const creditNote = (invoiceReferences: object[]) =>
      ({ ...rest, creditNoteNumber: "CN-1", invoiceReferences }) as unknown as ParsedBillingDocument;
    const data = dataIn("nl", creditNote([{ id: "INV-1", issueDate: "2026-07-01" }, { id: "INV-2" }]));
    expect(data).toMatchObject({ invoiceReferences: "INV-1 (1 jul 2026), INV-2", hasReferences: true });
    expect(dataIn("nl", creditNote([]))).toMatchObject({ invoiceReferences: null, hasReferences: false });
  });

  it("reads only fields a billing document has", () => {
    for (const schema of [invoiceSchema, creditNoteSchema]) {
      const fields = Object.keys(schema.shape);
      for (const field of ["buyerReference", "purchaseOrderReference", "salesOrderReference", "contractReference", "despatchReference", "delivery", "billingPeriod", "discounts", "surcharges", "paymentTerms"]) {
        expect(fields).toContain(field);
      }
    }
  });
});

describe("the French lifecycle status", () => {
  it("uses the names of the French standard", () => {
    const names = codeLists.franceCdarStatusNames(documentT("fr"));
    expect(names).toMatchObject({
      "200": "Déposée", "201": "Émise par la plateforme", "202": "Reçue de la plateforme", "203": "Mise à disposition", "204": "Prise en charge", "205": "Approuvée",
      "206": "Approuvée partiellement", "207": "En litige", "208": "Suspendue", "209": "Complétée", "210": "Refusée",
      "211": "Paiement transmis", "212": "Encaissée", "213": "Rejetée",
    });
    expect(Object.keys(names).sort()).toEqual([...franceCdarSchema.innerType().shape.statusCode.options].sort());
  });

  it("keeps its status for a collected invoice apart from the payment on a report", () => {
    const t = documentT("fr");
    expect(codeLists.franceCdarStatusNames(t)["212"]).toBe("Encaissée");
    expect(documentLabels.franceB2BiReportLabels(t).paymentReceived).toBe("Paiement reçu");
  });
});
