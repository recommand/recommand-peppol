import type { Company } from "@peppol/data/companies";
import { peppolUblBis3CreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-creditnote";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { invoiceResponseDocumentType } from "@peppol/utils/type-repository/document-types/invoiceResponse";
import { peppolUblInvoiceResponseCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-invoice-response";
import type { InvoiceResponseStatusKey } from "@peppol/utils/invoice-responses";
import { ulid } from "ulid";

export const SAMPLE_DOCUMENT_KEYS = ["invoice", "creditNote"] as const;
export type SampleDocumentKey = (typeof SAMPLE_DOCUMENT_KEYS)[number];

const BILLING_PROCESS_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/** The Belgian VAT number of a simulated party when its address does not give one. */
const FALLBACK_SELLER_VAT_NUMBER = "BE0750000040";

/**
 * The VAT number of a simulated party: the one its Peppol address gives for a Belgian
 * enterprise number (0208) or VAT number (9925), or else a fixed one. A standard-rated
 * invoice needs the seller's VAT number (BR-S-02), whatever address it comes from.
 */
function simulatedVatNumber(address: string): string {
  const [scheme, identifier = ""] = address.split(":");
  if (scheme === "0208" && /^\d{10}$/.test(identifier)) return `BE${identifier}`;
  if (scheme === "9925") return identifier.toUpperCase();
  return FALLBACK_SELLER_VAT_NUMBER;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A party of a sample document that is one of the team's companies. */
function companyParty(company: Company, vatNumber: string | null) {
  return {
    name: company.name,
    street: company.address,
    street2: null,
    city: company.city,
    postalZone: company.postalCode,
    country: company.country,
    vatNumber,
  };
}

/** A party of a sample document that is the simulated counterparty. */
function counterpartyParty(name: string, address: string) {
  return {
    name,
    street: "Simulatiestraat 1",
    street2: null,
    city: "Gent",
    postalZone: "9000",
    country: "BE",
    vatNumber: simulatedVatNumber(address),
  };
}

type SampleLine = {
  name: string;
  quantity: string;
  unitCode: string;
  netPriceAmount: string;
  vat: { category: string; percentage: string };
};

/**
 * What a sample bills, by the company's role in it. A document a supplier sends the
 * company and one the company sends a customer are about different things and are
 * numbered apart, so the two are not mistaken for each other in a list of documents.
 */
const SAMPLE_CONTENT: Record<
  "buyer" | "seller",
  { numberPrefix: string; lines: SampleLine[]; creditNote: { note: string; lines: SampleLine[] } }
> = {
  // A supplier bills the company for supplies, and credits the ones it took back.
  buyer: {
    numberPrefix: "SIM-IN",
    lines: [
      { name: "Bread flour, 25 kg", quantity: "10", unitCode: "C62", netPriceAmount: "32.00", vat: { category: "S", percentage: "6.00" } },
      { name: "Baking paper, roll", quantity: "20", unitCode: "C62", netPriceAmount: "31.50", vat: { category: "S", percentage: "21.00" } },
      { name: "Delivery", quantity: "1", unitCode: "C62", netPriceAmount: "80.00", vat: { category: "S", percentage: "21.00" } },
    ],
    creditNote: {
      note: "Credit for the returned baking paper.",
      lines: [
        { name: "Baking paper, roll", quantity: "20", unitCode: "C62", netPriceAmount: "31.50", vat: { category: "S", percentage: "21.00" } },
      ],
    },
  },
  // The company bills a customer for workshops, and credits the one that was cancelled.
  seller: {
    numberPrefix: "SIM-OUT",
    lines: [
      { name: "Workshop, half day", quantity: "2", unitCode: "C62", netPriceAmount: "450.00", vat: { category: "S", percentage: "21.00" } },
      { name: "Course handbook", quantity: "12", unitCode: "C62", netPriceAmount: "18.50", vat: { category: "S", percentage: "6.00" } },
      { name: "Travel costs", quantity: "1", unitCode: "C62", netPriceAmount: "65.00", vat: { category: "S", percentage: "21.00" } },
    ],
    creditNote: {
      note: "Credit for the cancelled second workshop.",
      lines: [
        { name: "Workshop, half day", quantity: "1", unitCode: "C62", netPriceAmount: "450.00", vat: { category: "S", percentage: "21.00" } },
      ],
    },
  },
};

/**
 * A realistic Peppol BIS Billing 3.0 UBL document between one of the team's companies
 * and a simulated counterparty. The company is the buyer of a document a supplier
 * sends it, and the seller of one it sends to a customer; the two bill different
 * things.
 */
export function buildSampleDocument(
  key: SampleDocumentKey,
  context: { senderId: string; receiverId: string; company: Company; companyRole: "buyer" | "seller" },
): { xml: string; docTypeId: string; processId: string } {
  const issueDate = new Date();
  const dueDate = new Date(issueDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  const content = SAMPLE_CONTENT[context.companyRole];
  const number = `${content.numberPrefix}-${ulid().slice(-8)}`;
  const party =
    context.companyRole === "buyer"
      ? {
          seller: counterpartyParty("Simulated Supplier BV", context.senderId),
          buyer: companyParty(context.company, context.company.vatNumber),
        }
      : {
          // The seller needs a VAT number, which a company may not have entered.
          seller: companyParty(context.company, context.company.vatNumber ?? simulatedVatNumber(context.senderId)),
          buyer: counterpartyParty("Simulated Customer BV", context.receiverId),
        };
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
      note: content.creditNote.note,
      lines: content.creditNote.lines,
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
    lines: content.lines,
  });
  return {
    xml: peppolUblBis3InvoiceCodec.encode(invoice, encodeContext),
    docTypeId: peppolUblBis3InvoiceCodec.peppol.docTypeId,
    processId: BILLING_PROCESS_ID,
  };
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
