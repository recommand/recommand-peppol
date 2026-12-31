import type { TranslationFunction } from "@core/lib/translations";
import type {
  FranceCdarRequestedActionCode,
  FranceCdarRoleCode,
  FranceCdarStatusCode,
} from "@peppol/utils/parsing/france-cdar/schemas";
import type {
  InvoiceResponseActionKey,
  InvoiceResponseReasonKey,
  InvoiceResponseStatusKey,
} from "@peppol/utils/invoice-responses";
import type { VatCategory } from "@peppol/utils/parsing/invoice/schemas";
import { getUnitCodeName } from "@peppol/utils/unit-codes";

/**
 * The code lists rendered documents show, by code. The names are written as `t("…")` calls so
 * the translation analyzer sees them. A code that isn't listed keeps its English name, or the
 * code itself, through `codeName`.
 */
export const codeName = (names: Record<string, string>, code: string, fallback: string = code): string =>
  Object.hasOwn(names, code) ? names[code]! : fallback;

export const vatCategoryNames = (t: TranslationFunction): Record<VatCategory, string> => ({
  AE: t("Vat Reverse Charge"),
  E: t("Exempt from Tax"),
  S: t("Standard rate"),
  Z: t("Zero rated goods"),
  G: t("Free export item, VAT not charged"),
  O: t("Services outside scope of tax"),
  K: t("VAT exempt for EEA intra-community supply"),
  L: t("Canary Islands general indirect tax"),
  M: t("Tax for production, services and importation in Ceuta and Melilla"),
  B: t("Transferred (VAT), In Italy"),
});

export const paymentMeansNames = (t: TranslationFunction): Record<string, string> => ({
  cash: t("In cash"),
  credit_transfer: t("Credit transfer"),
  debit_transfer: t("Debit transfer"),
  bank_card: t("Bank card"),
  credit_card: t("Credit card"),
  debit_card: t("Debit card"),
  sepa_credit_transfer: t("SEPA credit transfer"),
  sepa_direct_debit: t("SEPA direct debit"),
});

/** The units invoices commonly use, out of the more than two thousand a document may state. */
export const commonUnitNames = (t: TranslationFunction): Record<string, string> => ({
  C62: t("unit"),
  XUN: t("unit"),
  H87: t("piece"),
  XPP: t("piece"),
  EA: t("each"),
  NAR: t("articles"),
  SET: t("set"),
  PR: t("pair"),
  DZN: t("dozen"),
  CEN: t("hundred"),
  MIL: t("thousand"),
  SEC: t("second"),
  MIN: t("minute"),
  HUR: t("hour"),
  DAY: t("day"),
  E49: t("working day"),
  WEE: t("week"),
  MON: t("month"),
  QAN: t("quarter"),
  ANN: t("year"),
  GRM: t("gram"),
  KGM: t("kilogram"),
  TNE: t("tonne"),
  MLT: t("millilitre"),
  LTR: t("litre"),
  HLT: t("hectolitre"),
  MMT: t("millimetre"),
  CMT: t("centimetre"),
  MTR: t("metre"),
  LM: t("linear metre"),
  KMT: t("kilometre"),
  MTK: t("square metre"),
  MTQ: t("cubic metre"),
  KWT: t("kilowatt"),
  KWH: t("kilowatt hour"),
  MWH: t("megawatt hour"),
  "4L": t("megabyte"),
  E34: t("gigabyte"),
  P1: t("percent"),
  LS: t("lump sum"),
  E48: t("service unit"),
  E51: t("job"),
  ACT: t("activity"),
  IE: t("person"),
  XBX: t("box"),
  XCT: t("carton"),
  XPK: t("package"),
  XPA: t("packet"),
  XPC: t("parcel"),
  XBG: t("bag"),
  XPX: t("pallet"),
  XRO: t("roll"),
  XST: t("sheet"),
  ZZ: t("mutually defined"),
});

export const unitName = (t: TranslationFunction, code: string): string =>
  codeName(commonUnitNames(t), code, getUnitCodeName(code));

export const invoiceResponseStatusNames = (t: TranslationFunction): Record<InvoiceResponseStatusKey, string> => ({
  acknowledged: t("Acknowledged"),
  in_process: t("In process"),
  under_query: t("Under query"),
  conditionally_accepted: t("Conditionally accepted"),
  rejected: t("Rejected"),
  accepted: t("Accepted"),
  paid: t("Paid"),
});

export const invoiceResponseReasonNames = (t: TranslationFunction): Record<InvoiceResponseReasonKey, string> => ({
  no_issue: t("No issue"),
  references_incorrect: t("References incorrect"),
  legal_information_incorrect: t("Legal information incorrect"),
  receiver_unknown: t("Receiver unknown"),
  item_quality_insufficient: t("Item quality insufficient"),
  delivery_issues: t("Delivery issues"),
  prices_incorrect: t("Prices incorrect"),
  quantity_incorrect: t("Quantity incorrect"),
  items_incorrect: t("Items incorrect"),
  payment_terms_incorrect: t("Payment terms incorrect"),
  not_recognized: t("Not recognized"),
  finance_incorrect: t("Finance incorrect"),
  partially_paid: t("Partially paid"),
  other: t("Other"),
});

export const invoiceResponseActionNames = (t: TranslationFunction): Record<InvoiceResponseActionKey, string> => ({
  no_action_required: t("No action required"),
  provide_information: t("Provide information"),
  issue_new_invoice: t("Issue new invoice"),
  credit_fully: t("Credit fully"),
  credit_partially: t("Credit partially"),
  credit_the_amount: t("Credit the amount"),
  other: t("Other"),
});

export const messageLevelResponseCodeNames = (t: TranslationFunction): Record<string, string> => ({
  AB: t("Message Acknowledgement"),
  AP: t("Accepted"),
  RE: t("Rejected"),
});

export const reportActionNames = (t: TranslationFunction): Record<"submit" | "correct" | "cancel", string> => ({
  submit: t("Submission"),
  correct: t("Correction"),
  cancel: t("Cancellation"),
});

/**
 * The French translations are the names AFNOR XP Z12-012 gives the statuses and roles, not
 * translations of these English ones.
 */
export const franceCdarStatusNames = (t: TranslationFunction): Record<FranceCdarStatusCode, string> => ({
  "200": t("Submitted"),
  "201": t("Issued"),
  "202": t("Received by the platform"),
  "203": t("Made available"),
  "204": t("In hand"),
  "205": t("Approved"),
  "206": t("Partially approved"),
  "207": t("In dispute"),
  "208": t("Suspended"),
  "209": t("Completed"),
  "210": t("Refused"),
  "211": t("Payment sent"),
  "212": t("Payment received"),
  "213": t("Rejected by the platform"),
  "214": t("Endorsed"),
  "220": t("Cancelled"),
  "221": t("Routing error"),
  "224": t("Direct payment requested"),
  "225": t("Factored"),
  "226": t("Factored (confidential)"),
  "227": t("Account to pay changed"),
  "228": t("No longer factored"),
  "501": t("Inadmissible"),
  "601": t("Lifecycle status rejected"),
});

export const franceCdarRoleNames = (t: TranslationFunction): Record<FranceCdarRoleCode, string> => ({
  BY: t("Buyer"),
  AB: t("Buyer's agent or representative"),
  DL: t("Factor"),
  SE: t("Seller"),
  SR: t("Seller's agent"),
  WK: t("Platform or dematerialisation operator"),
  DFH: t("French public invoicing portal (PPF)"),
  PE: t("Payee"),
  PR: t("Payer"),
  II: t("Invoicer"),
  IV: t("Invoicee"),
});

export const franceCdarRequestedActionNames = (
  t: TranslationFunction,
): Record<FranceCdarRequestedActionCode, string> => ({
  NOA: t("No action required"),
  PIN: t("Provide the missing information"),
  NIN: t("Issue a corrected invoice"),
  CNF: t("Issue a credit note for the full invoice"),
  CNP: t("Issue a partial credit note"),
  CNA: t("Repay the amount paid"),
  OTH: t("Other"),
});
