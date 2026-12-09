import {
  EmailDetails,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailStatus,
  EmailText,
  InfoSection,
  Text,
} from "@core/emails/components/shared";

// Sent to support only, so it is not translated.

interface NorwegianVerificationReviewNotificationProps {
  companyName: string;
  companyId: string;
  teamId: string;
  sessionId: string;
  organisationNumber: string;
  representativeName: string;
  finding: string;
}

export const NorwegianVerificationReviewNotification = ({
  companyName = "Nordlys Handel AS",
  companyId = "c_01EXAMPLE",
  teamId = "team_01EXAMPLE",
  sessionId = "cvl_01EXAMPLE",
  organisationNumber = "923609016",
  representativeName = "Ola Hansen",
  finding = "They may only sign jointly with others (Styret i fellesskap).",
}: NorwegianVerificationReviewNotificationProps) => (
  <EmailLayout
    preview={`Manual review: ${representativeName} for ${companyName}`}
    reason="You receive this email because support decides Norwegian verifications that Enhetsregisteret does not confirm."
  >
    <EmailStatus tone="warning">Manual review</EmailStatus>
    <EmailHeading>{`Check whether ${representativeName} may act for ${companyName}`}</EmailHeading>
    <EmailText>
      {representativeName} passed the identity check for {companyName}, but Enhetsregisteret does not confirm that they
      may act for it on their own. The verification is held under review; the company is not verified until support
      decides.
    </EmailText>
    <EmailText>
      <strong>Finding:</strong> {finding}
    </EmailText>
    <EmailDetails
      items={[
        { label: "Company", value: companyName },
        { label: "Company ID", value: companyId, mono: true },
        { label: "Team", value: teamId, mono: true },
        { label: "Organisation number", value: `0192:${organisationNumber}`, mono: true },
        { label: "Verification session", value: sessionId, mono: true },
      ]}
    />
    <InfoSection>
      <Text style={{ margin: 0, fontSize: "15px", lineHeight: "20px" }}>
        Check who may sign at{" "}
        <EmailLink href={`https://data.brreg.no/fullmakt/enheter/${organisationNumber}/signatur`}>signatur</EmailLink>{" "}
        and{" "}
        <EmailLink href={`https://data.brreg.no/fullmakt/enheter/${organisationNumber}/prokura`}>prokura</EmailLink>.
        Where only a combination of people may sign, get the consent of the others first. Then decide the session with{" "}
        <code>support complete-verification {sessionId} --status verified --confirm</code> (or{" "}
        <code>--status rejected</code>).
      </Text>
    </InfoSection>
  </EmailLayout>
);

NorwegianVerificationReviewNotification.PreviewProps = {
  companyName: "Nordlys Handel AS",
  companyId: "c_01JX4M2Q",
  teamId: "team_01JX4M2Q",
  sessionId: "cvl_01JX4M2Q",
  organisationNumber: "923609016",
  representativeName: "Ola Hansen",
  finding: "They may only sign jointly with others (Styret i fellesskap).",
} as NorwegianVerificationReviewNotificationProps;

export default NorwegianVerificationReviewNotification;
