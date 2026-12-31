import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import { BILLING_DOCUMENT_TEMPLATE } from "@peppol/templates/billing-document";
import { FRANCE_CDAR_TEMPLATE } from "@peppol/templates/france-cdar";
import { INVOICE_RESPONSE_TEMPLATE } from "@peppol/templates/invoice-response";
import { MESSAGE_LEVEL_RESPONSE_TEMPLATE } from "@peppol/templates/message-level-response";
import type { FranceCdar } from "@peppol/utils/parsing/france-cdar/schemas";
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
import type { TranslationFunction } from "@core/lib/translations";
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
  franceCdarRequestedActionNames,
  franceCdarRoleNames,
  franceCdarStatusNames,
  invoiceResponseActionNames,
  invoiceResponseReasonNames,
  invoiceResponseStatusNames,
  messageLevelResponseCodeNames,
  paymentMeansNames,
  reportActionNames,
  unitName,
  vatCategoryNames,
} from "@peppol/utils/document-code-lists";
import {
  billingDocumentLabels,
  franceB2BiReportLabels,
  franceB2CReportLabels,
  franceCdarLabels,
  invoiceResponseLabels,
  messageLevelResponseLabels,
} from "@peppol/utils/document-labels";
import {
  findInvoiceResponseClarification,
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

type MessageLevelResponseTemplateData = TranslatedTemplateData<ReturnType<typeof messageLevelResponseLabels>> & {
  responseId: string;
  issueDate: string;
  responseCode: string;
  responseCodeLabel: string;
  envelopeId: string;
  isAccepted: boolean;
  isRejected: boolean;
  isAcknowledgement: boolean;
};

type FranceCdarTemplateData = TranslatedTemplateData<ReturnType<typeof franceCdarLabels>> & {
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
  collectedAmounts?: { amount: string; currency: string; vatPercent: string }[];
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

type FranceB2CReportTemplateData = TranslatedTemplateData<ReturnType<typeof franceB2CReportLabels>> & {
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
  transactionCount?: string;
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

type FranceB2BiReportTemplateData = TranslatedTemplateData<ReturnType<typeof franceB2BiReportLabels>> & {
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

export function buildMessageLevelResponseTemplateData(
  parsed: MessageLevelResponse,
  context: DocumentTemplateContext,
): MessageLevelResponseTemplateData {
  return {
    ...translatedTemplateData(context, messageLevelResponseLabels(context.t)),
    responseId: parsed.id,
    issueDate: formatDocumentDate(parsed.issueDate, context.language),
    responseCode: parsed.responseCode,
    responseCodeLabel: codeName(messageLevelResponseCodeNames(context.t), parsed.responseCode),
    envelopeId: parsed.envelopeId,
    isAccepted: parsed.responseCode === "AP",
    isRejected: parsed.responseCode === "RE",
    isAcknowledgement: parsed.responseCode === "AB",
  };
}

export function buildFranceCdarTemplateData(
  parsed: FranceCdar,
  context: DocumentTemplateContext,
): FranceCdarTemplateData {
  const { language, t } = context;
  const roles = franceCdarRoleNames(t);
  const isStatusOnLifecycleStatus = parsed.invoiceTypeCode === "305" || parsed.statusCode === "601";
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
    ...translatedTemplateData(context, franceCdarLabels(t, isStatusOnLifecycleStatus)),
    responseId: parsed.id,
    issueDate: formatDocumentDate(parsed.issueDate, language),
    businessProcess: parsed.businessProcess,
    phase: parsed.phase,
    phaseLabel: parsed.phase === "305" ? t("Transmission") : t("Processing"),
    senderRole: parsed.senderRole,
    senderRoleLabel: codeName(roles, parsed.senderRole),
    issuerRole: parsed.issuerRole,
    issuerRoleLabel: codeName(roles, parsed.issuerRole),
    issuerLegalId: parsed.issuerLegalId,
    issuerLegalIdScheme: parsed.issuerLegalIdScheme,
    recipientRole: parsed.recipientRole,
    recipientRoleLabel: codeName(roles, parsed.recipientRole),
    recipientLegalId: parsed.recipientLegalId,
    recipientLegalIdScheme: parsed.recipientLegalIdScheme,
    recipientElectronicAddress: parsed.recipientElectronicAddress,
    recipientElectronicAddressScheme:
      parsed.recipientElectronicAddressScheme,
    statusCode: parsed.statusCode,
    statusCodeLabel: codeName(franceCdarStatusNames(t), parsed.statusCode),
    invoiceId: parsed.invoiceId,
    invoiceIssueDate: formatDocumentDate(parsed.invoiceIssueDate, language) || undefined,
    sellerLegalId: parsed.sellerLegalId,
    sellerLegalIdScheme: parsed.sellerLegalIdScheme,
    reasonCode: parsed.reasonCode,
    reason: parsed.reason,
    reasonNote: parsed.reasonNote,
    hasReason: Boolean(parsed.reasonCode || parsed.reason || parsed.reasonNote),
    requestedActionCode: parsed.requestedActionCode,
    requestedActionLabel: parsed.requestedActionCode
      ? codeName(franceCdarRequestedActionNames(t), parsed.requestedActionCode)
      : undefined,
    requestedAction: parsed.requestedAction,
    hasRequestedAction: Boolean(parsed.requestedActionCode || parsed.requestedAction),
    isStatusOnLifecycleStatus,
    collectedAmounts: parsed.collectedAmounts?.map((collected) => ({
      amount: formatDecimal(collected.amount, language),
      currency: collected.currency,
      vatPercent: formatPercentage(collected.vatPercent, language),
    })),
    hasCollectedAmounts: Boolean(parsed.collectedAmounts?.length),
    isPositive,
    isNegative,
    isWarning,
    isInfo,
  };
}

export function buildFranceB2CReportTemplateData(
  parsed: FrenchB2CReport,
  context: DocumentTemplateContext,
): FranceB2CReportTemplateData {
  const { language, t } = context;
  const amount = (value: string | null | undefined) => formatDecimal(value, language);
  const isSales = parsed.type === "sales";
  const currency = isSales ? parsed.currency : "EUR";

  return {
    ...translatedTemplateData(context, franceB2CReportLabels(t)),
    reference: parsed.reference,
    reportTypeLabel: isSales ? t("Daily sales") : t("Daily payments received"),
    dateLabel: isSales ? t("Sales date") : t("Payment date"),
    date: formatDocumentDate(parsed.date, language),
    actionLabel: reportActionNames(t)[parsed.action],
    isSubmission: parsed.action === "submit",
    isCorrection: parsed.action === "correct",
    isCancellation: parsed.action === "cancel",
    isSales,
    isPayments: !isSales,
    currency,
    categoryLabel: isSales
      ? parsed.category === "goods"
        ? t("Taxable goods")
        : t("Taxable services")
      : undefined,
    transactionCount: isSales ? formatDecimal(parsed.transactionCount, language) : undefined,
    taxExclusiveAmount: isSales ? amount(parsed.taxExclusiveAmount) : undefined,
    taxAmount: isSales ? amount(parsed.taxAmount) : undefined,
    // The template renders one table per report type, so each breakdown is only
    // populated for the type it belongs to.
    salesVatBreakdown: isSales
      ? parsed.vatBreakdown.map((subtotal) => ({
          percentage: formatPercentage(subtotal.percentage, language),
          taxableAmount: amount(subtotal.taxableAmount),
          taxAmount: amount(subtotal.taxAmount),
          currency,
        }))
      : [],
    paymentVatBreakdown: isSales
      ? []
      : parsed.vatBreakdown.map((subtotal) => ({
          percentage: formatPercentage(subtotal.percentage, language),
          amount: amount(subtotal.amount),
        })),
  };
}

export function buildFranceB2BiReportTemplateData(
  parsed: StoredFrenchB2BiReport,
  context: DocumentTemplateContext,
): FranceB2BiReportTemplateData {
  const { language, t } = context;
  const amount = (value: string | null | undefined) => formatDecimal(value, language);
  const isInvoice = parsed.type === "invoice";
  const currency = parsed.currency;

  return {
    ...translatedTemplateData(context, franceB2BiReportLabels(t)),
    reference: parsed.reference,
    reportTypeLabel: isInvoice
      ? t("Cross-border invoice")
      : t("Cross-border payment received"),
    dateLabel: isInvoice ? t("Issue date") : t("Payment date"),
    date: formatDocumentDate(isInvoice ? parsed.issueDate : parsed.date, language),
    actionLabel: reportActionNames(t)[parsed.action],
    isSubmission: parsed.action === "submit",
    isCorrection: parsed.action === "correct",
    isCancellation: parsed.action === "cancel",
    isInvoice,
    isPayment: !isInvoice,
    currency,
    issueDate: formatDocumentDate(parsed.issueDate, language),
    documentKindLabel: isInvoice
      ? parsed.documentType === "creditNote"
        ? t("Credit note")
        : t("Invoice")
      : undefined,
    documentNumber: isInvoice ? parsed.documentNumber : undefined,
    billingMode: (isInvoice && parsed.billingMode) || undefined,
    invoiceNumber: isInvoice ? undefined : parsed.invoiceNumber,
    dueDate: (isInvoice && formatDocumentDate(parsed.dueDate, language)) || undefined,
    buyerName: isInvoice ? parsed.buyer.name : undefined,
    buyerScheme: (isInvoice && parsed.buyer.enterpriseNumberScheme) || undefined,
    buyerCompanyId: (isInvoice && parsed.buyer.enterpriseNumber) || undefined,
    buyerVatNumber: (isInvoice && parsed.buyer.vatNumber) || undefined,
    buyerCountry: isInvoice
      ? regionDisplayName(createRegionNames(language), parsed.buyer.country)
      : undefined,
    taxExclusiveAmount: isInvoice ? amount(parsed.taxExclusiveAmount) : undefined,
    taxAmount: isInvoice ? amount(parsed.taxAmount) : undefined,
    // The template renders one table per report type, so each breakdown is only
    // populated for the type it belongs to.
    invoiceVatBreakdown: isInvoice
      ? parsed.vatBreakdown.map((subtotal) => ({
          percentage: formatPercentage(subtotal.percentage, language),
          taxableAmount: amount(subtotal.taxableAmount),
          taxAmount: amount(subtotal.taxAmount),
          category: codeName(vatCategoryNames(t), subtotal.category),
          exemptionReason:
            subtotal.exemptionReason ?? subtotal.exemptionReasonCode ?? undefined,
          currency,
        }))
      : [],
    paymentVatBreakdown: isInvoice
      ? []
      : parsed.vatBreakdown.map((subtotal) => ({
          percentage: formatPercentage(subtotal.percentage, language),
          amount: amount(subtotal.amount),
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
 * entry points for a stored row are in stored-document-renderer. A `template` replaces the
 * built-in layout and is given the same data; one with anything in it that can't be rendered
 * is refused with an `InvalidTemplateError`.
 */
export async function renderBillingDocument<F extends "html" | "pdf">(
  parsed: ParsedBillingDocument,
  options: { format: F; pdfa?: boolean; template?: string },
  context: DocumentTemplateContext,
): Promise<F extends "pdf" ? Buffer : string> {
  const { template, ...format } = options;
  return renderTemplate(
    template ?? BILLING_DOCUMENT_TEMPLATE,
    buildBillingTemplateData(parsed, context),
    { ...format, strict: template !== undefined },
  );
}

/**
 * Renders a Message Level Response from its parsed form. The counterpart of
 * renderBillingDocument for the MLR layout.
 */
export async function renderMessageLevelResponse<F extends "html" | "pdf">(
  parsed: MessageLevelResponse,
  options: { format: F; pdfa?: boolean },
  context: DocumentTemplateContext,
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
function clarificationCode(
  clarification: InvoiceResponse["clarifications"][number],
  t: TranslationFunction,
) {
  if (!clarification.code) return { code: null, codeLabel: "" };
  const entry = clarification.type
    ? findInvoiceResponseClarification(clarification.type, clarification.code)
    : undefined;
  if (!entry) return { code: clarification.code, codeLabel: "" };
  const names = clarification.type === "action" ? invoiceResponseActionNames(t) : invoiceResponseReasonNames(t);
  return { code: entry.code, codeLabel: codeName(names, entry.key, entry.name) };
}

export function buildInvoiceResponseTemplateData(
  parsed: InvoiceResponse,
  context: DocumentTemplateContext,
) {
  const { language, t } = context;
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
      clarification.type === "reason" ? t("Reason")
      : clarification.type === "action" ? t("Action")
      : null,
    ...clarificationCode(clarification, t),
    description: clarification.description ?? null,
    conditions: clarification.conditions.map((condition) => ({
      attributeId: condition.attributeId,
      description: condition.description ?? null,
    })),
  }));

  return {
    ...translatedTemplateData(context, invoiceResponseLabels(t)),
    responseId: parsed.invoiceResponseNumber,
    issueDate: formatDocumentDate(parsed.issueDate, language),
    issueTime: parsed.issueTime ?? null,
    note: parsed.note ?? null,
    responseCode: getInvoiceResponseStatusCodeByKey(status),
    responseCodeLabel: codeName(invoiceResponseStatusNames(t), status),
    effectiveDate: formatDocumentDate(parsed.effectiveDate, language) || null,
    isPositive: status === "accepted" || status === "paid",
    isNegative: status === "rejected",
    isPending: status === "under_query" || status === "conditionally_accepted",
    isNeutral: status === "acknowledged" || status === "in_process",
    referenceLabel:
      CREDIT_NOTE_TYPE_CODES.has(parsed.documentReference.documentTypeCode.trim())
        ? t("Credit note")
        : t("Invoice"),
    referenceId: parsed.documentReference.id,
    referenceIssueDate: formatDocumentDate(parsed.documentReference.issueDate, language) || null,
    hasClarifications: clarifications.length > 0,
    clarifications,
    parties: [
      ...party(t("Sender"), parsed.sender),
      ...party(t("Receiver"), parsed.receiver),
      ...party(t("Buyer"), parsed.buyer),
      ...party(t("Seller"), parsed.seller),
    ],
  };
}

/** Renders an Invoice Response from its parsed form. */
export async function renderInvoiceResponse<F extends "html" | "pdf">(
  parsed: InvoiceResponse,
  options: { format: F; pdfa?: boolean },
  context: DocumentTemplateContext,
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
  context: DocumentTemplateContext,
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
  context: DocumentTemplateContext,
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
  context: DocumentTemplateContext,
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
  options: { format: F; pdfa?: boolean; strict?: boolean },
): Promise<F extends "pdf" ? Buffer : string> {
  const isPdf = options.format === "pdf";
  const rendered = await renderTailwindTemplate(template, data, {
    preview: !isPdf,
    pdfa: isPdf ? options.pdfa : undefined,
    strict: options.strict,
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
