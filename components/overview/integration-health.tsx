import { Skeleton } from "@core/components/ui/skeleton";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import type { IntegrationHealth as IntegrationHealthData, WebhookHealth } from "@peppol/components/overview/use-overview-health";
import type { ComponentProps } from "react";

type Row = {
  name: string;
  detail: string;
  pixel: Pick<ComponentProps<typeof StatusPixel>, "shape" | "tone">;
};

/**
 * How the parts of the integration are doing: the webhooks, the Peppol
 * deliveries of the last 24 hours and today's French filings. The API's own
 * traffic is not measured per team yet, so its row says so.
 */
export function IntegrationHealth({
  webhooks,
  health,
  isLoading,
}: {
  webhooks: WebhookHealth | null;
  health: IntegrationHealthData | null;
  isLoading: boolean;
}) {
  const { t, language } = useTranslation();
  const number = (value: number) => formatNumber(value, language);
  const unknown: Row["pixel"] = { shape: "unknown" };

  const rows: Row[] = [
    {
      name: t`API`,
      detail: t`Not measured yet`,
      pixel: unknown,
    },
    !webhooks
      ? { name: t`Webhooks`, detail: t`Unavailable`, pixel: unknown }
      : webhooks.webhooks === 0
        ? { name: t`Webhooks`, detail: t`None set up`, pixel: { shape: "outline" } }
        : webhooks.failing.length > 0
          ? {
              name: t`Webhooks`,
              detail: t`${number(webhooks.failing.length)} of ${number(webhooks.webhooks)} endpoints failing`,
              pixel: { shape: "filled", tone: "attention" },
            }
          : {
              name: t`Webhooks`,
              detail:
                webhooks.webhooks === 1 ? t`1 endpoint, delivering` : t`${number(webhooks.webhooks)} endpoints, all delivering`,
              pixel: { shape: "filled", tone: "normal" },
            },
    !health
      ? { name: t`Peppol network`, detail: t`Unavailable`, pixel: unknown }
      : health.peppol.deliveries === 0
        ? { name: t`Peppol network`, detail: t`No sends in the last 24 h`, pixel: { shape: "outline" } }
        : {
            name: t`Peppol network`,
            detail:
              health.peppol.failed === 0
                ? t`${number(health.peppol.deliveries)} sends in 24 h · no errors`
                : t`${number(health.peppol.deliveries)} sends in 24 h · ${number(health.peppol.failed)} failed`,
            pixel:
              health.peppol.transportFailures > 0 || health.peppol.failed > 0
                ? { shape: "filled", tone: "attention" }
                : { shape: "filled", tone: "normal" },
          },
    !health
      ? { name: t`French reporting`, detail: t`Unavailable`, pixel: unknown }
      : health.frenchReporting.declarants === 0 && health.frenchReporting.today.total === 0
        ? { name: t`French reporting`, detail: t`Not set up`, pixel: { shape: "outline" } }
        : health.frenchReporting.today.total === 0
          ? { name: t`French reporting`, detail: t`No filings today`, pixel: { shape: "filled", tone: "normal" } }
          : {
              name: t`French reporting`,
              detail: [
                t`${number(health.frenchReporting.today.total)} filings today`,
                health.frenchReporting.today.rejected > 0
                  ? t`${number(health.frenchReporting.today.rejected)} rejected`
                  : health.frenchReporting.today.pending > 0
                    ? t`${number(health.frenchReporting.today.pending)} waiting`
                    : t`all filed`,
              ].join(" · "),
              pixel:
                health.frenchReporting.today.rejected > 0
                  ? { shape: "filled", tone: "attention" }
                  : health.frenchReporting.today.pending > 0
                    ? { shape: "half", tone: "normal" }
                    : { shape: "filled", tone: "normal" },
            },
  ];

  return (
    <section className="flex min-w-0 flex-col rounded-lg border px-6 pt-4 pb-1">
      <div className="flex items-center justify-between gap-4 pb-3">
        <h2 className="text-base font-semibold">{t`Integration health`}</h2>
      </div>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li key={row.name} className="flex h-10 items-center gap-3 border-t">
            <StatusPixel {...row.pixel} />
            <span className="w-28 shrink-0 truncate text-sm">{row.name}</span>
            {isLoading && row.name !== t`API` ? (
              <Skeleton className="h-3 w-32" />
            ) : (
              <span className="truncate text-micro text-muted-foreground">{row.detail}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
