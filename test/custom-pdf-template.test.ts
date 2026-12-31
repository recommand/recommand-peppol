import { fallbackT } from "@core/lib/translations";
import { describe, expect, it } from "bun:test";
import { BILLING_DOCUMENT_TEMPLATE } from "@peppol/templates/billing-document";
import { billingDocumentLabels } from "@peppol/utils/document-labels";
import { buildBillingTemplateData, type ParsedBillingDocument } from "@peppol/utils/document-renderer";

// What a custom PDF template can use is a public contract: templates written by others keep working only as
// long as every field keeps its name and place. These are the fields the guide documents
// (https://docs.recommand.eu/docs/custom-pdf-templates). Fields may be added, here and in the guide;
// none may be renamed or removed.
const PARTY = [
  "name", "street", "street2", "postalZone", "city", "country", "countryCode",
  "enterpriseNumber", "vatNumber", "taxRegistrationId", "email", "phone",
];
const ADJUSTMENT = ["amount", "reason"];
const DOCUMENTED_FIELDS = {
  "": [
    "language", "documentId", "documentType", "documentTypeLabel", "documentNumber", "issueDate", "dueDate",
    "billingPeriod", "hasReferences", "invoiceReferences", "buyerReference", "purchaseOrderReference",
    "salesOrderReference", "contractReference", "despatchReference", "note", "currency", "seller", "buyer",
    "delivery", "lines", "discounts", "surcharges", "totals", "vatSubtotals", "hasPaymentInformation",
    "paymentMeans", "paymentTerms", "labels",
  ],
  seller: PARTY,
  buyer: PARTY,
  delivery: ["date", "recipientName", "address", "locationIdentifier"],
  lines: [
    "@indexPlusOne", "id", "name", "description", "note", "billingPeriod", "sellerItemNumber", "buyerItemNumber",
    "properties", "quantity", "unitCode", "unitCodeName", "netPriceAmount", "vatPercentage", "netAmount",
    "discounts", "surcharges",
  ],
  "lines.properties": ["name", "value"],
  "lines.discounts": ADJUSTMENT,
  "lines.surcharges": ADJUSTMENT,
  discounts: ADJUSTMENT,
  surcharges: ADJUSTMENT,
  totals: [
    "taxExclusiveAmount", "discountAmount", "surchargeAmount", "vatAmount", "taxInclusiveAmount", "paidAmount",
    "payableAmount",
  ],
  vatSubtotals: [
    "category", "categoryName", "percentage", "taxableAmount", "vatAmount", "currency", "exemptionReasonCode",
    "exemptionReason",
  ],
  paymentMeans: ["paymentMethodName", "iban", "reference", "financialInstitutionBranch", "mandateReference"],
  labels: [
    "amountPaid", "amountPayable", "bankBranch", "buyer", "buyerItemNumber", "buyerReference", "contractReference",
    "delivery", "description", "despatchReference", "discount", "dueDate", "enterpriseNumber", "exemption",
    "invoiceReferences", "issueDate", "lineTotal", "mandateReference", "paymentInformation", "paymentReference",
    "paymentTerms", "period", "purchaseOrderReference", "quantity", "salesOrderReference", "seller",
    "sellerItemNumber", "surcharge", "totalExcludingVat", "totalIncludingVat", "unitPrice", "vat", "vatNumber",
  ],
} as const satisfies Record<string, readonly string[]>;

const party = {
  name: "Noordhaven Logistics BV",
  street: "Havenlaan 12",
  street2: "Building B",
  postalZone: "9000",
  city: "Ghent",
  country: "BE",
  enterpriseNumber: "0428643097",
  vatNumber: "BE0428643097",
  taxRegistrationId: "Foretaksregisteret",
  email: "invoices@noordhaven.example",
  phone: "+32 9 123 45 67",
};
const vat = { category: "S", percentage: "21.00" };
const adjustment = (amount: string, reason: string) => [{ amount, reason, vat }];

const document = {
  invoiceNumber: "INV-2026-001",
  issueDate: "2026-12-01",
  dueDate: "2026-12-31",
  billingPeriod: { startDate: "2026-11-01", endDate: "2026-11-30" },
  buyerReference: "KST-77",
  purchaseOrderReference: "PO-4711",
  salesOrderReference: "SO-90",
  contractReference: "C-2026",
  despatchReference: "DEL-555",
  note: "Thank you for your business.",
  currency: "EUR",
  seller: party,
  buyer: { ...party, name: "Brouwerij De Linde", taxRegistrationId: null },
  delivery: {
    date: "2026-11-28",
    recipientName: "Warehouse North",
    locationIdentifier: { scheme: "0088", identifier: "5412345000013" },
    location: { street: "Kaai 3", city: "Antwerp", postalZone: "2000", country: "BE" },
  },
  lines: [
    {
      id: "1",
      name: "Transport",
      description: "Ghent to Mechelen",
      note: "Weekly trip",
      billingPeriod: { startDate: "2026-11-01", endDate: "2026-11-30" },
      sellersId: "TR-01",
      buyersId: "KL-88",
      additionalItemProperties: [{ name: "Vehicle", value: "Truck 12" }],
      quantity: "8",
      unitCode: "HUR",
      netPriceAmount: "62.50",
      netAmount: "494.00",
      discounts: adjustment("10.00", "Loyalty"),
      surcharges: adjustment("4.00", "Weekend"),
      vat,
    },
  ],
  discounts: adjustment("25.00", "Volume discount"),
  surcharges: adjustment("12.50", "Fuel surcharge"),
  totals: {
    taxExclusiveAmount: "1481.50",
    taxInclusiveAmount: "1792.62",
    discountAmount: "25.00",
    surchargeAmount: "12.50",
    paidAmount: "100.00",
    payableAmount: "1692.62",
  },
  vat: {
    totalVatAmount: "311.12",
    subtotals: [
      { ...vat, taxableAmount: "1481.50", vatAmount: "311.12", exemptionReasonCode: "VATEX-EU-IC", exemptionReason: "Intra-community supply" },
    ],
  },
  paymentMeans: [
    {
      paymentMethod: "credit_transfer",
      iban: "BE71096123456769",
      reference: "+++090/9337/55493+++",
      financialInstitutionBranch: "GKCCBEBB",
      mandate: { reference: "MNDT-1" },
    },
  ],
  paymentTerms: { note: "Payable within 30 days." },
};
const { invoiceNumber, dueDate: _dueDate, ...rest } = document;
const creditNote = { ...rest, creditNoteNumber: invoiceNumber, invoiceReferences: [{ id: "INV-2026-000", issueDate: "2026-11-01" }] };
const bare = {
  invoiceNumber: "INV-1",
  issueDate: "2026-12-01",
  currency: "EUR",
  seller: { name: "Seller", country: "BE" },
  buyer: { name: "Buyer", country: "BE" },
  lines: [{ name: "Line", netPriceAmount: "1", netAmount: "1", quantity: "1", unitCode: "C62", vat }],
  totals: { taxExclusiveAmount: "1", taxInclusiveAmount: "1.21" },
  vat: { totalVatAmount: "0.21", subtotals: [{ ...vat, taxableAmount: "1", vatAmount: "0.21" }] },
  paymentMeans: [{ iban: "BE71096123456769" }],
};

type DocumentTypeKey = Parameters<typeof buildBillingTemplateData>[1]["type"];
const dataOf = (type: DocumentTypeKey, parsed: object) =>
  buildBillingTemplateData(parsed as ParsedBillingDocument, { documentId: "doc_1", language: "en", t: fallbackT, type });

/** The names passed in each object of the data; a list counts as the object it holds. */
function passedFields(value: unknown, path = "", fields: Record<string, Set<string>> = {}) {
  const items = Array.isArray(value) ? value : [value];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    for (const [key, child] of Object.entries(item)) {
      (fields[path] ??= new Set()).add(key);
      passedFields(child, path ? `${path}.${key}` : key, fields);
    }
  }
  return fields;
}

const sorted = (fields: Record<string, Iterable<string>>) =>
  Object.fromEntries(Object.entries(fields).map(([path, names]) => [path, [...names].sort()]));

describe("the fields a custom PDF template can use", () => {
  it.each([
    ["invoice", document],
    ["selfBillingInvoice", document],
    ["creditNote", creditNote],
    ["selfBillingCreditNote", creditNote],
  ] as const)("are the documented ones, with a value for each, in a %s", (type, parsed) => {
    const data = dataOf(type, parsed);

    expect(sorted(passedFields(data))).toEqual(sorted(DOCUMENTED_FIELDS));
  });

  it("are all passed for a document that leaves them out, so a section for an empty one is skipped", () => {
    // In Mustache a name that is missing from a line is looked up in the document around it
    for (const [path, names] of Object.entries(passedFields(dataOf("invoice", bare)))) {
      expect([...names].sort(), path).toEqual([...DOCUMENTED_FIELDS[path as keyof typeof DOCUMENTED_FIELDS]].sort());
    }
  });

  it("cover everything the built-in layout uses, since the guide offers it as a starting point", () => {
    const documented = new Set<string>(
      Object.entries(DOCUMENTED_FIELDS).flatMap(([path, names]) => names.flatMap((name) => [name, `${path}.${name}`])),
    );
    const used = [...BILLING_DOCUMENT_TEMPLATE.matchAll(/\{\{[#^/]?([^}]+)\}\}/g)].map(([, name]) => name!);

    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((name) => !documented.has(name))).toEqual([]);
  });

  it("have a label for each documented one", () => {
    expect(Object.keys(billingDocumentLabels(fallbackT)).sort()).toEqual([...DOCUMENTED_FIELDS.labels].sort());
  });
});
