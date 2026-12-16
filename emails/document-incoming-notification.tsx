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

export interface DocumentIncomingNotificationProps {
  companyName: string;
  senderName: string;
  documentType: string;
  documentNumber?: string;
  amount?: string;
  amountDue?: string;
  currency?: string;
  documentUrl?: string;
  /** The sender's Peppol address, such as 0208:0123456789. */
  senderAddress?: string | null;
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
  t?: TranslationFunction;
  event?: {
    aggregateId: string;
    payload?: unknown;
  };
}

export const DocumentIncomingNotification = ({
  companyName,
  senderName,
  documentType,
  documentNumber,
  amount,
  amountDue,
  currency,
  documentUrl,
  senderAddress,
  attachmentNames,
  documentXmlName,
  cause = "companySettings",
  notificationSettingsUrl,
  rulesUrl,
  t = fallbackT,
}: DocumentIncomingNotificationProps) => {
  // documentType arrives as its English label, which is also its translation
  // key. It is never lower-cased mid-sentence: German capitalises every noun.
  const typeLabel = t(documentType);

  return (
    <EmailLayout
      preview={t`New ${typeLabel} from ${senderName}`}
      reason={
        cause === "rule" ? (
          <>
            {t`You receive this email because a rule in your team sends received documents for ${companyName} to this address.`}{" "}
            {rulesUrl ? <EmailLink href={rulesUrl}>{t`Change this in the team's rules.`}</EmailLink> : null}
          </>
        ) : (
          <>
            {t`You receive this email because notifications for received documents are on for ${companyName}.`}{" "}
            {notificationSettingsUrl ? (
              <EmailLink href={notificationSettingsUrl}>{t`Change this in the company's notification settings.`}</EmailLink>
            ) : null}
          </>
        )
      }
      t={t}
    >
      <EmailStatus tone="normal">{t`Received`}</EmailStatus>
      <EmailHeading>{t`New ${typeLabel} from ${senderName}`}</EmailHeading>
      <EmailText>
        {t`Your company ${companyName} received this document via the Peppol network. The document and any attachments are included with this email. Please review it and take any necessary action.`}
      </EmailText>
      <EmailDetails
        items={[
          { label: t`From`, value: senderName },
          { label: t`Document number`, value: documentNumber, mono: true },
          { label: t`Sender`, value: senderAddress, mono: true },
          amount && currency ? { label: t`Amount`, value: `${amount} ${currency}`, strong: true } : null,
          amountDue && currency ? { label: t`Amount due`, value: `${amountDue} ${currency}` } : null,
        ]}
      />
      <EmailAction href={documentUrl} note={attachmentNote(t, attachmentNames, documentXmlName)}>
        {t`Open document`}
      </EmailAction>
    </EmailLayout>
  );
};

export const subject = (props: DocumentIncomingNotificationProps) => {
  const t = props.t ?? fallbackT;
  const typeLabel = t(props.documentType);
  const reference = props.documentNumber ?? props.event?.aggregateId;

  return reference
    ? t`New ${typeLabel} received: ${reference}`
    : t`New ${typeLabel} received`;
};

DocumentIncomingNotification.PreviewProps = {
  companyName: "Noordhaven Logistics",
  senderName: "Meulemans Staal NV",
  documentType: "Invoice",
  documentNumber: "2026/1187",
  amount: "12,940.00",
  currency: "EUR",
  senderAddress: "0208:0456789012",
  attachmentNames: ["2026-1187.pdf", "2026-1187.xml"],
  documentXmlName: "2026-1187.xml",
  documentUrl: `${baseUrl}/documents/doc_123`,
  notificationSettingsUrl: `${baseUrl}/companies/c_123?tab=notifications`,
} as DocumentIncomingNotificationProps;

export default DocumentIncomingNotification;
