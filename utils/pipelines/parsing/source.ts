import { withPdfWorker } from "./pdf-workers";
import { hasPdfHeader, isPdfDocument } from "@peppol/utils/pdf-validation";
import { isParseErrorCode, ParseFailure } from "@peppol/utils/pipelines/parsing/errors";
import { MAX_FILE_BYTES } from "@peppol/utils/pipelines/parsing/limits";
import { inspectXml, looksLikeXml } from "@peppol/utils/pipelines/parsing/xml";

const MAX_WORKER_BYTES = 768 * 1024 * 1024;
const MAX_WORKER_MS = 10_000;

async function embeddedBillingXml(bytes: Uint8Array) {
  const worker = Bun.spawn({
    cmd: [
      "prlimit",
      "--core=0",
      `--data=${MAX_WORKER_BYTES}`,
      `--as=${2 * MAX_WORKER_BYTES}`,
      "--cpu=8",
      process.execPath,
      "--no-env-file",
      "--smol",
      import.meta.dir + "/pdf-worker.ts",
    ],
    env: { PATH: process.env.PATH },
    stdin: new Blob([bytes]),
    stdout: "pipe",
    stderr: "ignore",
    timeout: MAX_WORKER_MS,
    killSignal: "SIGKILL",
  });
  let result: string;
  try {
    result = await new Response(worker.stdout).text();
  } finally {
    // A failed read must keep its slot until the child has terminated.
    await worker.exited;
  }
  const exit = worker.exitCode;
  if (worker.signalCode === "SIGKILL" || worker.signalCode === "SIGXCPU") {
    throw new ParseFailure("file_too_large");
  }
  if (exit !== 0) throw new Error(`PDF extraction failed (${worker.signalCode ?? exit})`);
  if (isParseErrorCode(result)) throw new ParseFailure(result);
  const boundary = result.indexOf("\n");
  const kind = result.slice(0, boundary);
  if (boundary < 0 || (kind !== "hybrid" && kind !== "pdf")) {
    throw new Error("Unexpected PDF extraction result");
  }
  return { xml: result.slice(boundary + 1), kind, cii: true } as const;
}

export async function readDocumentSource(bytes: Uint8Array) {
  if (bytes.length > MAX_FILE_BYTES) throw new ParseFailure("file_too_large");
  if (looksLikeXml(bytes)) {
    const source = inspectXml(bytes);
    if (!source?.supported) throw new ParseFailure("unsupported_format");
    return { ...source, kind: "xml" as const };
  }
  if (!hasPdfHeader(bytes)) throw new ParseFailure("unsupported_format");
  if (!isPdfDocument(bytes)) throw new ParseFailure("unreadable_pdf");
  return withPdfWorker(() => embeddedBillingXml(bytes));
}
