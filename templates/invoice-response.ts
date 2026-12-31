import { COLUMNS, documentPage, heading, messageHeader, section, status, STATUS_COLORS } from "@peppol/templates/document-page";

export const INVOICE_RESPONSE_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{responseId}}",
  body: `${messageHeader({ date: "{{issueDate}}{{#issueTime}} {{issueTime}}{{/issueTime}}" })}${section(`
      ${heading("{{labels.status}}")}${status({
        colors: {
          isPositive: STATUS_COLORS.positive,
          isNegative: STATUS_COLORS.negative,
          isPending: STATUS_COLORS.warning,
          isNeutral: STATUS_COLORS.neutral,
        },
        label: "{{responseCodeLabel}}",
        code: "{{responseCode}}",
      })}
      {{#effectiveDate}}<p class="mt-1.5"><span class="text-neutral-600">{{labels.statusDate}}</span> {{effectiveDate}}</p>{{/effectiveDate}}`)}${section(`
      ${heading("{{referenceLabel}}")}
      <p class="break-all">{{referenceId}}</p>
      {{#referenceIssueDate}}<p><span class="text-neutral-600">{{labels.issueDate}}</span> {{referenceIssueDate}}</p>{{/referenceIssueDate}}`)}
    {{#hasClarifications}}${section(`
      ${heading("{{labels.clarifications}}")}
      <div class="space-y-3">
        {{#clarifications}}
        <div class="break-inside-avoid">
          <p>
            {{#typeLabel}}<span class="text-neutral-600">{{typeLabel}}</span>{{/typeLabel}}
            {{codeLabel}}
            {{#code}}<span class="text-neutral-600">{{code}}</span>{{/code}}
          </p>
          {{#description}}<p>{{description}}</p>{{/description}}
          {{#conditions}}
          <p class="text-[11px] text-neutral-600">{{attributeId}}{{#description}}: {{description}}{{/description}}</p>
          {{/conditions}}
        </div>
        {{/clarifications}}
      </div>`)}
    {{/hasClarifications}}
    {{#note}}${section(`
      ${heading("{{labels.note}}")}
      <p class="max-w-[34rem] whitespace-pre-line break-words">{{note}}</p>`)}
    {{/note}}${section(`
      <div class="${COLUMNS} gap-y-5">
        {{#parties}}
        <div>
          <p class="text-[11px] text-neutral-600">{{label}}</p>
          <p class="text-[15px] font-bold leading-snug break-words">{{name}}</p>
          <div class="mt-1 text-[11px] text-neutral-600 break-words">
            {{#electronicAddress}}<p>{{electronicAddress}}</p>{{/electronicAddress}}
            {{#partyIdentifier}}<p>{{partyIdentifier}}</p>{{/partyIdentifier}}
            {{#contact}}<p>{{contact}}</p>{{/contact}}
          </div>
        </div>
        {{/parties}}
      </div>`)}`,
});
