import {
  baseUrl,
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailStatus,
  EmailText,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";
import { attachmentNote } from "@peppol/lib/email-attachment-note";

export interface DocumentOutgoingNotificationProps {
  companyName: string;
  recipientName: string;
  documentType: string;
  documentNumber?: string;
  amount?: string;
  amountDue?: string;
  currency?: string;
  documentUrl?: string;
  /** The recipient's Peppol address, such as 0208:0123456789. */
  recipientAddress?: string | null;
  /** The names of the files attached to the email. */
  attachmentNames?: string[];
  /** The name of the document's own XML among `attachmentNames`. */
  documentXmlName?: string;
  /**
   * Why the email is sent: the company's notification settings (the default)
   * or one of the team's rules. The footer names the cause and links to where
   * it is changed.
   */
  cause?: "companySettings" | "rule";
  /** Where the company's notification settings are changed. */
  notificationSettingsUrl?: string;
  /** Where the team's rules are changed. */
  rulesUrl?: string;
  /**
   * How the document left the platform. Reports are filed with a tax
   * administration instead of being transmitted over the Peppol network.
   */
  channel?: "peppol" | "reporting";
  t?: TranslationFunction;
}

export const DocumentOutgoingNotification = ({
  companyName,
  recipientName,
  documentType,
  documentNumber,
  amount,
  amountDue,
  currency,
  documentUrl,
  recipientAddress,
  attachmentNames,
  documentXmlName,
  cause = "companySettings",
  notificationSettingsUrl,
  rulesUrl,
  channel = "peppol",
  t = fallbackT,
}: DocumentOutgoingNotificationProps) => {
  const isReport = channel === "reporting";
  // documentType arrives as its English label, which is also its translation
  // key. It is never lower-cased mid-sentence: German capitalises every noun.
  const typeLabel = t(documentType);

  return (
    <EmailLayout
      preview={
        isReport
          ? t`${typeLabel} filed with ${recipientName}`
          : t`${typeLabel} sent to ${recipientName}`
      }
      reason={
        cause === "rule" ? (
          <>
            {t`You receive this email because a rule in your team sends sent documents for ${companyName} to this address.`}{" "}
            {rulesUrl ? <EmailLink href={rulesUrl}>{t`Change this in the team's rules.`}</EmailLink> : null}
          </>
        ) : (
          <>
            {t`You receive this email because notifications for sent documents are on for ${companyName}.`}{" "}
            {notificationSettingsUrl ? (
              <EmailLink href={notificationSettingsUrl}>{t`Change this in the company's notification settings.`}</EmailLink>
            ) : null}
          </>
        )
      }
      t={t}
    >
      <EmailStatus tone="signal">{isReport ? t`Filed` : t`Delivered`}</EmailStatus>
      <EmailHeading>
        {isReport ? t`${typeLabel} filed with ${recipientName}` : t`${typeLabel} sent to ${recipientName}`}
      </EmailHeading>
      <EmailText>
        {isReport
          ? t`Your company ${companyName} filed this report with the ${recipientName}. It has been accepted for processing by our approved reporting partner; the reported data is included with this email for your records.`
          : t`Your company ${companyName} sent this document via the Peppol network. It has been delivered to the recipient; the document and its attachments are included with this email for your records.`}
      </EmailText>
      <EmailDetails
        items={[
          { label: t`To`, value: recipientName },
          { label: isReport ? t`Reference` : t`Document number`, value: documentNumber, mono: true },
          { label: t`Recipient`, value: recipientAddress, mono: true },
          amount && currency ? { label: t`Amount`, value: `${amount} ${currency}`, strong: true } : null,
          amountDue && currency ? { label: t`Amount due`, value: `${amountDue} ${currency}` } : null,
        ]}
      />
      <EmailAction href={documentUrl} note={attachmentNote(t, attachmentNames, documentXmlName)}>
        {isReport ? t`Open report` : t`Open document`}
      </EmailAction>
    </EmailLayout>
  );
};

export const subject = (props: DocumentOutgoingNotificationProps) => {
  const t = props.t ?? fallbackT;
  const typeLabel = t(props.documentType);
  const isReport = props.channel === "reporting";

  if (props.documentNumber) {
    return isReport
      ? t`${typeLabel} filed successfully: ${props.documentNumber}`
      : t`${typeLabel} sent successfully: ${props.documentNumber}`;
  }

  if (props.recipientName) {
    return isReport
      ? t`${typeLabel} filed successfully with ${props.recipientName}`
      : t`${typeLabel} sent successfully to ${props.recipientName}`;
  }

  return isReport
    ? t`${typeLabel} filed successfully`
    : t`${typeLabel} sent successfully`;
};

DocumentOutgoingNotification.PreviewProps = {
  companyName: "Noordhaven Logistics",
  recipientName: "Atelier Verbeke BV",
  documentType: "Invoice",
  documentNumber: "INV-2026-0912",
  amount: "4,120.05",
  currency: "EUR",
  recipientAddress: "0208:0477889900",
  attachmentNames: ["INV-2026-0912.pdf", "INV-2026-0912.xml"],
  documentXmlName: "INV-2026-0912.xml",
  documentUrl: `${baseUrl}/documents/doc_123`,
  notificationSettingsUrl: `${baseUrl}/companies/c_123?tab=notifications`,
} as DocumentOutgoingNotificationProps;

export default DocumentOutgoingNotification;
