import { deflateSync } from "node:zlib";

export function embeddedPdf(files: Record<string, string>, xmp?: string, compress = false) {
  function stream(type: string, value: string) {
    const data = compress ? deflateSync(value).toString("hex") + ">" : value;
    const filter = compress ? "/Filter [/ASCIIHexDecode /FlateDecode]" : "";
    return `<< /Type /${type} ${filter} /Length ${Buffer.byteLength(data)} >>\nstream\n${data}\nendstream`;
  }

  const names: string[] = [];
  const objects = [
    "",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> >>",
  ];
  for (const [file, text] of Object.entries(files).sort()) {
    const id = objects.length + 1;
    names.push(`(${file}) ${id} 0 R`);
    objects.push(`<< /Type /Filespec /F (${file}) /EF << /F ${id + 1} 0 R >> >>`);
    objects.push(stream("EmbeddedFile", text));
  }
  if (xmp) objects.push(stream("Metadata /Subtype /XML", xmp));
  const metadata = xmp ? `/Metadata ${objects.length} 0 R ` : "";
  objects[0] = `<< /Type /Catalog ${metadata}/Pages 2 0 R /Names << /EmbeddedFiles << /Names [${names.join(" ")}] >> >> >> >>`;
  let pdf = "%PDF-1.7\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((value, i) => {
    offsets.push(String(Buffer.byteLength(pdf)).padStart(10, "0") + " 00000 n ");
    pdf += `${i + 1} 0 obj\n${value}\nendobj\n`;
  });
  const start = Buffer.byteLength(pdf);
  return (
    pdf +
    `xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  );
}
