import type { Finding } from "@peppol/types/intake";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { documentInput, readingTier } from "../document-input";
import { MEDIA_TYPES } from "../file-kind";
import { INTAKE_MODEL_IDS } from "../models/config";
import { extractWithModel, getIntakeLanguageModel } from "../models/llm";
import type { ExtractionOutput } from "../schemas";
import { failure, type Stage } from "../types";
import { withAttempt } from "./attempt";

/** A pointer into the document. A model can start it with the `document` property of its output. */
function documentPointer(pointer: string) {
  const absolute = pointer.startsWith("/") ? pointer : `/${pointer}`;
  return absolute === "/document" || absolute.startsWith("/document/") ? absolute.slice("/document".length) : absolute;
}

/** The model's findings as document findings, which point into the document's content. */
export function extractionFindings(findings: ExtractionOutput["findings"]): Finding[] {
  return (findings ?? []).map((finding) => ({
    code: finding.code,
    severity: "warning",
    scope: "extraction",
    message: finding.message,
    pointer: `/content${documentPointer(finding.pointer)}`,
  }));
}

/** Extract the content of the detected type from the PDF or the text, with the type's schema as structured output. */
export const extractStage: Stage = {
  name: "extract",
  applies: (context) => context.checkpoints.structured?.method === null,
  async run(context) {
    const documentType = getDocumentType(context.checkpoints.classify!.type)!;
    const tier = readingTier(context);
    const model = getIntakeLanguageModel(tier);
    if (!model) {
      throw new Error(`No extraction model is configured (${tier})`);
    }
    const input = await documentInput(context);
    const call = { stage: "extract", purpose: "extract", model: INTAKE_MODEL_IDS[tier] } as const;
    const { output, model: modelId } = await withAttempt(context, call, () =>
      extractWithModel({
        model,
        input,
        documentType,
        company: context.company,
        direction: context.importRow.direction,
        purpose: "extract",
        tier,
      }),
    );
    if (output.multipleDocuments) {
      return {
        failure: failure(
          "multiple_messages_detected",
          context.documentFile.mediaType === MEDIA_TYPES.pdf
            ? "The PDF contains more than one document, and they could not be separated. Upload each document as a separate file."
            : "The file contains more than one document. Send each document as a separate file.",
        ),
      };
    }
    return { checkpoint: { document: output.document, findings: extractionFindings(output.findings), model: modelId } };
  },
};
