import { isSimulatedPlayground, playgroundRecipientAccepts, resolvePlaygroundAddress } from "@peppol/data/playground/recipients";
import {
  fetchBusinessCard,
  fetchServiceMetadata,
  getNaptrDomain,
  lookUpSmpUrl,
  readServiceGroup,
  serviceMetadataUrl,
  SmpLookupError,
  type ServiceMetadataResult,
} from "@peppol/data/recipient";
import { getTeamExtension } from "@peppol/data/teams";
import { getDocumentTypeName } from "@peppol/utils/document-type-lookup";

export type RecipientLookupOptions = {
  includeBusinessCard?: boolean;
  includeEndpointDetails?: boolean;
  includeLookupTrace?: boolean;
  peppolAddress: string;
};

/**
 * Why a lookup gave `isValid: false`:
 * - `not-registered`: the SML answered that it has no entry for the address.
 * - `sml-unavailable`: the SML gave no answer, so the address may still be registered.
 * - `smp-error`: the SML points to an SMP that could not be reached or gave no usable answer.
 * - `document-type-not-registered`: the participant is not registered for the document type asked about.
 */
export type LookupFailureReason = "not-registered" | "sml-unavailable" | "smp-error" | "document-type-not-registered";

export type LookupStepName = "sml" | "service-group" | "service-metadata" | "certificate";

/** One step of a lookup: what was asked, of whom, what came back and how long it took. */
export type LookupStep = {
  step: LookupStepName;
  target: string;
  outcome: "ok" | "not-found" | "error";
  result: string;
  durationMs: number;
};

type Outcome = Pick<LookupStep, "outcome" | "result">;

/** Records the steps of one lookup, in the order they ran. */
class LookupTrace {
  readonly steps: LookupStep[] = [];

  /** Run a step and record its outcome; a step that throws is recorded as an error and the error is thrown on. */
  async run<T>(step: LookupStepName, target: string, run: () => Promise<T>, describe: (value: T) => Outcome): Promise<T> {
    const startedAt = performance.now();
    try {
      const value = await run();
      this.add(step, target, startedAt, describe(value));
      return value;
    } catch (error) {
      this.add(step, target, startedAt, { outcome: "error", result: failureText(error) });
      throw error;
    }
  }

  add(step: LookupStepName, target: string, startedAt: number, outcome: Outcome) {
    this.steps.push({ step, target, ...outcome, durationMs: Math.round(performance.now() - startedAt) });
  }
}

/** What a failed step says about itself: the SMP's reason, never internal detail. */
function failureText(error: unknown): string {
  if (error instanceof SmpLookupError) return error.reason;
  return "the lookup failed";
}

function failure(reason: LookupFailureReason, message: string, trace: LookupTrace, includeLookupTrace?: boolean) {
  return {
    isValid: false,
    failureReason: reason,
    failureMessage: message,
    ...(includeLookupTrace ? { lookupTrace: trace.steps } : {}),
  };
}

const smlFailureMessage = {
  absent: "The SML has no entry for this address, so it is not registered on the Peppol network.",
  unknown: "The SML gave no answer about this address. It may still be registered: try again later.",
} as const;

/** The SML step: where the SML points the address. */
async function lookUpInSml(trace: LookupTrace, peppolAddress: string, useTestNetwork: boolean) {
  return trace.run(
    "sml",
    getNaptrDomain({ recipientAddress: peppolAddress, useTestNetwork }),
    () => lookUpSmpUrl({ recipientAddress: peppolAddress, useTestNetwork }),
    (lookup): Outcome =>
      lookup.status === "found"
        ? { outcome: "ok", result: `SMP ${new URL(lookup.smpUrl).host}` }
        : lookup.status === "absent"
          ? { outcome: "not-found", result: "no NAPTR record" }
          : { outcome: "error", result: "no answer from DNS" },
  );
}

/** The certificate step: whether the receiving access point's certificate is still valid. */
function checkCertificate(trace: LookupTrace, details: ServiceMetadataResult) {
  if (!details.certificateExpiry) return;
  const startedAt = performance.now();
  const expiry = details.certificateExpiry;
  const valid = new Date(expiry).getTime() > Date.now();
  trace.add("certificate", details.serviceEndpoint ?? "", startedAt, {
    outcome: valid ? "ok" : "error",
    result: `${valid ? "valid until" : "expired on"} ${expiry.slice(0, 10)}`,
  });
}

/**
 * What the participant behind a Peppol address is registered to receive, as a
 * team sees it: answered from the same place a send of the team would be routed
 * from. A lookup that fails, including for an address that isn't registered at
 * all, gives `isValid: false` with the reason.
 */
export const lookUpRecipient = async (
  teamId: string,
  { includeBusinessCard, includeEndpointDetails, includeLookupTrace, peppolAddress }: RecipientLookupOptions
): Promise<{ isValid: boolean; [field: string]: unknown }> => {
  const trace = new LookupTrace();
  try {
    const teamExtension = await getTeamExtension(teamId);
    const useTestNetwork = teamExtension?.useTestNetwork ?? false;

    if (teamExtension && isSimulatedPlayground(teamExtension)) {
      const playgroundAddress = await resolvePlaygroundAddress({ playgroundTeamId: teamId, recipientAddress: peppolAddress });
      if (playgroundAddress?.kind === "unknown") {
        return { isValid: false, failureReason: "not-registered", failureMessage: "No company in this playground has this address." };
      }

      if (playgroundAddress?.kind === "company") {
        const playgroundRecipient = playgroundAddress.recipient;
        const docTypeIds = [...new Set(playgroundRecipient.registrations.map((registration) => registration.docTypeId))];

        return {
          isValid: true,
          supportedDocuments: docTypeIds.map((docTypeId) => ({ docTypeId, name: getDocumentTypeName(docTypeId) })),
          ...(includeBusinessCard
            ? {
                companyName: playgroundRecipient.company.name,
                countryCode: playgroundRecipient.company.country,
              }
            : {}),
        };
      }
    }

    const sml = await lookUpInSml(trace, peppolAddress, useTestNetwork);
    if (sml.status !== "found") {
      return failure(sml.status === "absent" ? "not-registered" : "sml-unavailable", smlFailureMessage[sml.status], trace, includeLookupTrace);
    }
    const smpUrl = sml.smpUrl;

    let data: Awaited<ReturnType<typeof readServiceGroup>>;
    try {
      data = await trace.run("service-group", smpUrl, () => readServiceGroup(smpUrl), (group) => ({
        outcome: "ok",
        result: `${group.supportedDocuments.length} document ${group.supportedDocuments.length === 1 ? "type" : "types"}`,
      }));
    } catch (error) {
      return failure("smp-error", error instanceof SmpLookupError ? error.message : "The SMP could not be read.", trace, includeLookupTrace);
    }

    let supportedDocuments: Record<string, unknown>[] = data.supportedDocuments;
    if (includeEndpointDetails) {
      const startedAt = performance.now();
      let failed = 0;
      supportedDocuments = await Promise.all(
        data.supportedDocuments.map(async (doc) => {
          const ref = data.serviceMetadataReferences.find(
            (r) => r.includes(encodeURIComponent(doc.docTypeId)) || r.includes(doc.docTypeId)
          );
          if (!ref) {
            return doc;
          }

          // Endpoint details are extra: an SMP that does not give them leaves the document listed without.
          const details = await fetchServiceMetadata(ref).catch(() => {
            failed += 1;
            return null;
          });

          return { ...doc, ...details };
        })
      );
      if (data.supportedDocuments.length > 0) {
        const total = data.supportedDocuments.length;
        trace.add("service-metadata", smpUrl, startedAt, {
          outcome: failed === 0 ? "ok" : "error",
          result: failed === 0 ? `${total} read` : `${failed} of ${total} could not be read`,
        });
      }
      const withCertificate = supportedDocuments.find((doc) => typeof doc.certificateExpiry === "string") as ServiceMetadataResult | undefined;
      if (withCertificate) checkCertificate(trace, withCertificate);
    }

    const businessCard = includeBusinessCard
      ? await fetchBusinessCard({ participantId: peppolAddress, smpUrl }).catch(() => null)
      : null;

    return {
      isValid: true,
      serviceMetadataReferences: data.serviceMetadataReferences,
      smpHostnames: data.smpHostnames,
      smpUrl,
      supportedDocuments,
      ...businessCard,
      ...(includeLookupTrace ? { lookupTrace: trace.steps } : {}),
    };
  } catch {
    // Not one of the known reasons, so none is given.
    return { isValid: false, failureMessage: "The lookup failed. Try again later.", ...(includeLookupTrace ? { lookupTrace: trace.steps } : {}) };
  }
};

export type DocumentSupportLookupOptions = {
  includeLookupTrace?: boolean;
  peppolAddress: string;
  /** The registrations that would do, in order of preference. Without a process, any process published will do. */
  registrations: { docTypeId: string; processId?: string }[];
};

/**
 * Whether the participant behind a Peppol address has one of the given registrations, as
 * a team sees it, and the endpoint a document would be delivered to for the first it has.
 * A lookup that fails gives `isValid: false` with the reason.
 */
export const lookUpDocumentSupport = async (
  teamId: string,
  { includeLookupTrace, peppolAddress, registrations }: DocumentSupportLookupOptions
): Promise<{ isValid: boolean; [field: string]: unknown }> => {
  const trace = new LookupTrace();
  try {
    const teamExtension = await getTeamExtension(teamId);
    const useTestNetwork = teamExtension?.useTestNetwork ?? false;

    // Answered from the same place a send would be routed from.
    if (teamExtension && isSimulatedPlayground(teamExtension)) {
      const playgroundAddress = await resolvePlaygroundAddress({ recipientAddress: peppolAddress, playgroundTeamId: teamId });
      if (playgroundAddress?.kind === "unknown") {
        return { isValid: false, failureReason: "not-registered", failureMessage: "No company in this playground has this address." };
      }
      if (playgroundAddress?.kind === "company") {
        const accepts = registrations.some(({ docTypeId, processId }) => playgroundRecipientAccepts(playgroundAddress.recipient, docTypeId, processId));
        return accepts
          ? { isValid: true }
          : { isValid: false, failureReason: "document-type-not-registered", failureMessage: "The company is not registered for this document type." };
      }
    }

    const sml = await lookUpInSml(trace, peppolAddress, useTestNetwork);
    if (sml.status !== "found") {
      return failure(sml.status === "absent" ? "not-registered" : "sml-unavailable", smlFailureMessage[sml.status], trace, includeLookupTrace);
    }

    let smpError: unknown = null;
    for (const { docTypeId, processId } of registrations) {
      const url = serviceMetadataUrl(sml.smpUrl, docTypeId);
      let endpointDetails: ServiceMetadataResult | null;
      try {
        endpointDetails = await trace.run("service-metadata", url, () => fetchServiceMetadata(url, { processId }), (details): Outcome =>
          details ? { outcome: "ok", result: getDocumentTypeName(docTypeId) } : { outcome: "not-found", result: "not registered" },
        );
      } catch (error) {
        smpError ??= error;
        continue;
      }
      if (!endpointDetails) continue;
      checkCertificate(trace, endpointDetails);

      return {
        isValid: true,
        smpUrl: url,
        ...endpointDetails,
        ...(includeLookupTrace ? { lookupTrace: trace.steps } : {}),
      };
    }

    // A registration the SMP gave no answer about may still exist, whatever it said about the others.
    if (smpError) {
      return failure("smp-error", smpError instanceof SmpLookupError ? smpError.message : "The SMP could not be read.", trace, includeLookupTrace);
    }
    return failure(
      "document-type-not-registered",
      registrations.some(({ processId }) => processId)
        ? "The participant is not registered for this document type under this process."
        : "The participant is not registered for this document type.",
      trace,
      includeLookupTrace,
    );
  } catch {
    // Not one of the known reasons, so none is given.
    return { isValid: false, failureMessage: "The lookup failed. Try again later.", ...(includeLookupTrace ? { lookupTrace: trace.steps } : {}) };
  }
};
