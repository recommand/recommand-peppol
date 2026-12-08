import { Text } from "@react-email/components";
import { EmailLayout, EmailHeading, InfoSection } from "@core/emails/components/shared";

// Sent to support only, so it is not translated.

interface DutchVerificationReviewNotificationProps {
  companyName: string;
  companyId: string;
  teamId: string;
  sessionId: string;
  /** As the company stored it, or null. */
  enterpriseNumber: string | null;
  vatNumber: string | null;
  representativeName: string;
  /** Mollie's status of the iDEAL payment, or null when none was started. */
  paymentStatus: string | null;
  payerName: string | null;
  finding: string;
}

export const DutchVerificationReviewNotification = ({
  companyName = "Bakkerij Jansen B.V.",
  companyId = "c_01EXAMPLE",
  teamId = "team_01EXAMPLE",
  sessionId = "cvl_01EXAMPLE",
  enterpriseNumber = "12345678",
  vatNumber = "NL123456789B01",
  representativeName = "Piet Jansen",
  paymentStatus = "paid",
  payerName = "P JANSEN",
  finding = "The name of the account the iDEAL payment came from does not match the company's name.",
}: DutchVerificationReviewNotificationProps) => (
  <EmailLayout preview={`Manual review: ${representativeName} for ${companyName}`}>
    <EmailHeading>Dutch verification needs manual review</EmailHeading>
    <Text className="mb-4">
      {representativeName} passed the identity check for {companyName}, but the
      €0.01 iDEAL payment and VIES do not confirm on their own that they act for this company. The verification is
      held under review; the company is not verified until support decides.
    </Text>
    <InfoSection>
      <Text className="my-1">Finding: {finding}</Text>
      <Text className="my-1">Company: {companyName} ({companyId})</Text>
      <Text className="my-1">Team: {teamId}</Text>
      <Text className="my-1">Enterprise number: {enterpriseNumber ?? "none"}</Text>
      <Text className="my-1">VAT number: {vatNumber ?? "none"}</Text>
      <Text className="my-1">iDEAL payment: {paymentStatus ?? "not started"}</Text>
      <Text className="my-1">Payer: {payerName ?? "unknown"}</Text>
      <Text className="my-1">Verification session: {sessionId}</Text>
    </InfoSection>
    <Text className="mb-4">
      Verify the company manually against the register (for example a KVK extract): that the enterprise number and
      name are the company's, and that {representativeName} may act for it, or that the payer belongs to it. Then
      decide the session with <code>support complete-verification {sessionId} --status verified --confirm</code> (or{" "}
      <code>--status rejected</code>).
    </Text>
  </EmailLayout>
);

DutchVerificationReviewNotification.PreviewProps = {
  companyName: "Bakkerij Jansen B.V.",
  companyId: "c_01EXAMPLE",
  teamId: "team_01EXAMPLE",
  sessionId: "cvl_01EXAMPLE",
  enterpriseNumber: "12345678",
  vatNumber: "NL123456789B01",
  representativeName: "Piet Jansen",
  paymentStatus: "paid",
  payerName: "P JANSEN",
  finding: "The name of the account the iDEAL payment came from does not match the company's name.",
} as DutchVerificationReviewNotificationProps;

export default DutchVerificationReviewNotification;
