import { useTranslation } from "@core/hooks/use-translation";
import { WorkInProgressPage } from "@peppol/components/work-in-progress-page";

export default function Page() {
  const { t } = useTranslation();
  return (
    <WorkInProgressPage
      title={t`Network tools`}
      description={t`Look up participants on the Peppol network and check which documents they can receive.`}
    />
  );
}
