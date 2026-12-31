import type { TranslationFunction } from "@core/lib/translations";

/**
 * The fixed text of each layout, handed to its template as `labels`. Templates hold no text of
 * their own, so a layout is translated by its data alone.
 */
export const billingDocumentLabels = (t: TranslationFunction) => ({
  amountPaid: t("Amount paid"),
  amountPayable: t("Amount payable"),
  bankBranch: t("BIC/Branch"),
  buyer: t("Buyer"),
  buyerItemNumber: t("Buyer's item number"),
  buyerReference: t("Buyer reference"),
  contractReference: t("Contract reference"),
  delivery: t("Delivery details"),
  description: t("Description"),
  despatchReference: t("Despatch reference"),
  discount: t("Discount"),
  dueDate: t("Due date"),
  enterpriseNumber: t("Enterprise number"),
  exemption: t("Exemption"),
  issueDate: t("Issue date"),
  lineTotal: t("Line total"),
  invoiceReferences: t("Credited invoices"),
  mandateReference: t("Mandate reference"),
  paymentInformation: t("Payment information"),
  paymentReference: t("Reference"),
  paymentTerms: t("Payment terms"),
  period: t("Period"),
  purchaseOrderReference: t("Purchase order reference"),
  quantity: t("Qty"),
  salesOrderReference: t("Sales order reference"),
  seller: t("Seller"),
  sellerItemNumber: t("Seller's item number"),
  surcharge: t("Surcharge"),
  totalExcludingVat: t("Total (excl. VAT)"),
  totalIncludingVat: t("Total (incl. VAT)"),
  unitPrice: t("Unit price"),
  vat: t("VAT"),
  vatNumber: t("VAT number"),
});

export const invoiceResponseLabels = (t: TranslationFunction) => ({
  clarifications: t("Clarifications"),
  issueDate: t("Issue date"),
  note: t("Note"),
  status: t("Status"),
  statusDate: t("Status date"),
});

export const messageLevelResponseLabels = (t: TranslationFunction) => ({
  envelopeExplanation: t("The document this response refers to"),
  envelopeId: t("Envelope ID"),
  issueDate: t("Issue date"),
  responseCode: t("Response code"),
});

export const franceCdarLabels = (t: TranslationFunction, isStatusOnLifecycleStatus: boolean) => ({
  collectedAmounts: t("Collected amounts"),
  issueDate: t("Issue date"),
  issuer: t("Issuer"),
  reason: t("Reason"),
  recipient: t("Recipient"),
  referencedDocument: isStatusOnLifecycleStatus ? t("Referenced lifecycle status") : t("Referenced invoice"),
  referencedDocumentDate: isStatusOnLifecycleStatus ? t("Message date") : t("Invoice issue date"),
  referencedDocumentId: isStatusOnLifecycleStatus ? t("Message ID") : t("Invoice number"),
  requestedAction: t("Requested action"),
  role: t("Role"),
  sellerLegalId: t("Seller legal ID"),
  sender: t("Sender"),
  status: t("Status"),
  vat: t("VAT"),
});

const reportLabels = (t: TranslationFunction) => ({
  amountIncludingVat: t("Amount including VAT"),
  category: t("Category"),
  taxableAmount: t("Taxable amount"),
  totalExcludingVat: t("Total excluding VAT"),
  totalVat: t("Total VAT"),
  vatAmount: t("VAT amount"),
  vatBreakdown: t("VAT breakdown"),
  vatRate: t("VAT rate"),
});

export const franceB2CReportLabels = (t: TranslationFunction) => ({
  ...reportLabels(t),
  cashBasisNotice: t("Reported for services using cash-basis VAT (TVA sur les encaissements)."),
  dailyTotals: t("Daily totals"),
  filingNotice: t("Filed with the French tax administration. VAT amounts are reported in EUR."),
  paymentsReceived: t("Payments received"),
  transactions: t("Transactions"),
});

export const franceB2BiReportLabels = (t: TranslationFunction) => ({
  ...reportLabels(t),
  buyer: t("Buyer"),
  companyNumber: t("Company number"),
  country: t("Country"),
  document: t("Document"),
  dueDate: t("Due date"),
  filingNotice: t(
    "Filed with the French tax administration. Operations with businesses established outside France are reported rather than exchanged over the e-invoicing network.",
  ),
  invoice: t("Invoice"),
  invoiceIssueDate: t("Invoice issue date"),
  invoicingFramework: t("Invoicing framework"),
  issueDate: t("Issue date"),
  name: t("Name"),
  paymentReceived: t("Payment received"),
  reportedDocument: t("Reported document"),
  vatNumber: t("VAT number"),
});
