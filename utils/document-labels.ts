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
