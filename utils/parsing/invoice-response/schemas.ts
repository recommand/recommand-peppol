import z from "zod";
import "zod-openapi/extend";
import {
    INVOICE_RESPONSE_ACTIONS,
    INVOICE_RESPONSE_REASONS,
    INVOICE_RESPONSE_STATUSES,
    describeKeys,
    keysOf,
} from "@peppol/utils/invoice-responses";

/** The statuses a response has to clarify (PEPPOL-T111-R001). */
const STATUSES_REQUIRING_CLARIFICATION: readonly string[] = ["under_query", "conditionally_accepted", "rejected"];

export const invoiceResponseStatusSchema = z.enum(keysOf(INVOICE_RESPONSE_STATUSES)).openapi({
    description: `The status the buyer gives the invoice: ${describeKeys(INVOICE_RESPONSE_STATUSES)}.`,
    examples: ["accepted"],
    ref: "InvoiceResponseStatus",
});

const partyIdentifierSchema = z.object({
    scheme: z.string().nullish().openapi({
        description: "The scheme the identifier is registered under. Schemes can be found [here](https://docs.peppol.eu/poacc/upgrade-3/codelist/ICD/).",
        examples: ["0208"],
    }),
    identifier: z.string().min(1).openapi({ examples: ["0123456789"] }),
}).openapi({ ref: "InvoiceResponsePartyIdentifier" });

const contactSchema = z.object({
    name: z.string().nullish().openapi({ examples: ["Invoice processing department"] }),
    phone: z.string().nullish().openapi({ examples: ["+32 2 123 45 67"] }),
    email: z.string().nullish().openapi({ examples: ["invoices@example.com"] }),
}).openapi({ ref: "InvoiceResponseContact" });

const electronicAddressSchema = z.object({
    scheme: z.string().openapi({ examples: ["0208"] }),
    identifier: z.string().openapi({ examples: ["0123456789"] }),
}).openapi({ ref: "InvoiceResponseElectronicAddress" });

const exchangingPartySchema = z.object({
    name: z.string().openapi({
        description: "The registered name of the party.",
        examples: ["Buyer Company"],
    }),
    electronicAddress: electronicAddressSchema.nullish().openapi({
        description: "The Peppol address the document names for this party. Set by Recommand when sending.",
    }),
    partyIdentifier: partyIdentifierSchema.nullish().openapi({
        description: "An identifier of the party, such as a company number or a GLN.",
    }),
});

const invoicePartySchema = z.object({
    name: z.string().min(1).openapi({ examples: ["Seller Company"] }),
    partyIdentifier: partyIdentifierSchema.nullish().openapi({
        description: "An identifier of the party, such as a company number or a GLN.",
    }),
}).openapi({ ref: "InvoiceResponseInvoiceParty" });

const conditionSchema = z.object({
    attributeId: z.string().min(1).openapi({
        description: "The business term of the invoice the clarification is about.",
        examples: ["BT-48"],
    }),
    description: z.string().nullish().openapi({
        description: "The value the buyer expects for that business term.",
        examples: ["BE0123456789"],
    }),
}).openapi({ ref: "InvoiceResponseCondition" });

const clarificationSchema = z.object({
    type: z.enum(["reason", "action"]).nullish().openapi({
        description:
            "Whether `code` says why the invoice has this status (`reason`) or what the buyer asks the seller to do (`action`). Null for a clarification that only has a description.",
        examples: ["reason"],
    }),
    code: z.string().nullish().openapi({
        description: `The clarification as a code. For a \`reason\`: ${describeKeys(INVOICE_RESPONSE_REASONS)}. For an \`action\`: ${describeKeys(INVOICE_RESPONSE_ACTIONS)}. A code of a received document that is on neither list is given as the document states it.`,
        examples: ["references_incorrect"],
    }),
    description: z.string().nullish().openapi({
        description: "The clarification in words. It has to say the same as the code when both are given.",
        examples: ["The purchase order number is missing."],
    }),
    conditions: z.array(conditionSchema).default([]).openapi({
        description: "The parts of the invoice the clarification is about, each with the value the buyer expects.",
    }),
});
const receivedClarificationSchema = clarificationSchema.openapi({ ref: "InvoiceResponseClarification" });

const documentReferenceSchema = z.object({
    id: z.string().min(1).openapi({
        description: "The number of the invoice or credit note the response answers, as it appears on that document.",
        examples: ["INV-2024-0042"],
    }),
    issueDate: z.string().date().nullish().openapi({
        description: "The issue date of that invoice or credit note.",
        examples: ["2024-03-15"],
    }),
    documentTypeCode: z.string().min(1).openapi({
        description: "The type code of the answered document, as that document states it: `380` for an invoice, `381` for a credit note, `389` for a self-billing invoice, `261` for a self-billing credit note.",
        examples: ["380"],
    }),
});

export const invoiceResponseSchema = z.object({
    invoiceResponseNumber: z.string().openapi({
        description: "The number the buyer assigned to the response.",
        examples: ["IMR-2024-0001"],
    }),
    issueDate: z.string().date().openapi({ examples: ["2024-03-20"] }),
    issueTime: z.string().nullish().openapi({ examples: ["13:34:32"] }),
    note: z.string().nullish().openapi({ description: "A free text note about the response." }),
    status: invoiceResponseStatusSchema,
    effectiveDate: z.string().date().nullish().openapi({
        description: "The date the invoice got this status.",
        examples: ["2024-03-20"],
    }),
    clarifications: z.array(receivedClarificationSchema).default([]).openapi({
        description: "Why the invoice has this status and what the buyer asks the seller to do.",
    }),
    documentReference: documentReferenceSchema.openapi({
        ref: "InvoiceResponseDocumentReference",
        description: "The invoice or credit note the response answers. A response answers exactly one document.",
    }),
    sender: exchangingPartySchema.extend({
        contact: contactSchema.nullish().openapi({ description: "Who the seller can contact about the response." }),
    }).openapi({
        ref: "InvoiceResponseSender",
        description: "The party that sends the response: the buyer, or a service provider that processes invoices for the buyer.",
    }),
    receiver: exchangingPartySchema.openapi({
        ref: "InvoiceResponseReceiver",
        description: "The party that sent the invoice: the seller, or a service provider acting for the seller.",
    }),
    seller: invoicePartySchema.nullish().openapi({
        description: "The seller as the invoice names it. Needed when `receiver` is a service provider rather than the seller.",
    }),
    buyer: invoicePartySchema.nullish().openapi({
        description: "The buyer as the invoice names it. Needed when `sender` is a service provider rather than the buyer.",
    }),
}).openapi({ ref: "InvoiceResponse", title: "Invoice Response", description: "The buyer's answer to an invoice or credit note" });

const sendClarificationSchema = z.discriminatedUnion("type", [
    clarificationSchema.extend({
        type: z.literal("reason"),
        code: z.enum(keysOf(INVOICE_RESPONSE_REASONS)),
    }).openapi({ ref: "SendInvoiceResponseReason" }),
    clarificationSchema.extend({
        type: z.literal("action"),
        code: z.enum(keysOf(INVOICE_RESPONSE_ACTIONS)),
    }).openapi({ ref: "SendInvoiceResponseAction" }),
]);

const sendExchangingPartySchema = exchangingPartySchema.omit({ electronicAddress: true });

export const sendInvoiceResponseSchema = invoiceResponseSchema.extend({
    invoiceResponseNumber: z.string().nullish().openapi({
        description: "The number you assign to the response. If not provided, an identifier is generated.",
        examples: ["IMR-2024-0001"],
    }),
    issueDate: z.string().date().nullish().openapi({
        examples: ["2024-03-20"],
        description: "If not provided, the issue date will be the current date.",
    }),
    issueTime: z.string().regex(/^\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/, "Use the format hh:mm:ss, optionally followed by a time zone.").nullish().openapi({
        examples: ["13:34:32"],
    }),
    documentReference: documentReferenceSchema.extend({
        documentTypeCode: z.string().regex(/^\d{1,3}$/, "Use the numeric type code of the answered document, such as 380 or 381.").openapi({
            description: "The type code of the answered document, as that document states it: `380` for an invoice, `381` for a credit note, `389` for a self-billing invoice, `261` for a self-billing credit note.",
            examples: ["380"],
        }),
    }).openapi({
        ref: "SendInvoiceResponseDocumentReference",
        description: "The invoice or credit note the response answers. A response answers exactly one document.",
    }),
    clarifications: z.array(sendClarificationSchema).default([]).openapi({
        description:
            "Why the invoice has this status and what the buyer asks the seller to do. The statuses `under_query`, `conditionally_accepted` and `rejected` need at least one. The reason `partially_paid` is only allowed with the status `paid` and needs a description, as does the code `other`.",
    }),
    sender: sendExchangingPartySchema.extend({
        name: z.string().min(1).nullish().openapi({
            description: "The registered name of the sending party. If not provided, the name of the company is used.",
        }),
        contact: contactSchema.nullish().openapi({ description: "Who the seller can contact about the response." }),
    }).openapi({ ref: "SendInvoiceResponseSender" }).nullish().openapi({
        description: "The party that sends the response. Its Peppol address is the one of the company you send from.",
    }),
    receiver: sendExchangingPartySchema.extend({
        name: z.string().min(1).openapi({
            description: "The registered name of the party.",
            examples: ["Seller Company"],
        }),
    }).openapi({
        ref: "SendInvoiceResponseReceiver",
        description: "The party that sent the invoice. Its Peppol address is the `recipient` of the request.",
    }),
}).superRefine((response, ctx) => {
    const { clarifications, status } = response;
    // PEPPOL-T111-R001
    if (STATUSES_REQUIRING_CLARIFICATION.includes(status) && clarifications.length === 0) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["clarifications"],
            message: `The status ${status} needs at least one clarification.`,
        });
    }
    clarifications.forEach((clarification, index) => {
        const hasDescription = !!clarification.description?.trim();
        const isPartialPayment = clarification.type === "reason" && clarification.code === "partially_paid";
        // PEPPOL-T111-R005. The published test for this rule never fails, so a
        // validator does not catch it.
        if (isPartialPayment && status !== "paid") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "code"],
                message: "The reason partially_paid is only allowed with the status paid.",
            });
        }
        // PEPPOL-T111-R004
        if (isPartialPayment && !hasDescription) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "description"],
                message: "The reason partially_paid needs a description.",
            });
        }
        // PEPPOL-T111-R002. A warning in the specification, refused here on purpose:
        // "other" without a description tells the seller nothing.
        if (clarification.code === "other" && !hasDescription) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "description"],
                message: "The code other needs a description.",
            });
        }
    });
}).openapi({ ref: "SendInvoiceResponse", title: "Invoice Response to send", description: "The answer to an invoice or credit note you received" });

export type InvoiceResponse = z.infer<typeof invoiceResponseSchema>;
export type SendInvoiceResponse = z.infer<typeof sendInvoiceResponseSchema>;
