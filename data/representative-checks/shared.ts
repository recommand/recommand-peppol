import { UserFacingError } from "@peppol/utils/util";
import type { getEnterpriseData } from "../cbe-public-search/client";
import type { fetchSigningAuthority } from "../bronnoysund/signing-authority";
import type { checkVatNumber } from "../vies/client";
import type { Company } from "../companies";
import type { VerificationPayment } from "../verification-payment";

export type RepresentativeName = { firstName: string; lastName: string };

export type CheckedCompany = Pick<Company, "id" | "teamId" | "name" | "country" | "enterpriseNumber"> &
  Partial<Pick<Company, "vatNumber">>;

/** The verification session a check after the identity check may look at. */
export type CheckedSession = { verificationPayment: VerificationPayment | null };

/** Someone the register lists for the company, offered on the verification form. */
export type ListedRepresentative = RepresentativeName & {
  /** The role, as the register describes it. */
  function: string;
};

export type RepresentativeCheckDependencies = {
  getEnterpriseData: typeof getEnterpriseData;
  fetchSigningAuthority: (organisationNumber: string) => ReturnType<typeof fetchSigningAuthority>;
  checkVatNumber: (vatNumber: string) => ReturnType<typeof checkVatNumber>;
};

export type ManualReview = {
  company: CheckedCompany;
  sessionId: string;
  representativeName: string;
  finding: string;
  /** The session's verification payment, where the company's country asks for one. */
  payment: VerificationPayment | null;
};

/** How a country checks who may act for a company. */
export type CountryRepresentativeCheck = {
  /** Before the identity check: resolves to the name the identity check should expect, or throws a UserFacingError. */
  beforeIdentity: (company: CheckedCompany, name: RepresentativeName, dependencies: RepresentativeCheckDependencies) => Promise<RepresentativeName>;
  /** The people to offer on the verification form. Throws a CompanyNotInRegisterError when the register does not list the company. */
  listRepresentatives: (company: CheckedCompany, dependencies: RepresentativeCheckDependencies) => Promise<ListedRepresentative[]>;
  /**
   * What the form asks when the register lists nobody: an unknown name, so the
   * identity check runs and is reviewed, or the representative's typed name. A
   * name that is listed is always picked from the list.
   */
  nameWithoutList: "unknown" | "typed";
  /**
   * Whether the check before the identity check refuses everyone while the register
   * cannot be read. The form then asks to try again instead of offering a name.
   */
  refusesWithoutRegister: boolean;
  /**
   * Whether the check works without the company's enterprise number. Otherwise the
   * company details have to be completed first.
   */
  withoutEnterpriseNumber?: boolean;
  /** After a successful identity check: why support has to decide, or null to verify. */
  afterIdentity?: (
    company: CheckedCompany,
    name: RepresentativeName,
    dependencies: RepresentativeCheckDependencies,
    session: CheckedSession
  ) => Promise<string | null>;
  /** Tells support about a session afterIdentity held. */
  notifySupport?: (review: ManualReview) => Promise<void>;
};

/**
 * The register answered that it does not list the company, for example because the
 * company has not started yet. Waiting a few minutes does not change that answer.
 */
export class CompanyNotInRegisterError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = "CompanyNotInRegisterError";
  }
}

export function requireEnterpriseNumber(company: CheckedCompany): string {
  if (!company.enterpriseNumber) {
    throw new UserFacingError("Company does not have an enterprise number. Please complete the company details first.");
  }
  return company.enterpriseNumber;
}
