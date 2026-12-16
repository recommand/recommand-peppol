/**
 * A send keeps the email it asked for with the document, so a retry of that email
 * writes the same message: its subject, body and reply-to, whether the email went out
 * straight away or waits for a Peppol failure.
 */

import { describe, expect, it } from "bun:test";
import { send, useSendingPipeline } from "./utils/sending-pipeline";

const { invoiceDocument } = await import("./e2e/documents");
const recipient = await import("../data/recipient");
const recipientCapabilities = await import("../data/recipient-capabilities");

const { recorded, stub } = useSendingPipeline({
  transmission: () => ({
    ok: true,
    peppolMessageId: "msg-1",
    peppolConversationId: "conv-1",
    receivedPeppolSignalMessage: "<Signal/>",
    sbdhInstanceIdentifier: "env-1",
    apTransactionId: null,
  }),
});

describe("the email a send keeps with its document", () => {
  it("keeps the subject, body and reply-to of an email sent straight away", async () => {
    const response = await send({
      recipient: null,
      documentType: "invoice",
      document: invoiceDocument(),
      email: { to: ["accounting@buyer.example"], subject: "Invoice 42", htmlBody: "<p>Attached</p>", replyTo: "books@seller.example" },
    });

    expect(response.status).toBe(200);
    expect(recorded[0].delivery.emailContent).toEqual({
      subject: "Invoice 42",
      htmlBody: "<p>Attached</p>",
      replyTo: "books@seller.example",
    });
  });

  it("keeps the email waiting for a Peppol failure too, and nothing when no email was asked for", async () => {
    stub(recipientCapabilities, "getRecipientCapabilities").mockResolvedValue(null);
    stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);

    await send({
      recipient: "0208:0598726857",
      documentType: "invoice",
      document: invoiceDocument(),
      email: { when: "on_peppol_failure", to: ["accounting@buyer.example"], subject: "Invoice 42" },
    });
    await send({ recipient: "0208:0598726857", documentType: "invoice", document: invoiceDocument() });

    expect(recorded[0].delivery.emailContent).toEqual({ subject: "Invoice 42" });
    expect(recorded[1].delivery.emailContent).toBeNull();
  });
});
