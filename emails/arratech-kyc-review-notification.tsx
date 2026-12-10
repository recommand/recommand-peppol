import {
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailStatus,
  EmailText,
  InfoSection,
  Text,
} from "@core/emails/components/shared";

// Sent to support only, so it is not translated.

interface ArratechKycReviewNotificationProps {
  companyName: string;
  companyId: string;
  verificationLogId: string;
  jurisdiction: string;
  identityRows?: { label: string; value: string }[];
  identityNotes?: string[];
  electronicAddresses?: string[];
  signatoryName?: string;
  network: "production" | "test";
  submissionError?: string | null;
  sendOnly?: boolean;
}

const boxText = { margin: 0, fontSize: "15px", lineHeight: "20px" };

export const ArratechKycReviewNotification = ({
  companyName = "Acme SARL",
  companyId = "c_01",
  verificationLogId = "cvl_01",
  jurisdiction = "FR",
  identityRows = [],
  identityNotes = [],
  electronicAddresses = [],
  signatoryName,
  network = "production",
  submissionError = null,
  sendOnly = false,
}: ArratechKycReviewNotificationProps) => (
  <EmailLayout
    preview={`${companyName} requires onboarding review`}
    reason="You receive this email because support reviews Arratech onboarding for companies that need it."
  >
    {submissionError ? (
      <EmailStatus tone="warning">Action needed</EmailStatus>
    ) : (
      <EmailStatus tone="outline">Review requested</EmailStatus>
    )}
    <EmailHeading>
      {submissionError
        ? `Arratech onboarding of ${companyName} needs attention`
        : `Review the Arratech onboarding of ${companyName}`}
    </EmailHeading>
    {submissionError ? (
      <EmailText>
        The identity of a representative of <strong>{companyName}</strong> was verified, but its platform onboarding
        needs attention. Review the error below and any attached mandate before taking action.
      </EmailText>
    ) : (
      <EmailText>
        The identity of a representative of <strong>{companyName}</strong> was verified and its KYC, including the
        mandate attached to this email, has been filed with Arratech.
      </EmailText>
    )}
    {sendOnly ? (
      <EmailText>
        This send-only onboarding stopped. Keep the session under review and resolve the error below, for example with
        the customer's receiving platform or with Arratech, then resume it with the support CLI (resume-onboarding). Do
        not enable receiving as a workaround.
      </EmailText>
    ) : (
      <EmailText>
        Check the KYC metadata and signed mandate. An organisation admin can approve pending KYC via POST /kyc/approve.
        Arratech then completes Annuaire registration. Wait for the participant to become ACTIVE before completing the
        session through the admin API. An approved KYC alone is not sufficient.
      </EmailText>
    )}
    <EmailDetails
      items={[
        { label: "Company", value: companyName },
        { label: "Company ID", value: companyId, mono: true },
        { label: "Verification session", value: verificationLogId, mono: true },
        { label: "Signatory", value: signatoryName },
        ...identityRows.map((row) => ({ label: row.label, value: row.value, mono: true })),
        { label: "Electronic addresses", value: electronicAddresses.join(", "), mono: true },
        { label: "Jurisdiction", value: jurisdiction },
        { label: "Network", value: network, strong: network === "test" },
      ]}
    />
    {submissionError || identityNotes.length > 0 ? (
      <InfoSection>
        {submissionError ? (
          <Text style={boxText}>
            <strong>Submission error</strong>
            <br />
            {submissionError}
          </Text>
        ) : null}
        {identityNotes.map((note, index) => (
          <Text key={note} style={{ ...boxText, marginTop: submissionError || index > 0 ? "12px" : 0 }}>
            <strong>Note</strong>
            <br />
            {note}
          </Text>
        ))}
      </InfoSection>
    ) : null}
    {!sendOnly && (
      <InfoSection>
        <Text style={boxText}>
          Complete the session with <code>POST /api/admin/companies/verification/{verificationLogId}/complete</code> and
          a status of <code>verified</code> or <code>rejected</code>.
        </Text>
      </InfoSection>
    )}
  </EmailLayout>
);

ArratechKycReviewNotification.PreviewProps = {
  companyName: "Atelier Durand SARL",
  companyId: "c_01JX4M2Q",
  verificationLogId: "cvl_01JX4M2Q",
  jurisdiction: "FR",
  identityRows: [{ label: "SIREN", value: "303265045" }],
  identityNotes: ["Confirm the establishment identifier before completing the review."],
  electronicAddresses: ["0225:303265045"],
  signatoryName: "Jeanne Durand",
  network: "production",
  submissionError: null,
} as ArratechKycReviewNotificationProps;

export default ArratechKycReviewNotification;

export const subject = (props: {
  companyName: string;
  submissionError?: string | null;
}) =>
  props.submissionError
    ? `Arratech onboarding needs attention for ${props.companyName}`
    : `Arratech onboarding review for ${props.companyName}`;
