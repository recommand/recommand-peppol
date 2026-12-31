import { COLUMNS, documentPage, fact, footnote, heading, reportHeader, section, table } from "@peppol/templates/document-page";

export const FRANCE_B2C_REPORT_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{reference}}",
  body: `${reportHeader()}
    {{#isSales}}${section(`
      ${heading("{{labels.dailyTotals}}")}
      <div class="${COLUMNS} gap-y-3">${[
        fact("{{labels.category}}", "{{categoryLabel}}"),
        fact("{{labels.transactions}}", "{{transactionCount}}"),
        fact("{{labels.totalExcludingVat}}", "{{taxExclusiveAmount}} {{currency}}"),
        fact("{{labels.totalVat}}", "{{taxAmount}} EUR"),
      ].join("")}
      </div>`)}${section(`
      ${heading("{{labels.vatBreakdown}}")}${table("salesVatBreakdown", [
        { label: "{{labels.vatRate}}", value: "{{percentage}}" },
        { label: "{{labels.taxableAmount}}", value: "{{taxableAmount}} {{currency}}", numeric: true },
        { label: "{{labels.vatAmount}}", value: "{{taxAmount}} EUR", numeric: true },
      ])}`)}
    {{/isSales}}
    {{#isPayments}}${section(`
      ${heading("{{labels.paymentsReceived}}")}${table("paymentVatBreakdown", [
        { label: "{{labels.vatRate}}", value: "{{percentage}}" },
        { label: "{{labels.amountIncludingVat}}", value: "{{amount}} EUR", numeric: true },
      ])}`)}${footnote("{{labels.cashBasisNotice}}")}
    {{/isPayments}}${footnote("{{labels.filingNotice}}")}`,
});
