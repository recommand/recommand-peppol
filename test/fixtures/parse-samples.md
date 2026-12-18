# Independent parse samples

`test/parse-document.test.ts` also reads documents written by others, so the parse
operation is not only checked against our own encoders. The samples are distributed
separately and are not stored here. CI downloads each one from a pinned source and
checks its SHA-256 digest. The tests skip locally when the variables below are
unset.

## AFNOR XP Z12-012, Annex B examples v1.4

Source: [FR_and_ENG_XP_Z12-012_Annexes_A_et_B_EXEMPLES_V1.4.zip](https://fnfe-mpe.org/wp-content/uploads/2026/07/FR_and_ENG_XP_Z12-012_Annexes_A_et_B_EXEMPLES_V1.4.zip).
Extract these files into one directory and set `AFNOR_PARSE_FIXTURES` to it:

| Files | What the tests check |
| --- | --- |
| `Factures/Facture et Avoir/UC5*_EN16931_FX*` | The UC5 invoice and UC5b credit note PDFs give the same data as their annotated CII. |
| `Factures/Facture et Avoir/UC5b_*_UBL_*` | The UC5b credit note, declared EXTENDED-CTC-FR, reads as a French Extended UBL credit note. |
| `Factures/F202500003/_EXTENDED/UC1_*_EXTENDED-CTC-FR_*` | The UC1 invoice reads as French Extended UBL and CII, without a business process. |
| `Cycle de Vie - CDAR/*/UC1_F202500003_0*` | Statuses 200 to 212 read as reception reads them. The two `POUR_PPF` files, addressed to the public portal, are rejected. |
| `Cycle de Vie - CDAR/*/UC4_F202500006_04-*` | Status 207 with its reason. |

The examples contain no French Extended credit note, so the tests change the
declaration of the EN 16931 UC5b credit note (UBL `CustomizationID`, CII guideline)
to EXTENDED-CTC-FR. The rest of the document is used as published.

The UC5 PDFs declare Factur-X version 1.0 and conformance level EN 16931 in XMP.
The examples release identifies the test corpus. The XMP version alone does not
identify a specification patch release. The synthetic PDF tests also exercise the
ZUGFeRD 2.0 XMP namespace and unsupported conformance levels. They do not certify
historical releases or PDF/A conformance.

Generation round trips were checked separately with the factur-x 7.2 writer using
Factur-X 1.09.2 / ZUGFeRD 2.5.2 schemas. Those versions describe the writer and its
schemas. Parsing does not infer a sender's release from them.

## OpenPeppol Invoice Response and Message Level Response

Source: [OpenPEPPOL/poacc-upgrade-3](https://github.com/OpenPEPPOL/poacc-upgrade-3/tree/08e0408427c858f7bebc372ea92f34252f799ce9/rules)
at commit `08e0408`. Download these files into one directory and set
`PEPPOL_PARSE_FIXTURES` to it:

| File | What the tests check |
| --- | --- |
| `examples/Invoice reponse use cases/T111-uc003-Invoice is accepted.xml` | An accepted invoice. |
| `examples/Invoice reponse use cases/T111-uc004a-Invoice is rejected.xml` | Rejection with a reason and the invoice reference. |
| `examples/Invoice reponse use cases/T111-uc006a-Under query missing information.xml` | A query with a reason, an action and an effective date. |
| `snippets/mlr/snippet-1.xml` | An acknowledged message. |
| `snippets/mlr/snippet-3.xml` | A rejected message. Its line responses are not part of the v1 object. |

Each one must give the same data as reception of the same file.
