import z from "zod";
import "zod-openapi/extend";
import { zCurrencies } from "@peppol/utils/currencies";

const franceCdarStatusCodeDescription = `French invoice lifecycle status.

| Value | Meaning |
| --- | --- |
| \`200\` | Submitted |
| \`201\` | Issued |
| \`202\` | Received |
| \`203\` | Made available |
| \`204\` | Taken in charge (processing started) |
| \`205\` | Approved |
| \`206\` | Partially approved |
| \`207\` | In dispute |
| \`208\` | Suspended |
| \`209\` | Completed |
| \`210\` | Refused |
| \`211\` | Payment sent |
| \`212\` | Collected (cashed) |
| \`213\` | Rejected |
| \`214\` | Validated or pre-validated ("Visée") |
| \`220\` | Cancelled (replaced by a corrective invoice or credit note) |
| \`221\` | Routing error (the receiving platform does not serve the recipient's address) |
| \`224\` | Direct payment requested |
| \`225\` | Factored |
| \`226\` | Factored confidentially |
| \`227\` | Account to pay changed |
| \`228\` | No longer factored |
| \`501\` | Inadmissible file |
| \`601\` | Lifecycle status rejected |

\`601\` is set by a platform that rejects a lifecycle status message (a CDAR) rather than an invoice: \`invoiceTypeCode\` is then \`305\` and \`invoiceId\` identifies the rejected message. It only appears in CDARs you receive.`;

const franceCdarPhaseDescription = `CDAR phase.

| Value | Meaning |
| --- | --- |
| \`23\` | Processing phase |
| \`305\` | Transmission phase |`;

const franceCdarBusinessProcessDescription = `Flow classification.

| Value | Meaning |
| --- | --- |
| \`REGULATED\` | Regulated French domestic e-invoicing |
| \`NON_REGULATED\` | Outside the regulated French e-invoicing perimeter |
| \`B2C\` | B2C sales e-reporting |
| \`B2CINT\` | International B2C sales e-reporting |
| \`B2BINT\` | International B2B sales e-reporting |
| \`OUTOFSCOPE\` | Outside the French e-invoicing and e-reporting reform |`;

const franceCdarRoleCodeDescription = `CDAR party role code (UNCL 3035).

| Value | Meaning |
| --- | --- |
| \`BY\` | Buyer |
| \`AB\` | Buyer's agent or representative |
| \`DL\` | Factor |
| \`SE\` | Seller |
| \`SR\` | Seller's agent |
| \`WK\` | Platform or dematerialisation operator |
| \`DFH\` | French public invoicing portal (PPF) |
| \`PE\` | Payee |
| \`PR\` | Payer |
| \`II\` | Invoicer (invoice issuer) |
| \`IV\` | Invoicee (party invoiced) |`;

const franceCdarInvoiceTypeCodeDescription = `Type of the referenced document: an invoice type (UNTDID 1001, restricted to the values allowed by BR-FR-04), or \`305\` for a lifecycle status message.

| Value | Meaning |
| --- | --- |
| \`380\` | Commercial invoice |
| \`389\` | Self-billed invoice |
| \`393\` | Factored invoice |
| \`501\` | Self-billed factored invoice |
| \`386\` | Advance payment invoice |
| \`500\` | Self-billed advance payment invoice |
| \`384\` | Corrective invoice |
| \`471\` | Self-billed corrective invoice |
| \`472\` | Factored corrective invoice |
| \`473\` | Self-billed factored corrective invoice |
| \`261\` | Self-billed credit note |
| \`262\` | Global rebate credit note |
| \`381\` | Credit note |
| \`396\` | Factored credit note |
| \`502\` | Self-billed factored credit note |
| \`503\` | Credit note for an advance payment invoice |
| \`305\` | Lifecycle status message (the status concerns a CDAR, not an invoice) |

\`305\` only appears in CDARs you receive, together with status \`601\`.`;

const franceCdarReasonCodeDescription = `Coded reason for the invoice lifecycle status.

| Value | Meaning |
| --- | --- |
| \`JUSTIF_ABS\` | Supporting document missing or insufficient |
| \`ROUTAGE_ERR\` | Routing error |
| \`AUTRE\` | Other reason; provide an explanation in \`reasonNote\` |
| \`COORD_BANC_ERR\` | Incorrect bank details |
| \`TX_TVA_ERR\` | Incorrect VAT rate |
| \`MONTANTTOTAL_ERR\` | Incorrect invoice total |
| \`CALCUL_ERR\` | Invoice calculation error |
| \`NON_CONFORME\` | Missing legal information |
| \`DOUBLON\` | Duplicate invoice |
| \`DEST_INC\` | Unknown recipient |
| \`DEST_ERR\` | Incorrect recipient |
| \`TRANSAC_INC\` | Unknown transaction |
| \`EMMET_INC\` | Unknown issuer |
| \`CONTRAT_TERM\` | Contract ended |
| \`DOUBLE_FACT\` | Supply or service already invoiced on another invoice |
| \`CMD_ERR\` | Incorrect or missing order number |
| \`ADR_ERR\` | Incorrect electronic invoicing address |
| \`SIRET_ERR\` | Incorrect or missing SIRET |
| \`CODE_ROUTAGE_ERR\` | Incorrect or missing routing code |
| \`REF_CT_ABSENT\` | Required contractual reference missing |
| \`REF_ERR\` | Incorrect reference |
| \`PU_ERR\` | Incorrect unit price |
| \`REM_ERR\` | Incorrect discount |
| \`QTE_ERR\` | Incorrect invoiced quantity |
| \`ART_ERR\` | Incorrect invoiced item |
| \`MODPAI_ERR\` | Incorrect payment terms |
| \`QUALITE_ERR\` | Incorrect quality of delivered item |
| \`LIVR_INCOMP\` | Incomplete or non-compliant delivery |
| \`REJ_SEMAN\` | Rejected because of a semantic error |
| \`REJ_UNI\` | Rejected by uniqueness control |
| \`REJ_COH\` | Rejected by data-consistency control |
| \`REJ_ADR\` | Rejected by addressing control |
| \`REJ_CONT_B2G\` | Rejected by B2G business controls |
| \`REJ_REF_PJ\` | Rejected because of an attachment-reference error |
| \`REJ_ASS_PJ\` | Rejected because of an attachment-association error |
| \`NON_TRANSMISE\` | Submitted but not transmitted because the recipient has no receiving platform |
| \`IRR_VIDE_F\` | Inadmissible: a file in the submitted flow is empty |
| \`IRR_TYPE_F\` | Inadmissible: a file in the flow has a wrong type or extension |
| \`IRR_SYNTAX\` | Inadmissible: a file in the flow fails the syntax check |
| \`IRR_TAILLE_PJ\` | Inadmissible: an attachment exceeds the size limit |
| \`IRR_NOM_PJ\` | Inadmissible: an attachment name contains forbidden characters |
| \`IRR_VID_PJ\` | Inadmissible: an attachment is empty |
| \`IRR_EXT_DOC\` | Inadmissible: an attachment has a wrong extension |
| \`IRR_TAILLE_F\` | Inadmissible: a file in the flow exceeds the maximum size |
| \`IRR_ANTIVIRUS\` | Inadmissible: the flow fails the anti-virus check |
| \`IRR_NOM_F\` | Inadmissible: a file name in the flow is invalid |
| \`SUPPR_COMP_AVOIR\` | Public-sector refusal: withdrawn for offsetting against credit notes |
| \`TRANSF_PMNT_REGIE\` | Public-sector refusal: transferred for payment through a régie |
| \`CONTACT_ACHTR\` | Public-sector refusal: other reason, contact your buyer |
| \`RETRAIT_MAN_SERV\` | Public-sector refusal reason, see the AFNOR XP Z12-012 reason code table |
| \`ST_CT_NON_DECLAR\` | Public-sector refusal reason, see the AFNOR XP Z12-012 reason code table |
| \`REJ_INC\` | Lifecycle status rejected: inconsistent with the earlier statuses |
| \`REJ_INEX\` | Lifecycle status rejected: the status does not exist |
| \`REJ_RG\` | Lifecycle status rejected: a business rule is not met |
| \`REJ_HAB\` | Lifecycle status rejected: the issuer's role does not allow this status |
| \`REJ_ENCAISSEMENT\` | Lifecycle status rejected: the collected amounts are not broken down by VAT rate |

The \`IRR_*\` codes are the reasons for an inadmissible file (\`501\`). The public-sector refusal codes are set by the public invoicing portal, and the codes for a rejected lifecycle status (\`REJ_INC\`, \`REJ_INEX\`, \`REJ_RG\`, \`REJ_HAB\`, \`REJ_ENCAISSEMENT\`) by the platform that rejects it; both only appear in CDARs you receive.

When sending, statuses \`206\`, \`207\`, \`208\` and \`210\` accept only the codes the French rules list for them (BR-FR-CDV-CL-09). A refusal (\`210\`) accepts \`TX_TVA_ERR\`, \`MONTANTTOTAL_ERR\`, \`CALCUL_ERR\`, \`NON_CONFORME\`, \`DOUBLON\`, \`DEST_ERR\`, \`TRANSAC_INC\`, \`EMMET_INC\`, \`CONTRAT_TERM\`, \`DOUBLE_FACT\`, \`CMD_ERR\`, \`ADR_ERR\` and \`REF_CT_ABSENT\`, so not \`AUTRE\`.`;

export const franceCdarStatusCodeSchema = z.enum([
  "200", // Submitted
  "201", // Issued
  "202", // Received
  "203", // Made available
  "204", // Taken in charge (processing started)
  "205", // Approved
  "206", // Partially approved
  "207", // In dispute
  "208", // Suspended
  "209", // Completed
  "210", // Refused
  "211", // Payment sent
  "212", // Collected (cashed)
  "213", // Rejected
  "214", // Validated or pre-validated ("Visée")
  "220", // Cancelled
  "221", // Routing error
  "224", // Direct payment requested
  "225", // Factored
  "226", // Factored confidentially
  "227", // Account to pay changed
  "228", // No longer factored
  "501", // Inadmissible file
  "601", // Lifecycle status message rejected (only received)
]).openapi({ description: franceCdarStatusCodeDescription, ref: "FranceCdarStatusCode" });

export const franceCdarPhaseSchema = z.enum([
  "23", // Processing phase
  "305", // Transmission phase
]).openapi({ description: franceCdarPhaseDescription, ref: "FranceCdarPhase" });

export const franceCdarBusinessProcessSchema = z.enum([
  "REGULATED", // Regulated French domestic e-invoicing
  "NON_REGULATED", // Outside the regulated French e-invoicing perimeter
  "B2C", // B2C sales e-reporting
  "B2CINT", // International B2C sales e-reporting
  "B2BINT", // International B2B sales e-reporting
  "OUTOFSCOPE", // Outside the French e-invoicing and e-reporting reform
]).openapi({ description: franceCdarBusinessProcessDescription, ref: "FranceCdarBusinessProcess" });

export const franceCdarRoleCodeSchema = z.enum([
  "BY", // Buyer
  "AB", // Buyer's agent or representative
  "DL", // Factor
  "SE", // Seller
  "SR", // Seller's agent
  "WK", // Platform or dematerialisation operator
  "DFH", // French public invoicing portal (PPF)
  "PE", // Payee
  "PR", // Payer
  "II", // Invoicer (invoice issuer)
  "IV", // Invoicee (party invoiced)
]).openapi({ description: franceCdarRoleCodeDescription, ref: "FranceCdarRoleCode" });

export const franceCdarInvoiceTypeCodeSchema = z.enum([
  "380", // Commercial invoice
  "389", // Self-billed invoice
  "393", // Factored invoice
  "501", // Self-billed factored invoice
  "386", // Advance payment invoice
  "500", // Self-billed advance payment invoice
  "384", // Corrective invoice
  "471", // Self-billed corrective invoice
  "472", // Factored corrective invoice
  "473", // Self-billed factored corrective invoice
  "261", // Self-billed credit note
  "262", // Global rebate credit note
  "381", // Credit note
  "396", // Factored credit note
  "502", // Self-billed factored credit note
  "503", // Credit note for an advance payment invoice
  "305", // Lifecycle status message (only received)
]).openapi({ description: franceCdarInvoiceTypeCodeDescription, ref: "FranceCdarInvoiceTypeCode" });

export const franceCdarReasonCodeSchema = z.enum([
  "JUSTIF_ABS", // Supporting document missing or insufficient
  "ROUTAGE_ERR", // Routing error
  "AUTRE", // Other reason; requires a reasonNote explanation
  "COORD_BANC_ERR", // Incorrect bank details
  "TX_TVA_ERR", // Incorrect VAT rate
  "MONTANTTOTAL_ERR", // Incorrect invoice total
  "CALCUL_ERR", // Invoice calculation error
  "NON_CONFORME", // Missing legal information
  "DOUBLON", // Duplicate invoice
  "DEST_INC", // Unknown recipient
  "DEST_ERR", // Incorrect recipient
  "TRANSAC_INC", // Unknown transaction
  "EMMET_INC", // Unknown issuer (spelling used by the AFNOR code list)
  "CONTRAT_TERM", // Contract ended
  "DOUBLE_FACT", // Supply or service already invoiced
  "CMD_ERR", // Incorrect or missing order number
  "ADR_ERR", // Incorrect electronic invoicing address
  "SIRET_ERR", // Incorrect or missing SIRET
  "CODE_ROUTAGE_ERR", // Incorrect or missing routing code
  "REF_CT_ABSENT", // Required contractual reference missing
  "REF_ERR", // Incorrect reference
  "PU_ERR", // Incorrect unit price
  "REM_ERR", // Incorrect discount
  "QTE_ERR", // Incorrect invoiced quantity
  "ART_ERR", // Incorrect invoiced item
  "MODPAI_ERR", // Incorrect payment terms
  "QUALITE_ERR", // Incorrect quality of delivered item
  "LIVR_INCOMP", // Incomplete or non-compliant delivery
  "REJ_SEMAN", // Semantic validation rejection
  "REJ_UNI", // Uniqueness-control rejection
  "REJ_COH", // Data-consistency-control rejection
  "REJ_ADR", // Addressing-control rejection
  "REJ_CONT_B2G", // B2G business-control rejection
  "REJ_REF_PJ", // Attachment-reference rejection
  "REJ_ASS_PJ", // Attachment-association rejection
  "NON_TRANSMISE", // Recipient has no receiving platform
  "IRR_VIDE_F", // Inadmissible: empty file in the flow
  "IRR_TYPE_F", // Inadmissible: wrong file type or extension
  "IRR_SYNTAX", // Inadmissible: file fails the syntax check
  "IRR_TAILLE_PJ", // Inadmissible: attachment too large
  "IRR_NOM_PJ", // Inadmissible: forbidden characters in an attachment name
  "IRR_VID_PJ", // Inadmissible: empty attachment
  "IRR_EXT_DOC", // Inadmissible: wrong attachment extension
  "IRR_TAILLE_F", // Inadmissible: file too large
  "IRR_ANTIVIRUS", // Inadmissible: anti-virus check failed
  "IRR_NOM_F", // Inadmissible: invalid file name
  "SUPPR_COMP_AVOIR", // Public-sector refusal: offset against credit notes
  "TRANSF_PMNT_REGIE", // Public-sector refusal: payment through a régie
  "CONTACT_ACHTR", // Public-sector refusal: contact your buyer
  "RETRAIT_MAN_SERV", // Public-sector refusal
  "ST_CT_NON_DECLAR", // Public-sector refusal
  "REJ_INC", // Lifecycle status rejected: inconsistent with earlier statuses
  "REJ_INEX", // Lifecycle status rejected: status does not exist
  "REJ_RG", // Lifecycle status rejected: business rule not met
  "REJ_HAB", // Lifecycle status rejected: role not allowed
  "REJ_ENCAISSEMENT", // Lifecycle status rejected: collected amounts not split by VAT rate
]).openapi({ description: franceCdarReasonCodeDescription, ref: "FranceCdarReasonCode" });

const franceCdarRequestedActionCodeDescription = `Action the issuer of the status expects from the recipient (BR-FR-CDV-CL-10).

| Value | Meaning |
| --- | --- |
| \`NOA\` | No action required |
| \`PIN\` | Provide the missing information, without issuing a new invoice |
| \`NIN\` | Issue a corrected invoice |
| \`CNF\` | Cancel the invoice in full with a credit note |
| \`CNP\` | Issue a partial credit note |
| \`CNA\` | Repay the amount paid on the invoice |
| \`OTH\` | Other action, described in \`requestedAction\` |`;

export const franceCdarRequestedActionCodeSchema = z.enum([
  "NOA", // No action required
  "PIN", // Provide information
  "NIN", // Issue a corrected invoice
  "CNF", // Credit fully
  "CNP", // Credit partially
  "CNA", // Repay the amount paid
  "OTH", // Other
]).openapi({
  description: franceCdarRequestedActionCodeDescription,
  ref: "FranceCdarRequestedActionCode",
});

const franceCdarAmountSchema = (decimals: 2 | 6) => z
  .string()
  .regex(
    decimals === 2 ? /^-?\d+(?:\.\d{1,2})?$/ : /^-?\d+(?:\.\d{1,6})?$/,
    `Expected a decimal amount with at most ${decimals} decimal places`
  )
  .refine((amount) => amount.replace(".", "").length <= 19, {
    message:
      "Amount must not exceed 19 positions (the decimal point is excluded and the minus sign is included)",
  });

const franceCdarVatPercentSchema = z
  .string()
  .regex(
    /^\d{1,3}(?:\.\d{1,2})?$/,
    "Expected a VAT percentage with up to 3 integer digits and 2 decimal places"
  );

function franceCdarNonBlankString(maxLength: number, field: string) {
  return z
    .string()
    .min(1, `${field} must not be empty`)
    .max(maxLength, `${field} must not exceed ${maxLength} characters`)
    .refine((value) => value.trim().length > 0, {
      message: `${field} must not be blank`,
    });
}

const franceCdarIdSchema = franceCdarNonBlankString(50, "CDAR ID");
const franceCdarInvoiceIdSchema = franceCdarNonBlankString(100, "Invoice ID");
const franceCdarLegalIdSchema = franceCdarNonBlankString(100, "Legal ID");
const franceCdarElectronicAddressSchema = franceCdarNonBlankString(
  100,
  "Electronic address"
);
const franceCdarIdentifierSchemeSchema = z
  .string()
  .regex(/^\d{4}$/, "Identifier scheme must be a four-digit code");
const franceCdarReasonSchema = franceCdarNonBlankString(250, "Reason");
const franceCdarRequestedActionSchema = franceCdarNonBlankString(
  250,
  "Requested action"
);
const franceCdarReasonNoteSchema = franceCdarNonBlankString(
  2000,
  "Reason note"
);

const collectionDate = z.string().date().openapi({
  description: "Date the payment was collected or refunded, independently of the status date.",
  examples: ["2026-07-22"],
});

export const franceCdarCollectedAmountSchema = z.object({
  collectionDate: collectionDate.optional(),
  amount: franceCdarAmountSchema(6).openapi({
    description:
      "Net collected amount (positive) or disbursed amount (negative), for status 212.",
    examples: ["12000.00"],
  }),
  currency: zCurrencies.openapi({
    description: "ISO 4217 currency code of the collected amount.",
    examples: ["EUR"],
  }),
  vatPercent: franceCdarVatPercentSchema.openapi({
    description: "VAT rate applicable to the collected amount.",
    examples: ["20.00"],
  }),
}).openapi({ ref: "FranceCdarCollectedAmount" });

// BR-FR-CDV-15: a reason code (MDT-113) is mandatory for these statuses.
const statusesRequiringReason = new Set([
  "206",
  "207",
  "208",
  "210",
  "213",
  "501",
]);

// BR-FR-CDV-CL-09: the reason codes each status accepts. A status not listed here
// accepts any reason code. Status 210 lists the codes for a refusal sent by a platform;
// the wider list for refusals sent by the PPF on behalf of a public buyer, with the
// public-sector codes, does not apply to the CDARs sent through this API.
const reasonCodesByStatus: Partial<
  Record<
    z.infer<typeof franceCdarStatusCodeSchema>,
    readonly z.infer<typeof franceCdarReasonCodeSchema>[]
  >
> = {
  "200": ["NON_TRANSMISE"],
  "206": ["AUTRE", "CMD_ERR", "SIRET_ERR", "CODE_ROUTAGE_ERR", "REF_CT_ABSENT", "REF_ERR", "PU_ERR", "REM_ERR", "QTE_ERR", "ART_ERR", "MODPAI_ERR", "QUALITE_ERR", "LIVR_INCOMP"],
  "207": ["AUTRE", "COORD_BANC_ERR", "TX_TVA_ERR", "MONTANTTOTAL_ERR", "CALCUL_ERR", "NON_CONFORME", "DOUBLON", "DEST_INC", "DEST_ERR", "TRANSAC_INC", "EMMET_INC", "CONTRAT_TERM", "DOUBLE_FACT", "CMD_ERR", "ADR_ERR", "SIRET_ERR", "CODE_ROUTAGE_ERR", "REF_CT_ABSENT", "REF_ERR", "PU_ERR", "REM_ERR", "QTE_ERR", "ART_ERR", "MODPAI_ERR", "QUALITE_ERR", "LIVR_INCOMP"],
  "208": ["JUSTIF_ABS", "COORD_BANC_ERR", "CMD_ERR", "SIRET_ERR", "CODE_ROUTAGE_ERR", "REF_CT_ABSENT", "REF_ERR"],
  "210": ["TX_TVA_ERR", "MONTANTTOTAL_ERR", "CALCUL_ERR", "NON_CONFORME", "DOUBLON", "DEST_ERR", "TRANSAC_INC", "EMMET_INC", "CONTRAT_TERM", "DOUBLE_FACT", "CMD_ERR", "ADR_ERR", "REF_CT_ABSENT"],
  "501": ["IRR_VIDE_F", "IRR_TYPE_F", "IRR_SYNTAX", "IRR_TAILLE_PJ", "IRR_NOM_PJ", "IRR_VID_PJ", "IRR_EXT_DOC", "IRR_TAILLE_F", "IRR_ANTIVIRUS", "IRR_NOM_F"],
  "213": ["MONTANTTOTAL_ERR", "CALCUL_ERR", "DOUBLON", "DEST_INC", "ADR_ERR", "REJ_SEMAN", "REJ_UNI", "REJ_COH", "REJ_ADR", "REJ_CONT_B2G", "REJ_REF_PJ", "REJ_ASS_PJ"],
  "221": ["ROUTAGE_ERR"],
};

// The public invoicing portal sets these when it refuses an invoice on behalf of a
// public buyer. A platform or company never sends them.
const publicSectorRefusalReasonCodes: readonly z.infer<typeof franceCdarReasonCodeSchema>[] = [
  "RETRAIT_MAN_SERV",
  "ST_CT_NON_DECLAR",
  "SUPPR_COMP_AVOIR",
  "TRANSF_PMNT_REGIE",
  "CONTACT_ACHTR",
];

// A platform sets these when it rejects a lifecycle status message it received
// (DGFiP external specifications, rule G7.19 for flow 6). They describe a status on
// a status, which a company never sends.
const lifecycleStatusRejectionReasonCodes: readonly z.infer<typeof franceCdarReasonCodeSchema>[] = [
  "REJ_INC",
  "REJ_INEX",
  "REJ_RG",
  "REJ_HAB",
  "REJ_ENCAISSEMENT",
];

// A CDAR whose referenced document is a lifecycle status message (type 305, DGFiP
// rule G7.15) rather than an invoice. Its status is 601: a platform rejected that
// message.
const LIFECYCLE_STATUS_MESSAGE_TYPE_CODE = "305";
const LIFECYCLE_STATUS_REJECTED_STATUS_CODE = "601";

function isStatusOnLifecycleStatusMessage(
  data: Pick<z.infer<typeof franceCdarObjectSchema>, "statusCode" | "invoiceTypeCode">
): boolean {
  return (
    data.invoiceTypeCode === LIFECYCLE_STATUS_MESSAGE_TYPE_CODE ||
    data.statusCode === LIFECYCLE_STATUS_REJECTED_STATUS_CODE
  );
}

function refineSendFranceCdarReasonCode(
  data: Pick<z.infer<typeof franceCdarObjectSchema>, "statusCode" | "reasonCode">,
  ctx: z.RefinementCtx
) {
  if (data.reasonCode && publicSectorRefusalReasonCodes.includes(data.reasonCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reasonCode"],
      message: `reasonCode ${data.reasonCode} is set by the public invoicing portal and cannot be sent`,
    });
    return;
  }
  if (data.reasonCode && lifecycleStatusRejectionReasonCodes.includes(data.reasonCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reasonCode"],
      message: `reasonCode ${data.reasonCode} is set by a platform rejecting a lifecycle status and cannot be sent`,
    });
    return;
  }
  const allowed = reasonCodesByStatus[data.statusCode];
  if (data.reasonCode && allowed && !allowed.includes(data.reasonCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reasonCode"],
      message: `reasonCode ${data.reasonCode} is not allowed for status ${data.statusCode}. Allowed: ${allowed.join(", ")}`,
    });
  }
}

// The statuses a platform sets while it transmits a file, as opposed to the
// statuses a party sets while it processes the invoice (XP Z12-012, "Acteurs CDV").
const franceCdarTransmissionStatusCodes = new Set([
  "200",
  "201",
  "202",
  "203",
  "213",
  "221",
  "501",
  "601",
]);

// Transmission statuses record what a platform did with the file: submitted, issued,
// received, made available, rejected, misrouted or inadmissible. The platform that
// handled the file sets them, and the platform a company sends through generates them
// itself, so a company never sends one. 601 is refused separately, as a status on a
// lifecycle status message.
const platformOnlyStatusCodes: ReadonlySet<string> = new Set(
  [...franceCdarTransmissionStatusCodes].filter((statusCode) => statusCode !== "601")
);

// BR-FR-CDV-CL-02 and BR-FR-CDV-CL-03: at phase 305 the sender and the issuer of the
// status are a platform (WK). At phase 23 they are a party to the invoice or its agent;
// the sender may also be a platform sending on that party's behalf, and neither is the
// PPF (DFH).
const processingPhaseSenderRoles: ReadonlySet<string> = new Set(["BY", "AB", "DL", "SE", "SR", "WK", "PE", "PR", "II", "IV"]);
const processingPhaseIssuerRoles: ReadonlySet<string> = new Set(["BY", "AB", "DL", "SE", "SR", "PE", "PR", "II", "IV"]);

// Only on sending: a received CDAR is stored as it arrived, and the platforms that set
// transmission statuses are the ones that send them to us.
function refineSendFranceCdarStatusAndRoles(
  data: Pick<
    z.infer<typeof franceCdarObjectSchema>,
    "statusCode" | "phase" | "senderRole" | "issuerRole"
  >,
  ctx: z.RefinementCtx
) {
  if (data.statusCode === LIFECYCLE_STATUS_REJECTED_STATUS_CODE) return;
  if (platformOnlyStatusCodes.has(data.statusCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["statusCode"],
      message: `Status ${data.statusCode} is a transmission status that only a platform sets and cannot be sent`,
    });
    return;
  }

  const expectedPhase = getFranceCdarPhaseForStatus(data.statusCode);
  if (data.phase !== expectedPhase) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["phase"],
      message: `phase must be ${expectedPhase} for status ${data.statusCode}`,
    });
  }

  if (data.phase === "305") {
    for (const field of ["senderRole", "issuerRole"] as const) {
      if (data[field] !== "WK") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} must be WK when phase is 305 (${field === "senderRole" ? "BR-FR-CDV-CL-02" : "BR-FR-CDV-CL-03"})`,
        });
      }
    }
    return;
  }
  if (!processingPhaseSenderRoles.has(data.senderRole)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["senderRole"],
      message: `senderRole ${data.senderRole} is not allowed when phase is 23 (BR-FR-CDV-CL-02). Allowed: ${[...processingPhaseSenderRoles].join(", ")}`,
    });
  }
  if (!processingPhaseIssuerRoles.has(data.issuerRole)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["issuerRole"],
      message: `issuerRole ${data.issuerRole} is not allowed when phase is 23 (BR-FR-CDV-CL-03). Allowed: ${[...processingPhaseIssuerRoles].join(", ")}`,
    });
  }
}

export function getFranceCdarPhaseForStatus(
  statusCode: z.infer<typeof franceCdarStatusCodeSchema>
): z.infer<typeof franceCdarPhaseSchema> {
  return franceCdarTransmissionStatusCodes.has(statusCode) ? "305" : "23";
}

// A status on a lifecycle status message is set by the platform that rejects the
// message, never by a company, so it is only ever received.
function refineSendFranceCdarSubject(
  data: Pick<z.infer<typeof franceCdarObjectSchema>, "statusCode" | "invoiceTypeCode">,
  ctx: z.RefinementCtx
) {
  if (!isStatusOnLifecycleStatusMessage(data)) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: [
      data.statusCode === LIFECYCLE_STATUS_REJECTED_STATUS_CODE
        ? "statusCode"
        : "invoiceTypeCode",
    ],
    message:
      "A status on a lifecycle status message (status 601, invoice type code 305) is set by the platform that rejects the message and cannot be sent",
  });
}

const franceCdarDateTimeSchema = z
  .string()
  .datetime({ local: true, precision: 0 })
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/,
    "Expected a local date-time in YYYY-MM-DDTHH:mm:ss format"
  );

const franceCdarIncomingIssueDateSchema = z.union([
  franceCdarDateTimeSchema,
  z.string().date(),
]);

const franceCdarObjectSchema = z.object({
  id: franceCdarIdSchema,
  issueDate: franceCdarIncomingIssueDateSchema.openapi({
    description:
      "Creation date and time of the CDAR, without a timezone and with second precision. Date-only values are accepted for incoming format-102 documents.",
    examples: ["2024-03-20T14:05:09"],
  }),
  businessProcess: franceCdarBusinessProcessSchema.optional().openapi({
    description: `${franceCdarBusinessProcessDescription}

Required when sending. A received CDAR may omit it: lifecycle status messages exchanged with the PPF, and a platform's rejection of a lifecycle status, carry no business process.`,
    examples: ["REGULATED"],
  }),
  phase: franceCdarPhaseSchema.openapi({
    description: franceCdarPhaseDescription,
    examples: ["23"],
  }),
  senderRole: franceCdarRoleCodeSchema.openapi({
    description: `Role of the CDAR sender.

${franceCdarRoleCodeDescription}`,
    examples: ["WK"],
  }),
  issuerRole: franceCdarRoleCodeSchema.openapi({
    description: `Role of the party that creates and issues the invoice lifecycle status. This is independent from the CDAR sender role.

${franceCdarRoleCodeDescription}`,
    examples: ["BY"],
  }),
  issuerLegalId: franceCdarLegalIdSchema.optional().openapi({
    description:
      "Legal identifier of the party setting the status. Required when phase is 23. A received CDAR may carry the identifier of the platform that set a phase-305 status.",
    examples: ["200000008"],
  }),
  issuerLegalIdScheme: franceCdarIdentifierSchemeSchema.optional().openapi({
    description:
      "ISO 6523 ICD scheme of the party-setting-status legal identifier. Required together with issuerLegalId.",
    examples: ["0002"],
  }),
  recipientRole: franceCdarRoleCodeSchema.openapi({
    description: `Role of the CDAR recipient.

${franceCdarRoleCodeDescription}`,
    examples: ["SE"],
  }),
  recipientLegalId: franceCdarLegalIdSchema.optional().openapi({
    description: "Legal identifier of the CDAR recipient.",
    examples: ["200000008"],
  }),
  recipientLegalIdScheme: franceCdarIdentifierSchemeSchema.optional().openapi({
    description:
      "ISO 6523 ICD scheme of the CDAR recipient legal identifier. Required together with recipientLegalId.",
    examples: ["0002"],
  }),
  recipientElectronicAddress: franceCdarElectronicAddressSchema
    .optional()
    .openapi({
      description:
        "Electronic address of the CDAR recipient. Required when recipientRole is not WK or DFH.",
      examples: ["100000009"],
    }),
  recipientElectronicAddressScheme: franceCdarIdentifierSchemeSchema
    .optional()
    .openapi({
      description:
        "Electronic Address Scheme (EAS) code of the CDAR recipient electronic address. Required together with recipientElectronicAddress.",
      examples: ["0225"],
    }),
  statusCode: franceCdarStatusCodeSchema.openapi({
    description: franceCdarStatusCodeDescription,
    examples: ["200"],
  }),
  statusDate: franceCdarIncomingIssueDateSchema.openapi({
    description:
      "Date and time at which the status itself was set, without a timezone and with second precision. This is distinct from issueDate, which is the creation date and time of the CDAR message. Date-only values are accepted for incoming format-102 documents.",
    examples: ["2024-03-20T14:05:09"],
  }),
  invoiceId: franceCdarInvoiceIdSchema.openapi({
    description:
      "Number of the invoice this status relates to. For status 501, this is the filename of the inadmissible file. For status 601 (invoice type code 305), this is the ID of the rejected lifecycle status message.",
  }),
  invoiceTypeCode: franceCdarInvoiceTypeCodeSchema.optional().openapi({
    description: `Type of the referenced invoice.

${franceCdarInvoiceTypeCodeDescription}`,
    examples: ["380"],
  }),
  invoiceIssueDate: z.string().date().optional().openapi({
    description:
      "Issue date of the referenced invoice. Required unless statusCode is 501.",
    examples: ["2024-03-15"],
  }),
  sellerLegalId: franceCdarLegalIdSchema.optional().openapi({
    description:
      "Legal identifier (e.g. SIREN) of the invoice seller. Required unless statusCode is 501.",
    examples: ["123456789"],
  }),
  sellerLegalIdScheme: franceCdarIdentifierSchemeSchema.optional().openapi({
    description:
      "ISO 6523 ICD scheme of the referenced invoice seller legal identifier. Required together with sellerLegalId.",
    examples: ["0002"],
  }),
  reasonCode: franceCdarReasonCodeSchema.optional().openapi({
    description: franceCdarReasonCodeDescription,
  }),
  reason: franceCdarReasonSchema.optional().openapi({
    description:
      "Optional free-text status reason. This is distinct from the IncludedNote explanation required for reasonCode AUTRE.",
  }),
  requestedActionCode: franceCdarRequestedActionCodeSchema.optional().openapi({
    description: franceCdarRequestedActionCodeDescription,
    examples: ["NIN"],
  }),
  requestedAction: franceCdarRequestedActionSchema.optional().openapi({
    description:
      "Free-text description of the action expected from the recipient, for example with requestedActionCode OTH.",
  }),
  reasonNote: franceCdarReasonNoteSchema.optional().openapi({
    description:
      "Free-text comment in the status detail IncludedNote. Required when reasonCode is AUTRE.",
    examples: ["The invoice needs manual review."],
  }),
  collectedAmounts: z.array(franceCdarCollectedAmountSchema).optional().openapi({
    description:
      "Collected amounts with VAT rates (TypeCode MEN). Required for status 212; at least one entry.",
  }),
});

function refineFranceCdar(
  data: Omit<
    z.infer<typeof franceCdarObjectSchema>,
    "id" | "issueDate" | "statusDate"
  > & {
    id?: string;
    issueDate?: string;
    statusDate?: string;
  },
  ctx: z.RefinementCtx,
  requireRecipientElectronicAddress = true
) {
  const identifierPairs = [
    ["issuerLegalId", "issuerLegalIdScheme"],
    ["recipientLegalId", "recipientLegalIdScheme"],
    ["recipientElectronicAddress", "recipientElectronicAddressScheme"],
    ["sellerLegalId", "sellerLegalIdScheme"],
  ] as const;

  for (const [valueField, schemeField] of identifierPairs) {
    const hasValue = Boolean(data[valueField]);
    const hasScheme = Boolean(data[schemeField]);
    if (hasValue !== hasScheme) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasValue ? schemeField : valueField],
        message: `${valueField} and ${schemeField} must be provided together`,
      });
    }
  }

  if (statusesRequiringReason.has(data.statusCode) && !data.reasonCode) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reasonCode"],
      message: `reasonCode is required for status ${data.statusCode}`,
    });
  }

  if (data.reasonCode === "AUTRE" && !data.reasonNote?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["reasonNote"],
      message: "reasonNote is required when reasonCode is AUTRE",
    });
  }

  if (data.statusCode === "212") {
    if (!data.collectedAmounts?.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["collectedAmounts"],
        message: "collectedAmounts is required for status 212 (at least one MEN amount)",
      });
    }
  }

  // BR-FR-CDV-11 and BR-FR-CDV-13 identify the invoice a status relates to. A
  // status on a lifecycle status message identifies that message by its ID alone,
  // and the platforms that send one leave the invoice details out.
  const concernsInvoice = !isStatusOnLifecycleStatusMessage(data);

  if (data.statusCode !== "501" && concernsInvoice) {
    if (!data.invoiceIssueDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["invoiceIssueDate"],
        message: "invoiceIssueDate is required unless statusCode is 501",
      });
    }
    if (!data.sellerLegalId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sellerLegalId"],
        message: "sellerLegalId is required unless statusCode is 501",
      });
    }
  }

  if (data.phase === "23" && !data.issuerLegalId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["issuerLegalId"],
      message: "issuerLegalId is required when phase is 23",
    });
  }

  // BR-FR-CDV-08: the recipient electronic address is required unless the
  // recipient is a platform (WK) or the PPF (DFH).
  if (
    requireRecipientElectronicAddress &&
    concernsInvoice &&
    data.recipientRole !== "WK" &&
    data.recipientRole !== "DFH" &&
    !data.recipientElectronicAddress
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["recipientElectronicAddress"],
      message:
        "recipientElectronicAddress is required when recipientRole is not WK or DFH",
    });
  }
}

export const franceCdarSchema = franceCdarObjectSchema
  .superRefine(refineFranceCdar)
  .openapi({
    ref: "FranceCdar",
    title: "French Invoicing CDAR",
    description:
      "French invoice lifecycle status using UN/CEFACT Cross Domain Acknowledgement and Response",
  });

export const sendFranceCdarSchema = franceCdarObjectSchema
  .omit({
    recipientElectronicAddress: true,
    recipientElectronicAddressScheme: true,
  })
  .extend({
    collectedAmounts: z.array(
      franceCdarCollectedAmountSchema.extend({
        collectionDate,
        amount: franceCdarAmountSchema(2).openapi({
          description: "Collected amount or negative refund, up to 19 positions including the sign.",
          examples: ["12000.00"],
        }),
      }).openapi({ ref: "SendFranceCdarCollectedAmount" })
    ).optional().openapi({
      description: "For status 212, provide the amounts by VAT rate with their actual collection dates.",
    }),
    id: franceCdarIdSchema.optional().openapi({
      description: "The ID of the CDAR. If not provided, the ID will be autogenerated.",
    }),
    businessProcess: franceCdarBusinessProcessSchema.openapi({
      description: franceCdarBusinessProcessDescription,
      examples: ["REGULATED"],
    }),
    issueDate: franceCdarDateTimeSchema.optional().openapi({
      examples: ["2024-03-20T14:05:09"],
      description:
        "If not provided, the issue date and time will be the current local date and time.",
    }),
    statusDate: franceCdarDateTimeSchema.optional().openapi({
      examples: ["2024-03-20T14:05:09"],
      description:
        "Date and time at which the status was set. If not provided, the issue date and time of the CDAR is used.",
    }),
    statusCode: franceCdarStatusCodeSchema.openapi({
      description: `${franceCdarStatusCodeDescription}

When sending, only the processing statuses can be used: \`204\`, \`205\`, \`206\`, \`207\`, \`208\`, \`209\`, \`210\`, \`211\`, \`212\`, \`214\`, \`220\`, \`224\`, \`225\`, \`226\`, \`227\` and \`228\`. The transmission statuses (\`200\`, \`201\`, \`202\`, \`203\`, \`213\`, \`221\`, \`501\` and \`601\`) are set by the platforms that transmit the invoice, which generate them themselves.`,
      examples: ["205"],
    }),
    phase: franceCdarPhaseSchema.optional().openapi({
      description: `${franceCdarPhaseDescription}

Defaults to \`23\`, the phase of every status that can be sent. The sender role and issuer role follow BR-FR-CDV-CL-02 and BR-FR-CDV-CL-03: neither may be \`DFH\`, and the issuer role may not be \`WK\`.`,
      examples: ["23"],
    }),
  })
  .transform((data) => ({
    ...data,
    phase: data.phase ?? getFranceCdarPhaseForStatus(data.statusCode),
  }))
  .superRefine((data, ctx) => {
    refineFranceCdar(data, ctx, false);
    // Only on sending: a received CDAR is stored as it arrived, even when its
    // sender used a reason code the current rules no longer accept for its status.
    refineSendFranceCdarReasonCode(data, ctx);
    refineSendFranceCdarSubject(data, ctx);
    refineSendFranceCdarStatusAndRoles(data, ctx);
  })
  .openapi({
    ref: "SendFranceCdar",
    title: "French Invoicing CDAR to send",
    description:
      "French invoice lifecycle status to send. The recipient electronic address is derived from the top-level Peppol recipient.",
  });

export type FranceCdarStatusCode = z.infer<typeof franceCdarStatusCodeSchema>;
export type FranceCdarPhase = z.infer<typeof franceCdarPhaseSchema>;
export type FranceCdarBusinessProcess = z.infer<typeof franceCdarBusinessProcessSchema>;
export type FranceCdarRoleCode = z.infer<typeof franceCdarRoleCodeSchema>;
export type FranceCdarReasonCode = z.infer<typeof franceCdarReasonCodeSchema>;
export type FranceCdarRequestedActionCode = z.infer<
  typeof franceCdarRequestedActionCodeSchema
>;
export type FranceCdarInvoiceTypeCode = z.infer<
  typeof franceCdarInvoiceTypeCodeSchema
>;
export type FranceCdarCollectedAmount = z.infer<typeof franceCdarCollectedAmountSchema>;
export type FranceCdar = z.infer<typeof franceCdarSchema>;
export type SendFranceCdar = z.infer<typeof sendFranceCdarSchema>;
