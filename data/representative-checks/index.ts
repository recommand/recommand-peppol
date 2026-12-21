import { getEnterpriseData } from "../cbe-public-search/client";
import { fetchSigningAuthority } from "../bronnoysund/signing-authority";
import { checkVatNumber } from "../vies/client";
import { belgianRepresentativeCheck } from "./belgium";
import { dutchRepresentativeCheck } from "./netherlands";
import { norwegianRepresentativeCheck } from "./norway";
import { UserFacingError } from "@peppol/utils/util";
import { CompanyNotInRegisterError } from "./shared";
import type {
  CheckedCompany,
  CheckedSession,
  CountryRepresentativeCheck,
  ListedRepresentative,
  ManualReview,
  RepresentativeCheckDependencies,
  RepresentativeName,
} from "./shared";

// An identity check proves who someone is, not that they may act for the company.
// Where the company's country has a register we can read, the person who submits
// the verification form is held against it:
//
// - the form offers the people the register lists (listRepresentatives);
// - before the identity check (checkRepresentative), someone the register does not
//   list is refused, so they do not go through an identity check for nothing;
// - after the identity check succeeded (findRepresentativeReview), a case the
//   register cannot settle on its own is held for support instead of verified. The
//   identity is proven by then, so support only decides on the authority.
//
// Without a register that names who may sign, the check after the identity check
// needs another link between the person and the company: for the Netherlands, the
// €0.01 iDEAL payment from the company's bank account.
//
// Countries without a register check rely on the identity check alone.

export type { ListedRepresentative, RepresentativeCheckDependencies } from "./shared";
export { NORWEGIAN_JOINT_SIGNATURE_POLICY, type JointSignaturePolicy } from "./norway";

const representativeChecks: Partial<Record<string, CountryRepresentativeCheck>> = {
  BE: belgianRepresentativeCheck,
  NL: dutchRepresentativeCheck,
  NO: norwegianRepresentativeCheck,
};

const defaultDependencies: RepresentativeCheckDependencies = {
  getEnterpriseData,
  fetchSigningAuthority: (organisationNumber) => fetchSigningAuthority(organisationNumber),
  checkVatNumber: (vatNumber) => checkVatNumber(vatNumber),
};

/**
 * Holds the representative against the company's register before the identity
 * check, when its country has a check. Resolves to the name the identity check
 * should expect.
 */
export async function checkRepresentative(
  company: CheckedCompany,
  name: RepresentativeName,
  dependencies: RepresentativeCheckDependencies = defaultDependencies
): Promise<RepresentativeName> {
  const check = representativeChecks[company.country];
  return check ? await check.beforeIdentity(company, name, dependencies) : name;
}

/**
 * The people to offer on the verification form, or null when the company's country
 * has no register to list them from and the representative types their name. A
 * register that cannot be reached lists nobody; `registerUnavailable` says so when
 * the check before the identity check would refuse the representative for it.
 * `companyNotInRegister` says the register answered that it does not list the
 * company, which trying again a few minutes later does not change.
 */
export async function listRepresentatives(
  company: CheckedCompany,
  dependencies: RepresentativeCheckDependencies = defaultDependencies
): Promise<{
  representatives: ListedRepresentative[];
  nameWithoutList: "unknown" | "typed";
  registerUnavailable: boolean;
  companyNotInRegister: boolean;
} | null> {
  const check = representativeChecks[company.country];
  if (!check) {
    return null;
  }
  let representatives: ListedRepresentative[] = [];
  let registerUnavailable = false;
  let companyNotInRegister = false;
  try {
    representatives = await check.listRepresentatives(company, dependencies);
  } catch (error) {
    console.error(`Failed to list the representatives of company ${company.id}:`, error);
    // A company without an enterprise number is not the register's failure; the
    // context route asks for the company details instead.
    registerUnavailable = check.refusesWithoutRegister && !(error instanceof UserFacingError);
    companyNotInRegister = error instanceof CompanyNotInRegisterError;
  }
  return { representatives, nameWithoutList: check.nameWithoutList, registerUnavailable, companyNotInRegister };
}

/**
 * Whether the company's country checks its representative against a register that
 * needs the company's enterprise number, which then has to be filled in first.
 */
export function representativeCheckNeedsEnterpriseNumber(company: CheckedCompany): boolean {
  const check = representativeChecks[company.country];
  return !!check && !check.withoutEnterpriseNumber;
}

/**
 * After a successful identity check of the session: why the verification has to wait
 * for support, or null when it can be verified.
 */
export async function findRepresentativeReview(
  company: CheckedCompany,
  name: RepresentativeName,
  session: CheckedSession,
  dependencies: RepresentativeCheckDependencies = defaultDependencies
): Promise<string | null> {
  const afterIdentity = representativeChecks[company.country]?.afterIdentity;
  return afterIdentity ? await afterIdentity(company, name, dependencies, session) : null;
}

/** Tells support about a verification held for review, the way the company's country does. */
export async function notifySupportOfRepresentativeReview(review: ManualReview): Promise<void> {
  await representativeChecks[review.company.country]?.notifySupport?.(review);
}
