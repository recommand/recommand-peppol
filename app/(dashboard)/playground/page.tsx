import { useTranslation } from "@core/hooks/use-translation";
import { WorkInProgressPage } from "@peppol/components/work-in-progress-page";

export default function Page() {
  const { t } = useTranslation();
  return (
    <WorkInProgressPage
      title={t`Playground`}
      description={t`Try the API with test documents, without sending anything over the Peppol network.`}
    />
  );
}
