# Hybrid input coverage

The independent input samples come from [AFNOR XP Z12-012, Annex B examples v1.4](https://fnfe-mpe.org/wp-content/uploads/2026/07/FR_and_ENG_XP_Z12-012_Annexes_A_et_B_EXEMPLES_V1.4.zip).
Set `AFNOR_PARSE_FIXTURES` to the extracted `Factures/Facture et Avoir` directory
and run `bun test ./test/parse-document.test.ts`. The two tests compare
the UC5 invoice and UC5b credit note PDFs with the corresponding annotated CII
files. The source documents are distributed separately. CI downloads the archive,
checks its SHA-256 digest and extracts these four files. The two tests skip
locally when the fixture directory is unset.

Both samples declare Factur-X version 1.0 and conformance level EN 16931 in XMP.
The examples release identifies the test corpus. The XMP version alone does
not identify a specification patch release. The synthetic PDF tests also
exercise the ZUGFeRD 2.0 XMP namespace and unsupported conformance levels.
They do not certify historical releases or PDF/A conformance.

Generation round trips were checked separately with the factur-x 7.2 writer
using Factur-X 1.09.2 / ZUGFeRD 2.5.2 schemas. Those versions describe the
writer and its schemas. Parsing does not infer a sender's release from them.
