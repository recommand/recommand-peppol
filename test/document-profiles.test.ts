import * as facturX from "@peppol/data/factur-x/client";
import { describe, expect, it, spyOn } from "bun:test";
import {
  documentCodecs,
  registeredProfiles,
  getDocumentCodecForProfile,
  getDocumentProfileId,
  resolveDocumentCodec,
} from "@peppol/utils/type-repository/document-profiles";
import {
  codecsWithPeppolBinding,
  getPeppolProfilePairs,
  receivingCapabilities,
  getPeppolCodecsForType,
  detectPeppolCodec,
} from "@peppol/utils/type-repository/peppol";
import {
  FRANCE_NON_REGULATED_PROCESS_ID,
  FRANCE_REGULATED_PROCESS_ID,
} from "@peppol/utils/type-repository/peppol/france-process";
import {
  documentProfiles,
  getDocumentProfile,
  getDocumentProfilesFor,
  resolveDocumentProfile,
} from "@peppol/utils/type-repository/document-profiles/catalogue";
import { detectDocumentCodec } from "@peppol/utils/type-repository/document-codecs/detection";
import { documentTypes } from "@peppol/utils/type-repository/document-types";
import { invoiceDocument, creditNoteDocument } from "./e2e/documents";

const invoice = { documentType: "invoice", operation: "peppolSend" } as const;
const billing = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

describe("document profile catalogue", () => {
  it("restricts French network profiles by company and access point, including playgrounds", async () => {
    const { availableDocumentProfiles } = await import("@peppol/utils/pipelines/sending/sending-policy");
    const company = { country: "FR", accessPointProvider: "recommand-ap1" } as const;
    const regulated = "fr-factur-x-en16931";
    expect(availableDocumentProfiles(company, false)).not.toContain(regulated);
    expect(availableDocumentProfiles(company, true)).toContain(regulated);
    expect(availableDocumentProfiles({ ...company, country: "DE" }, true)).not.toContain(regulated);
    expect(availableDocumentProfiles({ ...company, accessPointProvider: "at-shared-ap-fr" }, false)).toContain(regulated);
    expect(availableDocumentProfiles(company, false)).toContain("factur-x-en16931");
  });

  it("keeps the public identifiers independent of technical format keys", () => {
    expect(documentProfiles.map(({ id }) => id)).toEqual([
      "peppol-bis-billing-3-ubl",
      "peppol-bis-self-billing-3",
      "peppol-bis-invoice-response-3",
      "peppol-bis-message-level-response-3",
      "peppol-bis-order-3",
      "peppol-bis-order-response-3",
      "peppol-bis-despatch-advice-3",
      "en16931-cii",
      "en16931-ubl",
      "factur-x-en16931",
      "de-xrechnung-3-ubl",
      "de-xrechnung-3-cii",
      "nl-si-ubl-2",
      "fr-cius-ubl",
      "fr-cius-cii",
      "fr-extended-ubl",
      "fr-extended-cii",
      "fr-factur-x-en16931",
      "fr-cdar",
    ]);
    for (const id of ["", "invoice", "xrechnung-cii", "zugferd", "constructor", "__proto__"]) {
      expect(getDocumentProfile(id)).toBeUndefined();
      expect(getPeppolProfilePairs({ ...invoice, documentProfile: id })).toEqual([]);
    }
  });

  it("maps every technical format back to exactly the right type within its profile", () => {
    expect(codecsWithPeppolBinding.map(({ key }) => key)).toEqual([
      "peppol-ubl-bis3-invoice",
      "peppol-ubl-bis3-creditnote",
      "peppol-ubl-selfbilling-invoice",
      "peppol-ubl-selfbilling-creditnote",
      "peppol-ubl-mlr",
      "si-ubl-invoice",
      "si-ubl-creditnote",
      "xrechnung-ubl-invoice",
      "xrechnung-ubl-creditnote",
      "ubl-france-cius-invoice",
      "ubl-france-cius-creditnote",
      "ubl-france-extended-invoice",
      "ubl-france-extended-creditnote",
      "cii-d16b-en16931",
      "cii-d22b-en16931",
      "xrechnung-cii",
      "cii-d22b-france-cius",
      "cii-d22b-france-extended",
      "facturx-france",
      "france-cdar",
      "peppol-ubl-invoice-response",
      "peppol-ubl-order",
      "peppol-ubl-order-response",
      "peppol-ubl-despatch-advice",
    ]);
    expect(documentCodecs).toHaveLength(27);
    expect(new Set(documentCodecs.map(({ key }) => key)).size).toBe(documentCodecs.length);
    for (const { id, codecs, capabilities } of registeredProfiles) {
      expect(codecs.map((codec) => codec.key)).toEqual([...getDocumentProfile(id)!.codecs]);
      const types = codecs.flatMap((codec) => codec.supportedDocumentTypes.map(({ key }) => key));
      expect(Object.keys(capabilities).sort(), id).toEqual([...new Set(types)].sort());
    }
    for (const format of documentCodecs) {
      const id = getDocumentProfileId(format)!;
      expect(id, format.key).toBeDefined();
      for (const { key } of format.supportedDocumentTypes) {
        if (format.key === "cii-d16b-en16931") {
          expect(id).toBe("en16931-cii");
          expect(getDocumentCodecForProfile(id, key)?.key).toBe("cii-d22b-en16931");
        } else {
          expect(getDocumentCodecForProfile(id, key)).toBe(format);
        }
        expect(getDocumentProfile(id)?.capabilities[key]).toBeDefined();
      }
    }
  });

  it("preserves the billing routing order independently of catalogue display order", () => {
    for (const type of ["invoice", "creditNote"]) {
      expect(getPeppolCodecsForType(type).map(getDocumentProfileId)).toEqual([
        "peppol-bis-billing-3-ubl",
        "nl-si-ubl-2",
        "de-xrechnung-3-ubl",
        "fr-cius-ubl",
        "fr-extended-ubl",
        "en16931-cii",
        "en16931-cii",
        "de-xrechnung-3-cii",
        "fr-cius-cii",
        "fr-extended-cii",
        "fr-factur-x-en16931",
      ]);
    }
  });

  it("only offers matching business types and explicit email choices", () => {
    expect(getDocumentProfilesFor("selfBillingCreditNote", "emailOnly").map((p) => p.id)).toEqual([
      "peppol-bis-self-billing-3",
    ]);
    expect(getDocumentProfilesFor("frenchB2CSalesReport", "generate")).toEqual([]);
    expect(
      resolveDocumentProfile("peppol-bis-self-billing-3", "invoice", "generate"),
    ).toBeUndefined();
    expect(resolveDocumentProfile("fr-cdar", "frenchInvoicingCdar", "generate")?.format).toBe(
      "cdar",
    );
    expect(resolveDocumentProfile("fr-cdar", "invoiceResponse", "generate")).toBeUndefined();
    for (const operation of ["emailOnly", "emailCopy", "emailFallback"] as const) {
      expect(getDocumentProfilesFor("invoice", operation).map((p) => p.id)).toEqual([
        "peppol-bis-billing-3-ubl",
        "en16931-cii",
        "factur-x-en16931",
        "de-xrechnung-3-ubl",
        "de-xrechnung-3-cii",
        "nl-si-ubl-2",
      ]);
      expect(getDocumentProfilesFor("invoiceResponse", operation)).toEqual([]);
      expect(getDocumentProfilesFor("frenchInvoicingCdar", operation)).toEqual([]);
    }
  });

  it("separates a standalone hybrid, its inner XML and the French network container", () => {
    for (const type of ["invoice", "creditNote"] as const) {
      const hybrid = resolveDocumentProfile("factur-x-en16931", type, "generate");
      expect(hybrid?.format).toBe("pdf");
      expect(hybrid?.title).toContain("ZUGFeRD");
      expect(hybrid?.title).toContain("Factur-X");
      expect(resolveDocumentProfile("factur-x-en16931", type, "parse")).toBe(hybrid);
      expect(resolveDocumentProfile("en16931-cii", type, "parse")?.format).toBe("cii");
      expect(resolveDocumentProfile("fr-factur-x-en16931", type, "parse")).toBeUndefined();
      expect(getDocumentCodecForProfile("factur-x-en16931", type)?.peppol).toBeUndefined();
      const french = getDocumentCodecForProfile("fr-factur-x-en16931", type)!;
      expect(french.container).toBe(getDocumentCodecForProfile("factur-x-en16931", type)?.container);
      expect(french.validationProfile).toBe("fr-facturx");
      expect(french.peppol).toBeDefined();
    }
    expect(
      resolveDocumentProfile("factur-x-en16931", "selfBillingInvoice", "generate"),
    ).toBeUndefined();
  });

  for (const type of ["invoice", "creditNote"] as const) {
    it(
      "encodes a standalone " + type + " without duplicating its PDF layout in the CII",
      async () => {
        const codec = resolveDocumentCodec("factur-x-en16931", type, "generate")!;
        const parser = resolveDocumentCodec("factur-x-en16931", type, "parse")!;
        expect(parser).toBe(codec);
        expect(codec.peppol).toBeUndefined();
        expect(codec.container?.containerFormat).toBe("pdf");
        expect(codec.validationProfile).toBe("de-zugferd-en16931");
        const documentType = codec.supportedDocumentTypes.find((t) => t.key === type)!;
        const input = documentType.documentSchema.parse({
          ...(type === "invoice" ? invoiceDocument() : creditNoteDocument()),
          paymentTerms: { note: "Net 30" },
          attachments: ["layout", "terms"].map((id) => ({
            id,
            filename: id + ".pdf",
            mimeCode: "application/pdf",
            embeddedDocument: Buffer.from(id).toString("base64"),
          })),
        });
        const container = codec.container!;
        const { layout, attachments } = container.splitLayout(input.attachments);
        const xml = codec.encode({ ...input, attachments }, {
          senderAddress: "0208:0428643097",
          recipientAddress: "0208:0598726857",
          isDocumentValidationEnforced: true,
        });
        expect(xml).not.toContain("layout.pdf");
        expect(xml).toContain("terms.pdf");
        expect(input.attachments).toHaveLength(2);
        expect(getDocumentProfileId(detectDocumentCodec(xml)!)).toBe("en16931-cii");
        expect(parser.detectDocumentType(xml)).toBe(documentType);
        const decoded = documentType.documentSchema.parse(parser.decode(xml));
        const embed = spyOn(facturX, "embedFacturX").mockResolvedValue(Buffer.from("%PDF-test"));
        try {
          const result = await container.wrap({
            xmlDocument: xml,
            layout,
            documentId: "draft", type: documentType, parsed: decoded,
          });
          expect(result.pdf).toEqual(Buffer.from("%PDF-test"));
          expect(result.warnings).toEqual([]);
          expect(embed).toHaveBeenCalledWith(xml, Buffer.from("layout"));
        } finally {
          embed.mockRestore();
        }
        expect(documentType.extractDocumentNumber(decoded)).toBe(
          documentType.extractDocumentNumber(input),
        );
      },
    );
  }

  it("requires French context for a generic CII declaration", () => {
    const xml = `<CrossIndustryInvoice><ExchangedDocumentContext>
      <GuidelineSpecifiedDocumentContextParameter><ID>urn:cen.eu:en16931:2017</ID></GuidelineSpecifiedDocumentContextParameter>
    </ExchangedDocumentContext></CrossIndustryInvoice>`;
    expect(getDocumentProfileId(detectPeppolCodec(xml)!)).toBe("en16931-cii");
    const french = detectPeppolCodec(xml, { processId: FRANCE_REGULATED_PROCESS_ID });
    expect(getDocumentProfileId(french!)).toBe("fr-cius-cii");
  });
});

describe("Peppol document profile pairs", () => {
  it("only resolves registered receiving pairs and keeps verify in sync with send", () => {
    for (const { key: documentType } of documentTypes) {
      for (const { id: documentProfile } of getDocumentProfilesFor(documentType, "peppolSend")) {
        const request = { documentProfile, documentType };
        const send = getPeppolProfilePairs({ ...request, operation: "peppolSend" });
        expect(send.length, documentProfile).toBeGreaterThan(0);
        expect(getPeppolProfilePairs({ ...request, operation: "verify" })).toEqual(send);

        const format = getDocumentCodecForProfile(documentProfile, documentType)!;
        const registered = receivingCapabilities
          .filter(({ formatKey }) => formatKey === format.key)
          .map(({ docTypeId, processId }) => ({ docTypeId, processId }));
        expect(registered.length, documentProfile).toBeGreaterThan(0);
        expect(getPeppolProfilePairs({ ...request, operation: "peppolReceive" })).toEqual(
          registered,
        );
      }
    }
  });

  it("keeps UBL roots distinct and shares a CII registration across both types", () => {
    const credit = { documentType: "creditNote", operation: "verify" } as const;
    const ubl = "de-xrechnung-3-ubl";
    const cii = "de-xrechnung-3-cii";
    const [invoicePair] = getPeppolProfilePairs({ ...invoice, documentProfile: ubl });
    const [creditPair] = getPeppolProfilePairs({ ...credit, documentProfile: ubl });
    expect(invoicePair.docTypeId).toContain("::Invoice##");
    expect(creditPair.docTypeId).toContain("::CreditNote##");
    expect(invoicePair.processId).toBe(billing);
    const pairs = getPeppolProfilePairs({ ...invoice, documentProfile: cii });
    expect(pairs).toEqual(getPeppolProfilePairs({ ...credit, documentProfile: cii }));
    expect(pairs[0].docTypeId).toContain("::CrossIndustryInvoice##");
    expect(pairs[0].docTypeId).toEndWith("::D16B");
  });

  it("keeps generic CII profile selection standalone and advertises only the D16B pairing", () => {
    for (const documentProfile of ["en16931-cii", "factur-x-en16931"]) {
      for (const operation of ["peppolSend", "peppolReceive", "verify"] as const) {
        expect(getPeppolProfilePairs({ ...invoice, operation, documentProfile })).toEqual([]);
      }
    }
    expect(receivingCapabilities.some((c) => c.formatKey === "cii-d22b-en16931")).toBe(false);
    expect(receivingCapabilities.filter((c) => c.formatKey === "cii-d16b-en16931")).toEqual([
      expect.objectContaining({ docTypeId: expect.stringMatching(/::D16B$/), processId: "urn:fdc:peppol.eu:poacc:en16931:any" }),
    ]);
  });

  it("keeps response processes with their own document type and registration direction", () => {
    const response = {
      documentType: "invoiceResponse",
      documentProfile: "peppol-bis-invoice-response-3",
    } as const;
    const send = getPeppolProfilePairs({ ...response, operation: "peppolSend" });
    expect(send).toEqual(getPeppolProfilePairs({ ...response, operation: "verify" }));
    expect(send).toHaveLength(2);
    expect(send[0].docTypeId).toContain("trns:invoice_response:3");
    expect(getPeppolProfilePairs({ ...response, operation: "peppolReceive" })).toEqual([send[0]]);
    expect(
      getPeppolProfilePairs({
        ...response,
        operation: "verify",
        processId: "urn:fdc:peppol.eu:poacc:bis:mlr:3",
      }),
    ).toEqual([]);
    expect(
      getPeppolProfilePairs({
        ...response,
        operation: "verify",
        documentType: "messageLevelResponse",
      }),
    ).toEqual([]);
  });

  it("narrows the exact pairs by process and business data without choosing a different profile", () => {
    const request = { ...invoice, documentProfile: "fr-factur-x-en16931" };
    const pairs = getPeppolProfilePairs(request);
    expect(pairs.map((pair) => pair.processId)).toEqual([
      FRANCE_REGULATED_PROCESS_ID,
      FRANCE_NON_REGULATED_PROCESS_ID,
    ]);
    expect(pairs[0].docTypeId).toContain("urn:peppol:doctype:pdf+xml");
    expect(
      getPeppolProfilePairs({
        ...request,
        processId: `cenbii-procid-ubl::${FRANCE_NON_REGULATED_PROCESS_ID}`,
      }),
    ).toEqual([pairs[1]]);
    const document = { countrySpecific: { country: "FR", businessProcess: "NON_REGULATED" } };
    expect(getPeppolProfilePairs({ ...request, document })).toEqual([pairs[1]]);
    expect(
      getPeppolProfilePairs({ ...request, document, processId: FRANCE_REGULATED_PROCESS_ID }),
    ).toEqual([]);
    expect(getPeppolProfilePairs({ ...request, processId: billing })).toEqual([]);
  });
});
