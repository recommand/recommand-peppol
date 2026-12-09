import {
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailNote,
  EmailStatus,
  EmailText,
  InfoSection,
  Text,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";

interface CompanyVerificationRejectedNotificationProps {
  companyName: string;
  reason?: string | null;
  verificationUrl?: string | null;
  t?: TranslationFunction;
}

export const CompanyVerificationRejectedNotification = ({
  companyName = "Acme Corp",
  reason,
  verificationUrl,
  t = fallbackT,
}: CompanyVerificationRejectedNotificationProps) => (
  <EmailLayout
    preview={t`${companyName} could not be verified on the Peppol network`}
    reason={t`You receive this email because you are a member or the support contact of the team that owns ${companyName}.`}
    t={t}
  >
    <EmailStatus tone="warning">{t`Verification declined`}</EmailStatus>
    <EmailHeading>{t`The verification of ${companyName} was declined`}</EmailHeading>
    <EmailText>
      {verificationUrl
        ? t`The manual verification for ${companyName} was declined. This company is not active on the Peppol network yet. You can start a new verification with the link below.`
        : t`The manual verification for ${companyName} was declined. This company is not active on the Peppol network yet. Please contact us if you believe this decision needs to be reviewed.`}
    </EmailText>
    <EmailDetails
      items={[
        { label: t`Company`, value: companyName },
        { label: t`Status`, value: t`Not active on Peppol`, strong: true },
      ]}
    />
    {reason ? (
      <InfoSection>
        <Text style={{ margin: 0, fontSize: "15px", lineHeight: "20px", whiteSpace: "pre-line" }}>
          <strong>{t`Reason`}</strong>
          <br />
          {reason}
        </Text>
      </InfoSection>
    ) : null}
    <EmailAction href={verificationUrl ?? undefined}>{t`Verify again`}</EmailAction>
    <EmailNote>
      {t`If you have any questions, contact`}{" "}
      <EmailLink href="mailto:support@recommand.eu">support@recommand.eu</EmailLink>.
    </EmailNote>
  </EmailLayout>
);

CompanyVerificationRejectedNotification.PreviewProps = {
  companyName: "Noordhaven Logistics NV",
  reason: "The uploaded identity document has expired. Please verify again with a valid document.",
  verificationUrl: "https://app.recommand.eu/company-verification/cvl_01/verify",
} as CompanyVerificationRejectedNotificationProps;

export default CompanyVerificationRejectedNotification;

export const subject = (props: {
  companyName: string;
  t?: TranslationFunction;
}) => {
  const t = props.t ?? fallbackT;
  return t`${props.companyName} verification was declined`;
};
