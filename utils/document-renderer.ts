import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import { BILLING_DOCUMENT_TEMPLATE } from "@peppol/templates/billing-document";
import { FRANCE_CDAR_TEMPLATE } from "@peppol/templates/france-cdar";
import { INVOICE_RESPONSE_TEMPLATE } from "@peppol/templates/invoice-response";
import { MESSAGE_LEVEL_RESPONSE_TEMPLATE } from "@peppol/templates/message-level-response";
import type {
  FranceCdar,
  FranceCdarCollectedAmount,
  FranceCdarRequestedActionCode,
  FranceCdarRoleCode,
  FranceCdarStatusCode,
} from "@peppol/utils/parsing/france-cdar/schemas";
import type { InvoiceResponse } from "@peppol/utils/parsing/invoice-response/schemas";
import type { MessageLevelResponse } from "@peppol/utils/parsing/message-level-response/schemas";
import type { StoredFrenchB2BiReport } from "@peppol/utils/parsing/b2bi-reporting/france";
import type { FrenchB2CReport } from "@peppol/utils/parsing/b2c-reporting/france";
import type {
  RenderContext,
  StoredDocumentType,
} from "@peppol/utils/type-repository/document-types/types";
import { FRANCE_B2BI_REPORT_TEMPLATE } from "@peppol/templates/france-b2bi-report";
import { FRANCE_B2C_REPORT_TEMPLATE } from "@peppol/templates/france-b2c-report";
import { renderTailwindTemplate } from "@peppol/utils/tailwind-pdf";
import { Decimal } from "decimal.js";
import { createRegionNames, regionDisplayName } from "@core/lib/regions";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import {
  formatDecimal,
  formatDocumentDate,
  formatDocumentPeriod,
  formatPercentage,
} from "@peppol/utils/document-format";
import {
  codeName,
  paymentMeansNames,
  unitName,
  vatCategoryNames,
} from "@peppol/utils/document-code-lists";
import { billingDocumentLabels } from "@peppol/utils/document-labels";
import {
  findInvoiceResponseClarification,
  findInvoiceResponseStatus,
  getInvoiceResponseStatusCodeByKey,
} from "@peppol/utils/invoice-responses";
import type { Context } from "hono";

export type ParsedBillingDocument =
  | import("@peppol/utils/parsing/invoice/schemas").Invoice
  | import("@peppol/utils/parsing/creditnote/schemas").CreditNote
  | import("@peppol/utils/parsing/self-billing-invoice/schemas").SelfBillingInvoice
  | import("@peppol/utils/parsing/self-billing-creditnote/schemas").SelfBillingCreditNote;

type TemplateAdjustment = {
  amount: string;
  reason: string | null;
};

type TemplateLine = {
  "@indexPlusOne": number;
  id: string | null;
  name: string;
  description: string | null;
  note: string | null;
  billingPeriod: string | null;
  sellerItemNumber: string | null;
  buyerItemNumber: string | null;
  properties: { name: string; value: string }[];
  quantity: string;
  unitCode: string;
  unitCodeName: string;
  netPriceAmount: string;
  vatPercentage: string;
  netAmount: string;
  discounts: TemplateAdjustment[];
  surcharges: TemplateAdjustment[];
};

type TemplateParty = {
  name: string | null;
  street: string | null;
  street2: string | null;
  postalZone: string | null;
  city: string | null;
  country: string;
  countryCode: string | null;
  enterpriseNumber: string | null;
  vatNumber: string | null;
  taxRegistrationId: string | null;
  email: string | null;
  phone: string | null;
};

type TemplateDelivery = {
  date: string | null;
  recipientName: string | null;
  address: string | null;
  locationIdentifier: string | null;
};

type TemplateTotals = {
  taxExclusiveAmount?: string | null;
  taxInclusiveAmount?: string | null;
  vatAmount?: string | null;
  discountAmount?: string | null;
  surchargeAmount?: string | null;
  payableAmount?: string | null;
  paidAmount?: string | null;
};

type TemplatePaymentMeans = {
  paymentMethodName: string;
  reference?: string | null;
  iban: string;
  financialInstitutionBranch?: string | null;
  mandateReference?: string | null;
};

type TemplateVatSubtotal = {
  taxableAmount: string;
  vatAmount: string;
  category: string;
  categoryName: string;
  percentage: string;
  exemptionReasonCode?: string | null;
  exemptionReason?: string | null;
  currency?: string | null;
};

/**
 * What a layout is given besides its own fields: `labels` holds its fixed text, and every date,
 * amount and code name is already written in `language`.
 */
type TranslatedTemplateData<Labels> = {
  language: DocumentLanguage;
  labels: Labels;
  documentId: string;
  documentType: string;
  documentTypeLabel: string;
};

type BillingTemplateData = TranslatedTemplateData<ReturnType<typeof billingDocumentLabels>> & {
  documentNumber: string | null;
  issueDate: string;
  dueDate: string | null;
  billingPeriod: string | null;
  invoiceReferences: string | null;
  buyerReference: string | null;
  purchaseOrderReference: string | null;
  salesOrderReference: string | null;
  contractReference: string | null;
  despatchReference: string | null;
  hasReferences: boolean;
  note: string | null;
  currency: string;
  seller: TemplateParty | null;
  buyer: TemplateParty | null;
  delivery: TemplateDelivery | null;
  lines: TemplateLine[];
  discounts: TemplateAdjustment[];
  surcharges: TemplateAdjustment[];
  totals: TemplateTotals | null;
  vatSubtotals: TemplateVatSubtotal[];
  paymentMeans: TemplatePaymentMeans[];
  paymentTerms: string | null;
  hasPaymentInformation: boolean;
};

type MessageLevelResponseTemplateData = {
  documentId: string;
  documentType: string;
  documentTypeLabel: string;
  responseId: string;
  issueDate: string;
  responseCode: string;
  responseCodeLabel: string;
  envelopeId: string;
  isAccepted: boolean;
  isRejected: boolean;
  isAcknowledgement: boolean;
};

type FranceCdarTemplateData = {
  documentId: string;
  documentType: string;
  documentTypeLabel: string;
  responseId: string;
  issueDate: string;
  businessProcess?: string;
  phase: string;
  phaseLabel: string;
  senderRole: string;
  senderRoleLabel: string;
  issuerRole: string;
  issuerRoleLabel: string;
  issuerLegalId?: string;
  issuerLegalIdScheme?: string;
  recipientRole: string;
  recipientRoleLabel: string;
  recipientLegalId?: string;
  recipientLegalIdScheme?: string;
  recipientElectronicAddress?: string;
  recipientElectronicAddressScheme?: string;
  statusCode: string;
  statusCodeLabel: string;
  invoiceId: string;
  invoiceIssueDate?: string;
  sellerLegalId?: string;
  sellerLegalIdScheme?: string;
  reasonCode?: string;
  reason?: string;
  reasonNote?: string;
  hasReason: boolean;
  requestedActionCode?: string;
  requestedActionLabel?: string;
  requestedAction?: string;
  hasRequestedAction: boolean;
  isStatusOnLifecycleStatus: boolean;
  collectedAmounts?: FranceCdarCollectedAmount[];
  hasCollectedAmounts: boolean;
  isPositive: boolean;
  isNegative: boolean;
  isWarning: boolean;
  isInfo: boolean;
};

type FranceB2CReportVatSubtotal = {
  percentage: string;
  taxableAmount?: string;
  taxAmount?: string;
  amount?: string;
  currency?: string;
};

type FranceB2CReportTemplateData = {
  documentId: string;
  documentType: string;
  documentTypeLabel: string;
  reference: string;
  reportTypeLabel: string;
  dateLabel: string;
  date: string;
  actionLabel: string;
  isSubmission: boolean;
  isCorrection: boolean;
  isCancellation: boolean;
  isSales: boolean;
  isPayments: boolean;
  currency: string;
  categoryLabel?: string;
  transactionCount?: number;
  taxExclusiveAmount?: string;
  taxAmount?: string;
  salesVatBreakdown: FranceB2CReportVatSubtotal[];
  paymentVatBreakdown: FranceB2CReportVatSubtotal[];
};

type FranceB2BiReportVatSubtotal = {
  percentage: string;
  currency: string;
  taxableAmount?: string;
  taxAmount?: string;
  amount?: string;
  category?: string;
  exemptionReason?: string;
};

type FranceB2BiReportTemplateData = {
  documentId: string;
  documentType: string;
  documentTypeLabel: string;
  reference: string;
  reportTypeLabel: string;
  dateLabel: string;
  date: string;
  actionLabel: string;
  isSubmission: boolean;
  isCorrection: boolean;
  isCancellation: boolean;
  isInvoice: boolean;
  isPayment: boolean;
  currency: string;
  documentKindLabel?: string;
  documentNumber?: string;
  /** Left out for reports filed before the invoicing framework was part of a report. */
  billingMode?: string;
  invoiceNumber?: string;
  issueDate: string;
  dueDate?: string;
  buyerName?: string;
  buyerScheme?: string;
  buyerCompanyId?: string;
  buyerVatNumber?: string;
  buyerCountry?: string;
  taxExclusiveAmount?: string;
  taxAmount?: string;
  invoiceVatBreakdown: FranceB2BiReportVatSubtotal[];
  paymentVatBreakdown: FranceB2BiReportVatSubtotal[];
};

const FRANCE_B2C_REPORT_ACTION_LABELS: Record<FrenchB2CReport["action"], string> = {
  submit: "Submission",
  correct: "Correction",
  cancel: "Cancellation",
};

const FRANCE_CDAR_STATUS_LABELS: Record<FranceCdarStatusCode, string> = {
  "200": "Submitted",
  "201": "Issued",
  "202": "Received",
  "203": "Made available",
  "204": "In hand",
  "205": "Approved",
  "206": "Partially approved",
  "207": "In dispute",
  "208": "Suspended",
  "209": "Completed",
  "210": "Refused",
  "211": "Payment sent",
  "212": "Payment received",
  "213": "Rejected",
  "214": "Endorsed",
  "220": "Cancelled",
  "221": "Routing error",
  "224": "Direct payment requested",
  "225": "Factored",
  "226": "Factored (confidential)",
  "227": "Account to pay changed",
  "228": "No longer factored",
  "501": "Inadmissible",
  "601": "Lifecycle status rejected",
};

const FRANCE_CDAR_REQUESTED_ACTION_LABELS: Record<FranceCdarRequestedActionCode, string> = {
  NOA: "No action required",
  PIN: "Provide the missing information",
  NIN: "Issue a corrected invoice",
  CNF: "Issue a credit note for the full invoice",
  CNP: "Issue a partial credit note",
  CNA: "Repay the amount paid",
  OTH: "Other",
};

const FRANCE_CDAR_ROLE_LABELS: Record<FranceCdarRoleCode, string> = {
  BY: "Buyer",
  AB: "Buyer's agent or representative",
  DL: "Factor",
  SE: "Seller",
  SR: "Seller's agent",
  WK: "Platform or dematerialisation operator",
  DFH: "French public invoicing portal (PPF)",
  PE: "Payee",
  PR: "Payer",
  II: "Invoicer",
  IV: "Invoicee",
};

function reverseAmountSign(value: string): string {
  const trimmedValue = value.trim();
  if (!trimmedValue) return trimmedValue;
  if (trimmedValue.startsWith("-")) {
    return `+${trimmedValue.slice(1)}`;
  }
  if (trimmedValue.startsWith("+")) {
    return `-${trimmedValue.slice(1)}`;
  }
  return `-${trimmedValue}`;
}

function forcePositiveAmountSign(value: string): string {
  const trimmedValue = value.trim();
  if (!trimmedValue) return trimmedValue;
  if (trimmedValue.startsWith("-")) {
    return `+${trimmedValue.slice(1)}`;
  }
  if (trimmedValue.startsWith("+")) {
    return trimmedValue;
  }
  return `+${trimmedValue}`;
}

/** An amount whose sign says whether it lowers or raises the total, so it's always shown. */
const signedAmount = (value: string, language: DocumentLanguage) =>
  formatDecimal(value, language, { signDisplay: "always" });

/**
 * Everything a layout needs beyond the parsed document itself. Every builder below
 * takes one of these rather than a stored row, so callers that hold a parsed
 * document (the type repository) can render without inventing a row.
 */
type DocumentRenderContext = {
  documentId: string;
  type: PublicTransmittedDocument["type"];
  documentTypeTitle: string;
};

type DocumentTemplateContext = RenderContext & { type: PublicTransmittedDocument["type"] };

const translatedTemplateData = <Labels>(
  { documentId, language, t, type }: DocumentTemplateContext,
  labels: Labels,
): TranslatedTemplateData<Labels> => ({
  language,
  labels,
  documentId,
  documentType: type,
  documentTypeLabel: getDocumentTypeLabel(t, type),
});

const isNonZero = (amount: string | null | undefined): amount is string =>
  amount != null && !new Decimal(amount).isZero();

export function buildBillingTemplateData(
  parsed: ParsedBillingDocument,
  context: DocumentTemplateContext,
): BillingTemplateData {
  const { language, t } = context;
  const documentNumber =
    ("invoiceNumber" in parsed ? parsed.invoiceNumber : parsed.creditNoteNumber) || null;
  const currency = parsed.currency;
  const regionNames = createRegionNames(language);
  const vatCategories = vatCategoryNames(t);
  const paymentMethods = paymentMeansNames(t);
  const amount = (value: string | null | undefined) => formatDecimal(value, language);
  const date = (value: string | null | undefined) => formatDocumentDate(value, language) || null;

  const party = (value: ParsedBillingDocument["seller"] | null | undefined): TemplateParty | null =>
    value
      ? {
          name: value.name ?? null,
          street: value.street || null,
          street2: value.street2 || null,
          postalZone: value.postalZone ?? null,
          city: value.city ?? null,
          country: regionDisplayName(regionNames, value.country),
          countryCode: value.country ?? null,
          enterpriseNumber: value.enterpriseNumber || null,
          vatNumber: value.vatNumber || null,
          taxRegistrationId: value.taxRegistrationId || null,
          email: value.email || null,
          phone: value.phone || null,
        }
      : null;

  type Adjustment = { amount: string; reason?: string | null; reasonCode?: string | null };
  const adjustments = (
    values: Adjustment[] | null | undefined,
    sign: (value: string) => string,
  ): TemplateAdjustment[] =>
    (values ?? []).map((value) => ({
      amount: signedAmount(sign(value.amount), language),
      reason: value.reason || value.reasonCode || null,
    }));

  const delivery = (): TemplateDelivery | null => {
    const { date: deliveryDate, location, locationIdentifier, recipientName } = parsed.delivery ?? {};
    const address = location
      ? [
          location.street,
          location.street2,
          [location.postalZone, location.city].filter(Boolean).join(" "),
          regionDisplayName(regionNames, location.country),
        ].filter(Boolean).join(", ")
      : null;
    const data = {
      date: date(deliveryDate),
      recipientName: recipientName || null,
      address: address || null,
      locationIdentifier: locationIdentifier
        ? [locationIdentifier.scheme, locationIdentifier.identifier].filter(Boolean).join(":")
        : null,
    };
    return Object.values(data).some(Boolean) ? data : null;
  };

  const lines = (parsed.lines ?? []).map((line, index): TemplateLine => {
    const unitCode = line.unitCode ?? "";
    const unitCodeName = unitCode ? unitName(t, unitCode) : "";
    const price = formatDecimal(line.netPriceAmount ?? "0", language);
    const baseQuantity = line.baseQuantity ?? "1";
    return {
      // Mustache has no index of its own
      "@indexPlusOne": index + 1,
      id: line.id || null,
      name: line.name ?? "",
      description: line.description || null,
      note: line.note || null,
      billingPeriod: formatDocumentPeriod(line.billingPeriod, language),
      sellerItemNumber: line.sellersId || null,
      buyerItemNumber: line.buyersId || null,
      properties: (line.additionalItemProperties ?? []).map(({ name, value }) => ({ name, value })),
      quantity: amount(line.quantity),
      unitCode,
      unitCodeName,
      netPriceAmount: new Decimal(baseQuantity).greaterThan(1)
        ? `${price}\u00A0/\u00A0${amount(baseQuantity)}\u00A0${unitCodeName}`
        : price,
      vatPercentage: formatPercentage(line.vat?.percentage, language),
      netAmount: amount(line.netAmount),
      discounts: adjustments(line.discounts, reverseAmountSign),
      surcharges: adjustments(line.surcharges, forcePositiveAmountSign),
    };
  });

  const { totals, vat } = parsed;
  const payableAmount = totals?.payableAmount ?? totals?.taxInclusiveAmount;

  const paymentMeans = (parsed.paymentMeans ?? []).map((payment): TemplatePaymentMeans => ({
    paymentMethodName: payment.name || codeName(paymentMethods, payment.paymentMethod) || t("Payment"),
    reference: payment.reference || null,
    iban: payment.iban || "",
    financialInstitutionBranch: payment.financialInstitutionBranch || null,
    mandateReference: payment.mandate?.reference || null,
  }));
  const paymentTerms = parsed.paymentTerms?.note?.trim() || null;

  const references = {
    invoiceReferences:
      ("invoiceReferences" in parsed ? (parsed.invoiceReferences ?? []) : [])
        .map(({ id, issueDate }) => (issueDate ? `${id} (${formatDocumentDate(issueDate, language)})` : id))
        .join(", ") || null,
    // Repeated as the document number by some senders, which says nothing more
    buyerReference: parsed.buyerReference !== documentNumber ? parsed.buyerReference || null : null,
    purchaseOrderReference: parsed.purchaseOrderReference || null,
    salesOrderReference: parsed.salesOrderReference || null,
    contractReference: parsed.contractReference || null,
    despatchReference: parsed.despatchReference || null,
  };

  return {
    ...translatedTemplateData(context, billingDocumentLabels(t)),
    documentNumber,
    issueDate: formatDocumentDate(parsed.issueDate, language),
    dueDate: "dueDate" in parsed ? date(parsed.dueDate) : null,
    billingPeriod: formatDocumentPeriod(parsed.billingPeriod, language),
    ...references,
    hasReferences: Object.values(references).some(Boolean),
    note: parsed.note || null,
    currency,
    seller: party(parsed.seller),
    buyer: party(parsed.buyer),
    delivery: delivery(),
    lines,
    discounts: adjustments(parsed.discounts, reverseAmountSign),
    surcharges: adjustments(parsed.surcharges, forcePositiveAmountSign),
    totals: totals
      ? {
          taxExclusiveAmount: amount(totals.taxExclusiveAmount),
          taxInclusiveAmount: amount(totals.taxInclusiveAmount),
          vatAmount: amount(vat?.totalVatAmount) || null,
          discountAmount: isNonZero(totals.discountAmount)
            ? signedAmount(reverseAmountSign(totals.discountAmount), language)
            : null,
          surchargeAmount: isNonZero(totals.surchargeAmount)
            ? signedAmount(forcePositiveAmountSign(totals.surchargeAmount), language)
            : null,
          payableAmount: payableAmount !== totals.taxInclusiveAmount ? amount(payableAmount) : null,
          paidAmount: isNonZero(totals.paidAmount) ? amount(totals.paidAmount) : null,
        }
      : null,
    vatSubtotals: (vat?.subtotals ?? []).map((subtotal) => ({
      taxableAmount: amount(subtotal.taxableAmount),
      vatAmount: amount(subtotal.vatAmount),
      category: subtotal.category,
      categoryName: codeName(vatCategories, subtotal.category),
      percentage: formatPercentage(subtotal.percentage, language),
      exemptionReasonCode: subtotal.exemptionReasonCode || null,
      exemptionReason: subtotal.exemptionReason || null,
      currency,
    })),
    paymentMeans,
    paymentTerms,
    hasPaymentInformation: paymentMeans.length > 0 || paymentTerms !== null,
  };
}

function buildMessageLevelResponseTemplateData(
  parsed: MessageLevelResponse,
  context: DocumentRenderContext,
): MessageLevelResponseTemplateData {
  const getResponseCodeLabel = (code: string): string => {
    switch (code) {
      case "AB":
        return "Message Acknowledgement";
      case "AP":
        return "Accepted";
      case "RE":
        return "Rejected";
      default:
        return code;
    }
  };

  return {
    documentId: context.documentId,
    documentType: context.type,
    documentTypeLabel: context.documentTypeTitle,
    responseId: parsed.id,
    issueDate: parsed.issueDate,
    responseCode: parsed.responseCode,
    responseCodeLabel: getResponseCodeLabel(parsed.responseCode),
    envelopeId: parsed.envelopeId,
    isAccepted: parsed.responseCode === "AP",
    isRejected: parsed.responseCode === "RE",
    isAcknowledgement: parsed.responseCode === "AB",
  };
}

function buildFranceCdarTemplateData(
  parsed: FranceCdar,
  context: DocumentRenderContext,
): FranceCdarTemplateData {
  const isNegative = parsed.statusCode === "210"
    || parsed.statusCode === "213"
    || parsed.statusCode === "221"
    || parsed.statusCode === "501"
    || parsed.statusCode === "601";
  const isWarning = parsed.statusCode === "206"
    || parsed.statusCode === "207"
    || parsed.statusCode === "208"
    || parsed.statusCode === "220";
  const isPositive = parsed.statusCode === "205"
    || parsed.statusCode === "209"
    || parsed.statusCode === "211"
    || parsed.statusCode === "212"
    || parsed.statusCode === "214";
  const isInfo = !isNegative && !isWarning && !isPositive;

  return {
    documentId: context.documentId,
    documentType: context.type,
    documentTypeLabel: context.documentTypeTitle,
    responseId: parsed.id,
    issueDate: parsed.issueDate,
    businessProcess: parsed.businessProcess,
    phase: parsed.phase,
    phaseLabel: parsed.phase === "305" ? "Transmission" : "Processing",
    senderRole: parsed.senderRole,
    senderRoleLabel: FRANCE_CDAR_ROLE_LABELS[parsed.senderRole],
    issuerRole: parsed.issuerRole,
    issuerRoleLabel: FRANCE_CDAR_ROLE_LABELS[parsed.issuerRole],
    issuerLegalId: parsed.issuerLegalId,
    issuerLegalIdScheme: parsed.issuerLegalIdScheme,
    recipientRole: parsed.recipientRole,
    recipientRoleLabel: FRANCE_CDAR_ROLE_LABELS[parsed.recipientRole],
    recipientLegalId: parsed.recipientLegalId,
    recipientLegalIdScheme: parsed.recipientLegalIdScheme,
    recipientElectronicAddress: parsed.recipientElectronicAddress,
    recipientElectronicAddressScheme:
      parsed.recipientElectronicAddressScheme,
    statusCode: parsed.statusCode,
    statusCodeLabel: FRANCE_CDAR_STATUS_LABELS[parsed.statusCode] ?? parsed.statusCode,
    invoiceId: parsed.invoiceId,
    invoiceIssueDate: parsed.invoiceIssueDate,
    sellerLegalId: parsed.sellerLegalId,
    sellerLegalIdScheme: parsed.sellerLegalIdScheme,
    reasonCode: parsed.reasonCode,
    reason: parsed.reason,
    reasonNote: parsed.reasonNote,
    hasReason: Boolean(parsed.reasonCode || parsed.reason || parsed.reasonNote),
    requestedActionCode: parsed.requestedActionCode,
    requestedActionLabel: parsed.requestedActionCode
      ? FRANCE_CDAR_REQUESTED_ACTION_LABELS[parsed.requestedActionCode]
      : undefined,
    requestedAction: parsed.requestedAction,
    hasRequestedAction: Boolean(parsed.requestedActionCode || parsed.requestedAction),
    isStatusOnLifecycleStatus:
      parsed.invoiceTypeCode === "305" || parsed.statusCode === "601",
    collectedAmounts: parsed.collectedAmounts,
    hasCollectedAmounts: Boolean(parsed.collectedAmounts?.length),
    isPositive,
    isNegative,
    isWarning,
    isInfo,
  };
}

export function buildFranceB2CReportTemplateData(
  parsed: FrenchB2CReport,
  context: DocumentRenderContext,
): FranceB2CReportTemplateData {
  const isSales = parsed.type === "sales";
  const currency = isSales ? parsed.currency : "EUR";

  return {
    documentId: context.documentId,
    documentType: context.type,
    documentTypeLabel: context.documentTypeTitle,
    reference: parsed.reference,
    reportTypeLabel: isSales ? "Daily sales" : "Daily payments received",
    dateLabel: isSales ? "Sales date" : "Payment date",
    date: parsed.date,
    actionLabel: FRANCE_B2C_REPORT_ACTION_LABELS[parsed.action],
    isSubmission: parsed.action === "submit",
    isCorrection: parsed.action === "correct",
    isCancellation: parsed.action === "cancel",
    isSales,
    isPayments: !isSales,
    currency,
    categoryLabel: isSales
      ? parsed.category === "goods"
        ? "Taxable goods"
        : "Taxable services"
      : undefined,
    transactionCount: isSales ? parsed.transactionCount : undefined,
    taxExclusiveAmount: isSales ? parsed.taxExclusiveAmount : undefined,
    taxAmount: isSales ? parsed.taxAmount : undefined,
    // The template renders one table per report type, so each breakdown is only
    // populated for the type it belongs to.
    salesVatBreakdown: isSales
      ? parsed.vatBreakdown.map((subtotal) => ({ ...subtotal, currency }))
      : [],
    paymentVatBreakdown: isSales ? [] : parsed.vatBreakdown,
  };
}

export function buildFranceB2BiReportTemplateData(
  parsed: StoredFrenchB2BiReport,
  context: DocumentRenderContext,
): FranceB2BiReportTemplateData {
  const isInvoice = parsed.type === "invoice";
  const currency = parsed.currency;

  return {
    documentId: context.documentId,
    documentType: context.type,
    documentTypeLabel: context.documentTypeTitle,
    reference: parsed.reference,
    reportTypeLabel: isInvoice
      ? "Cross-border invoice"
      : "Cross-border payment received",
    dateLabel: isInvoice ? "Issue date" : "Payment date",
    date: isInvoice ? parsed.issueDate : parsed.date,
    actionLabel: FRANCE_B2C_REPORT_ACTION_LABELS[parsed.action],
    isSubmission: parsed.action === "submit",
    isCorrection: parsed.action === "correct",
    isCancellation: parsed.action === "cancel",
    isInvoice,
    isPayment: !isInvoice,
    currency,
    issueDate: parsed.issueDate,
    documentKindLabel: isInvoice
      ? parsed.documentType === "creditNote"
        ? "Credit note"
        : "Invoice"
      : undefined,
    documentNumber: isInvoice ? parsed.documentNumber : undefined,
    billingMode: (isInvoice && parsed.billingMode) || undefined,
    invoiceNumber: isInvoice ? undefined : parsed.invoiceNumber,
    dueDate: (isInvoice && parsed.dueDate) || undefined,
    buyerName: isInvoice ? parsed.buyer.name : undefined,
    buyerScheme: (isInvoice && parsed.buyer.enterpriseNumberScheme) || undefined,
    buyerCompanyId: (isInvoice && parsed.buyer.enterpriseNumber) || undefined,
    buyerVatNumber: (isInvoice && parsed.buyer.vatNumber) || undefined,
    buyerCountry: isInvoice ? parsed.buyer.country : undefined,
    taxExclusiveAmount: isInvoice ? parsed.taxExclusiveAmount : undefined,
    taxAmount: isInvoice ? parsed.taxAmount : undefined,
    // The template renders one table per report type, so each breakdown is only
    // populated for the type it belongs to.
    invoiceVatBreakdown: isInvoice
      ? parsed.vatBreakdown.map((subtotal) => ({
          percentage: subtotal.percentage,
          taxableAmount: subtotal.taxableAmount,
          taxAmount: subtotal.taxAmount,
          category: subtotal.category,
          exemptionReason:
            subtotal.exemptionReason ?? subtotal.exemptionReasonCode ?? undefined,
          currency,
        }))
      : [],
    paymentVatBreakdown: isInvoice
      ? []
      : parsed.vatBreakdown.map((subtotal) => ({
          percentage: subtotal.percentage,
          amount: subtotal.amount,
          currency,
        })),
  };
}

/**
 * Whether a document has a layout to render to HTML or PDF. Callers that render
 * opportunistically (notification attachments, exports) should check this first.
 */
export function isRenderableDocumentType(type: StoredDocumentType): boolean {
  return type !== "unknown";
}

/**
 * Renders a billing document straight from its parsed form, for callers that
 * hold a document rather than a stored row (the type repository). The
 * entry points for a stored row are in stored-document-renderer.
 */
export async function renderBillingDocument<F extends "html" | "pdf">(
  parsed: ParsedBillingDocument,
  options: { format: F; pdfa?: boolean },
  context: DocumentTemplateContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    BILLING_DOCUMENT_TEMPLATE,
    buildBillingTemplateData(parsed, context),
    options,
  );
}

/**
 * Renders a Message Level Response from its parsed form. The counterpart of
 * renderBillingDocument for the MLR layout.
 */
export async function renderMessageLevelResponse<F extends "html" | "pdf">(
  parsed: MessageLevelResponse,
  options: { format: F; pdfa?: boolean },
  context: DocumentRenderContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    MESSAGE_LEVEL_RESPONSE_TEMPLATE,
    buildMessageLevelResponseTemplateData(parsed, context),
    options,
  );
}

// UNCL1001, the codes EN 16931 reads as a credit note; every other one is an invoice.
const CREDIT_NOTE_TYPE_CODES = new Set([
  "81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "532",
]);

// The code as the document carries it, with its name when its list has one.
function clarificationCode(clarification: InvoiceResponse["clarifications"][number]) {
  if (!clarification.code) return { code: null, codeLabel: "" };
  const entry = clarification.type
    ? findInvoiceResponseClarification(clarification.type, clarification.code)
    : undefined;
  return { code: entry?.code ?? clarification.code, codeLabel: entry?.name ?? "" };
}

function buildInvoiceResponseTemplateData(
  parsed: InvoiceResponse,
  context: DocumentRenderContext,
) {
  const formatIdentifier = (
    value: { scheme?: string | null; identifier: string } | null | undefined,
  ) => (value ? [value.scheme, value.identifier].filter(Boolean).join(":") : null);
  const party = (
    label: string,
    value: InvoiceResponse["seller"] | InvoiceResponse["sender"],
  ) => {
    if (!value) return [];
    const contact = "contact" in value ? value.contact : null;
    return [{
      label,
      name: value.name,
      electronicAddress:
        "electronicAddress" in value ? formatIdentifier(value.electronicAddress) : null,
      partyIdentifier: formatIdentifier(value.partyIdentifier),
      contact: contact
        ? [contact.name, contact.phone, contact.email].filter(Boolean).join(" · ") || null
        : null,
    }];
  };
  const status = parsed.status;
  const clarifications = parsed.clarifications.map((clarification) => ({
    typeLabel:
      clarification.type === "reason" ? "Reason"
      : clarification.type === "action" ? "Action"
      : null,
    ...clarificationCode(clarification),
    description: clarification.description ?? null,
    conditions: clarification.conditions.map((condition) => ({
      attributeId: condition.attributeId,
      description: condition.description ?? null,
    })),
  }));

  return {
    documentId: context.documentId,
    documentType: context.type,
    documentTypeLabel: context.documentTypeTitle,
    responseId: parsed.invoiceResponseNumber,
    issueDate: parsed.issueDate,
    issueTime: parsed.issueTime ?? null,
    note: parsed.note ?? null,
    responseCode: getInvoiceResponseStatusCodeByKey(status),
    responseCodeLabel: findInvoiceResponseStatus(status)?.name ?? status,
    effectiveDate: parsed.effectiveDate ?? null,
    isPositive: status === "accepted" || status === "paid",
    isNegative: status === "rejected",
    isPending: status === "under_query" || status === "conditionally_accepted",
    isNeutral: status === "acknowledged" || status === "in_process",
    referenceLabel:
      CREDIT_NOTE_TYPE_CODES.has(parsed.documentReference.documentTypeCode.trim())
        ? "Credit note"
        : "Invoice",
    referenceId: parsed.documentReference.id,
    referenceIssueDate: parsed.documentReference.issueDate ?? null,
    hasClarifications: clarifications.length > 0,
    clarifications,
    parties: [
      ...party("Sender", parsed.sender),
      ...party("Receiver", parsed.receiver),
      ...party("Buyer", parsed.buyer),
      ...party("Seller", parsed.seller),
    ],
  };
}

/** Renders an Invoice Response from its parsed form. */
export async function renderInvoiceResponse<F extends "html" | "pdf">(
  parsed: InvoiceResponse,
  options: { format: F; pdfa?: boolean },
  context: DocumentRenderContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    INVOICE_RESPONSE_TEMPLATE,
    buildInvoiceResponseTemplateData(parsed, context),
    options,
  );
}

/** Renders a French Invoicing CDAR from its parsed form. */
export async function renderFranceCdar<F extends "html" | "pdf">(
  parsed: FranceCdar,
  options: { format: F; pdfa?: boolean },
  context: DocumentRenderContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    FRANCE_CDAR_TEMPLATE,
    buildFranceCdarTemplateData(parsed, context),
    options,
  );
}

/**
 * Renders a French B2C sales or payment report from its parsed form. The report
 * type comes from the document itself; `context.type` only picks the heading.
 */
export async function renderFranceB2CReport<F extends "html" | "pdf">(
  parsed: FrenchB2CReport,
  options: { format: F; pdfa?: boolean },
  context: DocumentRenderContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    FRANCE_B2C_REPORT_TEMPLATE,
    buildFranceB2CReportTemplateData(parsed, context),
    options,
  );
}

export async function renderFranceB2BiReport<F extends "html" | "pdf">(
  parsed: StoredFrenchB2BiReport,
  options: { format: F; pdfa?: boolean },
  context: DocumentRenderContext,
): Promise<F extends "pdf" ? Buffer : string> {
  return renderTemplate(
    FRANCE_B2BI_REPORT_TEMPLATE,
    buildFranceB2BiReportTemplateData(parsed, context),
    options,
  );
}

/**
 * The one place the format option is turned into renderTailwindTemplate's flags,
 * so every layout treats `pdfa` and the preview flag identically.
 */
async function renderTemplate<F extends "html" | "pdf">(
  template: string,
  data: object,
  options: { format: F; pdfa?: boolean },
): Promise<F extends "pdf" ? Buffer : string> {
  const isPdf = options.format === "pdf";
  const rendered = await renderTailwindTemplate(template, data, {
    preview: !isPdf,
    pdfa: isPdf ? options.pdfa : undefined,
  });
  return (isPdf ? rendered : rendered.toString()) as F extends "pdf"
    ? Buffer
    : string;
}

/**
 * Sends a rendered document as HTML that can't act in the app's origin. Its text comes from
 * whoever sent the document, so besides the template's escaping, the policy allows only the inline
 * styles the render carries, and `sandbox` gives it an opaque origin in which no script runs
 * (Content Security Policy Level 3, section 6.3.2).
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox
 * @see https://www.w3.org/TR/CSP3/#directive-sandbox
 */
export const documentHtmlResponse = (c: Context, html: string) => {
  c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");

  return c.html(html);
};
