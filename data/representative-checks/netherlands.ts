import React from "react";
import { UserFacingError } from "@peppol/utils/util";
import { companyNamesMatch } from "@peppol/utils/names-match";
import { sendEmail } from "@core/lib/email";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";
import { DutchVerificationReviewNotification } from "@peppol/emails/dutch-verification-review-notification";
import { ViesUnavailableError, type VatNumberCheck } from "../vies/client";
import {
  type CheckedCompany,
  type CountryRepresentativeCheck,
  type ManualReview,
  type RepresentativeCheckDependencies,
} from "./shared";

// The Netherlands: the Dutch Peppol Authority asks service providers to check the
// company's identifiers and name, and that the person acting for it is mandated by
// it. No register we read names who may sign, so the link between the person and the
// company is a €0.01 iDEAL payment from the company's bank account (see
// data/verification-payment.ts): its payer has to carry the company's name. Anything
// less, such as a sole proprietor paying from a personal account, is checked by
// support against the register.

type VatReading = VatNumberCheck | { valid: "unavailable" };

/** Null when the company has no VAT number. */
async function readVat(company: CheckedCompany, dependencies: RepresentativeCheckDependencies): Promise<VatReading | null> {
  if (!company.vatNumber) {
    return null;
  }
  try {
    return await dependencies.checkVatNumber(company.vatNumber);
  } catch (error) {
    if (error instanceof ViesUnavailableError) {
      console.error(`Could not check the VAT number of company ${company.id} in VIES:`, error);
      return { valid: "unavailable" };
    }
    throw error;
  }
}

async function notifySupport(review: ManualReview): Promise<void> {
  const { company, sessionId, representativeName, finding, payment } = review;
  // The alert leaves our infrastructure, so it leaves out the representative's and
  // the payer's names; the support email below has them.
  await sendSystemAlert(
    "Dutch Verification Needs Manual Review",
    `The representative passed the identity check for ${company.name} (${company.id}, enterprise number ${company.enterpriseNumber ?? "none"}). ${finding} Session ${sessionId} is held under review; verify it manually against the register and decide it with support complete-verification.`,
    "warning"
  );
  try {
    await sendEmail({
      to: "support@recommand.eu",
      subject: `Manual review: Dutch verification of ${company.name}`,
      email: React.createElement(DutchVerificationReviewNotification, {
        companyName: company.name,
        companyId: company.id,
        teamId: company.teamId,
        sessionId,
        enterpriseNumber: company.enterpriseNumber ?? null,
        vatNumber: company.vatNumber ?? null,
        representativeName,
        paymentStatus: payment?.status ?? null,
        payerName: payment?.payerName ?? null,
        finding,
      }),
    });
  } catch (error) {
    console.error(`Failed to email support about the Dutch verification of company ${company.id}:`, error);
  }
}

export const dutchRepresentativeCheck: CountryRepresentativeCheck = {
  /**
   * Before the identity check, a VAT number VIES does not know as valid is refused.
   * While VIES cannot be reached, the representative goes on: the check after the
   * identity check asks again, and holds the session for support then.
   */
  beforeIdentity: async (company, name, dependencies) => {
    const vat = await readVat(company, dependencies);
    if (vat?.valid === false) {
      throw new UserFacingError(
        `VAT number ${company.vatNumber} is not valid according to VIES. Please check the VAT number in the company details, or contact support@recommand.eu to proceed with the verification.`
      );
    }
    return name;
  },

  // No register names who may sign, so the representative types their name.
  listRepresentatives: async () => [],
  nameWithoutList: "typed",
  refusesWithoutRegister: false,
  withoutEnterpriseNumber: true,

  /**
   * Verifies only when the session's iDEAL payment was paid from an account in the
   * company's name, and VIES gives the VAT number, if any, under the company's name. Everything else, including VIES that cannot be
   * reached, is for support.
   */
  afterIdentity: async (company, _name, dependencies, session) => {
    const findings: string[] = [];
    const vat = await readVat(company, dependencies);
    const viesName = vat?.valid === true ? vat.name : null;
    if (vat?.valid === false) {
      findings.push(`VIES does not know VAT number ${company.vatNumber} as valid.`);
    } else if (vat?.valid === "unavailable") {
      findings.push("VIES could not be reached to check the VAT number.");
    } else if (vat?.valid === true && !viesName) {
      findings.push("VIES gives no name for the VAT number, so nothing ties it to the company.");
    } else if (viesName && !companyNamesMatch(viesName, company.name)) {
      findings.push("VIES registers the VAT number under another name than the company's.");
    }

    const payment = session.verificationPayment;
    if (!payment) {
      findings.push("No iDEAL payment was made from the company's bank account.");
    } else if (payment.status !== "paid") {
      findings.push(`The iDEAL payment was not completed (${payment.status}).`);
    } else if (!payment.payerName) {
      findings.push("The bank gave no name for the account the iDEAL payment came from.");
    } else if (!companyNamesMatch(company.name, payment.payerName)) {
      findings.push("The name of the account the iDEAL payment came from does not match the company's name.");
    }

    return findings.length > 0 ? findings.join(" ") : null;
  },

  notifySupport,
};
