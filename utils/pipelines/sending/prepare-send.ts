import type { Company } from "@peppol/data/companies";
import { getSendingCompanyIdentifier } from "@peppol/data/company-identifiers";
import { getRecipientCapabilities } from "@peppol/data/recipient-capabilities";
import type { SendDocumentRecordingRouting } from "@peppol/data/send-document-recording";
import { resolveDocumentLanguage } from "@peppol/data/document-language";
import type { ExtendedTeam } from "@peppol/data/teams";
import { isRegulatedFrenchBilling } from "@peppol/utils/parsing/country-specific/france";
import { selectOutput, invalidSelection } from "./profile-selection";
import { planEmailAttachments, prepareEmailAttachments, type EmailAttachmentOptions } from "@peppol/utils/pipelines/sending/email-attachments";
import { normalizePeppolAddress } from "@peppol/utils/parsing/peppol-address";
import { resolveTechnicalPair } from "@peppol/utils/type-repository/peppol";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { ulid } from "ulid";
import {
  assertEnvelopePartiesPlausible,
  readEnvelopeParties,
} from "./envelope-parties";
import { SendingFailure } from "./errors";
import {
  assertSendingSupported,
  assertEmailOnlySupported,
} from "./sending-policy";
import { prepareJsonDocument } from "./prepare-json-document";
import { prepareXmlDocument } from "./prepare-xml-document";
import type { SendingInput } from "./types";
import { hybridInvoiceSource } from "@peppol/utils/pipelines/sending/hybrid-invoice";
import { validateDocument } from "./validate-document";

/**
 * Everything a send decides before it tries a channel: the sender, the recipient and
 * how to reach them, the document as it will go out, and its validation. Throws a
 * `SendingFailure` for a request that can't be sent, so a caller can check a document
 * the way a send would, without sending it. `record` hears the routing and the document
 * as soon as they're known, for the send recording.
 */
export const prepareSend = async ({
  company,
  input,
  record,
  team,
}: {
  company: Company;
  input: SendingInput;
  record?: {
    routing: (routing: SendDocumentRecordingRouting) => void;
    xml: (xml: string | null) => void;
  };
  team: ExtendedTeam;
}) => {
  const isPlayground = team.isPlayground ?? false;
  const useTestNetwork = team.useTestNetwork ?? false;
  const documentId = `doc_${ulid()}`;
  const language = await resolveDocumentLanguage({ requested: input.language, teamId: team.id });
  const recipientAddress = normalizePeppolAddress(input.recipient?.trim() || null);

  if (recipientAddress && input.doctypeId) {
    const pair = resolveTechnicalPair(input.doctypeId, input.processId);
    if (pair && pair.docTypeId !== input.doctypeId) {
      input = { ...input, doctypeId: pair.docTypeId };
    }
  }

  const emailFormat = input.email?.format;
  const emailProfile = input.email?.documentProfile;
  if (!recipientAddress && (emailProfile || emailFormat) && input.documentType !== "xml" && isRegulatedFrenchBilling(input.document)) {
    invalidSelection("recipient", "French regulated documents cannot be delivered by email only. Send them to a Peppol recipient.");
  }
  if (input.documentProfile && !recipientAddress) {
    invalidSelection("documentProfile", "Choose email.documentProfile for email-only delivery.");
  }
  if ((emailFormat || emailProfile) && !input.email?.to.some((address) => address.trim())) {
    invalidSelection("email.to", "An explicit email output requires an email recipient.");
  }
  const peppolOutput = selectOutput({ ...input, operation: "peppolSend", company, isPlayground });
  const emailOutput = selectOutput({
    operation: !recipientAddress ? "emailOnly" : input.email?.when === "always" ? "emailCopy" : "emailFallback",
    documentType: input.documentType,
    document: input.document,
    documentProfile: emailProfile,
    format: emailFormat,
    doctypeId: recipientAddress ? undefined : input.doctypeId,
    processId: recipientAddress ? undefined : input.processId,
    company,
    isPlayground,
  });
  const hybridEmail = emailOutput.kind === "hybrid";
  const selected = recipientAddress ? peppolOutput : emailOutput;

  // Raw XML only says what it is once it is read, so its type is checked below.
  if (recipientAddress === null && input.documentType !== "xml") {
    assertEmailOnlyDocumentType(input.documentType, BILLING_ONLY_WITHOUT_RECIPIENT);
  }

  if (recipientAddress === null && !input.email?.to.length) {
    throw new SendingFailure(
      "Either recipient (for Peppol) or email.to (for email delivery) must be provided.",
      400,
    );
  }

  if (
    input.documentType === "xml" &&
    input.pdfGeneration?.enabled
  ) {
    throw new SendingFailure(
      "PDF generation is not supported for raw XML documents.",
      400,
    );
  }

  if (input.pdfGeneration?.template && !input.pdfGeneration.enabled) {
    invalidSelection("pdfGeneration.template", "Set pdfGeneration.enabled to true to send a PDF in this layout.");
  }

  // A raw XML invoice or credit note names its own sender and receiver, which a
  // receiving access point may hold against the envelope. The sender it names decides
  // which of the company's identifiers it goes out under, and both are checked below.
  // Not through the French access point, which addresses the envelope under rules of
  // its own.
  const envelopeParties =
    input.documentType === "xml" &&
    recipientAddress !== null &&
    company.accessPointProvider !== "at-shared-ap-fr"
      ? readEnvelopeParties(input.document)
      : undefined;

  const senderIdentifier = await getSendingCompanyIdentifier(
    company,
    recipientAddress,
    envelopeParties?.sender?.participant,
  );
  const senderAddress = `${senderIdentifier.scheme}:${senderIdentifier.identifier}`;

  // Raw XML already is one specific format, and states the process it belongs to, so
  // there is nothing to route: only a JSON document, which we still have to write,
  // can be adapted to what the recipient is able to receive. Looking the recipient up
  // costs a request, so it only happens when something is left to decide.
  const recipientCapabilities =
    recipientAddress !== null &&
    input.documentType !== "xml" &&
    (!input.doctypeId || !input.processId)
      ? await getRecipientCapabilities({
          isPlayground,
          recipientAddress,
          teamId: team.id,
          useTestNetwork,
        })
      : null;

  // Without a Peppol recipient a document is emailed as a PDF, unless the caller names
  // the format it is to be written in: it is then written, validated and attached as
  // it would be for a Peppol recipient, so a buyer who is not on Peppol still receives
  // a structured document. Raw XML already is one, and is emailed as it was given.
  const isStructuredEmail =
    recipientAddress === null &&
    (input.documentType === "xml" || !!input.doctypeId || !!emailProfile);
  if (isStructuredEmail) {
    assertEmailOnlySupported({
      docTypeId: input.doctypeId,
      processId: input.processId,
    });
  }

  const emailOptions: EmailAttachmentOptions = {
    format: emailFormat,
    documentProfile: emailProfile,
    generatedPdfAttached: !!(emailFormat && input.pdfGeneration?.enabled),
    filename: emailFormat || hybridEmail ? input.pdfGeneration?.filename?.trim() : undefined,
    template: hybridEmail ? input.pdfGeneration?.template : undefined,
  };
  const emailContext = {
    senderAddress, recipientAddress, documentId, type: input.documentType, emailAddress: input.email?.to[0], language,
  };
  const emailOnly = recipientAddress === null && hybridEmail
    ? await prepareEmailAttachments({ ...emailContext, parsed: hybridInvoiceSource(input, company) }, emailOptions)
    : undefined;
  const emailOnlyHybrid = emailOnly?.hybrid;
  const prepared = emailOnlyHybrid?.prepared ?? (
    input.documentType === "xml"
      ? prepareXmlDocument(input)
      : await prepareJsonDocument({
          company,
          documentId,
          input: selected.kind === "structured" ? { ...input, doctypeId: selected.codec.peppol.docTypeId } : input,
          isPlayground,
          language,
          recipientAddress,
          recipientCapabilities,
          senderAddress,
          structuredEmailTo: isStructuredEmail ? input.email?.to : undefined,
        })
  );

  // Recorded as soon as it is known, before the guard below can refuse the send: how a
  // document was going to be routed is what a replay needs in order to send the same
  // one, and it is the one part of that decision a recipient lookup made rather than
  // the request.
  record?.routing({
    docTypeId: prepared.docTypeId,
    processId: prepared.processId,
  });

  // Checked first: a French regulated document without a Peppol recipient is refused
  // for that reason, whatever the company is set up for.
  if (isStructuredEmail) {
    assertEmailOnlySupported({
      docTypeId: prepared.docTypeId,
      processId: prepared.processId,
    });
  }

  if (recipientAddress !== null && !resolveTechnicalPair(prepared.docTypeId, prepared.processId)) {
    throw new SendingFailure(
      "Generic EN 16931 CII over Peppol requires D16B with the en16931:any process. For French CII D22B, specify the French CIUS or Extended document type.",
      400,
    );
  }

  assertSendingSupported({
    company,
    docTypeId: prepared.docTypeId,
    isPlayground,
    processId: prepared.processId,
  });

  const xmlDocument =
    recipientAddress === null && !isStructuredEmail ? null : prepared.xml;
  record?.xml(xmlDocument);

  // The sender is not checked in the playground, whose transmissions are simulated
  // and whose companies send example documents written for someone else.
  if (recipientAddress !== null) {
    assertEnvelopePartiesPlausible(envelopeParties, {
      checkSender: !(isPlayground && !useTestNetwork),
      company,
      recipientAddress,
      senderAddress,
    });
  }

  const validation = emailOnlyHybrid?.validation ?? (
    xmlDocument ? await validateDocument(xmlDocument, prepared.docTypeId) : undefined
  );

  // After validation, so XML in a known format that could not be read is refused with
  // the rules it breaks rather than only for its unknown type.
  if (recipientAddress === null && input.documentType === "xml") {
    assertEmailOnlyDocumentType(prepared.type, RAW_XML_BILLING_ONLY_WITHOUT_RECIPIENT);
  }

  const emailSource = {
    ...emailContext,
    parsed: prepared.emailSource ?? prepared.parsed,
  };
  const prepareEmail = await planEmailAttachments(
    emailSource,
    !recipientAddress && (emailOnly || emailOutput.kind === "structured") ? {} : emailOptions,
    input.email?.when === "always" ? "emailCopy" : "emailFallback",
  );
  // An email that only goes out when the transmission fails is made up front too when it has the
  // sender's template: a template that can't be used is refused before anything is sent.
  const prepareBeforeDispatch =
    !recipientAddress || input.email?.when === "always" || emailOptions.template !== undefined;
  const immediateEmail = emailOnly ?? (input.email && prepareBeforeDispatch ? await prepareEmail() : undefined);
  if (!recipientAddress && emailFormat === "pdf" && immediateEmail?.attachmentOverride) {
    prepared.parsed = { ...prepared.parsed, attachments: immediateEmail.attachmentOverride };
    prepared.generatedPdf ??= immediateEmail.generatedPdf;
  }
  // The template isn't stored, so an email that goes out after the send takes the PDF made from it.
  const templatePdf = immediateEmail?.hybrid?.templatePdf;
  if (prepared.emailSource && templatePdf) {
    prepared.emailSource = {
      ...prepared.emailSource,
      attachments: [templatePdf, ...immediateEmail.hybrid!.attachments],
    };
    emailOptions.layoutFromTemplate = true;
  }

  return {
    documentId,
    isPlayground,
    language,
    prepared,
    recipientAddress,
    recipientCapabilities,
    senderAddress,
    useTestNetwork,
    validation,
    immediateEmail,
    prepareEmail,
    emailOptions,
    xmlDocument,
  };
};

const BILLING_ONLY_WITHOUT_RECIPIENT =
  "Only billing document types (invoice, creditNote, selfBillingInvoice, selfBillingCreditNote) are supported when recipient is null.";
const RAW_XML_BILLING_ONLY_WITHOUT_RECIPIENT =
  "A raw XML document can only be sent without a Peppol recipient when it is an invoice, credit note, self-billing invoice or self-billing credit note in a supported format.";

/**
 * Only document types that say they can be delivered by email may go without a Peppol
 * recipient: the billing documents. A message level response or a report goes to a
 * Peppol participant or nowhere. A raw XML document that could not be read as one of
 * the supported formats has no known type, and is refused as well.
 */
const assertEmailOnlyDocumentType = (type: string, message: string): void => {
  if (!getDocumentType(type)?.email?.isEmailDeliverySupported) {
    throw new SendingFailure(message, 400);
  }
};
