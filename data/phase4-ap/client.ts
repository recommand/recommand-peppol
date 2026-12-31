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

// An ebMS error the receiving access point answered with, as the access point reports
// it in `as4ResponseErrors`.
type As4ResponseError = {
  errorCode?: string;
  severity?: string;
  category?: string;
  shortDescription?: string;
  description?: string;
  errorDetails?: string;
};

// A receiving access point can list every rule a document breaks; the sender gets the
// start of that list.
const MAX_FAILURE_MESSAGE_LENGTH = 2000;

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string): string {
  return text.length > MAX_FAILURE_MESSAGE_LENGTH
    ? `${text.slice(0, MAX_FAILURE_MESSAGE_LENGTH - 1)}…`
    : text;
}

function describeAs4Error(error: As4ResponseError): string {
  const code = [error.errorCode, error.shortDescription && `(${error.shortDescription})`]
    .filter(Boolean)
    .join(" ");
  const detail = error.errorDetails || error.description;
  return collapseWhitespace([code, detail].filter(Boolean).join(": ")) || "unspecified error";
}

/**
 * Why a send the access point answered failed, in words for the sender, and whether
 * the failure says for certain that the document was not delivered.
 *
 * The access point reports what the receiving access point answered as the ebMS errors
 * it received back, not as an exception, so those are read first. An error of severity
 * `failure` means the receiving access point did not process the message: the document
 * was refused rather than possibly delivered. An error in the `Content` category is the
 * document breaking one of the receiver's rules. Without such errors the access point's
 * exception, or else its result code, is all there is to tell.
 */
function describeFailedSend(result: {
  as4ResponseErrors?: As4ResponseError[];
  sendingException?: { message?: string };
  sendingResult?: string;
}): { exception?: NonNullable<SendAs4Response["sendingException"]>; refused: boolean } {
  const errors = Array.isArray(result.as4ResponseErrors) ? result.as4ResponseErrors : [];
  if (errors.length > 0) {
    const refused = errors.some((error) => error.severity?.toLowerCase() === "failure");
    const described = errors.map(describeAs4Error).join("; ");
    if (!refused) {
      return {
        exception: { message: truncate(`The receiving access point answered with: ${described}`) },
        refused,
      };
    }
    return {
      exception: {
        message: truncate(`The receiving access point refused the document: ${described}`),
        category: errors.some((error) => error.category?.toLowerCase() === "content")
          ? "validation"
          : "recipient_rejected",
      },
      refused,
    };
  }
  const message = result.sendingException?.message
    || (result.sendingResult && `The access point reported ${result.sendingResult}.`);
  return { exception: message ? { message: truncate(collapseWhitespace(message)) } : undefined, refused: false };
}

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
      console.error(
        `Access point answered HTTP ${result.status}:`,
        (await result.text().catch(() => "")).slice(0, 2000),
      );
      return {
        ok: false,
        peppolMessageId: null,
        peppolConversationId: null,
        receivedPeppolSignalMessage: null,
        sbdhInstanceIdentifier: null,
        sendingException: { message: `The access point answered HTTP ${result.status}.` },
        ...(REFUSED_STATUSES.has(result.status) ? {} : { outcomeUnknown: true as const }),
      }
    }

    const resultJson = await result.json();
    const failure = resultJson.overallSuccess ? null : describeFailedSend(resultJson);

    return {
      ok: resultJson.overallSuccess,
      ...(failure?.exception ? { sendingException: failure.exception } : {}),
      // Unless the receiving access point refused it, a failed send it answered may
      // have timed out waiting for the receipt after the document was delivered
      ...(failure && !failure.refused ? { outcomeUnknown: true as const } : {}),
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
      sendingException: { message: "The access point could not be reached, or its answer could not be read." },
      outcomeUnknown: true,
    }
  }
}
