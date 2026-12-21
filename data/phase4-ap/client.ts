// Extend fetch with the Phase4 token
export function fetchPhase4Ap(url: string, options: { useTestNetwork?: boolean } & RequestInit) {
  const endpoint = options.useTestNetwork ? "https://test-ap.net.recommand.com" : "https://ap.net.recommand.com";
  const token = options.useTestNetwork ? process.env.PHASE4_AP_TEST_TOKEN : process.env.PHASE4_AP_TOKEN;
  return fetch(endpoint + "/" + url, {
    ...options,
    headers: {
      ...options.headers,
      "X-Token": token!,
    },
  });
}

import type { DeliveryFailureCategory } from "@peppol/data/deliveries/model";

export type SendAs4Response = {
  ok: boolean;
  peppolMessageId: string | null;
  peppolConversationId: string | null;
  receivedPeppolSignalMessage: string | null;
  sbdhInstanceIdentifier: string | null;
  // The access point provider's own transaction reference, when it exposes one.
  apTransactionId?: string | null;
  sendingException?: {
    message: string;
    // Why the send was refused, when the adapter can tell. Left out when all it has
    // is the access point's free-text message, which counts as a transport failure.
    category?: DeliveryFailureCategory;
  };
  // Set when the send failed in a way that leaves it unknown whether the document went
  // out, such as a lost connection or a server error after it was handed over, rather
  // than the access point refusing it.
  outcomeUnknown?: true;
};

// The statuses that refuse a request before it is handled, so nothing can have gone out.
// Any other failure, including a 4xx not listed here, may have come after the access
// point took the document.
const REFUSED_STATUSES = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429]);

export async function sendAs4(options: {
  senderId: string;
  receiverId: string;
  docTypeId: string;
  processId: string;
  countryC1: string;
  body: BodyInit;
  contentType?: string;
  useTestNetwork: boolean,
}): Promise<SendAs4Response> {
  const { senderId, receiverId, docTypeId, processId, countryC1, body } = options;

  try {
    // Properly encode all the parameters
    const encodedSenderId = encodeURIComponent(senderId);
    const encodedReceiverId = encodeURIComponent(receiverId);
    const encodedDocTypeId = encodeURIComponent(docTypeId);
    const encodedProcessId = encodeURIComponent(processId);
    const encodedCountryC1 = encodeURIComponent(countryC1);
    const endpoint = options.contentType === "application/pdf"
      ? `/sendas4-facturx/${encodedSenderId}/${encodedReceiverId}/${encodedCountryC1}`
      : `/sendas4/${encodedSenderId}/${encodedReceiverId}/${encodedDocTypeId}/${encodedProcessId}/${encodedCountryC1}`;

    const result = await fetchPhase4Ap(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': options.contentType ?? 'application/xml',
      },
      body,
      useTestNetwork: options.useTestNetwork,
    });

    if (!result.ok) {
      return {
        ok: false,
        peppolMessageId: null,
        peppolConversationId: null,
        receivedPeppolSignalMessage: null,
        sbdhInstanceIdentifier: null,
        ...(REFUSED_STATUSES.has(result.status) ? {} : { outcomeUnknown: true as const }),
      }
    }

    const resultJson = await result.json();
    const refusal = resultJson.overallSuccess ? null : receivingAccessPointRefusal(resultJson);

    return {
      ok: resultJson.overallSuccess,
      sendingException: refusal ?? resultJson.sendingException,
      // Any other failed send may have timed out waiting for the receiving access
      // point's receipt, so it may have been delivered
      ...(resultJson.overallSuccess || refusal ? {} : { outcomeUnknown: true as const }),
      peppolMessageId: resultJson.as4MessageId ?? null,
      peppolConversationId: resultJson.as4ConversationId ?? null,
      receivedPeppolSignalMessage: resultJson.as4ReceivedSignalMsg ?? null,
      sbdhInstanceIdentifier: resultJson.sbdhInstanceIdentifier ?? null,
    }

  } catch (e) {
    console.error(e);
    return {
      ok: false,
      peppolMessageId: null,
      peppolConversationId: null,
      receivedPeppolSignalMessage: null,
      sbdhInstanceIdentifier: null,
      outcomeUnknown: true,
    }
  }
}

// An AS4 error in the receiving access point's synchronous reply to our message: it
// refused the document, so nothing was delivered.
type As4ResponseError = {
  errorCode?: string;
  severity?: string;
  shortDescription?: string;
  description?: string;
  errorDetails?: string;
  refToMessageInError?: string;
};

// Error details can carry a whole validation report; the reason fits in far less.
const MAX_REFUSAL_REASON_LENGTH = 1000;

/**
 * The refusal the receiving access point answered our message with, in its own words,
 * or null when the send failed some other way. Only an AS4 error that refers to our
 * message counts, so a failure that may have come after delivery stays unknown.
 */
function receivingAccessPointRefusal(resultJson: {
  sendingResult?: string;
  as4MessageId?: string;
  as4ResponseErrors?: As4ResponseError[];
}): NonNullable<SendAs4Response["sendingException"]> | null {
  const errors = resultJson.as4ResponseErrors ?? [];
  if (resultJson.sendingResult !== "AS4_ERROR_MESSAGE_RECEIVED" || errors.length === 0) {
    return null;
  }
  const aboutOurMessage = errors.every(
    (error) => !error.refToMessageInError || error.refToMessageInError === resultJson.as4MessageId
  );
  if (!aboutOurMessage) return null;

  const failures = errors.filter((error) => error.severity?.toLowerCase() !== "warning");
  const reasons = (failures.length > 0 ? failures : errors).map(describeError);
  let reason = [...new Set(reasons.filter((r) => r))].join("; ");
  if (reason.length > MAX_REFUSAL_REASON_LENGTH) {
    reason = `${reason.slice(0, MAX_REFUSAL_REASON_LENGTH - 1)}…`;
  }
  return {
    message: reason
      ? `The receiving access point refused it: ${reason}`
      : "The receiving access point refused it without giving a reason.",
    category: "recipient_rejected",
  };
}

function describeError(error: As4ResponseError): string {
  // The detail is the most specific, such as the business rule that failed; the
  // descriptions often only name the generic AS4 error.
  const text = [error.errorDetails, error.description, error.shortDescription]
    .map((part) => part?.trim())
    .find((part) => !!part);
  const code = error.errorCode?.trim();
  if (text && code) return `${text} (${code})`;
  return text ?? code ?? "";
}
