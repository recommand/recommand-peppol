export const FRANCE_B2BI_REPORT_TEMPLATE = `<!DOCTYPE html>
<html lang="{{language}}">
  <head>
    <meta charSet="utf-8" />
    <title>{{documentTypeLabel}} {{reference}}</title>
    <style>
      /* Tailwind preflight is injected by the Tailwind PDF generator */
      body { margin: 0; padding: 0; }
    </style>
  </head>
  <body class="bg-slate-100 text-slate-900">
    <div class="max-w-3xl mx-auto my-8 bg-white shadow-sm rounded-lg overflow-hidden">
      <div class="px-8 pt-8 pb-4 border-b border-slate-200">
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500">
              {{documentTypeLabel}}
            </p>
            <h1 class="mt-1 text-2xl font-semibold tracking-tight">
              {{reference}}
            </h1>
            <p class="mt-2 text-xs text-slate-500 space-x-2">
              <span>{{reportTypeLabel}}</span>
              <span>&bull;</span>
              <span>{{dateLabel}} <span class="text-slate-700">{{date}}</span></span>
            </p>
          </div>
          <span class="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium shrink-0
            {{#isSubmission}}bg-blue-100 text-blue-800{{/isSubmission}}
            {{#isCorrection}}bg-amber-100 text-amber-800{{/isCorrection}}
            {{#isCancellation}}bg-red-100 text-red-800{{/isCancellation}}">
            {{actionLabel}}
          </span>
        </div>
      </div>

      <div class="px-8 py-6 space-y-6">
        {{#isInvoice}}
          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.reportedDocument}}</p>
            <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <div>
                <dt class="text-xs text-slate-500">{{labels.document}}</dt>
                <dd class="text-slate-700">{{documentKindLabel}} {{documentNumber}}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-500">{{labels.issueDate}}</dt>
                <dd class="text-slate-700">{{issueDate}}</dd>
              </div>
              {{#billingMode}}
                <div>
                  <dt class="text-xs text-slate-500">{{labels.invoicingFramework}}</dt>
                  <dd class="text-slate-700">{{billingMode}}</dd>
                </div>
              {{/billingMode}}
              {{#dueDate}}
                <div>
                  <dt class="text-xs text-slate-500">{{labels.dueDate}}</dt>
                  <dd class="text-slate-700">{{dueDate}}</dd>
                </div>
              {{/dueDate}}
              <div>
                <dt class="text-xs text-slate-500">{{labels.totalExcludingVat}}</dt>
                <dd class="text-slate-700 font-medium">{{taxExclusiveAmount}} {{currency}}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-500">{{labels.totalVat}}</dt>
                <dd class="text-slate-700 font-medium">{{taxAmount}} {{currency}}</dd>
              </div>
            </dl>
          </div>

          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.buyer}}</p>
            <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <div>
                <dt class="text-xs text-slate-500">{{labels.name}}</dt>
                <dd class="text-slate-700">{{buyerName}}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-500">{{labels.country}}</dt>
                <dd class="text-slate-700">{{buyerCountry}}</dd>
              </div>
              {{#buyerCompanyId}}
                <div>
                  <dt class="text-xs text-slate-500">{{labels.companyNumber}}</dt>
                  <dd class="text-slate-700">{{#buyerScheme}}{{buyerScheme}}:{{/buyerScheme}}{{buyerCompanyId}}</dd>
                </div>
              {{/buyerCompanyId}}
              {{#buyerVatNumber}}
                <div>
                  <dt class="text-xs text-slate-500">{{labels.vatNumber}}</dt>
                  <dd class="text-slate-700">{{buyerVatNumber}}</dd>
                </div>
              {{/buyerVatNumber}}
            </dl>
          </div>

          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.vatBreakdown}}</p>
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th class="py-2 font-medium">{{labels.vatRate}}</th>
                  <th class="py-2 font-medium">{{labels.category}}</th>
                  <th class="py-2 font-medium text-right">{{labels.taxableAmount}}</th>
                  <th class="py-2 font-medium text-right">{{labels.vatAmount}}</th>
                </tr>
              </thead>
              <tbody>
                {{#invoiceVatBreakdown}}
                  <tr class="border-b border-slate-100">
                    <td class="py-2 text-slate-700">{{percentage}}</td>
                    <td class="py-2 text-slate-700">
                      {{category}}{{#exemptionReason}} &mdash; {{exemptionReason}}{{/exemptionReason}}
                    </td>
                    <td class="py-2 text-slate-700 text-right whitespace-nowrap">{{taxableAmount}} {{currency}}</td>
                    <td class="py-2 text-slate-700 text-right whitespace-nowrap">{{taxAmount}} {{currency}}</td>
                  </tr>
                {{/invoiceVatBreakdown}}
              </tbody>
            </table>
          </div>
        {{/isInvoice}}

        {{#isPayment}}
          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.paymentReceived}}</p>
            <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <div>
                <dt class="text-xs text-slate-500">{{labels.invoice}}</dt>
                <dd class="text-slate-700">{{invoiceNumber}}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-500">{{labels.invoiceIssueDate}}</dt>
                <dd class="text-slate-700">{{issueDate}}</dd>
              </div>
            </dl>
          </div>

          <div>
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th class="py-2 font-medium">{{labels.vatRate}}</th>
                  <th class="py-2 font-medium text-right">{{labels.amountIncludingVat}}</th>
                </tr>
              </thead>
              <tbody>
                {{#paymentVatBreakdown}}
                  <tr class="border-b border-slate-100">
                    <td class="py-2 text-slate-700">{{percentage}}</td>
                    <td class="py-2 text-slate-700 text-right whitespace-nowrap">{{amount}} {{currency}}</td>
                  </tr>
                {{/paymentVatBreakdown}}
              </tbody>
            </table>
          </div>
        {{/isPayment}}

        <p class="text-xs text-slate-500 border-t border-slate-200 pt-4">
          {{labels.filingNotice}}
        </p>
      </div>
    </div>
  </body>
</html>`;
