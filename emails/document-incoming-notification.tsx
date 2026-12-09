import {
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
  currency?: string;
  documentUrl?: string;
  /** The sender's Peppol address, such as 0208:0123456789. */
  senderAddress?: string | null;
  /** The names of the files attached to the email. */
  attachmentNames?: string[];
  /** Where the company's notification settings are changed. */
  notificationSettingsUrl?: string;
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
  currency,
  documentUrl,
  senderAddress,
  attachmentNames,
  notificationSettingsUrl,
  t = fallbackT,
}: DocumentIncomingNotificationProps) => {
  // documentType arrives as its English label, which is also its translation
  // key. It is never lower-cased mid-sentence: German capitalises every noun.
  const typeLabel = t(documentType);

  return (
    <EmailLayout
      preview={t`New ${typeLabel} from ${senderName}`}
      reason={
        <>
          {t`You receive this email because notifications for received documents are on for ${companyName}.`}{" "}
          {notificationSettingsUrl ? (
            <EmailLink href={notificationSettingsUrl}>{t`Change this in the company's notification settings.`}</EmailLink>
          ) : null}
        </>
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
        ]}
      />
      <EmailAction href={documentUrl} note={attachmentNote(t, attachmentNames)}>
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
  documentUrl: "https://app.recommand.eu/documents/doc_123",
  notificationSettingsUrl: "https://app.recommand.eu/companies/c_123?tab=notifications",
} as DocumentIncomingNotificationProps;

export default DocumentIncomingNotification;
