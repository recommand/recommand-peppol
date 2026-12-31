import type { TranslationFunction } from "@core/lib/translations";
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
