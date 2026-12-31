import { COLUMNS, documentHeader, documentPage, fact, heading } from "@peppol/templates/document-page";

const headerDate = (name: "issueDate" | "dueDate" | "billingPeriod", label: string) => `
        <dt class="text-neutral-600">{{labels.${label}}}</dt>
        <dd class="text-right">{{${name}}}</dd>`;

const partyDetail = (name: string, label = "") =>
  `{{#${name}}}<p class="text-[11px] text-neutral-600">${label && `{{labels.${label}}} `}{{${name}}}</p>{{/${name}}}`;

const party = (name: "seller" | "buyer") => `
      <div>
        <p class="text-[11px] text-neutral-600">{{labels.${name}}}</p>
        {{#${name}}}
          <p class="mb-0.5 text-[15px] font-bold leading-snug break-words">{{name}}</p>
          {{#street}}<p>{{street}}</p>{{/street}}
          {{#street2}}<p>{{street2}}</p>{{/street2}}
          <p>{{postalZone}} {{city}}</p>
          <p>{{country}}</p>
          <div class="mt-1.5 break-words">
            ${partyDetail("enterpriseNumber", "enterpriseNumber")}
            ${partyDetail("vatNumber", "vatNumber")}
            ${name === "seller" ? partyDetail("taxRegistrationId") : ""}
            ${partyDetail("email")}
            ${partyDetail("phone")}
          </div>
        {{/${name}}}
        {{^${name}}}<p>-</p>{{/${name}}}
      </div>`;

const reference = (name: string) =>
  `
        {{#${name}}}${fact(`{{labels.${name}}}`, `{{${name}}}`)}
        {{/${name}}}`;

const lineDetail = (name: string) => `{{#${name}}}<span>{{labels.${name}}} {{${name}}}</span>{{/${name}}}`;

const lineAdjustment = (list: "discounts" | "surcharges", label: "discount" | "surcharge") => `
              {{#${list}}}
                <p>{{labels.${label}}} <span class="whitespace-nowrap">{{amount}} {{currency}}</span>{{#reason}} ({{reason}}){{/reason}}</p>
              {{/${list}}}`;

/** As wide as its text up to `max`, and wrapped from there, which leaves the rest of the row to the description. */
const capped = (max: string, text: string) => `<div class="w-max ${max} break-words">${text}</div>`;

const totalRow = (label: string, amount: string) => `
          <div class="flex justify-between gap-6 py-1">
            <span>${label}</span>
            <span class="whitespace-nowrap">${amount} {{currency}}</span>
          </div>`;

const totalAdjustment = (
  total: "discountAmount" | "surchargeAmount",
  list: "discounts" | "surcharges",
  label: "discount" | "surcharge",
) => `
          {{#${list}}}${totalRow(`{{labels.${label}}}{{#reason}} <span class="text-neutral-600">{{reason}}</span>{{/reason}}`, "{{amount}}")}
          {{/${list}}}
          {{^${list}}}{{#totals.${total}}}${totalRow(`{{labels.${label}}}`, `{{totals.${total}}}`)}
          {{/totals.${total}}}{{/${list}}}`;

/** The amount the document comes down to, the one thing on the page as prominent as its title. */
const finalAmount = (label: string, amount: string) => `
          <div class="mt-2 pt-3 flex flex-wrap items-baseline justify-between gap-x-6 border-t-2 border-neutral-900 font-bold">
            <span>{{labels.${label}}}</span>
            <span class="text-[22px] leading-tight whitespace-nowrap">{{totals.${amount}}} {{currency}}</span>
          </div>`;

const paymentDetail = (name: string, label: string) => `
            {{#${name}}}
              <p><span class="text-neutral-600">{{labels.${label}}}</span> <span class="break-words">{{${name}}}</span></p>
            {{/${name}}}`;

export const BILLING_DOCUMENT_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{#documentNumber}}{{documentNumber}}{{/documentNumber}}",
  body: `${documentHeader({
    number: "{{#documentNumber}}{{documentNumber}}{{/documentNumber}}{{^documentNumber}}{{documentId}}{{/documentNumber}}",
    aside: `
      <dl class="grid grid-cols-[auto_auto] gap-x-6 gap-y-1">${headerDate("issueDate", "issueDate")}
        {{#dueDate}}${headerDate("dueDate", "dueDate")}
        {{/dueDate}}
        {{#billingPeriod}}${headerDate("billingPeriod", "period")}
        {{/billingPeriod}}
      </dl>`,
  })}

    <section class="${COLUMNS} gap-y-6 py-6">${party("seller")}${party("buyer")}
      {{#delivery}}
      <div>
        <p class="text-[11px] text-neutral-600">{{labels.delivery}}</p>
        {{#date}}<p class="mb-0.5 text-[15px] font-bold leading-snug">{{date}}</p>{{/date}}
        {{#recipientName}}<p>{{recipientName}}</p>{{/recipientName}}
        {{#address}}<p>{{address}}</p>{{/address}}
        {{#locationIdentifier}}<p class="mt-1.5 text-[11px] text-neutral-600">{{locationIdentifier}}</p>{{/locationIdentifier}}
      </div>
      {{/delivery}}
    </section>

    {{#hasReferences}}
      <section class="${COLUMNS} gap-y-3 py-4 border-t border-neutral-300">
        ${["invoiceReferences", "buyerReference", "purchaseOrderReference", "salesOrderReference", "contractReference", "despatchReference"].map(reference).join("")}
      </section>
    {{/hasReferences}}

    {{#note}}
      <section class="py-4 border-t border-neutral-300">
        <p class="max-w-[34rem] whitespace-pre-wrap break-words">{{note}}</p>
      </section>
    {{/note}}

    <table class="mt-4 w-full text-[12.5px] leading-normal text-neutral-900">
      <thead>
        <tr class="border-b border-neutral-900 text-left align-bottom text-[11px] text-neutral-600">
          <th class="py-2 pr-3 font-normal">#</th>
          <th class="py-2 pr-4 w-full font-normal">{{labels.description}}</th>
          <th class="py-2 pr-4 font-normal text-right whitespace-nowrap">{{labels.quantity}}</th>
          <th class="py-2 pr-4 font-normal text-right whitespace-nowrap">{{labels.unitPrice}}</th>
          <th class="py-2 pr-4 font-normal text-right whitespace-nowrap">{{labels.vat}}</th>
          <th class="py-2 font-normal text-right whitespace-nowrap">{{labels.lineTotal}}</th>
        </tr>
      </thead>
      <tbody>
        {{#lines}}
          <tr class="border-b border-neutral-300 align-top break-inside-avoid">
            <td class="py-2.5 pr-3 text-neutral-600">${capped("max-w-[5rem]", "{{#id}}{{id}}{{/id}}{{^id}}{{@indexPlusOne}}{{/id}}")}</td>
            <td class="py-2.5 pr-4 min-w-[8rem] [overflow-wrap:anywhere]">
              <p class="font-bold">{{name}}</p>
              <div class="text-[11px] text-neutral-600">
                {{#description}}<p class="whitespace-pre-wrap">{{description}}</p>{{/description}}
                {{#note}}<p class="whitespace-pre-wrap">{{note}}</p>{{/note}}
                {{#billingPeriod}}<p>{{labels.period}} {{billingPeriod}}</p>{{/billingPeriod}}
                <p class="flex flex-wrap gap-x-4">
                  ${lineDetail("sellerItemNumber")}
                  ${lineDetail("buyerItemNumber")}
                  {{#properties}}<span>{{name}} {{value}}</span>{{/properties}}
                </p>${lineAdjustment("discounts", "discount")}${lineAdjustment("surcharges", "surcharge")}
              </div>
            </td>
            <td class="py-2.5 pr-4 text-right">${capped("max-w-[8rem] ml-auto", "{{quantity}} {{unitCodeName}}")}</td>
            <td class="py-2.5 pr-4 text-right">${capped("max-w-[8rem] ml-auto", "{{netPriceAmount}}")}</td>
            <td class="py-2.5 pr-4 text-right whitespace-nowrap">{{vatPercentage}}</td>
            <td class="py-2.5 text-right whitespace-nowrap">{{netAmount}}</td>
          </tr>
        {{/lines}}
      </tbody>
    </table>

    <section class="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-x-12 gap-y-8">
      <div class="break-inside-avoid">
        {{#hasPaymentInformation}}
          ${heading("{{labels.paymentInformation}}")}
          {{#paymentMeans}}
            <div class="mb-3">
              <p>{{paymentMethodName}}</p>
              {{#iban}}<p class="text-[15px] font-bold break-words">{{iban}}</p>{{/iban}}${[
                ["reference", "paymentReference"],
                ["financialInstitutionBranch", "bankBranch"],
                ["mandateReference", "mandateReference"],
              ].map(([name, label]) => paymentDetail(name!, label!)).join("")}
            </div>
          {{/paymentMeans}}
          {{#paymentTerms}}
            <p class="text-[11px] text-neutral-600">{{labels.paymentTerms}}</p>
            <p class="whitespace-pre-line break-words">{{paymentTerms}}</p>
          {{/paymentTerms}}
        {{/hasPaymentInformation}}
      </div>

      <div class="-mt-1 break-inside-avoid">
        {{#totals}}${totalAdjustment("discountAmount", "discounts", "discount")}${totalAdjustment("surchargeAmount", "surcharges", "surcharge")}${totalRow("{{labels.totalExcludingVat}}", "{{totals.taxExclusiveAmount}}")}
          {{#totals.vatAmount}}${totalRow("{{labels.vat}}", "{{totals.vatAmount}}")}
          {{/totals.vatAmount}}
          {{#vatSubtotals}}
            <div class="flex justify-between gap-6 pb-1 text-[11px] text-neutral-600">
              <span>
                {{categoryName}}, <span class="whitespace-nowrap">{{percentage}} &times; {{taxableAmount}}</span>
                {{#exemptionReason}}<br />{{exemptionReason}}{{/exemptionReason}}
                {{#exemptionReasonCode}}<br />{{labels.exemption}} {{exemptionReasonCode}}{{/exemptionReasonCode}}
              </span>
              <span class="whitespace-nowrap">{{vatAmount}} {{currency}}</span>
            </div>
          {{/vatSubtotals}}
          {{#totals.payableAmount}}${totalRow("{{labels.totalIncludingVat}}", "{{totals.taxInclusiveAmount}}")}
          {{/totals.payableAmount}}
          {{#totals.paidAmount}}${totalRow("{{labels.amountPaid}}", "{{totals.paidAmount}}")}
          {{/totals.paidAmount}}
          {{#totals.payableAmount}}${finalAmount("amountPayable", "payableAmount")}
          {{/totals.payableAmount}}
          {{^totals.payableAmount}}${finalAmount("totalIncludingVat", "taxInclusiveAmount")}
          {{/totals.payableAmount}}
        {{/totals}}
      </div>
    </section>`,
});
