import {
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailNote,
  EmailStatus,
  EmailText,
  baseUrl,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";

interface CompanyVerifiedNotificationProps {
  companyName: string;
  t?: TranslationFunction;
}

export const CompanyVerifiedNotification = ({
  companyName = "Acme Corp",
  t = fallbackT,
}: CompanyVerifiedNotificationProps) => (
  <EmailLayout
    preview={t`${companyName} has been verified on the Peppol network`}
    reason={t`You receive this email because you are a member or the support contact of the team that owns ${companyName}.`}
    t={t}
  >
    <EmailStatus tone="signal">{t`Verified`}</EmailStatus>
    <EmailHeading>{t`${companyName} is live on Peppol`}</EmailHeading>
    <EmailText>
      {t`Great news! ${companyName} has been manually verified and is now active on the Peppol network. You can now send and receive electronic documents through Peppol.`}
    </EmailText>
    <EmailDetails
      items={[
        { label: t`Company`, value: companyName },
        { label: t`Status`, value: t`Active on Peppol`, strong: true },
      ]}
    />
    <EmailAction href={`${baseUrl}/companies`}>{t`Go to your companies`}</EmailAction>
    <EmailNote>
      {t`If you have any questions, contact`}{" "}
      <EmailLink href="mailto:support@recommand.eu">support@recommand.eu</EmailLink>.
    </EmailNote>
  </EmailLayout>
);

CompanyVerifiedNotification.PreviewProps = {
  companyName: "Noordhaven Logistics NV",
} as CompanyVerifiedNotificationProps;

export default CompanyVerifiedNotification;

export const subject = (props: {
  companyName: string;
  t?: TranslationFunction;
}) => {
  const t = props.t ?? fallbackT;
  return t`${props.companyName} has been verified on the Peppol network`;
};
