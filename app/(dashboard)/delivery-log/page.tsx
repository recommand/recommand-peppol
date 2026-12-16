import { useTranslation } from "@core/hooks/use-translation";
import { WorkInProgressPage } from "@peppol/components/work-in-progress-page";

export default function Page() {
  const { t } = useTranslation();
  return (
    <WorkInProgressPage
      title={t`Delivery log`}
      description={t`Every delivery attempt of your documents and of your webhooks, with its outcome.`}
    />
  );
}
