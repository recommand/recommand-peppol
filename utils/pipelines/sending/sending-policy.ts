import { documentProfiles } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { peppolCodecs } from "@peppol/utils/type-repository/document-profiles/registry";
import {
  FRANCE_NON_REGULATED_PROCESS_ID,
  FRANCE_REGULATED_PROCESS_ID,
  isFranceBillingProcessId,
} from "@peppol/utils/type-repository/document-formats/france-process";
import type { AccessPointProviderId } from "@peppol/data/peppol-providers";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { SendingFailure } from "./errors";

/** The access point the French regulated flows are transmitted over. */
const FRANCE_ACCESS_POINT_PROVIDER: AccessPointProviderId = "at-shared-ap-fr";

/**
 * The doc type ids that exist only inside the French regulated regime. They are the
 * formats whose customization sits in the French namespace, taken from the registry so a
 * French format added later is covered without this guard being updated. Supporting the
 * French processes is not the test: Peppol BIS 3 billing travels over them too, and it
 * stays available to every company for the process it is normally sent over.
 */
const FRANCE_CUSTOMIZATION_NAMESPACE = "urn:peppol:france:";

const FRANCE_DOC_TYPE_IDS = new Set(
  peppolCodecs
    .filter((codec) =>
      codec.peppol.docTypeId.includes(FRANCE_CUSTOMIZATION_NAMESPACE),
    )
    .map((codec) => codec.peppol.docTypeId),
);

/**
 * French regulated documents are only accepted from a company registered in France whose
 * transmissions leave over the AT access point. Any other setup produces a transmission
 * the French network turns down, so refuse it here instead of letting it fail at the far
 * end. What is wrong is the company's setup rather than the document, so the message says
 * so and stays generic about why.
 *
 * A playground company is held to its country alone: it is not registered with an access
 * point, so requiring one would leave the French flows untriable.
 */
export function assertSendingSupported(options: {
  docTypeId: string;
  processId: string;
  company: { country: string; accessPointProvider: AccessPointProviderId };
  isPlayground: boolean;
}): void {
  if (isSendingSupported(options)) {
    return;
  }

  throw new SendingFailure(
    "This company is not set up for French regulated document flows. Please contact support@recommand.eu.",
    400,
  );
}

/**
 * The same test as a question rather than a demand, for choosing between document type
 * and process combinations: one the company is not set up for is not a combination a
 * document can be routed over.
 */
export function isSendingSupported(options: {
  docTypeId: string;
  processId: string;
  company: { country: string; accessPointProvider: AccessPointProviderId };
  isPlayground: boolean;
}): boolean {
  const { docTypeId, processId, company, isPlayground } = options;

  const isFrenchDocType = FRANCE_DOC_TYPE_IDS.has(docTypeId);
  if (!isFranceBillingProcessId(processId) && !isFrenchDocType) {
    return true;
  }

  const isFrenchCompany = company.country.toUpperCase() === "FR";

  // A supplier established outside France invoicing a French buyer is outside the French
  // reform. Peppol France assigns that flow the non-regulated process, and only regulated
  // flows are reserved to accredited platforms, so any Peppol access point may carry it.
  // A French receiver may publish Peppol BIS 3 under the French processes alone, and
  // without this a company outside France could not reach it at all. The French formats
  // stay reserved: Peppol BIS 3 is the format every French receiver must accept.
  if (
    !isFrenchCompany &&
    processId === FRANCE_NON_REGULATED_PROCESS_ID &&
    !isFrenchDocType
  ) {
    return true;
  }

  return canUseFrenchProfiles(company, isPlayground);
}

export function availableDocumentProfiles(
  company: { country: string; accessPointProvider: AccessPointProviderId },
  isPlayground: boolean,
) {
  const allowFrench = canUseFrenchProfiles(company, isPlayground);
  return documentProfiles
    .filter((profile) => !profile.restriction || (profile.restriction === "fr-regulated" && allowFrench))
    .map((profile) => profile.id);
}

function canUseFrenchProfiles(
  company: { country: string; accessPointProvider: AccessPointProviderId },
  isPlayground: boolean,
) {
  return company.country.toUpperCase() === "FR" &&
    (isPlayground || company.accessPointProvider === FRANCE_ACCESS_POINT_PROVIDER);
}

/**
 * A French regulated document only counts as issued once it has gone through the
 * accredited platforms, so delivering one by email alone would hand the buyer a document
 * the French regime does not recognise. That covers the French formats and the regulated
 * process. The non-regulated process carries an ordinary Peppol BIS 3 document, which
 * email may deliver like any other.
 *
 * Checked on what the request names before the document is written, so this is the
 * answer rather than a field the French formats require, and again on what was chosen,
 * since a French document may select the regulated process itself.
 */
export function assertEmailOnlySupported(options: {
  docTypeId?: string;
  processId?: string;
}): void {
  const isFrenchDocType = !!options.docTypeId && FRANCE_DOC_TYPE_IDS.has(options.docTypeId);
  const isRegulatedProcess =
    !!options.processId && normalizeProcessId(options.processId) === FRANCE_REGULATED_PROCESS_ID;
  if (!isFrenchDocType && !isRegulatedProcess) {
    return;
  }

  throw new SendingFailure(
    "French regulated documents cannot be delivered by email only. Send them to a Peppol recipient.",
    400,
  );
}
