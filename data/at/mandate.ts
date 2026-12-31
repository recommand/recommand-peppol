import type { Company } from "@peppol/data/companies";
import type { CompanyIdentifier } from "@peppol/data/company-identifiers";
import { renderTailwindTemplate } from "@peppol/utils/tailwind-pdf";
import { DEFAULT_MANDATE_DOCUMENT } from "./mandates/default";
import { FRENCH_MANDATE_DOCUMENT, FRENCH_SEND_ONLY_MANDATE_DOCUMENT } from "./mandates/france";
import { validateVerificationCountrySpecific, type VerificationCountrySpecific } from '@peppol/types/verification-country-specific';

export type CompanyIdentityRow = {
  label: string;
  value: string;
};

export type CompanyKycIdentity = {
  /** What the mandate and the follow-up email name the company by. */
  rows: CompanyIdentityRow[];
  /** The jurisdiction specific payload Arratech's KYC expects, when defined. */
  metaData?: Record<string, string>;
  notes: string[];
};

/** Everything a document needs to name the company by its own numbers. */
export type CompanyIdentitySource = Pick<
  Company,
  "country" | "enterpriseNumber" | "enterpriseNumberScheme" | "vatNumber"
>;

export type MandateInput = {
  reference: string;
  company: Company;
  identifiers: CompanyIdentifier[];
  identity: CompanyKycIdentity;
  signatory: {
    firstName: string;
    lastName: string;
    role: string;
  };
  signedAt: Date;
  /**
   * The identity verification that signs the mandate. Null renders the draft
   * shown to the signatory before they hand over to Didit.
   */
  proofReference: string | null;
};

/**
 * The mandate one jurisdiction files with its KYC. Countries whose authority
 * prescribes a model implement it here; everyone else gets the default one.
 *
 * To add a country: write a module exporting a MandateDocument, add its
 * template next to the others, and select it in getMandateDocument below.
 */
export type MandateDocument = {
  /**
   * The document's own name. Shown verbatim wherever the UI offers it, so that
   * the page and the PDF the signatory downloads call it the same thing.
   */
  title: string;
  /** Printed as the signatory's function when they did not state one. */
  defaultSignatoryRole: string;
  /**
   * Names the company for its KYC file, from everything it told us about
   * itself. Throws a UserFacingError when the numbers cannot be trusted.
   */
  resolveIdentity(
    company: CompanyIdentitySource,
    identifiers: Pick<CompanyIdentifier, "scheme" | "identifier">[],
    countrySpecific?: VerificationCountrySpecific | null,
  ): CompanyKycIdentity;
  /** Mustache template rendered to the PDF that is filed with the KYC. */
  template: string;
  /** Turns the mandate into what its template renders. */
  buildTemplateData(input: MandateInput): unknown;
  /** Whether the signatory also delegates French e-reporting with it. */
  coversReporting: boolean;
};

/** What decides which document a company signs. */
export type MandateSubject = {
  country: string | null | undefined;
  isSmpRecipient: boolean;
};

/**
 * A French company that keeps receiving through another platform mandates
 * sending only; one that receives through us designates the platform under the
 * model of its authority.
 */
export function getMandateDocument(subject: MandateSubject): MandateDocument {
  if (subject.country === "FR") {
    return subject.isSmpRecipient
      ? FRENCH_MANDATE_DOCUMENT
      : FRENCH_SEND_ONLY_MANDATE_DOCUMENT;
  }
  return DEFAULT_MANDATE_DOCUMENT;
}

export function resolveCompanyKycIdentity(
  company: CompanyIdentitySource,
  identifiers: Pick<CompanyIdentifier, "scheme" | "identifier">[],
  countrySpecific?: VerificationCountrySpecific | null,
): CompanyKycIdentity {
  const verifiedData = validateVerificationCountrySpecific(company, countrySpecific);
  // Both French documents name the company the same way, so whether it receives
  // through us does not matter here.
  return getMandateDocument({ country: company.country, isSmpRecipient: true }).resolveIdentity(company, identifiers, verifiedData);
}

export async function renderMandatePdf(input: MandateInput): Promise<Buffer> {
  const document = getMandateDocument(input.company);
  const pdf = await renderTailwindTemplate(
    document.template,
    document.buildTemplateData(input),
    { preview: false },
  );
  return pdf as Buffer;
}
