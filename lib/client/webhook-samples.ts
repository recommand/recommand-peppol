/**
 * Example webhook bodies, one per webhook event name, in the shape the server
 * sends them (see `lib/event-types.ts`). They show integrators what a rule
 * will POST; the identifiers are placeholders.
 */
export function getSampleWebhookBody(
  webhookEventType: string,
  teamId = "team_01H6Q8V2K4"
): Record<string, unknown> | null {
  const document = {
    documentId: "doc_01JA2K6Z9M",
    teamId,
    companyId: "c_01H8PQ3VXA",
  };

  switch (webhookEventType) {
    case "document.received":
      return { eventType: webhookEventType, ...document };
    case "document.sent":
      return { eventType: webhookEventType, ...document, deliveryStatus: "pending" };
    case "document.label.assigned":
    case "document.label.unassigned":
      return { eventType: webhookEventType, ...document, labelId: "lbl_01J7TZ3W8R" };
    case "document.delivery_status_changed":
      return {
        eventType: webhookEventType,
        ...document,
        deliveryId: "dlv_01JA2K7B4C",
        channel: "peppol",
        address: "0208:0123456789",
        status: "failed",
        previousStatus: "pending",
        failure: {
          category: "recipient_not_found",
          message: "The recipient is not registered on the Peppol network",
          providerCode: null,
        },
      };
    case "document.reporting_status_changed":
      return {
        eventType: webhookEventType,
        ...document,
        reportingStatus: "filed",
        previousReportingStatus: "accepted",
        periodEnd: "2026-11-30",
        submissionId: "sub_01JA2K8D5E",
        outcomeCode: "300",
        previousOutcomeCode: null,
        final: true,
      };
    case "company.verification":
      return {
        eventType: webhookEventType,
        teamId,
        companyId: document.companyId,
        status: "verified",
      };
    default:
      return null;
  }
}

/** The body as it goes over the wire, pretty-printed. */
export function formatSampleWebhookBody(body: Record<string, unknown>) {
  return JSON.stringify(body, null, 2);
}
