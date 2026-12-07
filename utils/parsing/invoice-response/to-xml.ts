import { XMLBuilder } from "fast-xml-parser";
import type { XmlProfile } from "@peppol/utils/parsing/xml-profile";
import { parsePeppolAddress } from "../peppol-address";
import {
    getInvoiceResponseClarificationCodeByKey,
    getInvoiceResponseStatusCodeByKey,
} from "@peppol/utils/invoice-responses";
import type { InvoiceResponse } from "./schemas";

const builder = new XMLBuilder({
    ignoreAttributes: false,
    format: true,
    suppressBooleanAttributes: true,
});

const CLARIFICATION_LIST_IDS = {
    reason: "OPStatusReason",
    action: "OPStatusAction",
} as const;

type PartyIdentifier = { scheme?: string | null; identifier: string };

function partyIdentification(partyIdentifier: PartyIdentifier | null | undefined) {
    if (!partyIdentifier) return {};
    return {
        "cac:PartyIdentification": {
            "cbc:ID": {
                ...(partyIdentifier.scheme && { "@_schemeID": partyIdentifier.scheme }),
                "#text": partyIdentifier.identifier,
            },
        },
    };
}

function exchangingParty(party: InvoiceResponse["receiver"], address: string) {
    const endpoint = parsePeppolAddress(address);
    return {
        "cbc:EndpointID": {
            "@_schemeID": endpoint.schemeId,
            "#text": endpoint.identifier,
        },
        ...partyIdentification(party.partyIdentifier),
        "cac:PartyLegalEntity": {
            "cbc:RegistrationName": party.name,
        },
    };
}

function invoiceParty(party: InvoiceResponse["seller"]) {
    if (!party) return undefined;
    return {
        ...partyIdentification(party.partyIdentifier),
        "cac:PartyName": {
            "cbc:Name": party.name,
        },
    };
}

function contact(contact: InvoiceResponse["sender"]["contact"]) {
    if (!contact?.name && !contact?.phone && !contact?.email) return {};
    return {
        "cac:Contact": {
            ...(contact.name && { "cbc:Name": contact.name }),
            ...(contact.phone && { "cbc:Telephone": contact.phone }),
            ...(contact.email && { "cbc:ElectronicMail": contact.email }),
        },
    };
}

export function invoiceResponseToXML({
    invoiceResponse,
    senderAddress,
    recipientAddress,
    profile,
}: {
    invoiceResponse: InvoiceResponse;
    senderAddress: string;
    recipientAddress: string;
    profile: XmlProfile;
}): string {
    const seller = invoiceParty(invoiceResponse.seller);
    const buyer = invoiceParty(invoiceResponse.buyer);

    const ublApplicationResponse = {
        ApplicationResponse: {
            "@_xmlns": "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2",
            "@_xmlns:cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
            "@_xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
            "cbc:CustomizationID": profile.customizationId,
            "cbc:ProfileID": profile.processId,
            "cbc:ID": invoiceResponse.invoiceResponseNumber,
            "cbc:IssueDate": invoiceResponse.issueDate,
            ...(invoiceResponse.issueTime && { "cbc:IssueTime": invoiceResponse.issueTime }),
            ...(invoiceResponse.note && { "cbc:Note": invoiceResponse.note }),
            "cac:SenderParty": {
                ...exchangingParty(invoiceResponse.sender, senderAddress),
                ...contact(invoiceResponse.sender.contact),
            },
            "cac:ReceiverParty": exchangingParty(invoiceResponse.receiver, recipientAddress),
            "cac:DocumentResponse": {
                "cac:Response": {
                    "cbc:ResponseCode": getInvoiceResponseStatusCodeByKey(invoiceResponse.responseCode),
                    ...(invoiceResponse.effectiveDate && { "cbc:EffectiveDate": invoiceResponse.effectiveDate }),
                    ...(invoiceResponse.clarifications.length > 0 && {
                        "cac:Status": invoiceResponse.clarifications.map((clarification) => ({
                            ...(clarification.code && clarification.type && {
                                "cbc:StatusReasonCode": {
                                    "@_listID": CLARIFICATION_LIST_IDS[clarification.type],
                                    "#text": getInvoiceResponseClarificationCodeByKey(clarification.type, clarification.code),
                                },
                            }),
                            ...(clarification.description && { "cbc:StatusReason": clarification.description }),
                            ...(clarification.conditions.length > 0 && {
                                "cac:Condition": clarification.conditions.map((condition) => ({
                                    "cbc:AttributeID": condition.attributeId,
                                    ...(condition.description && { "cbc:Description": condition.description }),
                                })),
                            }),
                        })),
                    }),
                },
                "cac:DocumentReference": {
                    "cbc:ID": invoiceResponse.documentReference.id,
                    ...(invoiceResponse.documentReference.issueDate && {
                        "cbc:IssueDate": invoiceResponse.documentReference.issueDate,
                    }),
                    "cbc:DocumentTypeCode": invoiceResponse.documentReference.documentTypeCode,
                },
                ...(seller && { "cac:IssuerParty": seller }),
                ...(buyer && { "cac:RecipientParty": buyer }),
            },
        },
    };

    return builder.build(ublApplicationResponse);
}
