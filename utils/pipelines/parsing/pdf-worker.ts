import { getDocumentProxy } from "unpdf";
import { ParseFailure } from "@peppol/utils/pipelines/parsing/errors";
import { readHybridMetadata } from "@peppol/utils/pipelines/parsing/hybrid";
import { inspectXml, looksLikeXml } from "@peppol/utils/pipelines/parsing/xml";
import { MAX_FILE_BYTES, MAX_EMBEDDED_FILES } from "@peppol/utils/pipelines/parsing/limits";

async function selectBillingXml(pdf: Awaited<ReturnType<typeof getDocumentProxy>>) {
  const { metadata } = await pdf.getMetadata();
  const xmp: string = metadata?.getRaw() ?? "";
  let size = Buffer.byteLength(xmp);
  if (size > MAX_FILE_BYTES) throw new ParseFailure("file_too_large");
  const identity = readHybridMetadata(xmp);
  if (identity === "unsupported") throw new ParseFailure("unsupported_format");
  const attachments = await pdf.getAttachments();
  if (!attachments?.size) throw new ParseFailure("missing_xml");
  if (attachments.size > MAX_EMBEDDED_FILES) throw new ParseFailure("file_too_large");
  let candidate: ReturnType<typeof inspectXml> = null;
  let filename = "";
  let malformed = false;
  for (const [id, file] of attachments) {
    const content = await pdf.getAttachmentContent(id);
    if (!content) throw new ParseFailure("unreadable_pdf");
    size += content.byteLength;
    if (size > MAX_FILE_BYTES) throw new ParseFailure("file_too_large");
    if (!looksLikeXml(content) && !/\.xml$/i.test(file.filename)) continue;
    let parsed;
    try {
      parsed = inspectXml(content);
    } catch (error) {
      if (!(error instanceof ParseFailure) || error.code !== "malformed_xml") throw error;
      malformed = true;
      continue;
    }
    if (!parsed) continue;
    if (candidate) throw new ParseFailure("ambiguous_xml");
    candidate = parsed;
    filename = file.filename;
  }
  if (!candidate) throw new ParseFailure(malformed ? "malformed_xml" : "missing_xml");
  if (!candidate.supported || !candidate.cii) throw new ParseFailure("unsupported_format");
  return { xml: candidate.xml, kind: identity?.filename === filename ? "hybrid" : "pdf" };
}

async function extract() {
  const bytes = await Bun.stdin.bytes();
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  try {
    return await selectBillingXml(pdf);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

try {
  const { kind, xml } = await extract();
  await Bun.write(Bun.stdout, kind + "\n" + xml);
} catch (error) {
  if (error instanceof ParseFailure) {
    await Bun.write(Bun.stdout, error.code);
  } else if (
    error instanceof Error &&
    /out of memory|array buffer allocation failed/i.test(error.message)
  ) {
    await Bun.write(Bun.stdout, "file_too_large");
  } else if (
    error instanceof Error &&
    [
      "PasswordException",
      "InvalidPDFException",
      "UnknownErrorException",
      "FormatError",
      "MissingPDFException",
    ].includes(error.name)
  ) {
    await Bun.write(Bun.stdout, "unreadable_pdf");
  } else {
    process.exitCode = 1;
  }
}
