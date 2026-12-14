import { z } from "zod";
import "zod-openapi/extend";
import { zodVerificationRequirements } from "@peppol/db/schema";

export const verificationRequirementsSchema = zodVerificationRequirements.openapi({
    description:
        "Which of a team's companies have to be verified. `strict`: every company has to be verified before it is published or sends. `lax` and `trusted`: only companies on the French production network have to be.",
    ref: "VerificationRequirements",
});

export const verificationOutcomeSchema = z.enum(["verified", "rejected"]).openapi({
    description: "How a company verification ended: `verified` or `rejected`.",
    ref: "VerificationOutcome",
});
