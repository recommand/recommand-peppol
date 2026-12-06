import z from "zod";
import "zod-openapi/extend";

/** UNCL4343, the subset OpenPeppol uses for the status of an invoice. */
export const INVOICE_RESPONSE_CODES = ["AB", "IP", "UQ", "CA", "RE", "AP", "PD"] as const;

/** OPStatusReason: why the invoice has the status it has. */
export const INVOICE_RESPONSE_REASON_CODES = [
    "NON", "REF", "LEG", "REC", "QUA", "DEL", "PRI", "QTY", "ITM", "PAY", "UNR", "FIN", "PPD", "OTH",
] as const;

/** OPStatusAction: what the buyer asks the seller to do. */
export const INVOICE_RESPONSE_ACTION_CODES = ["NOA", "PIN", "NIN", "CNF", "CNP", "CNA", "OTH"] as const;

/** The statuses a response has to clarify (PEPPOL-T111-R001). */
const CODES_REQUIRING_CLARIFICATION: readonly string[] = ["UQ", "CA", "RE"];

export const invoiceResponseCodeSchema = z.enum(INVOICE_RESPONSE_CODES).openapi({
    description:
        "The status the buyer gives the invoice: `AB` (received), `IP` (in process), `UQ` (under query), `CA` (conditionally accepted), `RE` (rejected), `AP` (accepted) or `PD` (paid).",
    ref: "InvoiceResponseCode",
});

const partyIdentifierSchema = z.object({
    scheme: z.string().nullish().openapi({
        description: "The scheme the identifier is registered under. Schemes can be found [here](https://docs.peppol.eu/poacc/upgrade-3/codelist/ICD/).",
        examples: ["0208"],
    }),
    identifier: z.string().min(1).openapi({ examples: ["0123456789"] }),
});

const contactSchema = z.object({
    name: z.string().nullish().openapi({ examples: ["Invoice processing department"] }),
    phone: z.string().nullish().openapi({ examples: ["+32 2 123 45 67"] }),
    email: z.string().nullish().openapi({ examples: ["invoices@example.com"] }),
});

const electronicAddressSchema = z.object({
    scheme: z.string().openapi({ examples: ["0208"] }),
    identifier: z.string().openapi({ examples: ["0123456789"] }),
});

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
});

const conditionSchema = z.object({
    attributeId: z.string().min(1).openapi({
        description: "The business term of the invoice the clarification is about.",
        examples: ["BT-48"],
    }),
    description: z.string().nullish().openapi({
        description: "The value the buyer expects for that business term.",
        examples: ["BE0123456789"],
    }),
});

const clarificationSchema = z.object({
    type: z.enum(["reason", "action"]).nullish().openapi({
        description:
            "Whether `code` says why the invoice has this status (`reason`) or what the buyer asks the seller to do (`action`). Null for a clarification that only has a description.",
        examples: ["reason"],
    }),
    code: z.string().nullish().openapi({
        description:
            "The clarification code. For a `reason`: `NON` (no issue), `REF` (references incorrect), `LEG` (legal information incorrect), `REC` (receiver unknown), `QUA` (item quality insufficient), `DEL` (delivery issues), `PRI` (prices incorrect), `QTY` (quantity incorrect), `ITM` (items incorrect), `PAY` (payment terms incorrect), `UNR` (not recognized), `FIN` (finance incorrect), `PPD` (partially paid) or `OTH` (other). For an `action`: `NOA` (no action required), `PIN` (provide information), `NIN` (issue new invoice), `CNF` (credit fully), `CNP` (credit partially), `CNA` (credit the amount) or `OTH` (other).",
        examples: ["REF"],
    }),
    description: z.string().nullish().openapi({
        description: "The clarification in words. It has to say the same as the code when both are given.",
        examples: ["The purchase order number is missing."],
    }),
    conditions: z.array(conditionSchema).default([]).openapi({
        description: "The parts of the invoice the clarification is about, each with the value the buyer expects.",
    }),
});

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
        description: "The type code of the answered document, as that document states it: `380` for an invoice, `381` for a credit note.",
        examples: ["380"],
    }),
});

export const invoiceResponseSchema = z.object({
    id: z.string().openapi({ description: "The identifier of the response.", examples: ["IMR-2024-0001"] }),
    issueDate: z.string().date().openapi({ examples: ["2024-03-20"] }),
    issueTime: z.string().nullish().openapi({ examples: ["13:34:32"] }),
    note: z.string().nullish().openapi({ description: "A free text note about the response." }),
    responseCode: invoiceResponseCodeSchema,
    effectiveDate: z.string().date().nullish().openapi({
        description: "The date the invoice got this status.",
        examples: ["2024-03-20"],
    }),
    clarifications: z.array(clarificationSchema).default([]).openapi({
        description: "Why the invoice has this status and what the buyer asks the seller to do.",
    }),
    documentReference: documentReferenceSchema.openapi({
        description: "The invoice or credit note the response answers. A response answers exactly one document.",
    }),
    sender: exchangingPartySchema.extend({
        contact: contactSchema.nullish().openapi({ description: "Who the seller can contact about the response." }),
    }).openapi({
        description: "The party that sends the response: the buyer, or a service provider that processes invoices for the buyer.",
    }),
    receiver: exchangingPartySchema.openapi({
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
        code: z.enum(INVOICE_RESPONSE_REASON_CODES),
    }),
    clarificationSchema.extend({
        type: z.literal("action"),
        code: z.enum(INVOICE_RESPONSE_ACTION_CODES),
    }),
]);

const sendExchangingPartySchema = exchangingPartySchema.omit({ electronicAddress: true });

export const sendInvoiceResponseSchema = invoiceResponseSchema.extend({
    id: z.string().optional().openapi({
        description: "The identifier of the response. If not provided, the ID will be autogenerated.",
    }),
    issueDate: z.string().date().optional().openapi({
        examples: ["2024-03-20"],
        description: "If not provided, the issue date will be the current date.",
    }),
    issueTime: z.string().regex(/^\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/, "Use the format hh:mm:ss, optionally followed by a time zone.").nullish().openapi({
        examples: ["13:34:32"],
    }),
    documentReference: documentReferenceSchema.extend({
        documentTypeCode: z.string().regex(/^\d{1,3}$/, "Use the numeric type code of the answered document, such as 380 or 381.").openapi({
            description: "The type code of the answered document, as that document states it: `380` for an invoice, `381` for a credit note.",
            examples: ["380"],
        }),
    }).openapi({
        description: "The invoice or credit note the response answers. A response answers exactly one document.",
    }),
    clarifications: z.array(sendClarificationSchema).default([]).openapi({
        description:
            "Why the invoice has this status and what the buyer asks the seller to do. The statuses `UQ`, `CA` and `RE` need at least one. The reason `PPD` (partially paid) is only allowed with status `PD` and needs a description, as does the code `OTH`.",
    }),
    sender: sendExchangingPartySchema.extend({
        name: z.string().min(1).optional().openapi({
            description: "The registered name of the sending party. If not provided, the name of the company is used.",
        }),
        contact: contactSchema.nullish().openapi({ description: "Who the seller can contact about the response." }),
    }).optional().openapi({
        description: "The party that sends the response. Its Peppol address is the one of the company you send from.",
    }),
    receiver: sendExchangingPartySchema.extend({
        name: z.string().min(1).openapi({
            description: "The registered name of the party.",
            examples: ["Seller Company"],
        }),
    }).openapi({
        description: "The party that sent the invoice. Its Peppol address is the `recipient` of the request.",
    }),
}).superRefine((response, ctx) => {
    const { clarifications, responseCode } = response;
    // PEPPOL-T111-R001
    if (CODES_REQUIRING_CLARIFICATION.includes(responseCode) && clarifications.length === 0) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["clarifications"],
            message: `The status ${responseCode} needs at least one clarification with a reason or action code.`,
        });
    }
    clarifications.forEach((clarification, index) => {
        const hasDescription = !!clarification.description?.trim();
        const isPartialPayment = clarification.type === "reason" && clarification.code === "PPD";
        // PEPPOL-T111-R005. The published test for this rule never fails, so a
        // validator does not catch it.
        if (isPartialPayment && responseCode !== "PD") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "code"],
                message: "The reason PPD (partially paid) is only allowed with the status PD.",
            });
        }
        // PEPPOL-T111-R004
        if (isPartialPayment && !hasDescription) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "description"],
                message: "The reason PPD (partially paid) needs a description.",
            });
        }
        // PEPPOL-T111-R002. A warning in the specification, refused here on purpose:
        // "other" without a description tells the seller nothing.
        if (clarification.code === "OTH" && !hasDescription) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["clarifications", index, "description"],
                message: "The code OTH (other) needs a description.",
            });
        }
    });
}).openapi({ ref: "SendInvoiceResponse", title: "Invoice Response to send", description: "The answer to an invoice or credit note you received" });

export type InvoiceResponse = z.infer<typeof invoiceResponseSchema>;
export type SendInvoiceResponse = z.infer<typeof sendInvoiceResponseSchema>;
