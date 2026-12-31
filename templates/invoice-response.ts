export const INVOICE_RESPONSE_TEMPLATE = `<!DOCTYPE html>
<html lang="{{language}}">
  <head>
    <meta charSet="utf-8" />
    <title>{{documentTypeLabel}} {{responseId}}</title>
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
        <h1 class="mt-1 text-2xl font-semibold tracking-tight">
          {{responseId}}
        </h1>
        <p class="mt-2 text-xs text-slate-500 space-x-2">
          <span>{{labels.issueDate}} <span class="text-slate-700">{{issueDate}}{{#issueTime}} {{issueTime}}{{/issueTime}}</span></span>
        </p>
      </div>

      <div class="px-8 py-6 space-y-6">
        <div>
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.status}}</p>
          <div class="flex items-center gap-3">
            <span class="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium
              {{#isPositive}}bg-green-100 text-green-800{{/isPositive}}
              {{#isNegative}}bg-red-100 text-red-800{{/isNegative}}
              {{#isPending}}bg-amber-100 text-amber-800{{/isPending}}
              {{#isNeutral}}bg-blue-100 text-blue-800{{/isNeutral}}">
              {{responseCode}}
            </span>
            <span class="text-sm text-slate-700">{{responseCodeLabel}}</span>
          </div>
          {{#effectiveDate}}
          <p class="text-xs text-slate-500 mt-2">{{labels.statusDate}} <span class="text-slate-700">{{effectiveDate}}</span></p>
          {{/effectiveDate}}
        </div>

        <div>
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{referenceLabel}}</p>
          <p class="text-sm text-slate-700 font-mono break-all">{{referenceId}}</p>
          {{#referenceIssueDate}}
          <p class="text-xs text-slate-500 mt-1">{{labels.issueDate}} <span class="text-slate-700">{{referenceIssueDate}}</span></p>
          {{/referenceIssueDate}}
        </div>

        {{#hasClarifications}}
        <div>
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.clarifications}}</p>
          <div class="space-y-3">
            {{#clarifications}}
            <div class="border border-slate-200 rounded-md px-4 py-3">
              <p class="text-sm text-slate-900">
                {{#typeLabel}}<span class="text-xs font-semibold uppercase text-slate-500 mr-2">{{typeLabel}}</span>{{/typeLabel}}
                {{#code}}<span class="font-mono mr-2">{{code}}</span>{{/code}}
                {{codeLabel}}
              </p>
              {{#description}}
              <p class="text-sm text-slate-700 mt-1">{{description}}</p>
              {{/description}}
              {{#conditions}}
              <p class="text-xs text-slate-500 mt-1">
                <span class="font-mono">{{attributeId}}</span>{{#description}}: {{description}}{{/description}}
              </p>
              {{/conditions}}
            </div>
            {{/clarifications}}
          </div>
        </div>
        {{/hasClarifications}}

        {{#note}}
        <div>
          <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{labels.note}}</p>
          <p class="text-sm text-slate-700 whitespace-pre-line">{{note}}</p>
        </div>
        {{/note}}

        <div class="grid grid-cols-2 gap-6">
          {{#parties}}
          <div>
            <p class="text-xs font-semibold tracking-wide uppercase text-slate-500 mb-2">{{label}}</p>
            <p class="text-sm text-slate-900">{{name}}</p>
            {{#electronicAddress}}
            <p class="text-xs text-slate-500 font-mono break-all">{{electronicAddress}}</p>
            {{/electronicAddress}}
            {{#partyIdentifier}}
            <p class="text-xs text-slate-500 font-mono break-all">{{partyIdentifier}}</p>
            {{/partyIdentifier}}
            {{#contact}}
            <p class="text-xs text-slate-500 mt-1">{{contact}}</p>
            {{/contact}}
          </div>
          {{/parties}}
        </div>
      </div>
    </div>
  </body>
</html>`;
