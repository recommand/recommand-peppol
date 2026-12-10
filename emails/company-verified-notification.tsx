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
import type { PeppolUse } from "@peppol/utils/playground";

interface CompanyVerifiedNotificationProps {
  companyName: string;
  /** What the company can do now; without it the email only says it was verified. */
  peppolUse?: PeppolUse;
  t?: TranslationFunction;
}

export const CompanyVerifiedNotification = ({
  companyName = "Acme Corp",
  peppolUse,
  t = fallbackT,
}: CompanyVerifiedNotificationProps) => (
  <EmailLayout
    preview={t`${companyName} has been verified on the Peppol network`}
    reason={t`You receive this email because you are a member or the support contact of the team that owns ${companyName}.`}
    t={t}
  >
    <EmailStatus tone="signal">{t`Verified`}</EmailStatus>
    <EmailHeading>
      {peppolUse === "sendAndReceive" ? t`${companyName} is live on Peppol` : t`${companyName} is verified`}
    </EmailHeading>
    <EmailText>
      {peppolUse === "sendAndReceive"
        ? t`Great news! ${companyName} has been verified and is now active on the Peppol network. It can now send and receive electronic documents through Peppol.`
        : peppolUse === "sendOnly"
          ? t`Great news! ${companyName} has been verified. It can now send electronic documents through Peppol. It is not registered to receive documents.`
          : peppolUse === "playground"
            ? t`${companyName} has been verified. It belongs to a playground team, so its documents stay in the playground and are not exchanged on the Peppol network.`
            : t`${companyName} has been verified.`}
    </EmailText>
    <EmailDetails
      items={[
        { label: t`Company`, value: companyName },
        ...(peppolUse === "sendAndReceive" ? [{ label: t`Status`, value: t`Active on Peppol`, strong: true }] : []),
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
  peppolUse: "sendAndReceive",
} as CompanyVerifiedNotificationProps;

export default CompanyVerifiedNotification;

export const subject = (props: {
  companyName: string;
  t?: TranslationFunction;
}) => {
  const t = props.t ?? fallbackT;
  return t`${props.companyName} has been verified on the Peppol network`;
};
