import type { JSONSchema7 } from "ai";
import { z } from "zod";
import { createSchema } from "zod-openapi";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";

/** Fields a model must not fill: they are not printed on the document. */
const OMITTED_FIELDS = ["attachments"];

export const EXTRACTION_FINDING_CODES = ["uncertain_value", "missing_value"] as const;

/** What the extraction model returns for one PDF. */
export type ExtractionOutput = {
  document: unknown;
  findings: { pointer: string; code: (typeof EXTRACTION_FINDING_CODES)[number]; message: string }[];
  multipleDocuments: boolean;
};

/**
 * The unit codes that business documents use most, which the model reads in the
 * description of each unitCode. A model knows what a printed unit means in any language;
 * it needs the codes. A code whose name does not say when to use it gets an explanation:
 * C62 is "unit" in the code list. Another valid code is allowed.
 */
export const COMMON_UNIT_CODES: Record<string, string> = {
  H87: "piece: one counted item",
  C62: "one: a count without a named unit, such as \"20x\"",
  SET: "set",
  PR: "pair",
  DZN: "dozen",
  XBX: "box, also a small box",
  XCT: "carton or case",
  XPK: "package of a kind that is not named",
  XBG: "bag or sack",
  XCR: "crate",
  XPX: "pallet",
  LR: "layer of a pallet",
  GRM: "gram",
  KGM: "kilogram",
  TNE: "tonne (1000 kg)",
  MLT: "millilitre",
  LTR: "litre",
  CMT: "centimetre",
  MTR: "metre",
  KMT: "kilometre",
  MTK: "square metre",
  MTQ: "cubic metre",
  MIN: "minute",
  HUR: "hour",
  DAY: "day",
  WEE: "week",
  MON: "month",
  ANN: "year",
  KWH: "kilowatt hour",
  E34: "gigabyte",
  E35: "terabyte",
  P1: "percent",
  LS: "lump sum: one fixed amount for a whole service, fee or job",
};

const UNIT_CODE_DESCRIPTION = `The UN/ECE Recommendation 20 or 21 code for the meaning of the printed unit, in any language. The common codes: ${Object.entries(
  COMMON_UNIT_CODES,
)
  .map(([code, meaning]) => `${code} = ${meaning}`)
  .join("; ")}. Another valid code is allowed. Leave it out only when the document gives no unit for the quantity.`;

/** The schema with the common unit codes in the description of each unitCode. */
function withUnitCodes(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withUnitCodes);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key === "properties" && item && typeof item === "object" && "unitCode" in item) {
        const properties = withUnitCodes(item) as Record<string, Record<string, unknown>>;
        return [key, { ...properties, unitCode: { ...properties.unitCode, description: UNIT_CODE_DESCRIPTION } }];
      }
      return [key, withUnitCodes(item)];
    }),
  );
}

/** Examples help a reader of the API, but they would only be copied by a model. */
function withoutExamples(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutExamples);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "examples" && key !== "example")
        .map(([key, item]) => [key, withoutExamples(item)]),
    );
  }
  return value;
}

const cache = new Map<string, JSONSchema7>();

/**
 * The JSON schema of the extraction output for a document type: the type's own
 * document schema, without the fields a model must not fill, next to the findings
 * and the multiple-documents flag. Generic: it reads nothing but the document schema,
 * whose descriptions become the descriptions the model reads.
 */
export function extractionSchema(documentType: AnyDocumentType): JSONSchema7 {
  const cached = cache.get(documentType.key);
  if (cached) {
    return cached;
  }
  const schema = documentType.documentSchema;
  const documentSchema =
    schema instanceof z.ZodObject
      ? schema.omit(Object.fromEntries(OMITTED_FIELDS.map((field) => [field, true])))
      : schema;
  const { schema: document, components } = createSchema(documentSchema, {
    schemaType: "input",
    componentRefPath: "#/$defs/",
  });
  const result = withUnitCodes(withoutExamples({
    type: "object",
    additionalProperties: false,
    required: ["document", "findings", "multipleDocuments"],
    properties: {
      document,
      findings: {
        type: "array",
        description: "Every value that is printed but not legible with certainty, and every expected value that is not printed.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["pointer", "code", "message"],
          properties: {
            pointer: {
              type: "string",
              description: "JSON Pointer into `document` to the field concerned, for example /invoiceNumber.",
            },
            code: {
              type: "string",
              enum: [...EXTRACTION_FINDING_CODES],
              description: "uncertain_value: the value is printed but could be read wrongly. missing_value: the value is not printed.",
            },
            message: { type: "string", description: "One sentence that explains the finding." },
          },
        },
      },
      multipleDocuments: {
        type: "boolean",
        description: "True when the file contains more than one business document, for example two invoices.",
      },
    },
    $defs: components ?? {},
  })) as JSONSchema7;
  cache.set(documentType.key, result);
  return result;
}

/** One range of pages in the answer of the split model: a business document, or other pages. */
export type SplitModelRange = { firstPage: number; lastPage: number; kind: "document" | "other"; description: string };

/** A page whose text is not upright, with the clockwise turn in degrees that makes it upright. */
export type SplitModelRotation = { page: number; rotation: number };

/** What the split model returns for one PDF. */
export type SplitOutput = { ranges: SplitModelRange[]; uncertain: boolean; rotatedPages?: SplitModelRotation[] };

/** The JSON schema of the split output: the ranges of pages of the PDF, in page order. */
export const SPLIT_SCHEMA: JSONSchema7 = {
  type: "object",
  additionalProperties: false,
  required: ["ranges", "uncertain", "rotatedPages"],
  properties: {
    ranges: {
      type: "array",
      description: "The ranges of pages of the PDF, in page order. Each page is in exactly one range.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["firstPage", "lastPage", "kind", "description"],
        properties: {
          firstPage: { type: "integer", description: "The first page of the range, counting from 1." },
          lastPage: { type: "integer", description: "The last page of the range, included." },
          kind: {
            type: "string",
            enum: ["document", "other"],
            description: "document: one business document with all its pages. other: pages that belong to no business document.",
          },
          description: { type: "string", description: "A short description, for example: Invoice 2026-014 from Acme." },
        },
      },
    },
    uncertain: {
      type: "boolean",
      description: "True when you cannot tell where one document ends and the next starts.",
    },
    rotatedPages: {
      type: "array",
      description: "Each page whose text is not upright. Leave out a page whose text is upright.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["page", "rotation"],
        properties: {
          page: { type: "integer", description: "The page, counting from 1." },
          rotation: {
            type: "integer",
            enum: [90, 180, 270],
            description: "The clockwise turn in degrees that makes the text of the page upright.",
          },
        },
      },
    },
  },
};
