import type { Company } from "@peppol/data/companies";
import type { DocumentDirection, Finding, Issue } from "@peppol/types/intake";
import { namesMatch } from "@peppol/utils/names-match";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { cleanVatNumber } from "@peppol/utils/util";

/**
 * Whether two company names are the same company: `namesMatch` after the dots and commas
 * are removed, so that a legal form written as "n.v." matches "NV".
 */
export function companyNamesMatch(a: string, b: string) {
  const plain = (name: string) => name.replace(/[.,]/g, "");
  return namesMatch(plain(a), plain(b));
}

export const MISSING_NUMBER = "missing_document_number";
export const MISSING_SENDER = "missing_sender";
export const MISSING_PAYABLE_AMOUNT = "missing_payable_amount";

/**
 * Every type must name its sender, and its number unless the type lets a document have
 * none (`aiIntake.optionalDocumentNumber`), or the document cannot be identified.
 */
export function minimumEvidence(documentType: AnyDocumentType, document: unknown): Issue[] {
  const issues: Issue[] = [];
  if (!documentType.aiIntake?.optionalDocumentNumber && !documentType.extractDocumentNumber(document)) {
    issues.push({ code: MISSING_NUMBER, message: "The document number is missing." });
  }
  if (!documentType.extractCounterparties(document).senderName) {
    issues.push({ code: MISSING_SENDER, message: "The name of the sender is missing." });
  }
  return issues;
}

type Party = { name?: unknown; vatNumber?: unknown };

function isParty(value: unknown): value is Party {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Whether a party of a document is the company: the same VAT number, or the same name. */
function isCompany(party: Party, company: Pick<Company, "name" | "vatNumber">) {
  const vatNumber = typeof party.vatNumber === "string" ? cleanVatNumber(party.vatNumber) : null;
  if (vatNumber && company.vatNumber && vatNumber === cleanVatNumber(company.vatNumber)) {
    return true;
  }
  return typeof party.name === "string" && party.name.trim() !== "" && companyNamesMatch(party.name, company.name);
}

/**
 * The document with its parties in place. A model can swap the two parties of a type
 * (`aiIntake.parties`): it then names the company in the counterparty's role instead of
 * its own (receiver for incoming, sender for outgoing). When the company is only in the
 * opposite role, the two parties are swapped, with a finding.
 */
export function partiesInPlace(
  documentType: AnyDocumentType,
  document: unknown,
  company: Pick<Company, "name" | "vatNumber">,
  direction: DocumentDirection = "incoming",
): { document: unknown; findings: Finding[] } {
  const parties = documentType.aiIntake?.parties;
  if (!parties || !isParty(document)) {
    return { document, findings: [] };
  }
  const fields = document as Record<string, unknown>;
  const [expectedOwn, expectedOther] =
    direction === "outgoing" ? [parties.sender, parties.receiver] : [parties.receiver, parties.sender];
  const [own, other] = [fields[expectedOwn], fields[expectedOther]];
  if (!isParty(own) || !isParty(other) || !isCompany(other, company) || isCompany(own, company)) {
    return { document, findings: [] };
  }
  const verb = direction === "outgoing" ? "issued" : "received";
  return {
    document: { ...fields, [expectedOwn]: other, [expectedOther]: own },
    findings: [
      {
        code: "corrected_value",
        severity: "info",
        scope: "extraction",
        message: `The ${parties.sender} and the ${parties.receiver} are swapped: ${company.name} ${verb} the document, so it is the ${expectedOwn}.`,
        pointer: `/content/${expectedOther}`,
      },
    ],
  };
}

/**
 * The party on the company's side must be the company: the receiver for an incoming
 * document, or the sender for an outgoing document. For self-billing and orders, the
 * type's `extractCounterparties` already maps sender and receiver to the right roles.
 */
export function partyCheck(
  documentType: AnyDocumentType,
  document: unknown,
  company: Pick<Company, "name">,
  direction: DocumentDirection = "incoming",
): Finding[] {
  const { senderName, receiverName } = documentType.extractCounterparties(document);
  if (direction === "outgoing") {
    if (!senderName || companyNamesMatch(senderName, company.name)) {
      return [];
    }
    return [
      {
        code: "sender_mismatch",
        severity: "warning",
        scope: "business",
        message: `The document is issued by ${senderName}, not by ${company.name}.`,
      },
    ];
  }
  if (!receiverName || companyNamesMatch(receiverName, company.name)) {
    return [];
  }
  return [
    {
      code: "receiver_mismatch",
      severity: "warning",
      scope: "business",
      message: `The document is addressed to ${receiverName}, not to ${company.name}.`,
    },
  ];
}
