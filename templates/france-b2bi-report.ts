import { COLUMNS, documentPage, fact, footnote, heading, reportHeader, section, table } from "@peppol/templates/document-page";

/** A name and value that is left out when there is no value. */
const optionalFact = (label: string, field: string, value = `{{${field}}}`) => `
        {{#${field}}}${fact(label, value)}
        {{/${field}}}`;

export const FRANCE_B2BI_REPORT_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{reference}}",
  body: `${reportHeader()}
    {{#isInvoice}}${section(`
      ${heading("{{labels.reportedDocument}}")}
      <div class="${COLUMNS} gap-y-3">${[
        fact("{{labels.document}}", "{{documentKindLabel}} {{documentNumber}}"),
        fact("{{labels.issueDate}}", "{{issueDate}}"),
        optionalFact("{{labels.dueDate}}", "dueDate"),
        optionalFact("{{labels.invoicingFramework}}", "billingMode"),
        fact("{{labels.totalExcludingVat}}", "{{taxExclusiveAmount}} {{currency}}"),
        fact("{{labels.totalVat}}", "{{taxAmount}} {{currency}}"),
      ].join("")}
      </div>`)}${section(`
      ${heading("{{labels.buyer}}")}
      <div class="${COLUMNS} gap-y-3">${[
        fact("{{labels.name}}", "{{buyerName}}"),
        fact("{{labels.country}}", "{{buyerCountry}}"),
        optionalFact("{{labels.companyNumber}}", "buyerCompanyId", "{{#buyerScheme}}{{buyerScheme}}:{{/buyerScheme}}{{buyerCompanyId}}"),
        optionalFact("{{labels.vatNumber}}", "buyerVatNumber"),
      ].join("")}
      </div>`)}${section(`
      ${heading("{{labels.vatBreakdown}}")}${table("invoiceVatBreakdown", [
        { label: "{{labels.vatRate}}", value: "{{percentage}}" },
        {
          label: "{{labels.category}}",
          value: `{{category}}{{#exemptionReason}}<p class="text-[11px] text-neutral-600">{{exemptionReason}}</p>{{/exemptionReason}}`,
        },
        { label: "{{labels.taxableAmount}}", value: "{{taxableAmount}} {{currency}}", numeric: true },
        { label: "{{labels.vatAmount}}", value: "{{taxAmount}} {{currency}}", numeric: true },
      ])}`)}
    {{/isInvoice}}
    {{#isPayment}}${section(`
      ${heading("{{labels.paymentReceived}}")}
      <div class="mb-3 ${COLUMNS} gap-y-3">${[
        fact("{{labels.invoice}}", "{{invoiceNumber}}"),
        fact("{{labels.invoiceIssueDate}}", "{{issueDate}}"),
      ].join("")}
      </div>${table("paymentVatBreakdown", [
        { label: "{{labels.vatRate}}", value: "{{percentage}}" },
        { label: "{{labels.amountIncludingVat}}", value: "{{amount}} {{currency}}", numeric: true },
      ])}`)}
    {{/isPayment}}${footnote("{{labels.filingNotice}}")}`,
});
