import { z } from "zod";
import "zod-openapi/extend";
import { isValidTimeZone, MAX_STATS_PERIOD_DAYS } from "@peppol/data/document-stats";
import { DOCUMENT_COUNT_CAP } from "@peppol/data/transmitted-documents";
import { webhookHealthResponse } from "@core/api/rules/get-webhook-health";
import { verificationRequirementsSchema } from "@peppol/api/companies/verification/shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PERIOD_DAYS = 30;

export const getOverviewStatsQuerySchema = z
  .object({
    companyId: z.union([z.string(), z.array(z.string())]).optional(),
    // Start of the period, inclusive. Defaults to 30 days before `to`.
    from: z.coerce.date().optional(),
    // End of the period, exclusive. Defaults to now.
    to: z.coerce.date().optional(),
    // The time zone the per-day counts are split in, so that a day matches the
    // viewer's calendar.
    timeZone: z
      .string()
      .default("UTC")
      .refine(isValidTimeZone, { message: "Unknown time zone" }),
  })
  .transform((query, ctx) => {
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
    if (from.getTime() >= to.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["from"], message: "from must be before to" });
      return z.NEVER;
    }
    if (to.getTime() - from.getTime() > MAX_STATS_PERIOD_DAYS * DAY_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["from"],
        message: `The period can be at most ${MAX_STATS_PERIOD_DAYS} days`,
      });
      return z.NEVER;
    }
    const companyIds =
      query.companyId === undefined
        ? undefined
        : Array.isArray(query.companyId)
          ? query.companyId
          : [query.companyId];
    return { companyIds, from, to, timeZone: query.timeZone };
  });

const periodResponse = z
  .object({
    from: z.string().datetime().openapi({ description: "Start of the period, inclusive." }),
    to: z.string().datetime().openapi({ description: "End of the period, exclusive." }),
  })
  .openapi({ ref: "StatsPeriod" });

const documentCountsResponse = z
  .object({
    sent: z.number().int().openapi({ description: "Documents sent." }),
    received: z.number().int().openapi({ description: "Documents received." }),
  })
  .openapi({ ref: "DocumentCounts" });

const deliveryStatusCountsResponse = z
  .object({
    delivered: z.number().int().openapi({ description: "Sent documents that reached the recipient over at least one channel, none of whose deliveries failed." }),
    failed: z.number().int().openapi({ description: "Sent documents with at least one failed delivery, also when another channel reached the recipient." }),
    pending: z.number().int().openapi({ description: "Sent documents still awaiting confirmation." }),
    none: z.number().int().openapi({ description: "Sent documents without deliveries, such as filed reports." }),
  })
  .openapi({ ref: "DeliveryStatusCounts" });

const documentStatsDayResponse = z
  .object({
    date: z.string().date().openapi({ description: "Calendar day in the requested time zone.", examples: ["2026-10-01"] }),
    sent: z.number().int().openapi({ description: "Documents sent that day." }),
    received: z.number().int().openapi({ description: "Documents received that day." }),
    failed: z.number().int().openapi({ description: "Documents sent that day with at least one failed delivery." }),
  })
  .openapi({ ref: "DocumentStatsDay" });

export const documentStatsResponse = z
  .object({
    period: periodResponse,
    previousPeriod: periodResponse.openapi({ description: "The period of equal length right before the requested one." }),
    sent: z.number().int().openapi({ description: "Documents sent in the period." }),
    received: z.number().int().openapi({ description: "Documents received in the period." }),
    previous: documentCountsResponse.openapi({ description: "The same counts for the previous period." }),
    deliveryStatus: deliveryStatusCountsResponse.openapi({ description: "Documents sent in the period, by delivery status: failed when any delivery failed, else delivered when one arrived, else pending." }),
    days: z.array(documentStatsDayResponse).openapi({ description: "One entry per calendar day of the period, also for days without documents." }),
  })
  .openapi({ ref: "DocumentStats" });

export const overviewOnboardingResponse = z
  .object({
    team: z
      .object({
        isPlayground: z.boolean(),
        useTestNetwork: z.boolean(),
        verificationRequirements: verificationRequirementsSchema,
      })
      .openapi({ ref: "OverviewTeam", description: "The team's settings that decide what its overview asks for." }),
    apiKeys: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "How many unexpired API keys the caller holds in the team, or null when it may not read them." }),
    webhookHealth: webhookHealthResponse
      .nullable()
      .openapi({ description: "Whether the team's webhooks reach their endpoints, or null when the caller may not read its rules." }),
    hasDocument: z.boolean().openapi({ description: "Whether the team sent or received at least one document." }),
    playgroundTeamId: z
      .string()
      .nullable()
      .openapi({
        description:
          "A playground team of the signed-in user to try sending in, or null when the user has none or the request is not made by a signed-in user.",
      }),
    hasSentPlaygroundDocument: z
      .boolean()
      .openapi({
        description:
          "Whether the signed-in user sent a document from one of their playground teams. Always false when the request is not made by a signed-in user.",
      }),
    companies: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          country: z.string().openapi({ description: "The company's country, as an ISO 3166-1 alpha-2 code." }),
          enterpriseNumber: z.string().nullable(),
          vatNumber: z.string().nullable(),
          isVerified: z.boolean(),
          verification: z
            .object({
              status: z.enum(["opened", "idVerificationRequested", "inReview", "verified", "rejected", "error"]),
              startedAt: z.string().datetime().openapi({ description: "When the session started." }),
            })
            .nullable()
            .openapi({ ref: "OnboardingCompanyVerification", description: "The company's current verification session, or null when none was started." }),
        })
        .openapi({ ref: "OnboardingCompany" })
    ),
  })
  .openapi({ ref: "OverviewOnboarding" });

export const getOverviewAttentionQuerySchema = z.object({
  companyId: z.union([z.string(), z.array(z.string())]).optional(),
});

const attentionSampleResponse = z
  .object({
    total: z.number().int().openapi({ description: `How many documents match, up to ${DOCUMENT_COUNT_CAP}.` }),
    isTotalCapped: z.boolean().openapi({ description: `Whether more than ${DOCUMENT_COUNT_CAP} documents match, so that total is a lower bound.` }),
    first: z
      .array(
        z
          .object({
            number: z.string().nullable(),
            counterparty: z.string().nullable().openapi({ description: "The other party's name, else its address." }),
          })
          .openapi({ ref: "OverviewAttentionDocument" })
      )
      .openapi({ description: "The newest few, for a line of context." }),
  })
  .openapi({ ref: "OverviewAttentionSample" });

export const overviewAttentionResponse = z
  .object({
    failed: attentionSampleResponse.openapi({ description: "Documents sent in the window with at least one failed delivery." }),
    unknownOutcome: attentionSampleResponse.openapi({
      description: "Documents sent in the window that are still awaiting confirmation after the time a delivery usually takes.",
    }),
  })
  .openapi({ ref: "OverviewAttention" });
