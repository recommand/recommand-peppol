import {
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailNote,
  EmailStatus,
  EmailText,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";

interface NorwegianRegistrationRemovedNotificationProps {
  companyName: string;
  identifier: string;
  deletedOn: string;
  t?: TranslationFunction;
}

export const NorwegianRegistrationRemovedNotification = ({
  companyName = "Acme AS",
  identifier = "0192:123456785",
  deletedOn = "2026-10-08",
  t = fallbackT,
}: NorwegianRegistrationRemovedNotificationProps) => (
  <EmailLayout
    preview={t`${identifier} of ${companyName} can no longer receive documents over Peppol`}
    reason={t`You receive this email because you are a member or the support contact of the team that owns ${companyName}.`}
    t={t}
  >
    <EmailStatus tone="destructive">{t`Registration removed`}</EmailStatus>
    <EmailHeading>{t`${companyName} can no longer receive documents on ${identifier}`}</EmailHeading>
    <EmailText>
      {t`The organisation number ${identifier} of ${companyName} was deleted from Enhetsregisteret, the Norwegian register of legal entities, on ${deletedOn}.`}
    </EmailText>
    <EmailText>
      {t`The Peppol rules for Norway require the registration of a deleted organisation to be removed. We have removed ${identifier} from the Peppol network and from the company, so documents can no longer be delivered to it.`}
    </EmailText>
    <EmailDetails
      items={[
        { label: t`Company`, value: companyName },
        { label: t`Identifier`, value: identifier, mono: true, strong: true },
        { label: t`Deleted from Enhetsregisteret`, value: deletedOn, mono: true },
      ]}
    />
    <EmailNote>
      {t`If you think this is a mistake, contact`}{" "}
      <EmailLink href="mailto:support@recommand.eu">support@recommand.eu</EmailLink>.
    </EmailNote>
  </EmailLayout>
);

NorwegianRegistrationRemovedNotification.PreviewProps = {
  companyName: "Nordlys Handel AS",
  identifier: "0192:923609016",
  deletedOn: "2026-10-08",
} as NorwegianRegistrationRemovedNotificationProps;

export default NorwegianRegistrationRemovedNotification;

export const subject = (props: {
  companyName: string;
  t?: TranslationFunction;
}) => {
  const t = props.t ?? fallbackT;
  return t`Peppol registration removed for ${props.companyName}`;
};
