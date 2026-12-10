import { StatusPixel } from "@core/components/ui/status-pixel";
import type { Team } from "@core/data/teams";
import { useTranslation } from "@core/hooks/use-translation";
import { getPlayground } from "@peppol/lib/client/playgrounds";
import { useEffect, useState } from "react";

/**
 * Whether a team works on production or is a playground, shown under its name
 * in the team switcher. In the sidebar it is a small caps label with a status
 * pixel: filled for production, outlined for a playground. `inline` is the
 * same in running text or a table cell.
 */
export function TeamEnvironment({
  team,
  place,
}: {
  team: Team;
  place: "sidebar" | "panel" | "inline";
}) {
  const { t } = useTranslation();
  const [playground, setPlayground] = useState<boolean | null>(null);

  useEffect(() => {
    let current = true;
    getPlayground(team.id).then((result) => {
      if (current) setPlayground(result?.isPlayground ?? false);
    });
    return () => {
      current = false;
    };
  }, [team.id]);

  // Say nothing until it is known, rather than show production first.
  if (playground === null) return null;

  const label = playground ? t`Playground` : t`Production`;

  if (place === "panel") {
    return <span className="text-xs text-muted-foreground">{label}</span>;
  }

  if (place === "inline") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/80">
        <StatusPixel tone="positive" shape={playground ? "outline" : "filled"} />
        {label}
      </span>
    );
  }

  return (
    <span className="flex items-center gap-1.5 text-table-head text-sidebar-muted-foreground [text-transform:var(--table-head-transform)]">
      <StatusPixel size="xs" tone="positive" shape={playground ? "outline" : "filled"} />
      {label}
    </span>
  );
}
