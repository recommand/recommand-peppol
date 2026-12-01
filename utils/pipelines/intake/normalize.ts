import { z } from "zod";
import { UNIT_CODES } from "@peppol/utils/unit-codes";
import { cleanEnterpriseNumber, cleanVatNumber } from "@peppol/utils/util";

const VALID_UNIT_CODES = new Set(UNIT_CODES.map((unit) => unit.code));

/** Whether a value is a UN/ECE Recommendation 20 unit code. */
export function isUnitCode(value: string) {
  return VALID_UNIT_CODES.has(value);
}

/** A unit code in another case, such as "kgm", in the case of the code. Another value stays, so the check reports it. */
function unitCode(value: string) {
  const code = value.trim().toUpperCase();
  return VALID_UNIT_CODES.has(code) ? code : value;
}

const NORMALIZERS: Record<string, (value: string) => string | null | undefined> = {
  enterpriseNumber: cleanEnterpriseNumber,
  vatNumber: cleanVatNumber,
  unitCode,
};

/**
 * A placeholder that a model can write for a value that is not printed, such as
 * `<UNKNOWN>` or `N/A`. No document prints it as a value, so it becomes empty, as the
 * UBL parser writes a value that a received document leaves out.
 */
const PLACEHOLDER = /^\s*(<[^<>]*>|n\/a)\s*$/i;

/**
 * Write the values of an extracted document in the form that the formats require, where
 * the document prints them in another form: a registration or VAT number with dots or
 * spaces, and a unit code in lower case. Generic: it reads only field names
 * that every document type uses with the same meaning. The type can add its own
 * normalization (`aiIntake.normalize`).
 */
export function normalizeExtractedDocument(value: unknown, key?: string): unknown {
  if (typeof value === "string") {
    if (PLACEHOLDER.test(value)) {
      return "";
    }
    return key && NORMALIZERS[key] ? NORMALIZERS[key](value) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeExtractedDocument(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const normalized = Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, normalizeExtractedDocument(item, name)]),
  );
  return key === "standardId" ? withPlainGtin(normalized) : normalized;
}

/** The ICD scheme of a GTIN (EAN). */
const GTIN_SCHEME = "0160";

/**
 * A standard identifier with a GTIN as digits only. A document can print a GTIN with
 * dots or spaces, such as "5.411781.003350"; the formats require the digits.
 */
function withPlainGtin(standardId: Record<string, unknown>) {
  const { scheme, identifier } = standardId;
  if (scheme !== GTIN_SCHEME || typeof identifier !== "string" || !/^[\d\s.\-]+$/.test(identifier)) {
    return standardId;
  }
  return { ...standardId, identifier: identifier.replace(/\D/g, "") };
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.every(isEmpty);
  if (typeof value === "object") return Object.values(value).every(isEmpty);
  return false;
}

/** A schema without its wrappers, and whether a wrapper lets the value be left out. */
function unwrap(schema: z.ZodTypeAny): { base: z.ZodTypeAny; optional: boolean } {
  let base = schema;
  let optional = false;
  for (;;) {
    if (base instanceof z.ZodOptional || base instanceof z.ZodNullable) {
      optional = true;
      base = base.unwrap();
    } else if (base instanceof z.ZodDefault) {
      base = base.removeDefault();
    } else if (base instanceof z.ZodEffects) {
      base = base.innerType();
    } else {
      return { base, optional };
    }
  }
}

/**
 * What a null in a field becomes when the field does not accept null: an optional field is
 * left out, and a required text becomes empty. Any other null stays, so the schema reports it.
 */
function withoutNull(schema: z.ZodTypeAny): "keep" | "omit" | "empty" {
  let current = schema;
  let optional = false;
  for (;;) {
    if (current instanceof z.ZodNullable || current instanceof z.ZodNull || current instanceof z.ZodAny || current instanceof z.ZodUnknown) {
      return "keep";
    }
    if (current instanceof z.ZodOptional) {
      optional = true;
      current = current.unwrap();
    } else if (current instanceof z.ZodDefault) {
      current = current.removeDefault();
    } else if (current instanceof z.ZodEffects) {
      current = current.innerType();
    } else {
      break;
    }
  }
  if (optional) {
    return "omit";
  }
  return current instanceof z.ZodString ? "empty" : "keep";
}

/**
 * The document without the optional objects that state nothing, read from the type's
 * schema. Generic: it reads nothing but the schema. The schema refuses such an object (a period needs a date, a VAT entry its
 * category and rate, a referenced party a name or an identifier), and a model can write
 * one for a value that the document does not print. A required object, such as a party
 * that the type requires, stays, so the schema still reports it.
 *
 * A null that the field does not accept is not a value: an optional field is left out,
 * and a required text becomes empty, as the extraction rules ask for a required text that
 * is not printed, such as the name of the recipient of a delivery.
 */
export function withoutEmptyObjects(value: unknown, schema: z.ZodTypeAny): unknown {
  const { base, optional } = unwrap(schema);
  if (base instanceof z.ZodArray) {
    return Array.isArray(value) ? value.map((item) => withoutEmptyObjects(item, base.element)) : value;
  }
  if (!(base instanceof z.ZodObject) || !value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  if (optional && isEmpty(value)) {
    return null;
  }
  const shape = base.shape as Record<string, z.ZodTypeAny>;
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, item]) => {
      const field = shape[name];
      if (!field) {
        return [[name, item]];
      }
      const ifNull = item === null ? withoutNull(field) : "keep";
      if (ifNull === "omit") {
        return [];
      }
      return [[name, ifNull === "empty" ? "" : withoutEmptyObjects(item, field)]];
    }),
  );
}
