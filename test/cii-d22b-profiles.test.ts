import { describe, expect, it } from "bun:test";
import type { Company } from "@peppol/data/companies";
import { prepareIncomingDocument } from "@peppol/utils/pipelines/receiving/prepare-document";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { Invoice } from "../utils/parsing/invoice/schemas";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { ciiD16bEn16931Codec, ciiD22bEn16931Codec } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import { ciiD22bFranceCiusCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-cius";
import { ciiD22bFranceExtendedCodec } from "@peppol/utils/type-repository/document-codecs/cii/france-extended";
import { facturXFranceCodec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-france";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { ublFranceCiusCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-creditnote";
import { ublFranceCiusInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-invoice";
import { ublFranceExtendedCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-creditnote";
import { ublFranceExtendedInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-invoice";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import { detectPeppolCodec } from "@peppol/utils/type-repository/peppol";
import {
  FRANCE_NON_REGULATED_PROCESS_ID,
  FRANCE_REGULATED_PROCESS_ID,
  getFranceBillingProcessId,
} from "@peppol/utils/type-repository/peppol/france-process";

const invoice: Invoice = {
  invoiceNumber: "INV-FR-001",
  issueDate: "2026-07-16",
  dueDate: "2026-08-15",
  currency: "EUR",
  buyerReference: "PO-FR-001",
  note: "Note générale de test.",
  countrySpecific: {
    country: "FR",
    billingMode: "S1",
    businessProcess: "REGULATED",
    recoveryCostsNote: "Indemnité forfaitaire de 40 EUR pour frais de recouvrement.",
    latePaymentPenaltiesNote: "Pénalités de retard selon les conditions de paiement.",
    earlyPaymentDiscountNote: "Aucun escompte accordé pour paiement anticipé.",
  },
  seller: {
    name: "Seller SAS",
    street: "1 rue du Vendeur",
    city: "Paris",
    postalZone: "75001",
    country: "FR",
    vatNumber: "FR40303265045",
    enterpriseNumberScheme: "0002",
    enterpriseNumber: "303265045",
  },
  buyer: {
    name: "Buyer SAS",
    street: "2 rue de l'Acheteur",
    city: "Lyon",
    postalZone: "69001",
    country: "FR",
    vatNumber: "FR91341815675",
    enterpriseNumberScheme: "0002",
    enterpriseNumber: "341815675",
  },
  lines: [
    {
      name: "Conseil",
      quantity: "1",
      unitCode: "HUR",
      netPriceAmount: "100.00",
      netAmount: "100.00",
      vat: { category: "S", percentage: "20.00" },
    },
  ],
};

function toXml(format: AnyCodecWithPeppolBinding): string {
  return format.encode(invoice, {
    senderAddress: "0225:303265045",
    recipientAddress: "0225:341815675",
    isDocumentValidationEnforced: true,
  });
}

describe("CII D22B profiles", () => {
  it("keeps the BIS billing process in ProfileID on a French transport", () => {
    // The French processes route the transmission; the payload is still Peppol BIS
    // Billing 3.0, whose BT-23 has to stay the BIS process identifier for the receiver
    // to resolve a ruleset for it. The French process id travels in the SBDH instead.
    for (const processId of [
      FRANCE_REGULATED_PROCESS_ID,
      FRANCE_NON_REGULATED_PROCESS_ID,
    ]) {
      const xml = peppolUblBis3InvoiceCodec.encode(
        {
          ...invoice,
          countrySpecific: {
            ...invoice.countrySpecific!,
            businessProcess:
              processId === FRANCE_REGULATED_PROCESS_ID
                ? "REGULATED"
                : "NON_REGULATED",
          },
        },
        {
          processId,
          senderAddress: "0225:303265045",
          recipientAddress: "0225:341815675",
          isDocumentValidationEnforced: true,
        },
      );

      expect(xml).toContain(
        "<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>",
      );
      expect(xml).not.toContain(processId);
    }
  });

  it("keeps the French billing mode in XML for a non-regulated transport", () => {
    const nonRegulatedInvoice: Invoice = {
      ...invoice,
      countrySpecific: {
        ...invoice.countrySpecific!,
        businessProcess: "NON_REGULATED",
      },
    };
    const xml = ublFranceCiusInvoiceCodec.encode(
      nonRegulatedInvoice,
      {
        processId: FRANCE_NON_REGULATED_PROCESS_ID,
        senderAddress: "0225:303265045",
        recipientAddress: "0225:341815675",
        isDocumentValidationEnforced: true,
      },
    );

    expect(xml).toContain("<cbc:ProfileID>S1</cbc:ProfileID>");
    expect(xml).not.toContain(FRANCE_NON_REGULATED_PROCESS_ID);
  });

  it("rejects a transport process that conflicts with the French document", () => {
    expect(() =>
      ublFranceCiusInvoiceCodec.encode(
        invoice,
        {
          processId: FRANCE_NON_REGULATED_PROCESS_ID,
          senderAddress: "0225:303265045",
          recipientAddress: "0225:341815675",
          isDocumentValidationEnforced: true,
        },
      ),
    ).toThrow("does not match business process 'REGULATED'");
  });

  it("keeps plain EN 16931 independent from French regulation", () => {
    const xml = toXml(ciiD22bEn16931Codec);

    expect(xml).toContain("<ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID>");
    expect(xml).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
    expect(xml).not.toContain("<ram:ID>S1</ram:ID>");
    expect(xml).not.toContain("<ram:SubjectCode>PMT</ram:SubjectCode>");
  });

  it("applies the French regulated CII context through the shared serializer", () => {
    const xml = toXml(ciiD22bFranceCiusCodec);

    expect(xml).toContain("<ram:ID>S1</ram:ID>");
    // BT-24 carries the XP Z12-012 value; the Peppol id stays in the SMP and the SBDH
    expect(xml).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
    expect(xml).not.toContain("urn:peppol:france:billing:cius:1.0");
    expect(xml).toContain('<ram:URIID schemeID="0225">303265045</ram:URIID>');
    expect(xml).toContain('<ram:URIID schemeID="0225">341815675</ram:URIID>');
    expect(xml).toContain("<ram:SubjectCode>PMT</ram:SubjectCode>");
    expect(xml).toContain("<ram:SubjectCode>PMD</ram:SubjectCode>");
    expect(xml).toContain("<ram:SubjectCode>AAB</ram:SubjectCode>");
    expect(xml).toContain("Note générale de test.");
    expect(xml).toContain("Indemnité forfaitaire de 40 EUR pour frais de recouvrement.");
    expect(xml).toContain("Pénalités de retard selon les conditions de paiement.");
    expect(xml).toContain("Aucun escompte accordé pour paiement anticipé.");

    const parsed = ciiD22bFranceCiusCodec.decode(xml, FRANCE_REGULATED_PROCESS_ID) as Invoice;

    expect(parsed.countrySpecific).toEqual(invoice.countrySpecific);
  });

  it("requires an AAB note even when no early-payment discount is offered", () => {
    expect(() =>
      ciiD22bFranceCiusCodec.encode(
        {
          ...invoice,
          countrySpecific: {
            ...invoice.countrySpecific!,
            earlyPaymentDiscountNote: "",
          },
        },
        {
          senderAddress: "0225:303265045",
          recipientAddress: "0225:341815675",
          isDocumentValidationEnforced: true,
        },
      )
    ).toThrow("structured French legal notes");
  });

  it("uses the French regulation with the Factur-X EN 16931 guideline", () => {
    const xml = facturXFranceCodec.encode(
      invoice,
      {
        senderAddress: "0225:303265045",
        recipientAddress: "0225:341815675",
        isDocumentValidationEnforced: true,
      },
    );

    expect(xml).toContain("<ram:ID>S1</ram:ID>");
    expect(xml).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
    expect(xml).not.toContain("urn:peppol:france:billing:cius:1.0");
  });

  it("applies the same French country-specific data to UBL France CIUS", () => {
    const xml = toXml(ublFranceCiusInvoiceCodec);

    expect(xml).toContain(
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>"
    );
    expect(xml).toContain("<cbc:ProfileID>S1</cbc:ProfileID>");
    expect(xml).toContain("<cbc:Note>#PMT#");
    expect(xml).toContain("<cbc:Note>#PMD#");
    expect(xml).toContain("<cbc:Note>#AAB#");
    expect(xml).not.toContain("subjectCode=");

    const parsed = ublFranceCiusInvoiceCodec.decode(xml, FRANCE_REGULATED_PROCESS_ID) as Invoice;
    expect(parsed.note).toBe(invoice.note);
    expect(parsed.countrySpecific).toEqual(invoice.countrySpecific);
  });

  it("converts the French EXTENDED profiles with the CIUS serializers", () => {
    const ublXml = toXml(ublFranceExtendedInvoiceCodec);

    expect(ublXml).toContain(
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017#conformant#urn.cpro.gouv.fr:1p0:extended-ctc-fr</cbc:CustomizationID>"
    );
    expect(ublXml).toContain("<cbc:ProfileID>S1</cbc:ProfileID>");
    expect(ublXml).toContain("<cbc:Note>#PMT#");

    const ciiXml = toXml(ciiD22bFranceExtendedCodec);

    expect(ciiXml).toContain(
      "<ram:ID>urn:cen.eu:en16931:2017#conformant#urn.cpro.gouv.fr:1p0:extended-ctc-fr</ram:ID>"
    );
    expect(ciiXml).toContain("<ram:ID>S1</ram:ID>");
    expect(ciiXml).toContain("<ram:SubjectCode>PMT</ram:SubjectCode>");

    for (const [format, xml] of [
      [ublFranceExtendedInvoiceCodec, ublXml],
      [ciiD22bFranceExtendedCodec, ciiXml],
    ] as const) {
      const parsed = format.decode(xml, FRANCE_REGULATED_PROCESS_ID) as Invoice;
      expect(parsed.countrySpecific).toEqual(invoice.countrySpecific);
    }
  });

  it("recognises the documents it writes as the French formats they were written in", () => {
    // The Extended BT-24 identifies itself; the CIUS one is plain EN 16931, which only
    // the French process tells apart from a generic EN 16931 document.
    for (const format of [ublFranceExtendedInvoiceCodec, ciiD22bFranceExtendedCodec]) {
      expect(detectPeppolCodec(toXml(format))?.key).toBe(format.key);
    }
    for (const format of [ublFranceCiusInvoiceCodec, ciiD22bFranceCiusCodec]) {
      expect(
        detectPeppolCodec(toXml(format), { processId: FRANCE_REGULATED_PROCESS_ID })?.key
      ).toBe(format.key);
    }
    expect(detectPeppolCodec(toXml(ciiD22bFranceCiusCodec))?.key).toBe(ciiD16bEn16931Codec.key);
  });

  it("supports credit notes for both EXTENDED syntaxes", () => {
    for (const format of [
      ublFranceExtendedCreditnoteCodec,
      ciiD22bFranceExtendedCodec,
    ]) {
      expect(
        format.supportedDocumentTypes.some(
          (documentType) => documentType.key === "creditNote",
        ),
      ).toBe(true);
    }
  });

  it("keeps a non-regulated French corrective credit note through reception", async () => {
    const body = toXml(ciiD22bFranceCiusCodec).replace(
      "<ram:TypeCode>380</ram:TypeCode>", "<ram:TypeCode>502</ram:TypeCode>",
    );
    const received = await prepareIncomingDocument({
      body,
      company: { name: "Receiver" } as Company,
      senderId: "0225:303265045",
      docTypeId: ciiD22bFranceCiusCodec.peppol.docTypeId,
      processId: FRANCE_NON_REGULATED_PROCESS_ID,
    });
    expect(received.type).toBe("creditNote");
    expect(received.parsedDocument.countrySpecific.businessProcess).toBe("NON_REGULATED");
  });

  it("reads a business process only from the French process a document travelled over", () => {
    const { invoiceNumber, ...shared } = invoice;
    const creditNote: CreditNote = {
      ...shared,
      creditNoteNumber: "CN-FR-001",
      invoiceReferences: [{ id: invoiceNumber, issueDate: invoice.issueDate }],
    };
    const cases = [
      [ublFranceCiusInvoiceCodec, invoice, invoiceDocumentType],
      [ublFranceCiusCreditnoteCodec, creditNote, creditNoteDocumentType],
      [ublFranceExtendedInvoiceCodec, invoice, invoiceDocumentType],
      [ublFranceExtendedCreditnoteCodec, creditNote, creditNoteDocumentType],
      [ciiD22bFranceCiusCodec, invoice, invoiceDocumentType],
      [ciiD22bFranceCiusCodec, creditNote, creditNoteDocumentType],
      [ciiD22bFranceExtendedCodec, invoice, invoiceDocumentType],
      [ciiD22bFranceExtendedCodec, creditNote, creditNoteDocumentType],
      [facturXFranceCodec, invoice, invoiceDocumentType],
      [facturXFranceCodec, creditNote, creditNoteDocumentType],
    ] as const;
    for (const [format, document, type] of cases) {
      for (const businessProcess of ["REGULATED", "NON_REGULATED"] as const) {
        const label = `${format.key} ${type.key} ${businessProcess}`;
        const xml = format.encode(
          { ...document, countrySpecific: { ...document.countrySpecific!, businessProcess } } as any,
          {
            processId: getFranceBillingProcessId(businessProcess),
            senderAddress: "0225:303265045",
            recipientAddress: "0225:341815675",
            isDocumentValidationEnforced: true,
          },
        );
        const decode = (processId?: string) => {
          const validated: any = type.documentSchema.parse(format.decode(xml, processId));
          expect(validated, label).toMatchObject({ countrySpecific: { billingMode: "S1" } });
          return validated.countrySpecific;
        };

        expect(decode(FRANCE_REGULATED_PROCESS_ID), label).toHaveProperty("businessProcess", "REGULATED");
        expect(decode(FRANCE_NON_REGULATED_PROCESS_ID), label).toHaveProperty(
          "businessProcess",
          "NON_REGULATED",
        );
        // The same payload outside a French transport cannot tell, so the process is
        // unknown rather than the regulated default sending uses.
        expect(decode(), label).not.toHaveProperty("businessProcess");
        expect(decode("urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"), label).not.toHaveProperty(
          "businessProcess",
        );
      }
    }
  });

  it("reads every credit note type code as a credit note, and any other code as an invoice", () => {
    const xml = toXml(ciiD22bFranceCiusCodec);
    const withTypeCode = (code: string) =>
      xml.replace("<ram:TypeCode>380</ram:TypeCode>", `<ram:TypeCode>${code}</ram:TypeCode>`);
    expect(xml).toContain("<ram:TypeCode>380</ram:TypeCode>");

    for (const code of ["381", "261", "262", "396", "502", "503"]) {
      const parsed = ciiD22bFranceCiusCodec.decode(withTypeCode(code), FRANCE_REGULATED_PROCESS_ID);
      expect(ciiD22bFranceCiusCodec.detectDocumentType(withTypeCode(code)).key, code).toBe("creditNote");
      expect(parsed, code).toHaveProperty("creditNoteNumber", "INV-FR-001");
    }
    for (const code of ["380", "384", "389", "386"]) {
      expect(ciiD22bFranceCiusCodec.detectDocumentType(withTypeCode(code)).key, code).toBe("invoice");
    }
  });
});
