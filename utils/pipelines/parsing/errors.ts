import { UserFacingError } from "@peppol/utils/util";

export const uploadErrors = {
  400: { code: "invalid_upload", message: "Upload exactly one non-empty file in the file field." },
  413: {
    code: "file_too_large",
    message: "The file or its embedded content exceeds the upload limits.",
  },
  415: { code: "invalid_upload", message: "Expected multipart/form-data." },
} as const;

export const documentErrors = {
  malformed_xml: "Expected well-formed UTF-8 XML without a document type declaration.",
  unsupported_format: "The document type or profile is not supported.",
  unmappable_document: "The document could not be mapped to the v1 schema of its document type.",
  unreadable_pdf: "The PDF is damaged, encrypted or unreadable.",
  missing_xml: "The PDF contains no embedded billing XML.",
  ambiguous_xml: "The PDF contains more than one possible billing document.",
};

type DocumentErrorCode = keyof typeof documentErrors;
type ParseErrorCode = DocumentErrorCode | (typeof uploadErrors)[413]["code"];

export const documentErrorCodes = Object.keys(documentErrors) as [
  DocumentErrorCode,
  ...DocumentErrorCode[],
];

export function isParseErrorCode(value: string): value is ParseErrorCode {
  return value === uploadErrors[413].code || Object.hasOwn(documentErrors, value);
}

export class ParseFailure extends UserFacingError {
  readonly status: 413 | 422;

  constructor(readonly code: ParseErrorCode) {
    super(code === "file_too_large" ? uploadErrors[413].message : documentErrors[code]);
    this.status = code === "file_too_large" ? 413 : 422;
  }
}
