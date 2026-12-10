import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { SampleDataBadge } from "@peppol/components/overview/sample-data";

/**
 * PLACEHOLDER: the whole card shows sample values. The API does not provide
 * any of them yet:
 *
 * - API: calls per hour and p95 latency need request logging per team;
 * - Webhooks: how many endpoints fail needs a summary of the rule actions'
 *   deliveries;
 * - Peppol network: whether the network is reachable needs a health check of
 *   the access point and the SMP;
 * - French reporting: the filings of the day and whether they are on time
 *   need the reporting deadlines.
 */
export function IntegrationHealth() {
  const { t } = useTranslation();
  const rows = [
    { name: t`API`, detail: t`312 calls/h · p95 180 ms`, tone: "normal" as const },
    { name: t`Webhooks`, detail: t`1 of 3 endpoints failing`, tone: "attention" as const },
    { name: t`Peppol network`, detail: t`Reachable · 0 errors`, tone: "normal" as const },
    { name: t`French reporting`, detail: t`2 filings today · on time`, tone: "normal" as const },
  ];

  return (
    <section className="flex min-w-0 flex-col rounded-lg border px-6 pt-4 pb-1">
      <div className="flex items-center justify-between gap-4 pb-3">
        <h2 className="text-base font-semibold">{t`Integration health`}</h2>
        <SampleDataBadge />
      </div>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li key={row.name} className="flex h-10 items-center gap-3 border-t">
            <StatusPixel tone={row.tone} />
            <span className="w-28 shrink-0 truncate text-sm">{row.name}</span>
            <span className="truncate text-micro text-muted-foreground">{row.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
