import { XMLBuilder } from "fast-xml-parser";
import type { MessageLevelResponse } from "./schemas";
import { parsePeppolAddress } from "../peppol-address";
import type { XmlProfile } from "@peppol/utils/parsing/xml-profile";

const builder = new XMLBuilder({
    ignoreAttributes: false,
    format: true,
    suppressBooleanAttributes: true,
});

/**
 * Why a document was rejected, one entry per issue: the rule that failed and what it
 * says, and where in the document it failed (an XPath, or `NA` for the whole document).
 * BIS MLR 3 puts each in a cac:LineResponse with status reason `BV` (business rule
 * violation, fatal).
 */
export type MessageLevelLineResponse = {
    ruleCode: string;
    description: string;
    location?: string;
};

export function messageLevelResponseToXML({
    messageLevelResponse,
    senderAddress,
    recipientAddress,
    profile,
    lineResponses = [],
}: {
    messageLevelResponse: MessageLevelResponse;
    senderAddress: string;
    recipientAddress: string;
    profile: XmlProfile;
    lineResponses?: MessageLevelLineResponse[];
}): string {
    const sender = parsePeppolAddress(senderAddress);
    const receiver = parsePeppolAddress(recipientAddress);

    const ublApplicationResponse = {
        ApplicationResponse: {
            "@_xmlns": "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2",
            "@_xmlns:cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
            "@_xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
            "@_xmlns:xsd": "http://www.w3.org/2001/XMLSchema",
            "cbc:CustomizationID": profile.customizationId,
            "cbc:ProfileID": profile.processId,
            "cbc:ID": messageLevelResponse.id,
            "cbc:IssueDate": messageLevelResponse.issueDate,
            "cac:SenderParty": {
                "cbc:EndpointID": {
                    "@_schemeID": sender.schemeId,
                    "#text": sender.identifier,
                },
            },
            "cac:ReceiverParty": {
                "cbc:EndpointID": {
                    "@_schemeID": receiver.schemeId,
                    "#text": receiver.identifier,
                },
            },
            "cac:DocumentResponse": {
                "cac:Response": {
                    "cbc:ResponseCode": messageLevelResponse.responseCode,
                },
                "cac:DocumentReference": {
                    "cbc:ID": messageLevelResponse.envelopeId,
                },
                ...(lineResponses.length > 0
                    ? {
                          "cac:LineResponse": lineResponses.map((line) => ({
                              "cac:LineReference": { "cbc:LineID": line.location ?? "NA" },
                              "cac:Response": {
                                  "cbc:ResponseCode": "RE",
                                  "cbc:Description": `[${line.ruleCode}] ${line.description}`,
                                  "cac:Status": { "cbc:StatusReasonCode": "BV" },
                              },
                          })),
                      }
                    : {}),
            },
        },
    };

    return builder.build(ublApplicationResponse);
}
