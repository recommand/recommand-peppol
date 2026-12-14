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
  readonly requiresFrenchAccessPoint?: boolean;
  readonly capabilities: Capabilities;
};

const peppol = ["peppolSend", "peppolReceive", "verify"] as const;
const standalone = ["generate", "emailOnly", "emailCopy", "emailFallback"] as const;
const billing = [...standalone, ...peppol] as const;
const networkDocument = ["generate", ...peppol] as const;

function invoices(...operations: ProfileOperation[]): Capabilities {
  return { invoice: operations, creditNote: operations };
}

const profiles = [
  {
    id: "peppol-bis-billing-3-ubl",
    title: "Peppol BIS Billing 3.0 UBL",
    format: "ubl",
    capabilities: invoices(...billing, "parse"),
  },
  {
    id: "peppol-bis-self-billing-3",
    title: "Peppol BIS Self-Billing 3.0",
    format: "ubl",
    capabilities: { selfBillingInvoice: billing, selfBillingCreditNote: billing },
  },
  {
    id: "peppol-bis-invoice-response-3",
    title: "Peppol BIS Invoice Response 3",
    format: "ubl",
    capabilities: { invoiceResponse: networkDocument },
  },
  {
    id: "peppol-bis-message-level-response-3",
    title: "Peppol BIS Message Level Response 3",
    format: "ubl",
    capabilities: { messageLevelResponse: networkDocument },
  },
  {
    id: "en16931-cii",
    title: "EN 16931 CII",
    format: "cii",
    capabilities: invoices(...standalone, "parse"),
  },
  {
    id: "factur-x-en16931",
    title: "ZUGFeRD / Factur-X EN 16931",
    format: "pdf",
    capabilities: invoices(...standalone, "parse"),
  },
  {
    id: "de-xrechnung-3-ubl",
    title: "XRechnung 3.0 UBL",
    format: "ubl",
    capabilities: invoices(...billing, "parse"),
  },
  {
    id: "de-xrechnung-3-cii",
    title: "XRechnung 3.0 CII",
    format: "cii",
    capabilities: invoices(...billing, "parse"),
  },
  {
    id: "nl-si-ubl-2",
    title: "SI-UBL 2.0 (NLCIUS)",
    format: "ubl",
    capabilities: invoices(...billing),
  },
  {
    id: "fr-cius-ubl",
    requiresFrenchAccessPoint: true,
    title: "France CIUS UBL",
    format: "ubl",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-cius-cii",
    requiresFrenchAccessPoint: true,
    title: "France CIUS CII",
    format: "cii",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-extended-ubl",
    requiresFrenchAccessPoint: true,
    title: "France EXTENDED-CTC-FR UBL",
    format: "ubl",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-extended-cii",
    requiresFrenchAccessPoint: true,
    title: "France EXTENDED-CTC-FR CII",
    format: "cii",
    capabilities: invoices(...networkDocument),
  },
  {
    id: "fr-factur-x-en16931",
    requiresFrenchAccessPoint: true,
    title: "France Factur-X EN 16931",
    format: "pdf",
    capabilities: invoices(...peppol),
  },
  {
    id: "fr-cdar",
    requiresFrenchAccessPoint: true,
    title: "France CDAR",
    format: "cdar",
    capabilities: { frenchInvoicingCdar: networkDocument },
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
