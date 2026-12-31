import { COLUMNS, documentPage, fact, heading, messageHeader, section, status, STATUS_COLORS } from "@peppol/templates/document-page";

const participant = (name: "sender" | "issuer" | "recipient", identifiers: string[] = []) => `
        <div>
          ${heading(`{{labels.${name}}}`)}
          <p><span class="text-neutral-600">{{labels.role}}</span> {{${name}RoleLabel}} ({{${name}Role}})</p>${identifiers
            .map((identifier) => `
          {{#${identifier}}}<p class="break-all">{{${identifier}Scheme}}:{{${identifier}}}</p>{{/${identifier}}}`)
            .join("")}
        </div>`;

export const FRANCE_CDAR_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{responseId}}",
  body: `${messageHeader({ details: `
        <p>{{phaseLabel}} ({{phase}})</p>
        {{#businessProcess}}<p>{{businessProcess}}</p>{{/businessProcess}}` })}${section(`
      ${heading("{{labels.status}}")}${status({
        colors: {
          isPositive: STATUS_COLORS.positive,
          isNegative: STATUS_COLORS.negative,
          isWarning: STATUS_COLORS.warning,
          isInfo: STATUS_COLORS.neutral,
        },
        label: "{{statusCodeLabel}}",
        code: "{{statusCode}}",
      })}`)}${section(`
      <div class="${COLUMNS} gap-y-5">${participant("sender")}${participant("issuer", ["issuerLegalId"])}${participant("recipient", ["recipientLegalId", "recipientElectronicAddress"])}
      </div>`)}${section(`
      ${heading("{{labels.referencedDocument}}")}
      <div class="${COLUMNS} gap-y-3">${fact("{{labels.referencedDocumentId}}", "{{invoiceId}}")}
        {{#invoiceIssueDate}}${fact("{{labels.referencedDocumentDate}}", "{{invoiceIssueDate}}")}
        {{/invoiceIssueDate}}
        {{#sellerLegalId}}${fact("{{labels.sellerLegalId}}", "{{sellerLegalIdScheme}}:{{sellerLegalId}}")}
        {{/sellerLegalId}}
      </div>`)}
    {{#hasReason}}${section(`
      ${heading("{{labels.reason}}")}
      {{#reasonCode}}<p>{{reasonCode}}</p>{{/reasonCode}}
      {{#reason}}<p>{{reason}}</p>{{/reason}}
      {{#reasonNote}}<p>{{reasonNote}}</p>{{/reasonNote}}`)}
    {{/hasReason}}
    {{#hasRequestedAction}}${section(`
      ${heading("{{labels.requestedAction}}")}
      {{#requestedActionCode}}<p>{{#requestedActionLabel}}{{requestedActionLabel}} {{/requestedActionLabel}}<span class="text-neutral-600">{{requestedActionCode}}</span></p>{{/requestedActionCode}}
      {{#requestedAction}}<p>{{requestedAction}}</p>{{/requestedAction}}`)}
    {{/hasRequestedAction}}
    {{#hasCollectedAmounts}}${section(`
      ${heading("{{labels.collectedAmounts}}")}
      <ul>
        {{#collectedAmounts}}<li>{{amount}} {{currency}} <span class="text-neutral-600">({{labels.vat}} {{vatPercent}})</span></li>{{/collectedAmounts}}
      </ul>`)}
    {{/hasCollectedAmounts}}`,
});
