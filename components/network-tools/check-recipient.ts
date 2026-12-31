import type { VerifyDocumentSupport } from "@peppol/api/recipients/verify-document.support";
import type { VerifyRecipient } from "@peppol/api/recipients/verify";
import type { LookupFailureReason, LookupStep } from "@peppol/data/recipient-lookup";
import { rc } from "@recommand/lib/client";

const verifyClient = rc<VerifyRecipient>("peppol");
const documentSupportClient = rc<VerifyDocumentSupport>("peppol");

/** Names the team for a request from the Console session, as the public endpoints take it. */
export const TEAM_HEADER = "Recommand-Team";

/** A document type the user can check a recipient for, as Peppol registers it. */
export type DocumentTypeChoice = { docTypeId: string; processId: string };

export type { LookupStep };

/** What both lookups say about a failure, and their steps. */
type LookupFields = {
  failureReason?: LookupFailureReason;
  failureMessage?: string;
  lookupTrace?: LookupStep[];
};

/** The `POST /verify` response, as the page reads it. */
export type VerifyResponse = LookupFields & {
  success: boolean;
  isValid?: boolean;
  smpUrl?: string;
  supportedDocuments?: {
    docTypeId: string;
    name: string;
    serviceEndpoint?: string | null;
    serviceProvider?: string | null;
    technicalContact?: string | null;
    certificateExpiry?: string | null;
  }[];
  companyName?: string | null;
  countryCode?: string | null;
};

/** The `POST /verify-document-support` response, as the page reads it. */
export type DocumentSupportResponse = LookupFields & {
  success: boolean;
  isValid?: boolean;
  smpUrl?: string;
  serviceEndpoint?: string | null;
  serviceProvider?: string | null;
  technicalContact?: string | null;
  certificateExpiry?: string | null;
};

/**
 * - `receives`: registered, and for the chosen document type if there is one.
 * - `not-for-type`: registered, but not for the chosen document type.
 * - `smp-error`: the SML points to an SMP that gave no usable answer.
 * - `sml-unavailable`: the SML gave no answer, so the address may still be registered.
 * - `not-registered`: the SML has no entry for the address.
 * - `failed`: the request itself failed, so nothing is known.
 */
export type AddressStatus = "receives" | "not-for-type" | "smp-error" | "sml-unavailable" | "not-registered" | "failed";

/** The status a failed lookup stands for, from the reason it gives. */
function failedStatus(reason: LookupFailureReason | undefined): AddressStatus {
  switch (reason) {
    case "not-registered":
      return "not-registered";
    case "document-type-not-registered":
      return "not-for-type";
    case "sml-unavailable":
      return "sml-unavailable";
    case "smp-error":
      return "smp-error";
    default:
      return "failed";
  }
}

export type AddressResult = {
  address: string;
  status: AddressStatus;
  verify: VerifyResponse | null;
  documentSupport: DocumentSupportResponse | null;
};

/** Looks each address up on the team's network, as sending would. */
export async function checkAddresses(
  teamId: string,
  addresses: string[],
  documentType: DocumentTypeChoice | null,
): Promise<AddressResult[]> {
  return Promise.all(addresses.map((address) => sharedCheck(teamId, address, documentType)));
}

const checksInFlight = new Map<string, Promise<AddressResult>>();

/**
 * A check of an address, shared with the same check while it is still running, so a
 * check started twice makes one lookup. React starts effects twice in development
 * (StrictMode), and a page can ask again before the first answer arrives.
 */
function sharedCheck(teamId: string, address: string, documentType: DocumentTypeChoice | null): Promise<AddressResult> {
  const key = JSON.stringify([teamId, address, documentType?.docTypeId ?? null, documentType?.processId ?? null]);
  const running = checksInFlight.get(key);
  if (running) return running;
  const check = checkAddress(teamId, address, documentType).finally(() => checksInFlight.delete(key));
  checksInFlight.set(key, check);
  return check;
}

async function checkAddress(
  teamId: string,
  address: string,
  documentType: DocumentTypeChoice | null,
): Promise<AddressResult> {
  try {
    // The public endpoints, as an integration calls them; the session names its team in a header.
    const headers = { [TEAM_HEADER]: teamId };
    const [verify, documentSupport] = await Promise.all([
      verifyClient.verify
        .$post(
          {
            json: {
              peppolAddress: address,
              includeEndpointDetails: true,
              includeBusinessCard: true,
              includeLookupTrace: true,
            },
          },
          { headers },
        )
        .then((response) => response.json() as Promise<VerifyResponse>),
      documentType
        ? documentSupportClient["verify-document-support"]
            .$post(
              {
                json: {
                  peppolAddress: address,
                  documentType: documentType.docTypeId,
                  processId: documentType.processId,
                  includeLookupTrace: true,
                },
              },
              { headers },
            )
            .then((response) => response.json() as Promise<DocumentSupportResponse>)
        : Promise.resolve(null),
    ]);
    if (!verify.success || (documentSupport && !documentSupport.success)) {
      return { address, status: "failed", verify, documentSupport };
    }
    const status: AddressStatus = !verify.isValid
      ? failedStatus(verify.failureReason)
      : documentSupport && !documentSupport.isValid
        ? failedStatus(documentSupport.failureReason)
        : "receives";
    return { address, status, verify, documentSupport };
  } catch {
    return { address, status: "failed", verify: null, documentSupport: null };
  }
}

/** The access point a document would go to: for the chosen type, or else the first published. */
export function accessPointOf(result: AddressResult) {
  if (result.documentSupport?.isValid) {
    return {
      serviceEndpoint: result.documentSupport.serviceEndpoint ?? null,
      serviceProvider: result.documentSupport.serviceProvider ?? null,
      certificateExpiry: result.documentSupport.certificateExpiry ?? null,
    };
  }
  const published = result.verify?.supportedDocuments?.find((document) => document.serviceEndpoint);
  return {
    serviceEndpoint: published?.serviceEndpoint ?? null,
    serviceProvider: published?.serviceProvider ?? null,
    certificateExpiry: published?.certificateExpiry ?? null,
  };
}

/**
 * The steps of an address's lookup: those of `/verify`, then the document type's own
 * service metadata and certificate when one was chosen.
 */
export function lookupStepsOf(result: AddressResult): LookupStep[] {
  const verifySteps = result.verify?.lookupTrace ?? [];
  const typeSteps = result.documentSupport?.lookupTrace ?? [];
  if (typeSteps.length === 0) return verifySteps;
  const ownSteps = typeSteps.filter((step) => step.step !== "sml");
  return [...verifySteps.filter((step) => step.step === "sml" || step.step === "service-group"), ...ownSteps];
}

/** The outcome of a whole check: the best of its addresses. */
export function overallStatus(results: AddressResult[]): AddressStatus {
  const order: AddressStatus[] = ["receives", "not-for-type", "smp-error", "sml-unavailable", "not-registered", "failed"];
  return order.find((status) => results.some((result) => result.status === status)) ?? "failed";
}
