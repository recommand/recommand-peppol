import { documentRenderContext } from "@peppol/utils/document-render-context";
import type { ParsedDocument } from "@peppol/utils/document-filename";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { isHybridProfile, type DocumentProfileId } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { resolveDocumentCodec } from "@peppol/utils/type-repository/document-profiles";
import { hasPeppolBinding, resolvePeppolProcessId } from "@peppol/utils/type-repository/peppol";
import { validateDocument } from "./validate-document";
import { assertEmailOnlySupported } from "./sending-policy";
import { pdfAttachment, pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { prepareHybridInvoice, type buildHybridInvoice } from "@peppol/utils/pipelines/sending/hybrid-invoice";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";

export type EmailAttachmentOptions = {
  format?: "pdf";
  documentProfile?: DocumentProfileId;
  filename?: string;
  generatedPdfAttached?: boolean;
  /** The sender's own layout for a hybrid invoice. It is never stored. */
  template?: string;
  /**
   * Whether the document's first PDF was made from the sender's template. It stands in for the
   * template in an email that goes out later, and no other layout may replace it.
   */
  layoutFromTemplate?: boolean;
};

export type EmailSource = {
  documentId: string;
  type: string;
  parsed: unknown;
  senderAddress: string;
  recipientAddress: string | null;
  emailAddress?: string;
  language: DocumentLanguage;
};

type EmailAttachments = {
  hybrid?: Awaited<ReturnType<typeof buildHybridInvoice>>;
  structured?: { xml: string; parsed: ParsedDocument };
  attachmentOverride?: Attachment[];
  /** The PDF rendered for the email, when none was attached to the document. */
  generatedPdf?: Buffer;
};

export async function planEmailAttachments(
  source: EmailSource,
  options: EmailAttachmentOptions,
  operation: "emailCopy" | "emailFallback" = "emailFallback",
): Promise<() => Promise<EmailAttachments>> {
  const { format, filename, template, layoutFromTemplate, documentProfile: profile } = options;
  if (!profile && format !== "pdf") return async () => ({});

  const type = getDocumentType(source.type);
  if (!type?.email?.isEmailDeliverySupported || !source.parsed) {
    throw new SendingFailure(profile && !isHybridProfile(profile)
      ? "Missing billing document for XML email." : "Missing billing document for PDF email.", 400);
  }
  const parsed = type.documentSchema.parse(source.parsed);
  if (isHybridProfile(profile)) {
    const render = await prepareHybridInvoice({ ...source, parsed, filename, template, layoutFromTemplate });
    return async () => {
      const hybrid = await render();
      return {
        hybrid,
        attachmentOverride: [pdfAttachment(hybrid.filename, hybrid.pdf), ...hybrid.attachments],
      };
    };
  }
  if (profile) {
    const codec = resolveDocumentCodec(profile, type.key, operation);
    if (!codec || !hasPeppolBinding(codec) || !source.recipientAddress) {
      throw new SendingFailure({ "email.documentProfile": ["Unsupported email profile for this document."] }, 400);
    }
    const processId = resolvePeppolProcessId(codec, parsed);
    assertEmailOnlySupported({ docTypeId: codec.peppol.docTypeId, processId });
    const xml = codec.encode(parsed, {
      processId,
      senderAddress: source.senderAddress,
      recipientAddress: source.recipientAddress,
      isDocumentValidationEnforced: true,
    });
    await validateDocument(xml, codec.peppol.docTypeId);
    return async () => ({ structured: { xml, parsed } });
  }
  return async () => {
    const attachments: Attachment[] = parsed.attachments ?? [];
    if (options.generatedPdfAttached && attachments.some(file => file.mimeCode === "application/pdf" && file.embeddedDocument)) {
      return { attachmentOverride: attachments };
    }
    const bytes = await renderPdfBytes(await documentRenderContext(source.documentId, source.language), type, parsed);
    const requested = pdfFilename(filename || type.generateFilename(parsed));
    const names = new Set(attachments.map(({ filename }) => filename.toLowerCase()));
    let name = requested;
    for (let i = 1; names.has(name.toLowerCase()); i++) {
      name = requested.slice(0, -4) + "-" + i + ".pdf";
    }
    return { attachmentOverride: [pdfAttachment(name, bytes), ...attachments], generatedPdf: bytes };
  };
}

export async function prepareEmailAttachments(source: EmailSource, options: EmailAttachmentOptions) {
  const prepare = await planEmailAttachments(source, options);
  return prepare();
}
