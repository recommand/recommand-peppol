import { z } from "zod";
import "zod-openapi/extend";
import { isValidTimeZone, MAX_STATS_PERIOD_DAYS } from "@peppol/data/document-stats";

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
    delivered: z.number().int().openapi({ description: "Sent documents that reached the recipient over at least one channel." }),
    failed: z.number().int().openapi({ description: "Sent documents whose every delivery failed." }),
    pending: z.number().int().openapi({ description: "Sent documents still awaiting confirmation." }),
    none: z.number().int().openapi({ description: "Sent documents without deliveries, such as filed reports." }),
  })
  .openapi({ ref: "DeliveryStatusCounts" });

const documentStatsDayResponse = z
  .object({
    date: z.string().openapi({ description: "Calendar day in the requested time zone, as YYYY-MM-DD.", examples: ["2026-10-01"] }),
    sent: z.number().int().openapi({ description: "Documents sent that day." }),
    received: z.number().int().openapi({ description: "Documents received that day." }),
    failed: z.number().int().openapi({ description: "Documents sent that day whose every delivery failed." }),
  })
  .openapi({ ref: "DocumentStatsDay" });

export const documentStatsResponse = z
  .object({
    period: periodResponse,
    previousPeriod: periodResponse.openapi({ description: "The period of equal length right before the requested one." }),
    sent: z.number().int().openapi({ description: "Documents sent in the period." }),
    received: z.number().int().openapi({ description: "Documents received in the period." }),
    previous: documentCountsResponse.openapi({ description: "The same counts for the previous period." }),
    deliveryStatus: deliveryStatusCountsResponse.openapi({ description: "Documents sent in the period, by their summarised delivery status." }),
    days: z.array(documentStatsDayResponse).openapi({ description: "One entry per calendar day of the period, also for days without documents." }),
  })
  .openapi({ ref: "DocumentStats" });

export const getOverviewHealthQuerySchema = z
  .object({
    companyId: z.union([z.string(), z.array(z.string())]).optional(),
    // The time zone that decides where today starts for the French filings.
    timeZone: z
      .string()
      .default("UTC")
      .refine(isValidTimeZone, { message: "Unknown time zone" }),
  })
  .transform((query) => ({
    companyIds:
      query.companyId === undefined
        ? undefined
        : Array.isArray(query.companyId)
          ? query.companyId
          : [query.companyId],
    timeZone: query.timeZone,
  }));

const peppolNetworkHealthResponse = z
  .object({
    deliveries: z.number().int().openapi({ description: "Peppol deliveries of the documents sent in the last 24 hours." }),
    delivered: z.number().int(),
    pending: z.number().int(),
    failed: z.number().int(),
    transportFailures: z.number().int().openapi({
      description: "Failed deliveries whose receiving access point could not be reached.",
    }),
  })
  .openapi({ ref: "PeppolNetworkHealth" });

const frenchReportingHealthResponse = z
  .object({
    declarants: z.number().int().openapi({ description: "Companies registered as declarants for French e-reporting." }),
    today: z
      .object({
        total: z.number().int(),
        filed: z.number().int().openapi({ description: "Filed with the tax administration." }),
        pending: z.number().int().openapi({ description: "Accepted and waiting to be filed." }),
        rejected: z.number().int(),
      })
      .openapi({ ref: "FrenchReportingFilingCounts", description: "Reports filed today, in the requested time zone." }),
  })
  .openapi({ ref: "FrenchReportingHealth" });

export const integrationHealthResponse = z
  .object({
    peppol: peppolNetworkHealthResponse,
    frenchReporting: frenchReportingHealthResponse,
  })
  .openapi({ ref: "IntegrationHealth" });

export const overviewOnboardingResponse = z
  .object({
    hasSentDocument: z.boolean().openapi({ description: "Whether the team sent at least one document." }),
    playgroundTeamId: z
      .string()
      .nullable()
      .openapi({ description: "A playground team of the user to try sending in, or null when the user has none." }),
    hasSentPlaygroundDocument: z
      .boolean()
      .openapi({ description: "Whether the user sent a document from one of their playground teams." }),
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
              startedAt: z.string().openapi({ description: "When the session started, as an ISO 8601 timestamp." }),
            })
            .nullable()
            .openapi({ ref: "OnboardingCompanyVerification", description: "The company's current verification session, or null when none was started." }),
        })
        .openapi({ ref: "OnboardingCompany" })
    ),
  })
  .openapi({ ref: "OverviewOnboarding" });
