import { XMLParser } from "fast-xml-parser";
import { getNullableTextContent, getTextContent } from "../xml-helpers";
import {
    getInvoiceResponseClarificationKeyByCode,
    getInvoiceResponseStatusKeyByCode,
} from "@peppol/utils/invoice-responses";
import { invoiceResponseSchema, type InvoiceResponse } from "./schemas";

const CLARIFICATION_TYPES: Record<string, "reason" | "action"> = {
    OPStatusReason: "reason",
    OPStatusAction: "action",
};

function asArray(value: any): any[] {
    if (value === undefined || value === null) return [];
    return Array.isArray(value) ? value : [value];
}

// An XML date may carry a timezone, which the JSON model does not.
function parseDate(value: any): string | null {
    return getNullableTextContent(value)?.trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
}

function parseIdentifier(value: any) {
    const identifier = getNullableTextContent(value);
    if (!identifier) return null;
    return { scheme: getNullableTextContent(value?.["@_schemeID"]), identifier };
}

function parseExchangingParty(party: any) {
    const endpoint = parseIdentifier(party?.EndpointID);
    return {
        name: getTextContent(party?.PartyLegalEntity?.RegistrationName),
        electronicAddress: endpoint?.scheme
            ? { scheme: endpoint.scheme, identifier: endpoint.identifier }
            : null,
        partyIdentifier: parseIdentifier(asArray(party?.PartyIdentification)[0]?.ID),
    };
}

function parseInvoiceParty(party: any) {
    if (!party) return null;
    const name = getTextContent(asArray(party.PartyName)[0]?.Name);
    if (!name) return null;
    return {
        name,
        partyIdentifier: parseIdentifier(asArray(party.PartyIdentification)[0]?.ID),
    };
}

function parseContact(contact: any) {
    if (!contact) return null;
    const parsed = {
        name: getNullableTextContent(contact.Name),
        phone: getNullableTextContent(contact.Telephone),
        email: getNullableTextContent(contact.ElectronicMail),
    };
    return parsed.name || parsed.phone || parsed.email ? parsed : null;
}

export function parseInvoiceResponseFromXML(xml: string): InvoiceResponse {
    const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        parseAttributeValue: false,
        parseTagValue: false,
        removeNSPrefix: true,
    });
    const invoiceResponse = parser.parse(xml).ApplicationResponse;
    if (!invoiceResponse) {
        throw new Error("Invalid XML: No ApplicationResponse element found");
    }
    const documentResponse = invoiceResponse.DocumentResponse;
    if (!documentResponse?.Response || !documentResponse.DocumentReference) {
        throw new Error("Invalid XML: No document response found");
    }
    const { Response: response, DocumentReference: reference } = documentResponse;

    return invoiceResponseSchema.parse({
        invoiceResponseNumber: getTextContent(invoiceResponse.ID),
        issueDate: parseDate(invoiceResponse.IssueDate),
        issueTime: getNullableTextContent(invoiceResponse.IssueTime),
        note: getNullableTextContent(asArray(invoiceResponse.Note)[0]),
        responseCode: getInvoiceResponseStatusKeyByCode(getTextContent(response.ResponseCode)),
        effectiveDate: parseDate(response.EffectiveDate),
        clarifications: asArray(response.Status).map((status) => {
            const code = getNullableTextContent(status?.StatusReasonCode);
            const type = code
                ? CLARIFICATION_TYPES[getTextContent(status.StatusReasonCode["@_listID"])] ?? null
                : null;
            return {
                type,
                code: code ? getInvoiceResponseClarificationKeyByCode(type, code) : null,
                description: getNullableTextContent(status?.StatusReason),
                conditions: asArray(status?.Condition).map((condition) => ({
                    attributeId: getTextContent(condition?.AttributeID),
                    description: getNullableTextContent(condition?.Description),
                })),
            };
        }),
        documentReference: {
            id: getTextContent(reference.ID),
            issueDate: parseDate(reference.IssueDate),
            documentTypeCode: getTextContent(reference.DocumentTypeCode),
        },
        sender: {
            ...parseExchangingParty(invoiceResponse.SenderParty),
            contact: parseContact(invoiceResponse.SenderParty?.Contact),
        },
        receiver: parseExchangingParty(invoiceResponse.ReceiverParty),
        seller: parseInvoiceParty(documentResponse.IssuerParty),
        buyer: parseInvoiceParty(documentResponse.RecipientParty),
    });
}
