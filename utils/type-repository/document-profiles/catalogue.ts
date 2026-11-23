import type { DocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";

export type ProfileOperation =
  | "generate"
  | "peppolSend"
  | "peppolReceive"
  | "verify"
  | "emailOnly"
  | "emailCopy"
  | "emailFallback"
  | "parse";

type Capabilities = Readonly<Partial<Record<DocumentTypeKey, readonly ProfileOperation[]>>>;

export type DocumentFormat = "ubl" | "cii" | "pdf" | "cdar";

type ProfileDefinition = {
  readonly id: string;
  readonly title: string;
  readonly format: DocumentFormat;
  readonly codecs: readonly [string, ...string[]];
  readonly restriction?: "fr-regulated";
  readonly capabilities: Capabilities;
};

const peppol = ["peppolSend", "peppolReceive", "verify"] as const;
const standalone = ["generate", "emailOnly", "emailCopy", "emailFallback"] as const;
const business = [...standalone, ...peppol, "parse"] as const;
const networkDocument = ["generate", ...peppol] as const;

function invoices(...operations: ProfileOperation[]): Capabilities {
  return { invoice: operations, creditNote: operations };
}

const profiles = [
  {
    id: "peppol-bis-billing-3-ubl",
    codecs: ["peppol-ubl-bis3-invoice", "peppol-ubl-bis3-creditnote"],
    title: "Peppol BIS Billing 3.0 UBL",
    format: "ubl",
    capabilities: invoices(...business),
  },
  {
    id: "peppol-bis-self-billing-3",
    codecs: ["peppol-ubl-selfbilling-invoice", "peppol-ubl-selfbilling-creditnote"],
    title: "Peppol BIS Self-Billing 3.0",
    format: "ubl",
    capabilities: { selfBillingInvoice: business, selfBillingCreditNote: business },
  },
  {
    id: "peppol-bis-invoice-response-3",
    codecs: ["peppol-ubl-invoice-response"],
    title: "Peppol BIS Invoice Response 3",
    format: "ubl",
    capabilities: { invoiceResponse: [...networkDocument, "parse"] },
  },
  {
    id: "peppol-bis-message-level-response-3",
    codecs: ["peppol-ubl-mlr"],
    title: "Peppol BIS Message Level Response 3",
    format: "ubl",
    capabilities: { messageLevelResponse: [...networkDocument, "parse"] },
  },
  {
    id: "peppol-bis-order-3",
    codecs: ["peppol-ubl-order"],
    title: "Peppol BIS Order 3",
    format: "ubl",
    capabilities: { order: business },
  },
  {
    id: "peppol-bis-order-response-3",
    codecs: ["peppol-ubl-order-response"],
    title: "Peppol BIS Order Response 3",
    format: "ubl",
    capabilities: { orderResponse: business },
  },
  {
    id: "peppol-bis-despatch-advice-3",
    codecs: ["peppol-ubl-despatch-advice"],
    title: "Peppol BIS Despatch Advice 3",
    format: "ubl",
    capabilities: { despatchAdvice: business },
  },
  {
    id: "en16931-cii",
    codecs: ["cii-d22b-en16931", "cii-d16b-en16931"],
    title: "EN 16931 CII",
    format: "cii",
    capabilities: invoices(...standalone, "parse"),
  },
  {
    id: "en16931-ubl",
    codecs: ["ubl-en16931-invoice", "ubl-en16931-creditnote"],
    title: "EN 16931 UBL",
    format: "ubl",
    capabilities: invoices("parse"),
  },
  {
    id: "factur-x-en16931",
    codecs: ["facturx-en16931"],
    title: "ZUGFeRD / Factur-X EN 16931",
    format: "pdf",
    capabilities: invoices(...standalone, "parse"),
  },
  {
    id: "de-xrechnung-3-ubl",
    codecs: ["xrechnung-ubl-invoice", "xrechnung-ubl-creditnote"],
    title: "XRechnung 3.0 UBL",
    format: "ubl",
    capabilities: invoices(...business),
  },
  {
    id: "de-xrechnung-3-cii",
    codecs: ["xrechnung-cii"],
    title: "XRechnung 3.0 CII",
    format: "cii",
    capabilities: invoices(...business),
  },
  {
    id: "nl-si-ubl-2",
    codecs: ["si-ubl-invoice", "si-ubl-creditnote"],
    title: "SI-UBL 2.0 (NLCIUS)",
    format: "ubl",
    capabilities: invoices(...business),
  },
  {
    id: "fr-cius-ubl",
    codecs: ["ubl-france-cius-invoice", "ubl-france-cius-creditnote"],
    restriction: "fr-regulated",
    title: "France CIUS UBL",
    format: "ubl",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-cius-cii",
    codecs: ["cii-d22b-france-cius"],
    restriction: "fr-regulated",
    title: "France CIUS CII",
    format: "cii",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-extended-ubl",
    codecs: ["ubl-france-extended-invoice", "ubl-france-extended-creditnote"],
    restriction: "fr-regulated",
    title: "France EXTENDED-CTC-FR UBL",
    format: "ubl",
    capabilities: invoices(...networkDocument, "parse"),
  },
  {
    id: "fr-extended-cii",
    codecs: ["cii-d22b-france-extended"],
    restriction: "fr-regulated",
    title: "France EXTENDED-CTC-FR CII",
    format: "cii",
    capabilities: invoices(...networkDocument, "parse"),
  },
  {
    id: "fr-factur-x-en16931",
    codecs: ["facturx-france"],
    restriction: "fr-regulated",
    title: "France Factur-X EN 16931",
    format: "pdf",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-cdar",
    codecs: ["france-cdar"],
    restriction: "fr-regulated",
    title: "France CDAR",
    format: "cdar",
    capabilities: { frenchInvoicingCdar: [...networkDocument, "parse"] },
  },
] as const satisfies readonly ProfileDefinition[];

export type DocumentProfileId = (typeof profiles)[number]["id"];
export type DocumentProfile = ProfileDefinition & { readonly id: DocumentProfileId };

export const documentProfiles: readonly DocumentProfile[] = profiles;

export function getDocumentProfile(id: string) {
  return documentProfiles.find((profile) => profile.id === id);
}

export function isHybridProfile(id?: string) {
  return !!id && getDocumentProfile(id)?.format === "pdf";
}

function supports(
  profile: DocumentProfile,
  documentType: DocumentTypeKey,
  operation: ProfileOperation,
): boolean {
  const operations = profile.capabilities[documentType];
  return Array.isArray(operations) && operations.includes(operation);
}

export function resolveDocumentProfile(
  id: string,
  documentType: DocumentTypeKey,
  operation: ProfileOperation,
) {
  const profile = getDocumentProfile(id);
  return profile && supports(profile, documentType, operation) ? profile : undefined;
}

export function getDocumentProfilesFor(documentType: DocumentTypeKey, operation: ProfileOperation) {
  return documentProfiles.filter((profile) => supports(profile, documentType, operation));
}
