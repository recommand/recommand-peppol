import { useTranslation } from "@core/hooks/use-translation";
import { WorkInProgressPage } from "@peppol/components/work-in-progress-page";

export default function Page() {
  const { t } = useTranslation();
  return (
    <WorkInProgressPage
      title={t`API activity`}
      description={t`The requests your integration made to the API, with their responses and errors.`}
    />
  );
}
