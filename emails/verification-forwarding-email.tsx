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

interface VerificationForwardingEmailProps {
  companyName: string;
  verificationLink: string;
  requesterName: string;
  requesterEmail: string;
  t?: TranslationFunction;
}

export const VerificationForwardingEmail = ({
  companyName = "Acme Corp",
  verificationLink = "https://example.com/company-verification/cvl_01/verify",
  requesterName = "A colleague",
  requesterEmail = "colleague@example.com",
  t = fallbackT,
}: VerificationForwardingEmailProps) => (
  <EmailLayout
    preview={t`Action required: Verify ${companyName} on the Peppol network`}
    reason={t`You receive this email because ${requesterName} (${requesterEmail}) asked you to verify ${companyName}. They receive a copy.`}
    t={t}
  >
    <EmailStatus tone="outline">{t`Verification request`}</EmailStatus>
    <EmailHeading>{t`Verify ${companyName} on the Peppol network`}</EmailHeading>
    <EmailText>
      {t`${requesterName} (${requesterEmail}) has asked you to complete the identity verification for ${companyName} on the Peppol network.`}
    </EmailText>
    <EmailText>
      {t`As an authorised representative of this company, you need to verify your identity to activate ${companyName} for electronic document exchange through Peppol.`}
    </EmailText>
    <EmailDetails
      items={[
        { label: t`Company`, value: companyName },
        { label: t`Requested by`, value: `${requesterName} (${requesterEmail})` },
      ]}
    />
    <EmailAction href={verificationLink}>{t`Complete verification`}</EmailAction>
    <EmailNote>
      {t`You will need to provide proof of identity during this process.`}{" "}
      {t`If you did not expect this request or have questions, contact`}{" "}
      <EmailLink href="mailto:support@recommand.eu">support@recommand.eu</EmailLink>.
    </EmailNote>
    <EmailNote>
      {t`If the button does not work, copy this link:`}{" "}
      <EmailLink href={verificationLink}>{verificationLink}</EmailLink>
    </EmailNote>
  </EmailLayout>
);

VerificationForwardingEmail.PreviewProps = {
  companyName: "Noordhaven Logistics NV",
  verificationLink: `${baseUrl}/company-verification/cvl_01/verify`,
  requesterName: "Els Peeters",
  requesterEmail: "els@noordhaven.eu",
} as VerificationForwardingEmailProps;

export default VerificationForwardingEmail;

export const subject = (props: {
  companyName: string;
  t?: TranslationFunction;
}) => {
  const t = props.t ?? fallbackT;
  return t`Action required: Verify ${props.companyName} on the Peppol network`;
};
