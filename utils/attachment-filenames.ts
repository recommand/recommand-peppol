/**
 * Attachment file names come from whoever sent the document, so any Peppol
 * participant chooses them. Before one becomes the name of a file we hand out,
 * such as an entry in a zip, it is reduced to a single safe path segment: no
 * directories, no `..`, no control or invisible formatting characters, and
 * nothing Windows refuses or treats specially. The original name stays
 * available, unchanged, in the parsed document.
 */

const MAX_FILENAME_LENGTH = 150;
const MAX_EXTENSION_LENGTH = 16;

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

const EXTENSIONS_BY_MIME_CODE: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "text/csv": ".csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/xml": ".xml",
  "text/xml": ".xml",
};

/**
 * The last path segment of `filename`, made safe to write to disk on any
 * common operating system. Null when nothing usable is left.
 */
export function sanitizeAttachmentFilename(
  filename: string | null | undefined
): string | null {
  if (typeof filename !== "string") {
    return null;
  }

  let name = filename.normalize("NFC");
  name = name.split(/[\\/]/).pop() ?? "";
  name = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
  name = name.replace(/[<>:"|?*]/g, "_");
  name = name.replace(/^[\s.]+/u, "").replace(/[\s.]+$/u, "");

  if (!name) {
    return null;
  }

  const firstSegment = name.split(".")[0]!.trim();
  if (WINDOWS_RESERVED_NAMES.test(firstSegment)) {
    name = `_${name}`;
  }

  return truncateFilename(name);
}

function truncateFilename(name: string): string {
  const characters = Array.from(name);
  if (characters.length <= MAX_FILENAME_LENGTH) {
    return name;
  }

  const { extension } = splitExtension(name);
  const extensionCharacters = Array.from(extension);
  const keptExtension =
    extensionCharacters.length <= MAX_EXTENSION_LENGTH ? extension : "";
  const stemLength = MAX_FILENAME_LENGTH - Array.from(keptExtension).length;

  return characters.slice(0, stemLength).join("").replace(/[\s.]+$/u, "") + keptExtension;
}

function splitExtension(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    return { stem: name, extension: "" };
  }
  return { stem: name.slice(0, dot), extension: name.slice(dot) };
}

export function extensionForMimeCode(mimeCode: string | null | undefined): string {
  if (!mimeCode) {
    return "";
  }
  return EXTENSIONS_BY_MIME_CODE[mimeCode.toLowerCase()] ?? "";
}

/**
 * Hands out the file names for a document's attachments within one package.
 * Each name is sanitized, falls back to `attachment-<n>` with an extension
 * for its MIME code when nothing usable is left, and never repeats a name
 * already taken in the package, ignoring case, so one attachment cannot
 * overwrite another or a file the package itself adds.
 */
export function createAttachmentFilenameAllocator(reservedNames: Iterable<string>) {
  const taken = new Set(Array.from(reservedNames, (name) => name.toLowerCase()));
  let position = 0;

  return (attachment: {
    filename?: string | null;
    mimeCode?: string | null;
  }): string => {
    position += 1;
    const base =
      sanitizeAttachmentFilename(attachment.filename) ??
      `attachment-${position}${extensionForMimeCode(attachment.mimeCode)}`;

    let candidate = base;
    const { stem, extension } = splitExtension(base);
    for (let suffix = 2; taken.has(candidate.toLowerCase()); suffix++) {
      candidate = `${stem}-${suffix}${extension}`;
    }

    taken.add(candidate.toLowerCase());
    return candidate;
  };
}

/**
 * Offers the file as a download under its name. An attachment keeps the name its sender gave it, which can
 * hold characters a header can't carry, so those names also go in `filename*`, percent-encoded as UTF-8,
 * with an ASCII stand-in in `filename` for clients that don't read it.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Disposition
 * @see https://www.rfc-editor.org/rfc/rfc6266#section-4.3
 * @see https://www.rfc-editor.org/rfc/rfc8187#section-3.2.1
 */
export const contentDisposition = (filename: string) => {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

  return ascii === filename ? `attachment; filename="${filename}"` : `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

export function downloadFilename(header: string | null): string | null {
  if (!header) return null;
  const encoded = /;\s*filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    try {
      return sanitizeAttachmentFilename(decodeURIComponent(encoded));
    } catch {
      return null;
    }
  }
  return sanitizeAttachmentFilename(/;\s*filename="([^"]+)"/i.exec(header)?.[1]);
}
