/**
 * A send keeps the email it asked for with the document, so a retry of that email
 * writes the same message: its subject, body, reply-to and files, whether the email went out
 * straight away or waits for a Peppol failure.
 */

import { describe, expect, it } from "bun:test";
import { send, useSendingPipeline } from "./utils/sending-pipeline";

const { invoiceDocument } = await import("./e2e/documents");
const recipient = await import("../data/recipient");
const recipientCapabilities = await import("../data/recipient-capabilities");
const facturX = await import("../data/factur-x/client");
const { invoiceDocumentType } = await import("../utils/type-repository/document-types/invoice");

const { recorded, sentEmails, stub } = useSendingPipeline({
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

  it("keeps the files made for the email, and none when it carries the stored document", async () => {
    stub(recipientCapabilities, "getRecipientCapabilities").mockResolvedValue(null);
    stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-visual"));
    stub(facturX, "embedFacturX").mockResolvedValue(Buffer.from("%PDF-hybrid"));
    const invoice = { documentType: "invoice", document: invoiceDocument() };
    const to = ["accounting@buyer.example"];
    const contents = (index: number) =>
      recorded[index].delivery.emailFiles?.map((file: any) => [file.filename, Buffer.from(file.embeddedDocument, "base64").toString()]);

    for (const recipient of ["0208:0598726857", null]) {
      recorded.length = 0;
      sentEmails.length = 0;
      const email = { to, when: "always" as const };
      const pdfGeneration = { enabled: false, filename: "copy.pdf" };
      await send({ ...invoice, recipient, email });
      await send({ ...invoice, recipient, pdfGeneration, email: { ...email, format: "pdf" } });
      await send({ ...invoice, recipient, pdfGeneration, email: { ...email, documentProfile: "factur-x-en16931" } });
      expect(sentEmails).toHaveLength(3);
      expect(contents(0)).toBeUndefined();
      expect(contents(1)).toEqual([["copy.pdf", "%PDF-visual"]]);
      expect(contents(2)).toEqual([["copy.pdf", "%PDF-hybrid"]]);
    }

    await send({ ...invoice, recipient: "0208:0598726857", email: { to, when: "always", documentProfile: "en16931-cii" } });
    expect(contents(3)).toEqual([[expect.stringMatching(/\.xml$/), sentEmails[3].xmlDocument]]);
  });
});
