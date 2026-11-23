import type { buildHybridPdf, splitHybridLayout } from "@peppol/utils/hybrid-pdf";
import type { ValidationProfile } from "@peppol/types/validation";
import type {
  AnyDocumentType,
  ParsedDocumentOf,
  RawDocumentOf,
} from "@peppol/utils/type-repository/document-types/types";
import type { DetectionContext, ParsedXmlDocument } from "@peppol/utils/type-repository/document-codecs/xml-detection";

type EncodeContext = {
  processId?: string;
  senderAddress: string;
  recipientAddress: string;
  isDocumentValidationEnforced: boolean;
};

/**
 * A binary envelope around the XML — today only Factur-X, which carries a CII document
 * inside a PDF/A-3 file. The container is what travels over the network and what is
 * archived as the original payload; the XML stays what is validated, parsed and stored.
 * A format without a container is an XML format, end to end.
 */
export type DocumentContainer = {
  contentType: string;
  containerFormat: "pdf";
  splitLayout: typeof splitHybridLayout;
  wrap: typeof buildHybridPdf;
  unwrap: (payload: Buffer) => Promise<string>;
};

export type PeppolBinding<Document> = {
  docTypeId: string;
  supportedProcessIds: string[];
  smpRegistration?: {
    processId: string;
    translatableTitle: string;
  }[];
  resolveProcessId?: (document: Document) => string;
};

export type DocumentCodec<T extends readonly AnyDocumentType[]> = {
  key: string;
  translatableTitle: string;
  supportedDocumentTypes: T;
  peppol?: PeppolBinding<ParsedDocumentOf<T[number]>>;

  encode: (
    document: ParsedDocumentOf<T[number]>,
    context: EncodeContext
  ) => string;
  decode: (raw: string | Buffer, processId?: string) => RawDocumentOf<T[number]>;
  detectDocumentType: (raw: string | Buffer) => T[number];

  matchesXml?: (document: ParsedXmlDocument, context: DetectionContext) => boolean;

  /**
   * The process a raw document of this format declares it travels over, for a format
   * that can travel over several and whose documents name the one they belong to.
   * Raw XML sent without a process id is sent over it.
   */
  declaredProcessId?: (document: ParsedXmlDocument) => string | undefined;

  /**
   * The validation profile to validate this format's XML with, for a format whose XML does
   * not reliably identify the rules that apply to it: the French formats, whose doc type
   * decides the French rules while BT-24 may say plain EN 16931. Absent for every format
   * the validation service recognises by content.
   */
  validationProfile?: ValidationProfile;

  /**
   * Whether the format accepts an email address (scheme EM) as a party's electronic
   * address (BT-34, BT-49), which is the full EN 16931 scheme list. Absent for formats
   * that restrict those schemes, as Peppol BIS does to the schemes a participant can be
   * registered under (PEPPOL-EN16931-CL008), and for formats where it has not been
   * confirmed against the rules. A document emailed without a Peppol recipient names
   * its receiver by email address only in a format that sets this.
   */
  acceptsEmailEndpoint?: true;

  /** Absent for the XML formats, which are transmitted as the bytes `encode` returns. */
  container?: DocumentContainer;
};

export type CodecWithPeppolBinding<T extends readonly AnyDocumentType[]> = DocumentCodec<T> & {
  peppol: PeppolBinding<ParsedDocumentOf<T[number]>>;
};

export type AnyDocumentCodec = DocumentCodec<readonly AnyDocumentType[]>;
export type AnyCodecWithPeppolBinding = CodecWithPeppolBinding<readonly AnyDocumentType[]>;
