import type { Company } from "@peppol/data/companies";
import { peppolUblBis3CreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-creditnote";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { invoiceResponseDocumentType } from "@peppol/utils/type-repository/document-types/invoiceResponse";
import { peppolUblInvoiceResponseCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-invoice-response";
import { peppolUblMlrCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-message-level-response";
import {
  messageLevelResponseToXML,
  type MessageLevelLineResponse,
} from "@peppol/utils/parsing/message-level-response/to-xml";
import type { InvoiceResponseStatusKey } from "@peppol/utils/invoice-responses";
import { ulid } from "ulid";

export const SAMPLE_DOCUMENT_KEYS = ["invoice", "creditNote"] as const;
export type SampleDocumentKey = (typeof SAMPLE_DOCUMENT_KEYS)[number];

const BILLING_PROCESS_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/** The Belgian VAT number of the sample seller when its address does not give one. */
const FALLBACK_SELLER_VAT_NUMBER = "BE0750000040";

/**
 * The seller's VAT number: the one the sender's address gives for a Belgian enterprise
 * number (0208) or VAT number (9925), or else a fixed one. A standard-rated invoice
 * needs the seller's VAT number (BR-S-02), whatever address it comes from.
 */
function sellerVatNumber(senderId: string): string {
  const [scheme, identifier = ""] = senderId.split(":");
  if (scheme === "0208" && /^\d{10}$/.test(identifier)) return `BE${identifier}`;
  if (scheme === "9925") return identifier.toUpperCase();
  return FALLBACK_SELLER_VAT_NUMBER;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * A realistic document from a simulated supplier to one of the team's companies, as
 * the supplier's access point would deliver it: Peppol BIS Billing 3.0 UBL.
 */
export function buildSampleDocument(
  key: SampleDocumentKey,
  context: { senderId: string; receiverId: string; buyer: Company },
): { xml: string; docTypeId: string; processId: string } {
  const issueDate = new Date();
  const dueDate = new Date(issueDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  const number = `SIM-${ulid().slice(-8)}`;
  const party = {
    seller: {
      name: "Simulated Supplier BV",
      street: "Simulatiestraat 1",
      street2: null,
      city: "Gent",
      postalZone: "9000",
      country: "BE",
      vatNumber: sellerVatNumber(context.senderId),
    },
    buyer: {
      name: context.buyer.name,
      street: context.buyer.address,
      street2: null,
      city: context.buyer.city,
      postalZone: context.buyer.postalCode,
      country: context.buyer.country,
      vatNumber: context.buyer.vatNumber,
    },
  };
  const lines = [
    { name: "Bread flour, 25 kg", quantity: "10", unitCode: "C62", netPriceAmount: "32.00", vat: { category: "S", percentage: "6.00" } },
    { name: "Baking paper, roll", quantity: "20", unitCode: "C62", netPriceAmount: "31.50", vat: { category: "S", percentage: "21.00" } },
    { name: "Delivery", quantity: "1", unitCode: "C62", netPriceAmount: "80.00", vat: { category: "S", percentage: "21.00" } },
  ];
  const encodeContext = {
    senderAddress: context.senderId,
    recipientAddress: context.receiverId,
    processId: BILLING_PROCESS_ID,
    isDocumentValidationEnforced: false,
  };

  if (key === "creditNote") {
    const creditNote = creditNoteDocumentType.documentSchema.parse({
      creditNoteNumber: number,
      issueDate: isoDate(issueDate),
      currency: "EUR",
      ...party,
      note: "Credit for the returned baking paper.",
      lines: [lines[1]],
    });
    return {
      xml: peppolUblBis3CreditnoteCodec.encode(creditNote, encodeContext),
      docTypeId: peppolUblBis3CreditnoteCodec.peppol.docTypeId,
      processId: BILLING_PROCESS_ID,
    };
  }

  const invoice = invoiceDocumentType.documentSchema.parse({
    invoiceNumber: number,
    issueDate: isoDate(issueDate),
    dueDate: isoDate(dueDate),
    currency: "EUR",
    ...party,
    paymentMeans: [{ paymentMethod: "credit_transfer", reference: number, iban: "BE68539007547034" }],
    lines,
  });
  return {
    xml: peppolUblBis3InvoiceCodec.encode(invoice, encodeContext),
    docTypeId: peppolUblBis3InvoiceCodec.peppol.docTypeId,
    processId: BILLING_PROCESS_ID,
  };
}

const MLR_CUSTOMIZATION_ID = "urn:fdc:peppol.eu:poacc:trns:mlr:3";
const MLR_PROCESS_ID = "urn:fdc:peppol.eu:poacc:bis:mlr:3";

/**
 * The message level response a receiving access point sends back for a document it
 * received: accepted, or rejected with the business rules the document broke.
 */
export function buildMessageLevelResponse(context: {
  /** The receiving side, which answers. */
  senderId: string;
  /** The sending company, which gets the answer. */
  receiverId: string;
  /** The envelope of the answered document. */
  envelopeId: string;
  responseCode: "AP" | "RE";
  lineResponses: MessageLevelLineResponse[];
}): { xml: string; docTypeId: string; processId: string } {
  const xml = messageLevelResponseToXML({
    messageLevelResponse: {
      id: `MLR-${ulid().slice(-8)}`,
      issueDate: isoDate(new Date()),
      responseCode: context.responseCode,
      envelopeId: context.envelopeId,
    },
    senderAddress: context.senderId,
    recipientAddress: context.receiverId,
    profile: { customizationId: MLR_CUSTOMIZATION_ID, processId: MLR_PROCESS_ID },
    lineResponses: context.responseCode === "RE" ? context.lineResponses : [],
  });
  return { xml, docTypeId: peppolUblMlrCodec.peppol.docTypeId, processId: MLR_PROCESS_ID };
}

const INVOICE_RESPONSE_PROCESS_ID = "urn:fdc:peppol.eu:poacc:bis:invoice_response:3";

export type SimulatedClarification = {
  type: "reason" | "action";
  code: string;
  description?: string | null;
};

/**
 * The Invoice Response a buyer sends about an invoice or credit note it received,
 * written by the same writer as a response sent through Recommand.
 */
export function buildInvoiceResponse(context: {
  /** The buyer, which answers. */
  senderId: string;
  /** The seller's company, which sent the invoice. */
  receiverId: string;
  buyerName: string;
  sellerName: string;
  documentReference: { id: string; issueDate: string | null; documentTypeCode: string };
  status: InvoiceResponseStatusKey;
  clarifications: SimulatedClarification[];
}): { xml: string; docTypeId: string; processId: string } {
  const today = isoDate(new Date());
  const invoiceResponse = invoiceResponseDocumentType.documentSchema.parse({
    invoiceResponseNumber: `IMR-${ulid().slice(-8)}`,
    issueDate: today,
    status: context.status,
    effectiveDate: today,
    clarifications: context.clarifications.map((clarification) => ({ conditions: [], ...clarification })),
    documentReference: context.documentReference,
    sender: { name: context.buyerName },
    receiver: { name: context.sellerName },
  });
  return {
    xml: peppolUblInvoiceResponseCodec.encode(invoiceResponse, {
      processId: INVOICE_RESPONSE_PROCESS_ID,
      senderAddress: context.senderId,
      recipientAddress: context.receiverId,
      isDocumentValidationEnforced: false,
    }),
    docTypeId: peppolUblInvoiceResponseCodec.peppol.docTypeId,
    processId: INVOICE_RESPONSE_PROCESS_ID,
  };
}
