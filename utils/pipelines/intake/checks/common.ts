import type { Company } from "@peppol/data/companies";
import type { Finding, Issue } from "@peppol/types/intake";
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
 * (`aiIntake.parties`): it then names the company that received the document as the
 * party that sent it. When the sending party is the company and the receiving party is
 * another party, the two are swapped, with a finding.
 */
export function partiesInPlace(
  documentType: AnyDocumentType,
  document: unknown,
  company: Pick<Company, "name" | "vatNumber">,
): { document: unknown; findings: Finding[] } {
  const parties = documentType.aiIntake?.parties;
  if (!parties || !isParty(document)) {
    return { document, findings: [] };
  }
  const fields = document as Record<string, unknown>;
  const [sender, receiver] = [fields[parties.sender], fields[parties.receiver]];
  if (!isParty(sender) || !isParty(receiver) || !isCompany(sender, company) || isCompany(receiver, company)) {
    return { document, findings: [] };
  }
  return {
    document: { ...fields, [parties.sender]: receiver, [parties.receiver]: sender },
    findings: [
      {
        code: "corrected_value",
        severity: "info",
        scope: "extraction",
        message: `The ${parties.sender} and the ${parties.receiver} are swapped: ${company.name} received the document, so it is the ${parties.receiver}.`,
        pointer: `/content/${parties.sender}`,
      },
    ],
  };
}

/**
 * The receiver the document names must be the company that received it. For a
 * self-billing document the buyer is the sender, which the type's counterparties take
 * care of.
 */
export function receiverCheck(
  documentType: AnyDocumentType,
  document: unknown,
  company: Pick<Company, "name">,
): Finding[] {
  const { receiverName } = documentType.extractCounterparties(document);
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
