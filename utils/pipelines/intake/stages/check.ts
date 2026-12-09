import { addDocumentFindings, getImportResults } from "@peppol/data/imports/results";
import type { Discrepancy, Failure, Finding, Issue } from "@peppol/types/intake";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";
import type { z } from "zod";
import {
  ambiguousDateFindings,
  checkFindings,
  discrepancies,
  extractionIssues,
  issueFinding,
  minimumEvidenceIssues,
  normalizeExtraction,
  reconcileExtraction,
  repairHint,
} from "../checks";
import { MISSING_NUMBER, MISSING_PAYABLE_AMOUNT, MISSING_SENDER, minimumEvidence, partiesInPlace } from "../checks/common";
import { documentInput, isScan, readingTier } from "../document-input";
import { MEDIA_TYPES } from "../file-kind";
import { extractWithModel, getIntakeLanguageModel } from "../models/llm";
import { INTAKE_MODEL_IDS, type IntakeModelTier, MAX_REPAIR_CALLS } from "../models/config";
import { type Checkpoints, failure, type ResultContext, type Stage, type StageOutcome } from "../types";
import { withAttempt } from "./attempt";
import { extractionFindings } from "./extract";

function schemaIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    code: issue.code,
    message: issue.message,
    pointer: `/content/${issue.path.join("/")}`,
  }));
}

function sameValue(a: string | null, b: string | null) {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * A PDF whose document (extracted, or parsed from the XML it embeds) is a document an XML
 * file of the same import already produced is the same message in another representation:
 * it is not published again. When their totals differ, the published document says so.
 */
async function sameAsParsedXml(
  context: ResultContext,
  documentType: AnyDocumentType,
  document: unknown,
): Promise<boolean> {
  const number = documentType.extractDocumentNumber(document);
  const sender = documentType.extractCounterparties(document).senderName;
  const results = await getImportResults(context.importRow.id);
  for (const other of results) {
    const structured = (other.checkpoints as Checkpoints).structured;
    if (other.id === context.result.id || structured?.method !== "parsed" || structured.type !== documentType.key) {
      continue;
    }
    if (
      !sameValue(number, documentType.extractDocumentNumber(structured.document)) ||
      !sameValue(sender, documentType.extractCounterparties(structured.document).senderName)
    ) {
      continue;
    }
    const totals = (value: unknown) => JSON.stringify((value as { totals?: unknown })?.totals ?? null);
    if (other.documentId && totals(document) !== totals(structured.document)) {
      await addDocumentFindings(other.documentId, [
        {
          code: "conflicting_representation",
          severity: "warning",
          scope: "business",
          message: `The PDF ${context.documentFile.filename} of the same import shows other totals for this document.`,
          pointer: "/content/totals",
        },
      ]);
    }
    return true;
  }
  return false;
}

const IGNORED_REPRESENTATION = "Another representation of a document published from XML";

/**
 * An extracted document that can be published: parsed, with the values its type
 * corrected, what still does not add up, and the values that are wrong in another way.
 */
type Accepted = { document: unknown; corrections: Finding[]; discrepancies: Discrepancy[]; issues: Issue[] };

/** How many problems the model could still correct in an accepted document. */
function problemCount(verdict: Accepted) {
  return verdict.discrepancies.length + verdict.issues.length;
}

/**
 * An output that does not parse, or does not show the minimum evidence. `unread` marks an
 * output without the items that the type requires, such as the lines of an order: the
 * model did not read the document, so there is nothing to repair.
 */
type Rejected = { failure: Failure; repairHints: string[] | null; unread?: boolean };

type Verdict = Accepted | { ignored: string } | Rejected;

/** Whether a schema issue is a list that the document requires, missing or empty. */
function isRequiredListMissing(issue: z.ZodIssue) {
  if (issue.path.length !== 1) {
    return false;
  }
  return (
    (issue.code === "too_small" && issue.type === "array") ||
    (issue.code === "invalid_type" && issue.expected === "array" && (issue.received === "undefined" || issue.received === "null"))
  );
}

/**
 * What an extracted document is worth: it must parse with the type's schema and show
 * the minimum evidence, or it cannot be published. `repairHints` tell the model what to
 * correct; a document without its number is not repaired, because the model must not
 * invent one. A missing sender or amount to pay is repaired: the document prints who sent
 * it and what it asks to pay. A document whose values contradict each other can be published,
 * but it is first sent back to the model with its discrepancies. Parties that the model
 * swapped are put in place first (`partiesInPlace`).
 */
async function verify(context: ResultContext, documentType: AnyDocumentType, candidate: unknown): Promise<Verdict> {
  const normalized = normalizeExtraction(documentType, candidate);
  // A document without its number is not repaired, also when it does not parse: a
  // repair that asks for the number makes the model invent one.
  if (isObject(normalized)) {
    const unnumbered = minimumEvidence(documentType, normalized).filter((issue) => issue.code === MISSING_NUMBER);
    if (unnumbered.length > 0) {
      return {
        failure: { ...failure("insufficient_evidence", "The document does not show enough to identify it."), issues: unnumbered },
        repairHints: null,
      };
    }
  }
  const parsed = documentType.documentSchema.safeParse(normalized);
  if (!parsed.success) {
    return {
      failure: {
        ...failure("extraction_invalid", "The extracted content does not match the document type."),
        issues: schemaIssues(parsed.error),
      },
      repairHints: parsed.error.issues.map((issue) => `${issue.path.join(".") || "document"}: ${issue.message}`),
      unread: parsed.error.issues.some(isRequiredListMissing),
    };
  }
  const direction = context.importRow.direction;
  const placed = partiesInPlace(documentType, parsed.data, context.company, direction);
  const missing = minimumEvidenceIssues(documentType, placed.document);
  if (missing.length > 0) {
    // A sender or an amount to pay that the model did not read is a misreading, which a
    // repair can correct: the document prints who sent it and its total. Another missing
    // value is not repaired.
    const hints: Record<string, string> = {
      [MISSING_SENDER]:
        direction === "outgoing"
          ? `document: The name of the party that sends the document is missing. Read it from the document. ${context.company.name} issued the document, so it is the sender.`
          : `document: The name of the party that sends the document is missing. Read it from the document. ${context.company.name} received the document, so it is not the sender.`,
      [MISSING_PAYABLE_AMOUNT]:
        "totals: The totals are missing. Copy the totals that the document prints: the total without VAT in taxExclusiveAmount, the total with VAT in taxInclusiveAmount and the amount to pay in payableAmount. A single printed total of a document without VAT is all three. Never add up the lines for them.",
    };
    const repairable = missing.every((issue) => hints[issue.code]);
    return {
      failure: { ...failure("insufficient_evidence", "The document does not show enough to identify it."), issues: missing },
      repairHints: repairable ? [...new Set(missing.map((issue) => hints[issue.code]!))] : null,
    };
  }
  if (await sameAsParsedXml(context, documentType, placed.document)) {
    return { ignored: IGNORED_REPRESENTATION };
  }
  const { document, findings: reconciled } = reconcileExtraction(documentType, placed.document);
  return {
    document,
    corrections: [...placed.findings, ...reconciled],
    discrepancies: discrepancies(documentType, document),
    issues: extractionIssues(documentType, document, context.checkpoints.text?.text),
  };
}

function isAccepted(verdict: Verdict): verdict is Accepted {
  return "document" in verdict;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Two outputs with the same content. */
function sameOutput(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Read the document again with a model of the tier: a repair of the previous output, or a new reading. */
async function readAgain(
  context: ResultContext,
  documentType: AnyDocumentType,
  tier: IntakeModelTier,
  repair?: { previous: unknown; issues: string[] },
) {
  const model = getIntakeLanguageModel(tier);
  if (!model) {
    throw new Error(`No ${tier} extraction model is configured`);
  }
  const input = await documentInput(context);
  const purpose = repair ? "repair" : "reread";
  const { output } = await withAttempt(context, { stage: "check", purpose, model: INTAKE_MODEL_IDS[tier] }, () =>
    extractWithModel({
      model,
      input,
      documentType,
      company: context.company,
      direction: context.importRow.direction,
      repair,
      tier,
      purpose,
    }),
  );
  await context.progress();
  return { document: output.document, findings: extractionFindings(output.findings) };
}

/**
 * Whether the escalation model reads the document again: a PDF with a text layer whose
 * quantity of a line the standard model was not sure of. A quantity can be read with the
 * unit of another amount, such as 176 pallets for "1 Pallet (176)". The escalation model
 * already read a scan.
 */
function needsSecondRead(context: ResultContext, findings: Finding[]) {
  return (
    context.documentFile.mediaType === MEDIA_TYPES.pdf &&
    !isScan(context) &&
    findings.some(
      (finding) =>
        finding.code === "uncertain_value" &&
        finding.pointer?.startsWith("/content/lines/") &&
        /quantity$/i.test(finding.pointer),
    )
  );
}

/** The values of a line that tell the reading of its row: its quantities and its article numbers. */
function rowValues(line: unknown): Record<string, string> {
  if (!isObject(line)) {
    return {};
  }
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(line)) {
    if (!/quantity$/i.test(key) && key !== "sellersId" && key !== "buyersId") {
      continue;
    }
    if (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) {
      const number = Number(value);
      values[key] = Number.isFinite(number) ? String(number) : String(value).trim().toLowerCase();
    }
  }
  return values;
}

/**
 * Where two readings of the lines of a document disagree: the number of lines, or a
 * quantity or article number of a line. Each is an error finding of the published
 * document, so a person checks it against the PDF.
 */
function lineDisagreements(first: unknown, second: unknown): Finding[] {
  const linesOf = (document: unknown) => (isObject(document) && Array.isArray(document.lines) ? document.lines : []);
  const [a, b] = [linesOf(first), linesOf(second)];
  const finding = (pointer: string, message: string): Finding => ({
    code: "readings_disagree",
    severity: "error",
    scope: "extraction",
    message,
    pointer: `/content${pointer}`,
  });
  if (a.length !== b.length) {
    return [
      finding(
        "/lines",
        `Two readings of the PDF found ${a.length} and ${b.length} lines. Make sure that the lines agree with the PDF.`,
      ),
    ];
  }
  return b.flatMap((line, index) => {
    const [before, after] = [rowValues(a[index]), rowValues(line)];
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => before[key] !== after[key])
      .map((key) =>
        finding(
          `/lines/${index}/${key}`,
          `Two readings of the PDF give ${before[key] ?? "no value"} and ${after[key] ?? "no value"} for this value. Make sure that it agrees with the PDF.`,
        ),
      );
  });
}

/** What the model must correct in its output, or null when there is nothing it can correct. */
function repairHintsOf(verdict: Verdict): string[] | null {
  if ("failure" in verdict) {
    return verdict.repairHints;
  }
  if (isAccepted(verdict) && problemCount(verdict) > 0) {
    return [...verdict.discrepancies.map(repairHint), ...verdict.issues.map(repairHint)];
  }
  return null;
}

/**
 * Verify the extracted document. While the model can correct it, ask it to, at most
 * `MAX_REPAIR_CALLS` times: each call gets the latest output and its problems. The first
 * repair uses the standard model; an output that still does not parse after it goes to
 * the escalation model. A scan is read and repaired by the escalation model only. An
 * output without the lines that its type requires is not repaired: the escalation model
 * reads the document again, without the output, once. When a model writes the same
 * output again, it is not asked again. Of the outputs that can be published, the one with
 * the fewest problems is kept, the latest of them on a tie: a repair can make a document
 * worse.
 *
 * A PDF with a text layer whose quantities the standard model was not sure of is read
 * again by the escalation model. Its reading is published, with an error finding where the
 * two readings disagree.
 */
async function verifyExtraction(
  context: ResultContext,
  documentType: AnyDocumentType,
): Promise<{ verdict: Verdict; findings: Finding[] }> {
  const extracted = context.checkpoints.extract!;
  let document = extracted.document;
  let findings = extracted.findings;
  let verdict = await verify(context, documentType, document);
  let best = isAccepted(verdict) ? { verdict, findings } : null;
  const first = readingTier(context);
  let escalated = first === "escalation";
  let previousTier = first;
  let reread = false;
  for (let call = 0; call < MAX_REPAIR_CALLS; call++) {
    const repairHints = repairHintsOf(verdict);
    if (!repairHints) {
      break;
    }
    const previous = document;
    // An output without the lines that its type requires is not a reading of the
    // document. A repair that asks for lines makes the model make a line of each row, also
    // of a row that orders nothing, so the escalation model reads the document again.
    const unread: boolean = !reread && "failure" in verdict && verdict.unread === true;
    const tier: IntakeModelTier =
      first === "escalation" || unread || (call > 0 && "failure" in verdict) ? "escalation" : "standard";
    escalated ||= tier === "escalation";
    reread ||= unread;
    ({ document, findings } = await readAgain(
      context,
      documentType,
      tier,
      unread ? undefined : { previous, issues: repairHints },
    ));
    verdict = await verify(context, documentType, document);
    if (isAccepted(verdict) && (!best || problemCount(verdict) <= problemCount(best.verdict as Accepted))) {
      best = { verdict, findings };
    }
    // A model that repairs its own output and gives it back unchanged gives the same answer
    // to the same question again. An output of the standard model that does not parse still
    // goes to the escalation model.
    if (!unread && tier === previousTier && sameOutput(previous, document) && !("failure" in verdict && tier === "standard")) {
      break;
    }
    previousTier = tier;
  }
  if ("ignored" in verdict || !best) {
    return { verdict, findings };
  }
  if (!escalated && needsSecondRead(context, best.findings)) {
    const second = await readAgain(context, documentType, "escalation");
    const secondVerdict = await verify(context, documentType, second.document);
    if (isAccepted(secondVerdict)) {
      return {
        verdict: secondVerdict,
        findings: [...second.findings, ...lineDisagreements(best.verdict.document, secondVerdict.document)],
      };
    }
  }
  return best;
}

async function check(context: ResultContext): Promise<StageOutcome> {
  const structured = context.checkpoints.structured;
  const parsed = structured?.method === "parsed" ? structured : null;
  const documentType = getDocumentType(parsed ? parsed.type : context.checkpoints.classify!.type)!;

  if (parsed) {
    // A hybrid PDF can repeat an XML file of the same import that its text did not prove it shows.
    if (parsed.xmlFileId !== context.documentFile.id && (await sameAsParsedXml(context, documentType, parsed.document))) {
      return { ignored: IGNORED_REPRESENTATION };
    }
    // Received XML is recorded like a document received over Peppol: the publish stage
    // validates it and records the result, also when it is invalid.
    return {
      checkpoint: {
        document: parsed.document,
        findings: checkFindings(documentType, parsed.document, context.company, context.importRow.direction),
      },
    };
  }

  const { verdict, findings } = await verifyExtraction(context, documentType);
  if ("ignored" in verdict) {
    return verdict;
  }
  if ("failure" in verdict) {
    return { failure: verdict.failure };
  }
  // A type whose documents can have no number, such as an order form on paper, is
  // published without one; a person sees that it has none.
  const withoutNumber: Finding[] = documentType.extractDocumentNumber(verdict.document)
    ? []
    : [{ code: "missing_document_number", severity: "warning", scope: "business", message: "The document has no number." }];
  return {
    checkpoint: {
      document: verdict.document,
      findings: [
        ...findings,
        ...withoutNumber,
        ...verdict.corrections,
        ...verdict.issues.map(issueFinding),
        ...ambiguousDateFindings(verdict.document, context.checkpoints.text?.text, findings),
        ...checkFindings(documentType, verdict.document, context.company, context.importRow.direction),
      ],
    },
  };
}

/**
 * Check the document before publication: schema, minimum evidence and the type's
 * consistency check. An extracted document is not validated against the rules of a
 * format: it was never a message in a format, and a model that is asked to satisfy
 * such rules invents the values they require.
 */
export const checkStage: Stage = { name: "check", run: check };
