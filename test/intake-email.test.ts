import { describe, expect, it } from "bun:test";
import type { FileProvenance } from "@peppol/types/intake";
import { MAX_EMAIL_DEPTH } from "@peppol/utils/pipelines/intake/config";
import { bodyUpload, EmailUnreadableError, emailHeaderText, emailParts, withoutCoverNotes } from "@peppol/utils/pipelines/intake/email";
import { detectFileKind, fileFormat } from "@peppol/utils/pipelines/intake/file-kind";
import { buildPdf } from "./intake/fixtures";

/** An email as Outlook writes it: a plain and an HTML alternative in ISO-8859-1, quoted-printable, and attachments. */
function email(attachments: { name: string; type: string; content: Buffer }[] = []) {
  const alternative = [
    "--alt",
    'Content-Type: text/plain; charset="iso-8859-1"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "Commande: 20 x farine cr=E8me",
    "--alt",
    'Content-Type: text/html; charset="iso-8859-1"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "<p>Commande:</p><table><tr><td>Farine cr=E8me</td><td>20</td></tr></table>",
    "--alt--",
  ];
  const parts = attachments.flatMap((attachment) => [
    "--mixed",
    `Content-Type: ${attachment.type}; name="${attachment.name}"`,
    `Content-Disposition: attachment; filename="${attachment.name}"`,
    "Content-Transfer-Encoding: base64",
    "",
    attachment.content.toString("base64"),
  ]);
  return Buffer.from(
    [
      'From: "Example Foods" <orders@example-foods.example>',
      "To: sales@supplier.example",
      "Subject: =?iso-8859-1?Q?COMMANDE_cr=E8me?=",
      "Date: Thu, 29 Oct 2026 09:15:00 +0100",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="mixed"',
      "",
      "--mixed",
      'Content-Type: multipart/alternative; boundary="alt"',
      "",
      ...alternative,
      ...parts,
      "--mixed--",
      "",
    ].join("\r\n"),
    "latin1",
  );
}

describe("uploaded email", () => {
  it("is an email when it is declared as one and starts with a header field", () => {
    const eml = email();
    expect(detectFileKind(eml, { filename: "Commande.eml" })).toBe("eml");
    expect(detectFileKind(eml, { filename: "message", mediaType: "message/rfc822" })).toBe("eml");
    expect(fileFormat("eml", eml)).toBe("mime");
    expect(detectFileKind(eml)).toBeNull();
    expect(detectFileKind(Buffer.from("Hello, this is no email"), { filename: "note.eml" })).toBeNull();
  });

  it("gives the HTML body and the business attachments, taken from the email", async () => {
    const pdf = buildPdf({ pages: ["INVOICE 1"] });
    const parts = await emailParts(
      email([
        { name: "invoice.pdf", type: "application/pdf", content: pdf },
        { name: "logo.png", type: "image/png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      ]),
      "file_mime",
    );
    const provenance: FileProvenance = { kind: "derived", operation: "extract", inputs: [{ fileId: "file_mime", range: null }] };
    expect(parts.map(({ filename, mediaType, format, provenance }) => ({ filename, mediaType, format, provenance }))).toEqual([
      { filename: "body.txt", mediaType: "text/plain", format: "text", provenance },
      { filename: "invoice.pdf", mediaType: "application/pdf", format: "pdf", provenance },
    ]);
    // The body is stored in UTF-8, whatever the character set of the email.
    // The text of the HTML part, with its table, stored in UTF-8, whatever the character set of the email.
    expect(Buffer.from(parts[0].bytes).toString("utf8")).toMatch(/^Commande:\n\nFarine crème\s+20$/);
    expect(Buffer.from(parts[1].bytes).equals(pdf)).toBe(true);
  });

  it("gives the sender, date and subject to put before the body", async () => {
    expect(await emailHeaderText(email())).toBe(
      ["From: Example Foods <orders@example-foods.example>", "Date: 2026-10-29T08:15:00.000Z", "Subject: COMMANDE crème"].join("\n"),
    );
  });

  it("gives no parts for an email without a body or a business attachment", async () => {
    expect(await emailParts(Buffer.from("From: a@b.example\r\nSubject: empty\r\n\r\n"), "file_mime")).toEqual([]);
  });

  it("names the error of a message the parser refuses", () => {
    expect(new EmailUnreadableError(new Error("too deep")).message).toBe("The email cannot be read: too deep");
  });

  /** An email that forwards `inner` as an attachment, as Outlook and Gmail do. */
  function forwarding(inner: string, depth = 1): string {
    const message = [
      "From: colleague@example.com",
      `Subject: Fwd ${depth}`,
      'Content-Type: multipart/mixed; boundary="o' + depth + '"',
      "",
      "--o" + depth,
      "Content-Type: text/plain",
      "",
      "See the attached mail.",
      "--o" + depth,
      "Content-Type: message/rfc822",
      `Content-Disposition: attachment; filename="forwarded-${depth}.eml"`,
      "",
      inner,
      "--o" + depth + "--",
      "",
    ].join("\r\n");
    return message;
  }

  it("reads an attached email as a file of its own, with its body and attachments taken from it", async () => {
    const pdf = buildPdf({ pages: ["INVOICE 1"] });
    const inner = email([{ name: "invoice.pdf", type: "application/pdf", content: pdf }]).toString("latin1");
    const parts = await emailParts(Buffer.from(forwarding(inner), "latin1"), "file_mime");
    const nested = parts.find((part) => part.filename === "forwarded-1.eml")!;
    const fromNested: FileProvenance = { kind: "derived", operation: "extract", inputs: [{ fileId: nested.id!, range: null }] };
    expect(parts.map(({ filename, mediaType, provenance }) => ({ filename, mediaType, provenance }))).toEqual([
      { filename: "body.txt", mediaType: "text/plain", provenance: { kind: "derived", operation: "extract", inputs: [{ fileId: "file_mime", range: null }] } },
      { filename: "forwarded-1.eml", mediaType: "message/rfc822", provenance: { kind: "derived", operation: "extract", inputs: [{ fileId: "file_mime", range: null }] } },
      { filename: "body.txt", mediaType: "text/plain", provenance: fromNested },
      { filename: "invoice.pdf", mediaType: "application/pdf", provenance: fromNested },
    ]);
    expect(Buffer.from(parts[3].bytes).equals(pdf)).toBe(true);
    // Every part has its id, in the order of the parts.
    const ids = parts.map((part) => part.id!);
    expect([...ids].sort()).toEqual(ids);
  });

  it("reads emails attached to emails down to the limit", async () => {
    let message = email().toString("latin1");
    for (let depth = 5; depth >= 1; depth--) message = forwarding(message, depth);
    const parts = await emailParts(Buffer.from(message, "latin1"), "file_mime");
    expect(parts.filter((part) => part.mediaType === "message/rfc822").map((part) => part.filename)).toEqual(
      Array.from({ length: MAX_EMAIL_DEPTH }, (_, index) => `forwarded-${index + 1}.eml`),
    );
  });

  it("keeps a body only when the email has no document: else the body is a cover note", () => {
    const upload = (filename: string, mediaType: string) => ({ filename, mediaType, format: null, bytes: Buffer.from(""), provenance: { kind: "source" as const } });
    const body = upload("body.html", "text/html");
    const eml = upload("forwarded.eml", "message/rfc822");
    expect(withoutCoverNotes([body, eml, upload("invoice.pdf", "application/pdf")]).map((file) => file.filename)).toEqual(["forwarded.eml", "invoice.pdf"]);
    expect(withoutCoverNotes([body, eml, upload("body.txt", "text/plain")]).map((file) => file.filename)).toEqual(["body.html", "forwarded.eml", "body.txt"]);
  });

  it("stores the text of an HTML body, never the HTML: a downloaded body runs no script", () => {
    const html = '<p>Order 20 x A-1</p><script>alert(document.cookie)</script><img src="https://tracker.example/open.gif" onerror="evil()"><a href="javascript:evil()">link</a>';
    const body = bodyUpload(html, "plain version", { kind: "source" })!;
    expect(body).toMatchObject({ filename: "body.txt", mediaType: "text/plain", format: "text" });
    expect(Buffer.from(body.bytes).toString("utf8")).toBe("Order 20 x A-1\n\nlink");
    // An HTML part without text, such as one image, gives the plain text part.
    expect(Buffer.from(bodyUpload('<img src="cid:scan">', "Order 21", { kind: "source" })!.bytes).toString("utf8")).toBe("Order 21");
    expect(bodyUpload("<p> </p>", " ", { kind: "source" })).toBeNull();
  });
});
