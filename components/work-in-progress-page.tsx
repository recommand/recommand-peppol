import { PageTemplate } from "@core/components/page-template";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@core/components/ui/empty";
import { useTranslation } from "@core/hooks/use-translation";
import { Construction } from "lucide-react";

/**
 * A page the navigation already links to while the view itself is still being
 * built. It names the page and says what it will show, so the link is not a
 * dead end in the meantime.
 */
export function WorkInProgressPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { t } = useTranslation();

  return (
    <PageTemplate breadcrumbs={[{ label: title }]} description={description}>
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Construction />
          </EmptyMedia>
          <EmptyTitle>{t`Work in progress`}</EmptyTitle>
          <EmptyDescription>{t`This view is not available yet. It is being built.`}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </PageTemplate>
  );
}
