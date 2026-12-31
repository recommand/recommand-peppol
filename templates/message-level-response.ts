import { documentPage, heading, messageHeader, section, status, STATUS_COLORS } from "@peppol/templates/document-page";

export const MESSAGE_LEVEL_RESPONSE_TEMPLATE = documentPage({
  title: "{{documentTypeLabel}} {{responseId}}",
  body: `${messageHeader()}${section(`
      ${heading("{{labels.responseCode}}")}${status({
        colors: {
          isAccepted: STATUS_COLORS.positive,
          isRejected: STATUS_COLORS.negative,
          isAcknowledgement: STATUS_COLORS.neutral,
        },
        label: "{{responseCodeLabel}}",
        code: "{{responseCode}}",
      })}`)}${section(`
      ${heading("{{labels.envelopeId}}")}
      <p class="break-all">{{envelopeId}}</p>
      <p class="mt-1 text-[11px] text-neutral-600">{{labels.envelopeExplanation}}</p>`)}`,
});
