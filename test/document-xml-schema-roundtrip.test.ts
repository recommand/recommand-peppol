import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { codecsWithPeppolBinding } from "@peppol/utils/type-repository/peppol";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import type {
  ParsedOrUnknownDocumentType,
  ReportingDocumentTypeKey,
} from "../utils/type-repository/document-types/types";
import type { ParsedDocument } from "../utils/document-filename";
import { creditNoteSchema, type CreditNote } from "../utils/parsing/creditnote/schemas";
import { invoiceSchema, type Invoice } from "../utils/parsing/invoice/schemas";
import {
  calculateLineAmount,
  calculateTotals,
  calculateVat,
} from "../utils/parsing/invoice/calculations";
import { invoiceResponseSchema } from "../utils/parsing/invoice-response/schemas";
import { messageLevelResponseSchema } from "../utils/parsing/message-level-response/schemas";
import { franceCdarSchema } from "../utils/parsing/france-cdar/schemas";
import { orderSchema, type Order } from "../utils/parsing/order/schemas";
import { orderResponseSchema } from "../utils/parsing/order-response/schemas";
import { despatchAdviceSchema } from "../utils/parsing/despatch-advice/schemas";
import {
  selfBillingCreditNoteSchema,
  type SelfBillingCreditNote,
} from "../utils/parsing/self-billing-creditnote/schemas";
import {
  selfBillingInvoiceSchema,
  type SelfBillingInvoice,
} from "../utils/parsing/self-billing-invoice/schemas";

const senderAddress = "0208:0428643097";
const recipientAddress = "0208:0598726857";

const schemasByType = {
  invoice: invoiceSchema,
  creditNote: creditNoteSchema,
  selfBillingInvoice: selfBillingInvoiceSchema,
  selfBillingCreditNote: selfBillingCreditNoteSchema,
  messageLevelResponse: messageLevelResponseSchema,
  frenchInvoicingCdar: franceCdarSchema,
  invoiceResponse: invoiceResponseSchema,
  order: orderSchema,
  orderResponse: orderResponseSchema,
  despatchAdvice: despatchAdviceSchema,
  // Reporting types are filed as data and have no XML representation, so they are
  // deliberately outside this roundtrip.
} satisfies Record<
  Exclude<ParsedOrUnknownDocumentType, "unknown" | ReportingDocumentTypeKey>,
  z.ZodTypeAny
>;

type SchemaDocumentType = keyof typeof schemasByType;
type BillingDocument = Invoice | CreditNote | SelfBillingInvoice | SelfBillingCreditNote;

function hasSchemaFor(type: ParsedOrUnknownDocumentType): type is SchemaDocumentType {
  return type in schemasByType;
}

function valueForPath(path: string[]): unknown {
  const field = path.at(-1) ?? "";
  const joined = path.join(".");

  if (field === "country" || field === "originCountry") return "FR";
  if (
    field === "issueDate" ||
    field === "invoiceIssueDate" ||
    field === "dueDate" ||
    field === "effectiveDate" ||
    field === "startDate" ||
    field === "endDate" ||
    field === "date" ||
    field === "validityEndDate" ||
    field === "actualDespatchDate" ||
    field === "expiryDate" ||
    field === "bestBeforeDate" ||
    field === "manufactureDate"
  ) {
    return "2025-01-01";
  }
  if (field === "email") return "schema@example.com";
  if (field === "phone") return "+32123456789";
  if (field === "vatNumber") return joined.includes("buyer") ? "FR23341815675" : "FR40303265045";
  if (field === "enterpriseNumber") return joined.includes("buyer") ? "341815675" : "303265045";
  if (field === "enterpriseNumberScheme") return "0002";
  if (field === "scheme") return "0208";
  if (field === "identifier") return "1234567894";
  if (field === "paymentMethod") return "credit_transfer";
  if (field === "iban") return "BE1234567890";
  if (field === "financialInstitutionBranch") return "GEBABEBB";
  if (field === "currency") return "EUR";
  if (field === "category") return "S";
  if (field === "percentage") return "20.00";
  if (field === "unitCode") return "C62";
  if (field === "quantity" || field === "baseQuantity") return "2";
  if (field.endsWith("Amount") || field === "amount") return "10.00";
  if (field === "mimeCode") return "text/plain";
  if (field === "filename") return "schema.txt";
  if (field === "embeddedDocument") return "SGVsbG8=";
  if (field === "url") return "https://example.com/schema.txt";
  if (field === "responseCode") return "AP";
  if (field === "phase") return "23";
  if (field === "businessProcess") return "REGULATED";
  if (field === "statusCode") return "205";
  if (field === "senderRole") return "BY";
  if (field === "issuerRole") return "BY";
  if (field === "recipientRole") return "SE";
  if (field === "issuerLegalId" || field === "sellerLegalId" || field === "recipientLegalId") {
    return "123456789";
  }
  if (
    field === "issuerLegalIdScheme" ||
    field === "sellerLegalIdScheme" ||
    field === "recipientLegalIdScheme"
  ) {
    return "0002";
  }
  if (field === "recipientElectronicAddress") return "123456789_STATUTS";
  if (field === "recipientElectronicAddressScheme") return "0225";
  if (field === "vatPercent") return "20.00";
  if (field === "schemeVersion") return "1.0";
  // A measure, such as the gross weight of a shipment.
  if (field === "value" && /gross/.test(joined)) return "2";
  if (field === "value") return "Schema value";

  return `${field || "value"}-schema`;
}

function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (schema instanceof z.ZodDefault) return unwrap(schema._def.innerType);
  if (schema instanceof z.ZodOptional) return unwrap(schema._def.innerType);
  if (schema instanceof z.ZodNullable) return unwrap(schema._def.innerType);
  if (schema instanceof z.ZodEffects) return unwrap(schema._def.schema);
  if (schema instanceof z.ZodBranded) return unwrap(schema._def.type);
  return schema;
}

function sampleFromSchema(schema: z.ZodTypeAny, path: string[] = []): unknown {
  const unwrapped = unwrap(schema);

  if (unwrapped instanceof z.ZodObject) {
    return Object.fromEntries(
      Object.entries(unwrapped.shape).map(([key, value]) => [
        key,
        sampleFromSchema(value as z.ZodTypeAny, [...path, key]),
      ])
    );
  }

  if (unwrapped instanceof z.ZodArray) {
    return [sampleFromSchema(unwrapped._def.type, [...path, "0"])];
  }

  if (unwrapped instanceof z.ZodUnion) {
    return sampleFromSchema(unwrapped._def.options[0], path);
  }

  if (unwrapped instanceof z.ZodDiscriminatedUnion) {
    return sampleFromSchema(unwrapped._def.options[0], path);
  }

  if (unwrapped instanceof z.ZodEnum) {
    const preferredValue = valueForPath(path);
    return unwrapped.options.includes(preferredValue as string)
      ? preferredValue
      : unwrapped.options[0];
  }

  if (unwrapped instanceof z.ZodNativeEnum) {
    const values = Object.values(unwrapped._def.values).filter(
      (value) => typeof value === "string"
    );
    const preferredValue = valueForPath(path);
    return values.includes(preferredValue as string) ? preferredValue : values[0];
  }

  if (unwrapped instanceof z.ZodString) return valueForPath(path);
  if (unwrapped instanceof z.ZodNumber) return 10;
  if (unwrapped instanceof z.ZodBoolean) return true;
  if (unwrapped instanceof z.ZodLiteral) return unwrapped._def.value;

  return valueForPath(path);
}

function normalizeBillingDocument<T extends BillingDocument>(document: T): T {
  const lines = document.lines.map((line) => ({
    ...line,
    netAmount: calculateLineAmount(line),
  }));
  // Only the seller has a tax registration identifier (BT-32).
  const { taxRegistrationId: _taxRegistrationId, ...buyer } = document.buyer ?? {};
  const withLines = { ...document, ...(document.buyer && { buyer }), lines };
  const vat = calculateVat({ document: withLines, isDocumentValidationEnforced: false });
  const totals = calculateTotals({ ...withLines, vat, totals: undefined });

  return { ...withLines, vat, totals };
}

function generatedDocumentFor(type: ParsedOrUnknownDocumentType): ParsedDocument {
  if (!hasSchemaFor(type)) throw new Error(`No schema sample is available for ${type}`);

  const schema = schemasByType[type];

  const sample = sampleFromSchema(schema);
  if (type === "frenchInvoicingCdar") {
    const franceCdarSample = sample as Record<string, unknown>;
    Object.assign(franceCdarSample, {
      issueDate: "2025-01-01T12:00:00",
      statusDate: "2025-01-01T12:00:00",
      invoiceIssueDate: "2025-01-01",
    });
    delete franceCdarSample.reasonCode;
    delete franceCdarSample.reason;
    delete franceCdarSample.reasonNote;
  }
  if (type === "invoiceResponse") {
    // The addresses are written from the transmission, not from the document.
    const invoiceResponseSample = sample as Record<string, any>;
    const [senderScheme, senderIdentifier] = senderAddress.split(":");
    const [recipientScheme, recipientIdentifier] = recipientAddress.split(":");
    invoiceResponseSample.sender.electronicAddress = { scheme: senderScheme, identifier: senderIdentifier };
    invoiceResponseSample.receiver.electronicAddress = { scheme: recipientScheme, identifier: recipientIdentifier };
  }
  const generated = schema.parse(sample) as ParsedDocument;
  if (!("lines" in generated)) return generated;
  if (type === "orderResponse" || type === "despatchAdvice") return generated;
  if (type === "order") {
    // A Peppol order has no place for the seller's VAT number.
    const order = generated as Order;
    return schema.parse({ ...order, seller: { ...order.seller, vatNumber: null } }) as ParsedDocument;
  }
  return schema.parse(normalizeBillingDocument(generated as BillingDocument)) as ParsedDocument;
}

type WithCountrySpecific = ParsedDocument & { countrySpecific?: unknown };

function documentForFormat(
  format: AnyCodecWithPeppolBinding,
  document: ParsedDocument
): ParsedDocument {
  if (!("lines" in document)) return document;
  const {
    countrySpecific: _countrySpecific,
    ...sharedDocument
  } = document as WithCountrySpecific;
  if (!format.translatableTitle.includes("France")) return sharedDocument as ParsedDocument;
  return {
    ...sharedDocument,
    countrySpecific: {
      country: "FR",
      billingMode: "B1",
      // The schema defaults this, so a parsed document always carries it.
      businessProcess: "REGULATED",
      recoveryCostsNote: "Indemnité forfaitaire de 40 EUR pour frais de recouvrement.",
      latePaymentPenaltiesNote: "Pénalités de retard selon les conditions de paiement.",
      earlyPaymentDiscountNote: "Aucun escompte accordé pour paiement anticipé.",
    },
  } as ParsedDocument;
}

function withoutCountrySpecific(document: ParsedDocument): ParsedDocument {
  if (!("lines" in document)) return document;
  const { countrySpecific: _countrySpecific, ...sharedDocument } = document as WithCountrySpecific;
  return sharedDocument as ParsedDocument;
}

function formatsForType(type: SchemaDocumentType): AnyCodecWithPeppolBinding[] {
  return codecsWithPeppolBinding.filter((format) =>
    format.supportedDocumentTypes.some((documentType) => documentType.key === type)
  );
}

// Types that must round-trip through both their UBL and CII (D22B) handlers.
const minimumHandlerCount: Partial<Record<SchemaDocumentType, number>> = {
  invoice: 4,
  creditNote: 4,
};

function roundTripFormat(format: AnyCodecWithPeppolBinding, document: ParsedDocument) {
  const processId = format.peppol.supportedProcessIds[0];
  const parsed = format.decode(
    format.encode(document, {
      processId,
      senderAddress,
      recipientAddress,
      isDocumentValidationEnforced: false,
    }),
    processId,
  );
  const reparsed = format.decode(
    format.encode(parsed, {
      processId,
      senderAddress,
      recipientAddress,
      isDocumentValidationEnforced: false,
    }),
    processId,
  );

  return { parsed, reparsed };
}

describe("document formats schema-driven round-trip", () => {
  for (const type of Object.keys(schemasByType) as SchemaDocumentType[]) {
    const formats = formatsForType(type);

    describe(type, () => {
      it(`registers at least ${minimumHandlerCount[type] ?? 1} format(s)`, () => {
        expect(formats.length, `${type} formats`).toBeGreaterThanOrEqual(
          minimumHandlerCount[type] ?? 1
        );
      });

      for (const format of formats) {
        it(`round-trips via ${format.translatableTitle}`, () => {
          const document = documentForFormat(format, generatedDocumentFor(type));
          const { parsed, reparsed } = roundTripFormat(format, document);

          expect(parsed, format.translatableTitle).toEqual(document);
          expect(reparsed, format.translatableTitle).toEqual(parsed);
        });
      }

      if (formats.length > 1) {
        it("formats produce equivalent parsed documents", () => {
          const document = generatedDocumentFor(type);
          const parsedDocuments = formats.map(
            (format) =>
              withoutCountrySpecific(
                roundTripFormat(format, documentForFormat(format, document)).parsed
              )
          );

          const [firstDocument, ...otherDocuments] = parsedDocuments;
          for (const parsedDocument of otherDocuments) {
            expect(parsedDocument, `${type} formats`).toEqual(firstDocument);
          }
        });
      }
    });
  }
});
