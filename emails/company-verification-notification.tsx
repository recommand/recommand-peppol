import {
  baseUrl,
  EmailAction,
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailStatus,
  EmailText,
} from "@core/emails/components/shared";
import { fallbackT, type TranslationFunction } from "@core/lib/translations";
import type { PeppolUse } from "@peppol/utils/playground";

type VerificationStatus = "verified" | "rejected" | "error";

type Props = {
  companyName?: string;
  companyUrl?: string | null;
  /** The company's Peppol identifiers, such as 0208:0123456789. */
  peppolIds?: string[];
  /**
   * What a verified company can do on Peppol: send and receive, only send, or
   * neither because its team is a playground. Left out when it is not known.
   */
  peppolUse?: PeppolUse;
  t?: TranslationFunction;
  event: {
    payload?: {
      companyId?: string;
      status?: VerificationStatus;
      errorMessage?: string | null;
    };
  };
};

/**
 * The payload carries the raw enum value, which is not a translation key.
 */
function statusLabel(t: TranslationFunction, status: VerificationStatus | undefined) {
  switch (status) {
    case "verified":
      return t`Verified`;
    case "rejected":
      return t`Rejected`;
    case "error":
      return t`Error`;
    default:
      return t`Updated`;
  }
}

export const subject = (props: Props) => {
  const t = props.t ?? fallbackT;
  const payload = props.event.payload;
  const company = props.companyName ?? payload?.companyId ?? t`Unknown`;
  return t`Company verification ${statusLabel(t, payload?.status)}: ${company}`;
};

export default function CompanyVerificationNotification(props: Props) {
  const t = props.t ?? fallbackT;
  const payload = props.event.payload;
  const companyName = props.companyName ?? payload?.companyId ?? t`Unknown`;
  const status = payload?.status;
  const peppolIds = props.peppolIds?.length ? props.peppolIds.join(", ") : undefined;

  return (
    <EmailLayout
      preview={t`Company verification status for ${companyName}: ${statusLabel(t, status)}`}
      reason={t`You receive this email because a rule in your team sends company verification updates to this address.`}
      t={t}
    >
      <EmailStatus tone={status === "verified" ? "signal" : status === "rejected" || status === "error" ? "warning" : "normal"}>
        {statusLabel(t, status)}
      </EmailStatus>
      <EmailHeading>
        {status === "verified"
          ? props.peppolUse === "sendAndReceive"
            ? t`${companyName} is live on Peppol`
            : t`${companyName} is verified`
          : status === "rejected"
            ? t`The verification of ${companyName} was rejected`
            : status === "error"
              ? t`The verification of ${companyName} could not be completed`
              : t`Verification update for ${companyName}`}
      </EmailHeading>
      <EmailText>
        {status === "verified"
          ? props.peppolUse === "sendAndReceive"
            ? t`Great news! ${companyName} has been verified and is now active on the Peppol network. It can now send and receive electronic documents through Peppol.`
            : props.peppolUse === "sendOnly"
              ? t`Great news! ${companyName} has been verified. It can now send electronic documents through Peppol. It is not registered to receive documents.`
              : props.peppolUse === "playground"
                ? t`${companyName} has been verified. It belongs to a playground team, so its documents stay in the playground and are not exchanged on the Peppol network.`
                : t`${companyName} has been verified.`
          : status === "rejected"
            ? t`${companyName} could not be verified, so it cannot send or receive documents on Peppol yet. Open the company to see what is needed and start the verification again.`
            : status === "error"
              ? t`Something went wrong while verifying ${companyName}. Open the company to try again, or contact support if it keeps failing.`
              : t`A company verification update was recorded for ${companyName}.`}
      </EmailText>
      <EmailDetails
        items={[
          { label: t`Company`, value: companyName },
          { label: t`Identifier`, value: peppolIds, mono: true },
          { label: t`Error`, value: payload?.errorMessage },
        ]}
      />
      <EmailAction href={props.companyUrl ?? undefined}>{t`Open company`}</EmailAction>
    </EmailLayout>
  );
}

CompanyVerificationNotification.PreviewProps = {
  companyName: "Noordhaven Logistics NV",
  companyUrl: `${baseUrl}/companies/c_123`,
  peppolIds: ["0208:0456123987"],
  peppolUse: "sendAndReceive",
  event: { payload: { companyId: "c_123", status: "verified" } },
} as Props;
