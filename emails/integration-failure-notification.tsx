import {
  baseUrl,
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailStatus,
  EmailText,
  InfoSection,
  Text,
  colors,
} from "@core/emails/components/shared";
import { getIntegrationEventDescription } from "@peppol/utils/integrations";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";

interface FailedTask {
  task: string;
  message: string;
  context?: string;
}

interface IntegrationFailureNotificationProps {
  integrationName: string;
  companyName: string;
  event: string;
  failedTasks: FailedTask[];
  /** The company's integrations in the app. */
  integrationUrl?: string;
  t?: TranslationFunction;
}

export const IntegrationFailureNotification = ({
  integrationName,
  companyName,
  event,
  failedTasks,
  integrationUrl,
  t = fallbackT,
}: IntegrationFailureNotificationProps) => {
  const eventDescription = getIntegrationEventDescription(event);
  // Event titles are declared in English and doubles as their translation key.
  const eventName = eventDescription?.title ? t(eventDescription.title) : event;

  return (
    <EmailLayout
      preview={t`Integration ${integrationName} failed for ${companyName}`}
      reason={t`You receive this email because you are a member or the support contact of the team that owns ${companyName}.`}
      t={t}
    >
      <EmailStatus tone="warning">{t`Action needed`}</EmailStatus>
      <EmailHeading>{t`Integration ${integrationName} failed`}</EmailHeading>
      <EmailText>
        {t`The integration ${integrationName} for company ${companyName} failed during ${eventName}. Please review the integration configuration and ensure all required settings are correct.`}
      </EmailText>
      <EmailDetails
        items={[
          { label: t`Company`, value: companyName },
          { label: t`Event`, value: event, mono: true },
          { label: t`Failed tasks`, value: String(failedTasks.length), strong: true },
        ]}
      />
      {failedTasks.length > 0 && (
        <InfoSection>
          {failedTasks.map((failedTask, index) => (
            <Text key={index} style={{ margin: index === 0 ? "0" : "12px 0 0", fontSize: "15px", lineHeight: "20px" }}>
              <strong>{failedTask.task}</strong>
              <br />
              {failedTask.message}
              {failedTask.context ? (
                <>
                  <br />
                  <span style={{ color: colors.muted, fontSize: "13px" }}>{failedTask.context}</span>
                </>
              ) : null}
            </Text>
          ))}
        </InfoSection>
      )}
      <EmailAction href={integrationUrl}>{t`Open integration`}</EmailAction>
    </EmailLayout>
  );
};

IntegrationFailureNotification.PreviewProps = {
  integrationName: "Exact Online",
  companyName: "Noordhaven Logistics",
  event: "document.received",
  integrationUrl: `${baseUrl}/companies/c_123?tab=integrations`,
  failedTasks: [
    {
      task: "Process document",
      message: "Failed to process document: Invalid format",
      context: "Document ID: DOC-123",
    },
  ],
} as IntegrationFailureNotificationProps;

export default IntegrationFailureNotification;
