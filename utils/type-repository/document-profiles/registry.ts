import type { AnyDocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";
import type { DocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import {
  documentProfiles,
  type DocumentProfileId,
  type ProfileOperation,
  resolveDocumentProfile,
} from "@peppol/utils/type-repository/document-profiles/catalogue";
import { facturXEn16931Codec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-en16931";
import { ublEn16931CreditnoteCodec, ublEn16931InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/en16931";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { peppolUblBis3CreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-creditnote";
import { peppolUblSelfbillingInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-self-billing-invoice";
import { peppolUblSelfbillingCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-self-billing-creditnote";
import { peppolUblMlrCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-message-level-response";
import { siUblInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/si-ubl-invoice";
import { siUblCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/si-ubl-creditnote";
import { xrechnungUblInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/xrechnung-invoice";
import { xrechnungUblCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/xrechnung-creditnote";
import { xrechnungCiiCodec } from "@peppol/utils/type-repository/document-codecs/cii/xrechnung";
import { ciiD16bEn16931Codec, ciiD22bEn16931Codec } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import { ciiD22bFranceCiusCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-cius";
import { ciiD22bFranceExtendedCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-extended";
import { ublFranceCiusInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-invoice";
import { ublFranceCiusCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-creditnote";
import { ublFranceExtendedInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-invoice";
import { ublFranceExtendedCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-creditnote";
import { facturXFranceCodec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-france";
import { franceCdarCodec } from "@peppol/utils/type-repository/document-codecs/cdar/france";
import { peppolUblInvoiceResponseCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-invoice-response";
import { peppolUblOrderCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-order";
import { peppolUblOrderResponseCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-order-response";
import { peppolUblDespatchAdviceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-despatch-advice";

// Keep routing preference independent of the order displayed in the console.
export const documentCodecs: AnyDocumentCodec[] = [
  peppolUblBis3InvoiceCodec,
  peppolUblBis3CreditnoteCodec,
  peppolUblSelfbillingInvoiceCodec,
  peppolUblSelfbillingCreditnoteCodec,
  peppolUblMlrCodec,
  siUblInvoiceCodec,
  siUblCreditnoteCodec,
  xrechnungUblInvoiceCodec,
  xrechnungUblCreditnoteCodec,
  ublFranceCiusInvoiceCodec,
  ublFranceCiusCreditnoteCodec,
  ublFranceExtendedInvoiceCodec,
  ublFranceExtendedCreditnoteCodec,
  ciiD16bEn16931Codec,
  ciiD22bEn16931Codec,
  xrechnungCiiCodec,
  ciiD22bFranceCiusCodec,
  ciiD22bFranceExtendedCodec,
  facturXFranceCodec,
  franceCdarCodec,
  peppolUblInvoiceResponseCodec,
  peppolUblOrderCodec,
  peppolUblOrderResponseCodec,
  peppolUblDespatchAdviceCodec,
  facturXEn16931Codec,
  ublEn16931InvoiceCodec,
  ublEn16931CreditnoteCodec,
];

const codecsByKey = new Map(documentCodecs.map((codec) => [codec.key, codec]));

export const registeredProfiles = documentProfiles.map((profile) => ({
  ...profile,
  codecs: profile.codecs.map((key) => {
    const codec = codecsByKey.get(key);
    if (!codec) throw new Error(`Unknown codec ${key} for ${profile.id}`);
    return codec;
  }),
}));

export function getDocumentProfileId(codec: AnyDocumentCodec) {
  return registeredProfiles.find(({ codecs }) => codecs.includes(codec))?.id;
}

export function getDocumentCodecForProfile(id: DocumentProfileId, documentType: DocumentTypeKey) {
  const profile = registeredProfiles.find((entry) => entry.id === id);
  return profile?.codecs.find((codec) =>
    codec.supportedDocumentTypes.some((type) => type.key === documentType),
  );
}

export function resolveDocumentCodec(
  id: string,
  documentType: DocumentTypeKey,
  operation: ProfileOperation,
) {
  const profile = resolveDocumentProfile(id, documentType, operation);
  return profile && getDocumentCodecForProfile(profile.id, documentType);
}
