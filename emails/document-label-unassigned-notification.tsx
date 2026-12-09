import {
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailStatus,
  EmailText,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";

type Props = {
  companyName?: string;
  labelName?: string;
  labelExternalId?: string | null;
  documentType?: string;
  documentNumber?: string;
  documentUrl?: string;
  t?: TranslationFunction;
  event: {
    aggregateId: string;
    payload?: {
      labelExternalId?: string | null;
      labelId?: string;
      companyId?: string;
      docType?: string;
    };
  };
};

export const subject = (props: Props) => {
  const t = props.t ?? fallbackT;
  const labelName = props.labelName ?? t`Label`;
  const documentReference = props.documentNumber ?? props.event.aggregateId;
  return t`Label removed: ${labelName} from ${documentReference}`;
};

export default function DocumentLabelUnassignedNotification(props: Props) {
  const t = props.t ?? fallbackT;
  const payload = props.event.payload;
  const aggregateId = props.event.aggregateId;
  const companyName = props.companyName ?? payload?.companyId ?? t`Unknown`;
  const labelName =
    props.labelName ?? payload?.labelExternalId ?? payload?.labelId ?? t`Unknown`;
  // documentType arrives as its English label, which is also its translation key.
  const documentType = t(props.documentType ?? t`Document`);
  const documentReference = props.documentNumber ?? aggregateId;
  const showExternalId =
    props.labelExternalId && props.labelExternalId !== labelName;

  return (
    <EmailLayout
      preview={t`${labelName} was removed from ${documentType} ${documentReference}`}
      reason={t`You receive this email because a rule in your team sends label removals for ${companyName} to this address.`}
      t={t}
    >
      <EmailStatus tone="normal">{t`Label removed`}</EmailStatus>
      <EmailHeading>{t`Label “${labelName}” removed from ${documentType} ${documentReference}`}</EmailHeading>
      <EmailText>
        {t`The label ${labelName} was removed from a ${documentType} for ${companyName}. Open the document in Recommand to review the current labels and any follow-up actions.`}
      </EmailText>
      <EmailDetails
        items={[
          { label: t`Company`, value: companyName },
          { label: t`Label`, value: labelName, strong: true },
          showExternalId ? { label: t`Label external ID`, value: props.labelExternalId, mono: true } : null,
          { label: t`Document type`, value: documentType },
          { label: t`Document number`, value: props.documentNumber, mono: true },
          { label: t`Document ID`, value: aggregateId, mono: true },
        ]}
      />
      <EmailAction href={props.documentUrl}>{t`Open document`}</EmailAction>
    </EmailLayout>
  );
}

DocumentLabelUnassignedNotification.PreviewProps = {
  companyName: "Noordhaven Logistics",
  labelName: "To approve",
  labelExternalId: "approval-queue",
  documentType: "Invoice",
  documentNumber: "2026/1187",
  documentUrl: "https://app.recommand.eu/documents/doc_01JX4M2Q",
  event: {
    aggregateId: "doc_01JX4M2Q",
    payload: { labelId: "lbl_01JX", labelExternalId: "approval-queue", companyId: "c_123", docType: "invoice" },
  },
} as Props;
