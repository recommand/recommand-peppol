import { PageTemplate } from "@core/components/page-template";
import { WorkInProgress } from "@core/components/work-in-progress";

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
  return (
    <PageTemplate breadcrumbs={[{ label: title }]} description={description}>
      <WorkInProgress />
    </PageTemplate>
  );
}
