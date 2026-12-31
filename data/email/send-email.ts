import { sendEmail } from "@core/lib/email";
import { getDocumentT } from "@peppol/utils/document-render-context";
import type { TranslationFunction } from "@core/lib/translations";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { Attachment as DocumentAttachment } from "@peppol/utils/parsing/invoice/schemas";
import type { StoredDocumentType } from "@peppol/utils/type-repository/document-types/types";
import {
  getDocumentFilename,
  type ParsedDocument,
} from "@peppol/utils/document-filename";
import {
  buildDocumentEmailAttachments,
} from "@peppol/data/email/document-attachments";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { z } from "zod";

export { extractDocumentAttachments } from "@peppol/data/email/document-attachments";

export async function sendDocumentEmail(options: {
  attachmentOverride?: DocumentAttachment[];
  type: StoredDocumentType;
  parsedDocument: ParsedDocument | null;
  xmlDocument: string | null;
  to: string;
  subject?: string;
  htmlBody?: string;
  replyTo?: string;
  isPlayground?: boolean;
  /** The language of the subject and body, where the sender wrote none. */
  language: DocumentLanguage;
  /** Sent with the message and returned in every report about it (see send-document-emails). */
  metadata?: Record<string, string>;
}): Promise<{ messageId: string | null }> {
  const documentType = getDocumentType(options.type);
  const { t } = await getDocumentT(options.language);
  const documentTypeTitle = documentType ? getDocumentTypeLabel(t, documentType.key) : t`Document`;
  const filename = getDocumentFilename(options.type, options.parsedDocument);

  // Who a document is from and to, and what it is numbered, is the document
  // type's own business: a report carries an invoice number as well, but it
  // names the document it reports on, and self-billing reverses the two
  // parties. Only types that can be delivered by email name an email sender.
  const details =
    options.parsedDocument && documentType?.email?.isEmailDeliverySupported
      ? documentType.email.extractDocumentDetails(options.parsedDocument)
      : undefined;
  const replyTo = documentEmailReplyTo(options.replyTo, details?.senderEmail);

  const subject =
    options.subject ??
    (details?.documentNumber
      ? `${documentTypeTitle} ${details.documentNumber}`
      : documentTypeTitle);

  const htmlBody = options.htmlBody ?? defaultBody(t, documentType?.key, details?.receiverName);

  const finalSubject = options.isPlayground
    ? `[PLAYGROUND/TEST] ${subject}`
    : subject;

  const attachments = buildDocumentEmailAttachments(filename, options);

  const result = await sendEmail({
    from: documentEmailFrom(details?.senderName),
    to: options.to,
    subject: finalSubject,
    email: htmlBody,
    replyTo,
    attachments: attachments,
    metadata: options.metadata,
  });
  return { messageId: result.messageId ?? null };
}

/**
 * The default body, as a sentence per type rather than one the type is filled into: in most
 * languages the word for "your" follows the type.
 */
function defaultBody(
  t: TranslationFunction,
  type: string | undefined,
  receiverName: string | null | undefined,
): string {
  if (receiverName) {
    switch (type) {
      case "invoice":
        return t`Dear ${receiverName}, you can find your invoice attached.`;
      case "creditNote":
        return t`Dear ${receiverName}, you can find your credit note attached.`;
      case "selfBillingInvoice":
        return t`Dear ${receiverName}, you can find your self billing invoice attached.`;
      case "selfBillingCreditNote":
        return t`Dear ${receiverName}, you can find your self billing credit note attached.`;
    }
  }
  switch (type) {
    case "invoice":
      return t`Dear, you can find your invoice attached.`;
    case "creditNote":
      return t`Dear, you can find your credit note attached.`;
    case "selfBillingInvoice":
      return t`Dear, you can find your self billing invoice attached.`;
    case "selfBillingCreditNote":
      return t`Dear, you can find your self billing credit note attached.`;
    case "messageLevelResponse":
      return t`Dear, you can find your message level response attached.`;
    case "invoiceResponse":
      return t`Dear, you can find your invoice response attached.`;
    case "frenchInvoicingCdar":
      return t`Dear, you can find your french invoicing cdar attached.`;
    default:
      return t`Dear, you can find your document attached.`;
  }
}

const DOCUMENT_EMAIL_ADDRESS = "noreply-documents@recommand.eu";

/**
 * The From header of a document email: our sending address, shown under the issuer's
 * name. The name goes in a quoted string, because a comma, angle bracket or other
 * address syntax in it, as in "Doe, Jane", would otherwise be read as part of the
 * address list and the mail service would refuse the whole message.
 */
export function documentEmailFrom(senderName: string | undefined): string {
  const name = (senderName ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!name) {
    return DOCUMENT_EMAIL_ADDRESS;
  }
  return `"${name.replace(/[\\"]/g, "\\$&")}" <${DOCUMENT_EMAIL_ADDRESS}>`;
}

/**
 * Where a reply to a document email goes: the address the sender asked for, else the
 * issuer's address from the document, so a recipient who answers the email reaches
 * the issuer rather than our sending address. An address in the document that the
 * mail service would refuse is left out instead of failing the email.
 */
export function documentEmailReplyTo(
  requested: string | undefined,
  documentSenderEmail: string | undefined
): string | undefined {
  if (requested) {
    return requested;
  }
  return documentSenderEmail && z.string().email().safeParse(documentSenderEmail).success
    ? documentSenderEmail
    : undefined;
}
