import type { EmailAttachmentOptions } from "@peppol/utils/pipelines/sending/email-attachments";
import type { EmailFallbackRequest } from "./email-fallback";
import type { StoredEmailFiles } from "./email-files";
import type { FallbackSource } from "./email-source";

/** What an email's files are made from: the options the sender chose and the document as they sent it. */
export type EmailPreparation = EmailAttachmentOptions & { source?: FallbackSource };

/**
 * The parts of an email a sender chose when sending a document. Kept with the
 * document whenever an email was asked for, so a retry of an email delivery writes
 * the message the sender asked for. An empty object means the sender left them all
 * to the defaults; no value at all means the document predates keeping them.
 */
export type DocumentEmailContent = {
  subject?: string;
  htmlBody?: string;
  replyTo?: string;
  /** The files made for the email, as they were made. Absent when it carries the stored document. */
  files?: StoredEmailFiles;
  /** Kept when the files could not be made, so a retry can make them. */
  preparation?: EmailPreparation;
};

/** What to keep with a document for the email a send asked for, or null when it asked for none. */
export function documentEmailContent(
  email: { subject?: string; htmlBody?: string; replyTo?: string } | null | undefined
): DocumentEmailContent | null {
  if (!email) return null;
  return {
    ...(email.subject !== undefined ? { subject: email.subject } : {}),
    ...(email.htmlBody !== undefined ? { htmlBody: email.htmlBody } : {}),
    ...(email.replyTo !== undefined ? { replyTo: email.replyTo } : {}),
  };
}

/**
 * The email a retry writes for a document: what the send kept, or for a document
 * sent before that, what a fallback still waiting with it holds. Null when neither
 * is there and the defaults are all a retry has.
 */
export function storedEmailContent(document: {
  emailContent: DocumentEmailContent | null;
  emailFallback: EmailFallbackRequest | null;
}): DocumentEmailContent | null {
  return document.emailContent ?? (document.emailFallback ? documentEmailContent(document.emailFallback) : null);
}

/** What a waiting email's files are made from, or undefined when it carries the stored document. */
export function emailPreparation(request: EmailPreparation): EmailPreparation | undefined {
  const { format, documentProfile, filename, generatedPdfAttached, source } = request;
  if (!format && !documentProfile) return;
  return {
    ...(format && { format }),
    ...(documentProfile && { documentProfile }),
    ...(filename && { filename }),
    ...(generatedPdfAttached && { generatedPdfAttached }),
    ...(source && { source }),
  };
}
