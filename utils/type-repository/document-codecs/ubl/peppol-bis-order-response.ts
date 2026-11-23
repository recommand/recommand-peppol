import { orderResponseToUBL } from "@peppol/utils/parsing/order-response/to-xml";
import { parseOrderResponseFromXML } from "@peppol/utils/parsing/order-response/from-xml";
import { orderResponseDocumentType } from "@peppol/utils/type-repository/document-types/orderResponse";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId = "urn:fdc:peppol.eu:poacc:trns:order_response:3";
// An order response belongs to the ordering process alone.
const defaultProcessId = "urn:fdc:peppol.eu:poacc:bis:ordering:3";

export const peppolUblOrderResponseCodec: CodecWithPeppolBinding<
  [typeof orderResponseDocumentType]
> = {
  key: "peppol-ubl-order-response",
  translatableTitle: "Peppol Order Response transaction 3",

  supportedDocumentTypes: [orderResponseDocumentType],
  peppol: {
    docTypeId:
      "urn:oasis:names:specification:ubl:schema:xsd:OrderResponse-2::OrderResponse##urn:fdc:peppol.eu:poacc:trns:order_response:3::2.1",
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Peppol BIS Ordering 3 Order Response" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    orderResponseToUBL({
      orderResponse: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseOrderResponseFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => orderResponseDocumentType,

  matchesXml: (document) => ublCustomizationId(document.OrderResponse) === customizationId,
};

export default peppolUblOrderResponseCodec;
