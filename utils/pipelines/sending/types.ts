import type { ParsedBillingDocument } from "@peppol/utils/document-renderer";
import type {
  AuthenticatedTeamContext,
  AuthenticatedUserContext,
} from "@core/lib/auth-middleware";
import type { SendDocumentRecordingContext } from "@peppol/data/send-document-recording";
import type { CompanyAccessContext } from "@peppol/utils/auth-middleware";
import type { sendDocumentSchema } from "@peppol/utils/parsing/send-document";
import type { Context } from "@recommand/lib/api";
import type { z } from "zod";

export type SendingContext = Context<
  AuthenticatedUserContext &
    AuthenticatedTeamContext &
    CompanyAccessContext &
    SendDocumentRecordingContext,
  string,
  {
    in: { json: z.input<typeof sendDocumentSchema> };
    out: { json: z.infer<typeof sendDocumentSchema> };
  }
>;

export type SendingInput = z.infer<typeof sendDocumentSchema>;

export type PreparedDocument = {
  type: string;
  parsed: any;
  emailSource?: ParsedBillingDocument;
  warnings?: string[];
  xml: string;
  docTypeId: string;
  processId: string;
  body: BodyInit;
  contentType: string;
  originalPayload: { content: Buffer; containerFormat: "pdf" } | null;
  /** The PDF generated for the document, when one of its attachments is. */
  generatedPdf?: Buffer;
  /** The file name for the container, when the document travels in one. */
  containerFilename?: string;
  /**
   * Why the document cannot be transmitted over Peppol, when autorouting established
   * that the recipient receives nothing this document can be sent as. The document is
   * still prepared, so email delivery keeps working.
   */
  peppolRoutingFailure?: string;
};
