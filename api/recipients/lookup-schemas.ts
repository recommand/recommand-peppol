import { openEnum } from "@core/lib/api-docs";
import { z } from "zod";
import "zod-openapi/extend";

/** Why a recipient lookup gave `isValid: false`, shared by the verify endpoints. */
export const lookupFailureReasonResponse = z
    .enum(["not-registered", "sml-unavailable", "smp-error", "document-type-not-registered"])
    .openapi({
        ref: "LookupFailureReason",
        description:
            "Why the lookup gave `isValid: false`. `not-registered`: the SML has no entry for the address. `sml-unavailable`: the SML gave no answer, so the address may still be registered. `smp-error`: the SML points to an SMP that could not be reached or gave no usable answer. `document-type-not-registered`: the participant is not registered for the document type (and process) asked about. Absent when the lookup succeeded, or when it failed for another reason.",
    });

/** One step of a recipient lookup, returned when `includeLookupTrace` is true. */
export const lookupStepResponse = z
    .object({
        step: openEnum(z.enum(["sml", "service-group", "service-metadata", "certificate"])).openapi({
            description:
                "The step: the SML's NAPTR record for the address, the participant's service group on its SMP, its service metadata for the document types, or the receiving access point's certificate.",
        }),
        target: z.string().openapi({ description: "What the step looked up: a DNS name, an SMP URL or an endpoint URL." }),
        outcome: openEnum(z.enum(["ok", "not-found", "error"])).openapi({ description: "`ok`, `not-found` when the answer was that nothing is registered, or `error` when no usable answer came." }),
        result: z.string().openapi({ description: "A short description of what came back, such as `SMP smp.example.com` or `it answered 500`." }),
        durationMs: z.number().int().openapi({ description: "How long the step took, in milliseconds." }),
    })
    .openapi({ ref: "LookupStep" });

export const lookupFailureFields = {
    failureReason: openEnum(lookupFailureReasonResponse).optional(),
    failureMessage: z.string().optional().openapi({ description: "A sentence explaining why the lookup failed, for showing to a person. Absent when the lookup succeeded." }),
    lookupTrace: z.array(lookupStepResponse).optional().openapi({ description: "The steps of the lookup in the order they ran, when includeLookupTrace is true. Steps after a failing step did not run and are not listed." }),
};

export const includeLookupTraceField = z.boolean().optional().openapi({
    description: "If true, the response lists the steps of the lookup with their outcome and duration, in lookupTrace.",
});
