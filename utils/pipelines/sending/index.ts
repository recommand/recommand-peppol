import { audit } from "@core/lib/audit";
import { markRefused } from "@core/lib/idempotency";
import {
  getAccessPointProvider,
  type SendAs4Response,
} from "@peppol/data/access-point-providers";
import { sendDocumentEmail } from "@peppol/data/email/send-email";
import {
  sendDocumentEmails,
  type DocumentEmailSender,
  type FailedDocumentEmail,
  type SentDocumentEmail,
} from "@peppol/data/email/send-document-emails";
import { playgroundEmailSender } from "@peppol/data/playground/email";
import {
  claimArmedDeliveryFailure,
  releaseArmedDeliveryFailure,
  settleArmedDeliveryFailure,
  type ArmedDeliveryFailure,
} from "@peppol/data/playground/delivery-failures";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { getPlaygroundMemberAddresses } from "@peppol/data/playground/email-db";
import {
  PlaygroundDocumentNotSupportedError,
  PlaygroundRecipientNotFoundError,
  simulateSendAs4,
} from "@peppol/data/playground/simulate-ap";
import type { DeliveryFailureCategory } from "@peppol/data/deliveries/model";
import { sendDocumentResponseBody } from "./response";
import { emailFallbackRequest } from "@peppol/data/deliveries/email-fallback";
import { accessPointConfirmsDeliveryOnSend } from "@peppol/data/peppol-providers";
import { recordOutgoingDocument } from "@peppol/data/record-outgoing-document";
import { isParticipantUnregistered } from "@peppol/data/recipient";
import type { RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";
import { recordSendDocumentDelivery } from "@peppol/utils/metrics";
import { UserFacingError } from "@peppol/utils/util";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { SendingFailure } from "./errors";
import { prepareSend } from "./prepare-send";
import type { SendingContext } from "./types";

export async function sendingPipeline(c: SendingContext) {
  let inputFormat = "unknown";
  // Whether any channel was tried, so a failure before then can't have sent anything
  let channelAttempted = false;
  // Whether a channel may have delivered the document although the send failed: a
  // lost connection to the access point, or an email the mail service didn't confirm
  let outcomeUnknown = false;

  try {
    const input = c.req.valid("json");
    inputFormat = input.documentType === "xml" ? "xml" : "json_api";
    const company = c.var.company;
    const team = c.var.team;
    const {
      documentId,
      isPlayground,
      prepared,
      recipientAddress,
      recipientCapabilities,
      senderAddress,
      useTestNetwork,
      validation,
      immediateEmail,
      prepareEmail,
      emailOptions,
      xmlDocument,
    } = await prepareSend({
      company,
      input,
      record: {
        routing: (routing) => c.set("sendDocumentRecordingRouting", routing),
        xml: (xml) => c.set("sendDocumentRecordingXml", xml),
      },
      team,
    });

    let sentPeppol = false;
    let as4Response: SendAs4Response | null = null;
    let peppolFailure = "";
    // Why the transmission was refused, in the words the deliveries use, so a refusal
    // in the send itself is reported the same way as one the access point reports
    // afterwards.
    let peppolFailureCategory: DeliveryFailureCategory | null = null;
    // A delivery failure a playground simulation armed for this send: the document is
    // accepted, and the failure is reported once it is recorded.
    let armedFailure: ArmedDeliveryFailure | null = null;
    if (recipientAddress !== null) {
      if (prepared.peppolRoutingFailure) {
        // The recipient receives nothing this document can be written as, so the
        // transmission is skipped rather than handed to an access point that can only
        // return the same answer. Email delivery, if configured, still applies.
        peppolFailure = prepared.peppolRoutingFailure;
        peppolFailureCategory = "document_not_supported";
      } else if (
        await isRecipientUnregistered({
          recipientAddress,
          recipientCapabilities,
          isPlayground,
          useTestNetwork,
        })
      ) {
        // The network says the participant does not exist, which is all an access point
        // would find out as well. Email delivery, if configured, still applies.
        peppolFailure = `Recipient ${recipientAddress} is not registered on the Peppol ${useTestNetwork ? "test network" : "network"}.`;
        peppolFailureCategory = "recipient_not_found";
      } else if (isPlayground && !useTestNetwork) {
        channelAttempted = true;
        // A simulation that cannot be read must not stop the send: it goes out as usual.
        armedFailure = await claimArmedDeliveryFailure({
          teamId: team.id,
          companyId: company.id,
          documentNumber: playgroundDocumentNumber(prepared),
        }).catch((error) => {
          console.error("Failed to claim an armed delivery failure:", error);
          return null;
        });
        if (armedFailure) {
          sentPeppol = true;
        } else {
          try {
            await simulateSendAs4({
              senderId: senderAddress,
              receiverId: recipientAddress,
              docTypeId: prepared.docTypeId,
              processId: prepared.processId,
              countryC1: company.country,
              body: prepared.body,
              contentType: prepared.contentType,
              playgroundTeamId: team.id,
            });
            sentPeppol = true;
          } catch (error) {
            console.error("Failed to simulate send as4:", error);
            peppolFailure =
              error instanceof Error
                ? error.message
                : "No additional context available, please contact support@recommand.eu if you could use our help.";
            peppolFailureCategory =
              error instanceof PlaygroundRecipientNotFoundError
                ? "recipient_not_found"
                : error instanceof PlaygroundDocumentNotSupportedError
                  ? "document_not_supported"
                  : "transport";
            // Any other failure may come after the simulation delivered the document
            outcomeUnknown ||= peppolFailureCategory === "transport";
          }
        }
      } else {
        channelAttempted = true;
        as4Response = await getAccessPointProvider(
          company.accessPointProvider,
        ).sendAs4({
          senderId: senderAddress,
          receiverId: recipientAddress,
          docTypeId: prepared.docTypeId,
          processId: prepared.processId,
          countryC1: company.country,
          body: prepared.body,
          contentType: prepared.contentType,
          useTestNetwork,
        });
        sentPeppol = as4Response.ok;
        outcomeUnknown ||= !sentPeppol && !!as4Response.outcomeUnknown;
        if (!sentPeppol) {
          peppolFailure =
            as4Response.sendingException?.message ??
            "No additional context available, please contact support@recommand.eu if you could use our help.";
          peppolFailureCategory =
            as4Response.sendingException?.category ?? "transport";
        }
      }

      if (!sentPeppol && !input.email?.to.length) {
        throw new SendingFailure(
          `Failed to send document over Peppol network. ${peppolFailure}`,
          422,
          {
            deliveryFailure: { channel: "peppol", category: peppolFailureCategory ?? "other" },
            outcomeUnknown,
          },
        );
      }
    }

    const expectsReport = !!as4Response && !accessPointConfirmsDeliveryOnSend(company.accessPointProvider);
    const pendingHandover = expectsReport && outcomeUnknown &&
      input.email?.when === "on_peppol_failure" && input.email.to.length > 0 &&
      !!(as4Response?.apTransactionId || as4Response?.sbdhInstanceIdentifier);
    let emailMessages: SentDocumentEmail[] = [];
    let emailFailures: FailedDocumentEmail[] = [];
    let emailFailure = "";
    const warnings = new Set(prepared.warnings);
    if (input.email && !pendingHandover && (input.email.when === "always" || !sentPeppol)) {
      const email = input.email;
      const { attachmentOverride, hybrid, structured } = immediateEmail ?? await prepareEmail();
      for (const warning of hybrid?.warnings ?? []) warnings.add(warning);
      const mail: DocumentEmailSender = ({ to, metadata }) =>
        sendDocumentEmail({
          to,
          subject: email.subject,
          htmlBody: email.htmlBody,
          replyTo: email.replyTo,
          attachmentOverride,
          xmlDocument: structured?.xml ?? xmlDocument,
          type: prepared.type as any,
          parsedDocument: structured?.parsed ?? prepared.parsed,
          isPlayground,
          metadata,
        });
      const send = isPlayground
        ? playgroundEmailSender(await getPlaygroundMemberAddresses(team.id), mail)
        : mail;
      channelAttempted = true;
      const outcome = await sendDocumentEmails({ documentId, recipients: email.to, send });
      emailMessages = outcome.sent;
      emailFailures = outcome.failed;
      outcomeUnknown ||= emailFailures.length > 0;
      emailFailure = outcome.failed.at(-1)?.message ?? "";
    }
    const emailRecipients = emailMessages.map((message) => message.address);

    if (!sentPeppol && !pendingHandover && emailRecipients.length === 0) {
      throw new SendingFailure(
        `Failed to send document over Peppol network and email. ${peppolFailure} ${emailFailure}`,
        422,
        {
          ...(peppolFailureCategory
            ? { deliveryFailure: { channel: "peppol", category: peppolFailureCategory } }
            : {}),
          outcomeUnknown,
        },
      );
    }

    const transmittedDocument = await recordOutgoingDocument({
      c,
      id: documentId,
      teamId: team.id,
      company,
      isPlayground,
      useTestNetwork,
      inputFormat,
      document: {
        senderId: senderAddress,
        receiverId: recipientAddress,
        docTypeId: prepared.docTypeId,
        processId: prepared.processId,
        countryC1: company.country,
        type: prepared.type as any,
        parsed: prepared.parsed,
        xml: xmlDocument,
        validation,
      },
      delivery: {
        kind: "peppol",
        sentPeppol,
        emailRecipients,
        emailMessages,
        emailFailures,
        as4Response,
        peppolFailure:
          recipientAddress !== null && !sentPeppol && !pendingHandover
            ? {
                category: peppolFailureCategory ?? "other",
                message: peppolFailure || null,
                providerCode: null,
              }
            : null,
        // An email asked for only on failure has not gone out when the transmission
        // was accepted; it is kept with the document in case the access point
        // reports the transmission failed later.
        emailFallback: emailFallbackRequest(input.email,
          pendingHandover || (sentPeppol && (expectsReport || armedFailure !== null)),
          emailOptions, prepared),
        simulatedOutcomePending: armedFailure !== null,
      },
      originalPayload: prepared.originalPayload,
    }).catch(async (error) => {
      // The send never happened, so the failure waits for the next one.
      if (armedFailure) {
        await releaseArmedDeliveryFailure(armedFailure).catch((releaseError) =>
          console.error("Failed to re-arm a delivery failure:", releaseError),
        );
      }
      throw error;
    });
    if (armedFailure) {
      // The document is recorded and accepted: a simulation that cannot be reported
      // leaves its delivery pending instead of failing the request.
      await settleArmedDeliveryFailure(armedFailure, transmittedDocument.id).catch((error) =>
        console.error("Failed to report a simulated delivery failure:", error),
      );
    }

    if (pendingHandover) {
      throw new SendingFailure(
        "Peppol handover could not be confirmed. Check the document before retrying.",
        422,
        { outcomeUnknown: true, id: transmittedDocument.id },
      );
    }

    recordSendDocumentDelivery({
      documentType: prepared.type,
      isPlayground,
      useTestNetwork,
      sentOverPeppol: sentPeppol,
      emailRecipientCount: emailRecipients.length,
    });

    return c.json(
      actionSuccess(
        sendDocumentResponseBody({
          warnings: [...warnings],
          teamId: team.id,
          companyId: company.id,
          documentId: transmittedDocument.id,
          as4Response,
          sentPeppol,
          emailRecipients,
          deliveries: transmittedDocument.deliveries,
          peppolFailure,
          emailFailure,
        }),
      ),
    );
  } catch (error) {
    if (error instanceof SendingFailure) {
      // A refusal frees the Idempotency-Key for a corrected retry, unless a channel may
      // already have delivered the document
      if (!outcomeUnknown) {
        markRefused(c);
      }

      if (outcomeUnknown && error.details.outcomeUnknown !== true) {
        return c.json({
          ...actionFailure("Peppol delivery could not be confirmed and email preparation failed. Check delivery before retrying."),
          outcomeUnknown: true,
        }, 422);
      }

      const failure =
        typeof error.payload === "string"
          ? actionFailure(error.payload)
          : actionFailure(error.payload);
      return c.json({ ...failure, ...error.details }, error.status);
    }

    // Before any channel was tried, nothing went out, so the key is freed as for a
    // refusal. After that, a channel may have delivered the document.
    if (!channelAttempted) {
      markRefused(c);
    }

    // An error that says what to correct before anything went out is a refusal the
    // company can fix itself, so it's audited as one and nobody is alerted
    const refusal = !channelAttempted && error instanceof UserFacingError ? error : null;

    console.error(error);
    await audit(c, {
      action: "create",
      subsystem: "peppol.documents",
      outcome: "failed",
      objectType: "peppol.document",
      reasonCode: refusal ? "send_document_refused" : "send_document_failed",
      metadata: {
        inputFormat,
        error: error instanceof Error ? error.message : String(error),
      },
    });

    if (refusal) {
      return c.json(actionFailure(refusal.message), 400);
    }

    sendSystemAlert(
      "Document Sending Failed",
      `Failed to send document over Peppol network. Error: \`\`\`\n${error}\n\`\`\``,
      "error",
    );

    // After a channel was tried, it may have delivered the document, as for a failed
    // channel whose outcome is unknown
    if (channelAttempted) {
      return c.json({ ...actionFailure("Failed to send document"), outcomeUnknown: true }, 422);
    }

    // Anything else is a fault on Recommand's side. Nothing went out, so sending the
    // document again is safe.
    return c.json(actionFailure("Failed to send document"), 500);
  }
}

/**
 * Whether the recipient is known not to be registered on the network, so a transmission
 * cannot be delivered. A recipient whose capabilities were looked up is registered. For
 * any other, whether its lookup failed or the send named its format or is raw XML and
 * did not look it up, the SML is asked: one DNS query rather than a request to the
 * recipient's SMP. A simulated playground is always left to its simulator, which answers
 * for the playground's own companies that the SML does not know.
 *
 * Only the network's own answer that the participant does not exist counts. A lookup
 * that failed for any other reason leaves the transmission to be attempted, so a passing
 * fault in the lookup is not taken to mean the recipient is not on Peppol.
 */
async function isRecipientUnregistered(options: {
  recipientAddress: string;
  recipientCapabilities: RecipientCapabilities | null;
  isPlayground: boolean;
  useTestNetwork: boolean;
}): Promise<boolean> {
  if (options.recipientCapabilities) {
    return false;
  }
  if (options.isPlayground && !options.useTestNetwork) {
    return false;
  }
  return isParticipantUnregistered({
    recipientAddress: options.recipientAddress,
    useTestNetwork: options.useTestNetwork,
  });
}

export default sendingPipeline;

/** The number of the document being sent, which a delivery failure can be armed for. */
function playgroundDocumentNumber(prepared: { type: string; parsed: unknown }): string | null {
  const documentType = getDocumentType(prepared.type as any);
  if (!documentType || !prepared.parsed) return null;
  try {
    return documentType.extractDocumentNumber(prepared.parsed as any) ?? null;
  } catch {
    return null;
  }
}
