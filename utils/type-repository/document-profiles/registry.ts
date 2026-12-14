import type { AnyDocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";
import type { DocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import {
  documentProfiles,
  type DocumentProfileId,
  type ProfileOperation,
  resolveDocumentProfile,
} from "@peppol/utils/type-repository/document-profiles/catalogue";
import { facturXEn16931Codec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-en16931";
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
import { ciiD22bEn16931Codec } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import { ciiD22bFranceCiusCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-cius";
import { ciiD22bFranceExtendedCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-extended";
import { ublFranceCiusInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-invoice";
import { ublFranceCiusCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-creditnote";
import { ublFranceExtendedInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-invoice";
import { ublFranceExtendedCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-creditnote";
import { facturXFranceCodec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-france";
import { franceCdarCodec } from "@peppol/utils/type-repository/document-codecs/cdar/france";
import { peppolUblInvoiceResponseCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-invoice-response";

const codecsByProfile: Record<DocumentProfileId, readonly AnyDocumentCodec[]> = {
  "peppol-bis-billing-3-ubl": [peppolUblBis3InvoiceCodec, peppolUblBis3CreditnoteCodec],
  "peppol-bis-self-billing-3": [
    peppolUblSelfbillingInvoiceCodec,
    peppolUblSelfbillingCreditnoteCodec,
  ],
  "peppol-bis-message-level-response-3": [peppolUblMlrCodec],
  "nl-si-ubl-2": [siUblInvoiceCodec, siUblCreditnoteCodec],
  "de-xrechnung-3-ubl": [xrechnungUblInvoiceCodec, xrechnungUblCreditnoteCodec],
  "fr-cius-ubl": [ublFranceCiusInvoiceCodec, ublFranceCiusCreditnoteCodec],
  "fr-extended-ubl": [ublFranceExtendedInvoiceCodec, ublFranceExtendedCreditnoteCodec],
  "en16931-cii": [ciiD22bEn16931Codec],
  "de-xrechnung-3-cii": [xrechnungCiiCodec],
  "fr-cius-cii": [ciiD22bFranceCiusCodec],
  "fr-extended-cii": [ciiD22bFranceExtendedCodec],
  "fr-factur-x-en16931": [facturXFranceCodec],
  "fr-cdar": [franceCdarCodec],
  "peppol-bis-invoice-response-3": [peppolUblInvoiceResponseCodec],
  "factur-x-en16931": [facturXEn16931Codec],
};

export const registeredProfiles = documentProfiles.map((profile) => ({
  ...profile,
  codecs: codecsByProfile[profile.id],
}));

export const documentCodecs = Object.values(codecsByProfile).flat();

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
