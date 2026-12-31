const party = (name: "seller" | "buyer") => `
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-1">{{labels.${name}}}</p>
          {{#${name}}}
            <p class="font-medium">{{name}}</p>
            {{#street}}<p class="text-slate-600">{{street}}</p>{{/street}}
            {{#street2}}<p class="text-slate-600">{{street2}}</p>{{/street2}}
            <p class="text-slate-600">{{postalZone}} {{city}}</p>
            <p class="text-slate-600">{{country}}</p>
            {{#enterpriseNumber}}<p class="mt-1 text-xs text-slate-500">{{labels.enterpriseNumber}} <span class="text-slate-700">{{enterpriseNumber}}</span></p>{{/enterpriseNumber}}
            {{#vatNumber}}<p class="mt-1 text-xs text-slate-500">{{labels.vatNumber}} <span class="text-slate-700">{{vatNumber}}</span></p>{{/vatNumber}}
            ${name === "seller" ? `{{#taxRegistrationId}}<p class="mt-1 text-xs text-slate-500">{{taxRegistrationId}}</p>{{/taxRegistrationId}}` : ""}
            {{#email}}<p class="mt-1 text-xs text-slate-500">{{email}}</p>{{/email}}
            {{#phone}}<p class="mt-1 text-xs text-slate-500">{{phone}}</p>{{/phone}}
          {{/${name}}}
          {{^${name}}}
            <p class="text-slate-500">-</p>
          {{/${name}}}`;

const reference = (name: string) => `
          {{#${name}}}
            <div>
              <p class="text-xs text-slate-500">{{labels.${name}}}</p>
              <p class="text-slate-700 break-words">{{${name}}}</p>
            </div>
          {{/${name}}}`;

const lineDetail = (name: string) =>
  `{{#${name}}}<p class="mt-0.5 text-[11px] text-slate-500">{{labels.${name}}} <span class="text-slate-700">{{${name}}}</span></p>{{/${name}}}`;

const lineAdjustment = (list: "discounts" | "surcharges", label: "discount" | "surcharge", color: string) => `
                  {{#${list}}}
                    <p class="mt-0.5 text-[11px] text-slate-500">
                      <span class="${color}">{{labels.${label}}}</span>
                      <span class="font-mono whitespace-nowrap">{{amount}} {{currency}}</span>
                      {{#reason}}<span>({{reason}})</span>{{/reason}}
                    </p>
                  {{/${list}}}`;

const totalAdjustment = (
  total: "discountAmount" | "surchargeAmount",
  list: "discounts" | "surcharges",
  label: "discount" | "surcharge",
) => `
          {{#totals.${total}}}
            <div class="flex justify-between gap-4 py-1">
              <span class="text-slate-500">{{labels.${label}}}</span>
              <span class="font-mono whitespace-nowrap">{{totals.${total}}} {{currency}}</span>
            </div>
            {{#${list}}}
              <div class="flex justify-between gap-4 py-0.5 pl-4 text-[11px] text-slate-500">
                <span>{{reason}}</span>
                <span class="font-mono whitespace-nowrap">{{amount}} {{currency}}</span>
              </div>
            {{/${list}}}
          {{/totals.${total}}}`;

export const BILLING_DOCUMENT_TEMPLATE = `<!DOCTYPE html>
<html lang="{{language}}">
  <head>
    <meta charSet="utf-8" />
    <title>{{documentTypeLabel}} {{#documentNumber}}{{documentNumber}}{{/documentNumber}}</title>
    <style>
      /* Tailwind preflight is injected by the Tailwind PDF generator */
      body { margin: 0; padding: 0; }
    </style>
  </head>
  <body class="bg-slate-100 text-slate-900">
    <div class="max-w-3xl mx-auto my-8 bg-white shadow-sm rounded-lg overflow-hidden">
      <div class="px-8 pt-8 pb-4 border-b border-slate-200">
        <p class="text-xs font-semibold tracking-wide uppercase text-slate-500">
          {{documentTypeLabel}}
        </p>
        <h1 class="mt-1 text-2xl font-semibold tracking-tight break-words">
          {{#documentNumber}}{{documentNumber}}{{/documentNumber}}{{^documentNumber}}{{documentId}}{{/documentNumber}}
        </h1>
        <p class="mt-2 text-xs text-slate-500 space-x-2">
          <span>{{labels.issueDate}} <span class="text-slate-700">{{issueDate}}</span></span>
          {{#dueDate}}
            <span>&bull;</span>
            <span>{{labels.dueDate}} <span class="text-slate-700">{{dueDate}}</span></span>
          {{/dueDate}}
          {{#billingPeriod}}
            <span>&bull;</span>
            <span>{{labels.period}} <span class="text-slate-700">{{billingPeriod}}</span></span>
          {{/billingPeriod}}
        </p>
      </div>

      {{#hasReferences}}
        <div class="px-8 py-4 grid grid-cols-3 gap-x-8 gap-y-3 border-b border-slate-200 text-sm">
          ${["invoiceReferences", "buyerReference", "purchaseOrderReference", "salesOrderReference", "contractReference", "despatchReference"].map(reference).join("")}
        </div>
      {{/hasReferences}}

      {{#note}}
        <div class="px-8 py-4 border-b border-slate-200">
          <p class="text-sm text-slate-700 whitespace-pre-wrap">{{note}}</p>
        </div>
      {{/note}}

      <div class="px-8 py-6 grid grid-cols-2 gap-8 border-b border-slate-200 text-sm">
        <div>${party("seller")}
        </div>
        <div>${party("buyer")}
        </div>
      </div>

      {{#delivery}}
        <div class="px-8 py-4 border-b border-slate-200 text-sm break-inside-avoid">
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-1">{{labels.delivery}}</p>
          {{#date}}<p class="font-medium">{{date}}</p>{{/date}}
          {{#recipientName}}<p class="text-slate-600">{{recipientName}}</p>{{/recipientName}}
          {{#address}}<p class="text-slate-600">{{address}}</p>{{/address}}
          {{#locationIdentifier}}<p class="mt-1 text-xs text-slate-500">{{locationIdentifier}}</p>{{/locationIdentifier}}
        </div>
      {{/delivery}}

      <div class="px-8 pt-6 pb-4">
        <table class="w-full text-xs">
          <thead class="border-b border-slate-200 text-slate-500">
            <tr class="text-left">
              <th class="py-2 pr-3 font-medium">#</th>
              <th class="py-2 pr-3 font-medium">{{labels.description}}</th>
              <th class="py-2 pr-3 font-medium text-right whitespace-nowrap">{{labels.quantity}}</th>
              <th class="py-2 pr-3 font-medium text-right whitespace-nowrap">{{labels.unitPrice}}</th>
              <th class="py-2 pr-3 font-medium text-right whitespace-nowrap">{{labels.vat}}</th>
              <th class="py-2 pl-3 font-medium text-right whitespace-nowrap">{{labels.lineTotal}}</th>
            </tr>
          </thead>
          <tbody>
            {{#lines}}
              <tr class="border-b border-slate-100 last:border-0 align-top break-inside-avoid">
                <td class="py-2 pr-3 font-mono text-[11px] text-slate-500">{{#id}}{{id}}{{/id}}{{^id}}{{@indexPlusOne}}{{/id}}</td>
                <td class="py-2 pr-3">
                  <p class="font-medium text-slate-900 leading-tight">{{name}}</p>
                  {{#description}}
                    <p class="mt-0.5 text-[11px] text-slate-500 whitespace-pre-wrap">{{description}}</p>
                  {{/description}}
                  {{#note}}
                    <p class="mt-0.5 text-[11px] text-slate-500 italic whitespace-pre-wrap">{{note}}</p>
                  {{/note}}
                  {{#billingPeriod}}
                    <p class="mt-0.5 text-[11px] text-slate-500">{{labels.period}} <span class="text-slate-700">{{billingPeriod}}</span></p>
                  {{/billingPeriod}}
                  ${lineDetail("sellerItemNumber")}
                  ${lineDetail("buyerItemNumber")}
                  {{#properties}}
                    <p class="mt-0.5 text-[11px] text-slate-500">{{name}} <span class="text-slate-700">{{value}}</span></p>
                  {{/properties}}${lineAdjustment("discounts", "discount", "text-red-600")}${lineAdjustment("surcharges", "surcharge", "text-green-600")}
                </td>
                <td class="py-2 pr-3 text-right font-mono text-[11px]">
                  <span class="whitespace-nowrap">{{quantity}}</span> {{unitCodeName}}
                </td>
                <td class="py-2 pr-3 text-right font-mono text-[11px] whitespace-nowrap">
                  {{netPriceAmount}}
                </td>
                <td class="py-2 pr-3 text-right font-mono text-[11px] whitespace-nowrap">
                  {{vatPercentage}}
                </td>
                <td class="py-2 pl-3 text-right font-mono text-[11px] whitespace-nowrap">
                  {{netAmount}}
                </td>
              </tr>
            {{/lines}}
          </tbody>
        </table>
      </div>

      {{#totals}}
      <div class="px-8 pb-8 flex justify-end break-inside-avoid">
        <div class="w-full max-w-sm text-xs">
          <div class="flex justify-between gap-4 py-1">
            <span class="text-slate-500">{{labels.totalExcludingVat}}</span>
            <span class="font-mono whitespace-nowrap">{{totals.taxExclusiveAmount}} {{currency}}</span>
          </div>${totalAdjustment("discountAmount", "discounts", "discount")}${totalAdjustment("surchargeAmount", "surcharges", "surcharge")}
          {{#totals.vatAmount}}
            <div class="flex justify-between gap-4 py-1">
              <span class="text-slate-500">{{labels.vat}}</span>
              <span class="font-mono whitespace-nowrap">{{totals.vatAmount}} {{currency}}</span>
            </div>
          {{/totals.vatAmount}}
          {{#vatSubtotals}}
            <div class="flex justify-between gap-4 py-0.5 pl-4 text-[11px] text-slate-500">
              <span>
                <span class="font-medium">{{percentage}} {{categoryName}}</span>
                {{#exemptionReasonCode}}
                  <span class="text-slate-400">({{labels.exemption}} {{exemptionReasonCode}})</span>
                {{/exemptionReasonCode}}
                {{^exemptionReasonCode}}
                  {{#exemptionReason}}
                    <span class="text-slate-400">({{exemptionReason}})</span>
                  {{/exemptionReason}}
                {{/exemptionReasonCode}}
              </span>
              <span class="font-mono whitespace-nowrap">{{vatAmount}} {{currency}}</span>
            </div>
          {{/vatSubtotals}}
          <div class="flex justify-between gap-4 py-2 mt-2 border-t border-slate-200 font-semibold">
            <span>{{labels.totalIncludingVat}}</span>
            <span class="font-mono whitespace-nowrap">{{totals.taxInclusiveAmount}} {{currency}}</span>
          </div>
          {{#totals.paidAmount}}
            <div class="flex justify-between gap-4 py-1">
              <span class="text-slate-500">{{labels.amountPaid}}</span>
              <span class="font-mono whitespace-nowrap">{{totals.paidAmount}} {{currency}}</span>
            </div>
          {{/totals.paidAmount}}
          {{#totals.payableAmount}}
            <div class="flex justify-between gap-4 py-1">
              <span class="text-slate-500">{{labels.amountPayable}}</span>
              <span class="font-mono whitespace-nowrap">{{totals.payableAmount}} {{currency}}</span>
            </div>
          {{/totals.payableAmount}}
        </div>
      </div>
      {{/totals}}

      {{#hasPaymentInformation}}
        <div class="px-8 py-6 border-t border-slate-200 break-inside-avoid">
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-3">{{labels.paymentInformation}}</p>
          <div class="space-y-3 text-sm">
            {{#paymentMeans}}
              <div class="space-y-1">
                <p class="font-medium text-slate-900">{{paymentMethodName}}</p>
                {{#iban}}<p class="text-slate-600 font-mono">{{iban}}</p>{{/iban}}
                {{#reference}}
                  <p class="text-xs text-slate-500">{{labels.paymentReference}} <span class="text-slate-700">{{reference}}</span></p>
                {{/reference}}
                {{#financialInstitutionBranch}}
                  <p class="text-xs text-slate-500">{{labels.bankBranch}} <span class="text-slate-700">{{financialInstitutionBranch}}</span></p>
                {{/financialInstitutionBranch}}
                {{#mandateReference}}
                  <p class="text-xs text-slate-500">{{labels.mandateReference}} <span class="text-slate-700">{{mandateReference}}</span></p>
                {{/mandateReference}}
              </div>
            {{/paymentMeans}}
            {{#paymentTerms}}
              <div class="space-y-1">
                <p class="text-xs text-slate-500">{{labels.paymentTerms}}</p>
                <p class="text-slate-700 whitespace-pre-line">{{paymentTerms}}</p>
              </div>
            {{/paymentTerms}}
          </div>
        </div>
      {{/hasPaymentInformation}}
    </div>
  </body>
</html>`;
