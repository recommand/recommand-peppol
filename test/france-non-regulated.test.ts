import { describe, expect, it } from "bun:test";
import {
  FRANCE_NON_REGULATED_PROCESS_ID,
  FRANCE_REGULATED_PROCESS_ID,
  getFranceBillingProcessId,
} from "@peppol/utils/type-repository/peppol/france-process";
import { COUNTRIES } from "../utils/countries";
import {
  frenchCountrySpecificSchema,
  getFrenchBusinessProcess,
  isFranceBillingProcessId,
  resolveFrenchProcessId,
} from "../utils/parsing/country-specific/france";
import { resolveCountrySpecificProcessId } from "../utils/parsing/country-specific/process";
import {
  getPeppolCodec,
  getPeppolCodecByDocTypeId,
  getPeppolCodecsForType,
  resolvePeppolProcessId,
  receivingCapabilities,
} from "@peppol/utils/type-repository/peppol";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { ublFranceCiusInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-cius-invoice";
import { facturXFranceCodec } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-france";
import { isSendingSupported } from "../utils/pipelines/sending/sending-policy";
import { prepareJsonDocument } from "@peppol/utils/pipelines/sending/prepare-json-document";
import { prepareXmlDocument } from "@peppol/utils/pipelines/sending/prepare-xml-document";
import { sendDocumentSchema } from "@peppol/utils/parsing/send-document";
import { ublFranceExtendedInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/france-extended-invoice";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { frenchInvoiceDocument } from "@peppol/test/e2e/documents";
import { company as sendingCompany } from "@peppol/test/utils/sending-pipeline";

const PEPPOL_BILLING_PROCESS_ID =
  "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";
const franceNonRegulatedReceivingCapabilities = receivingCapabilities.filter(
  (capability) => capability.processId === FRANCE_NON_REGULATED_PROCESS_ID,
);

const frenchCountrySpecific = {
  country: "FR" as const,
  billingMode: "S1" as const,
  recoveryCostsNote: "Indemnité forfaitaire de 40 EUR pour frais de recouvrement.",
  latePaymentPenaltiesNote: "Pénalités de retard selon les conditions de paiement.",
  earlyPaymentDiscountNote: "Aucun escompte accordé pour paiement anticipé.",
};

describe("France non-regulated process", () => {
  it("keeps receiving capabilities aligned with registered formats", () => {
    for (const capability of receivingCapabilities) {
      if (capability.formatKey === "peppol-ubl-invoice-response") continue;
      const format = getPeppolCodec(capability.formatKey);
      expect(format, capability.formatKey).toBeDefined();
      expect(format?.peppol.docTypeId).toBe(capability.docTypeId);
      expect(format?.peppol.supportedProcessIds).toContain(capability.processId);
    }
  });

  it("mirrors every French document type onto the non-regulated process", () => {
    for (const preset of franceNonRegulatedReceivingCapabilities) {
      expect(preset.processId).toBe(FRANCE_NON_REGULATED_PROCESS_ID);

      const regulatedCounterpart = receivingCapabilities.find(
        (candidate) =>
          candidate.docTypeId === preset.docTypeId &&
          candidate.processId === FRANCE_REGULATED_PROCESS_ID
      );
      expect(regulatedCounterpart).toBeDefined();
    }
  });

  it("offers both processes as presets without disturbing type lookups", () => {
    for (const preset of franceNonRegulatedReceivingCapabilities) {
      expect(receivingCapabilities).toContain(preset);
    }

    const titles = receivingCapabilities.map((preset) => preset.translatableTitle);
    expect(new Set(titles).size).toBe(titles.length);

    // A preset is one SMP capability to register, so syntaxes that carry invoices and
    // credit notes under the same identifier are offered once under a combined title.
    const capabilities = receivingCapabilities.map(
      (preset) => `${preset.docTypeId}|${preset.processId}`
    );
    expect(new Set(capabilities).size).toBe(capabilities.length);

    expect(getPeppolCodecsForType("invoice")[0]).toBe(
      peppolUblBis3InvoiceCodec,
    );
  });

  it("keeps the non-regulated process opt-in for French participants", () => {
    const france = COUNTRIES.find((country) => country.code === "FR");
    const defaultDocumentTypes = france?.defaultDocumentTypes ?? [];

    // Registering both processes by default would put a participant on the AT SMP
    // limit of 20 document types, so companies add the non-regulated ones themselves.
    expect(defaultDocumentTypes.length).toBeGreaterThan(0);
    expect(
      defaultDocumentTypes.every(
        (documentType) => documentType.processId !== FRANCE_NON_REGULATED_PROCESS_ID
      )
    ).toBe(true);
  });

  it("uses the same format for regulated and non-regulated capabilities", () => {
    const nonRegulatedCapability = franceNonRegulatedReceivingCapabilities.find(
      (capability) => capability.formatKey === ublFranceCiusInvoiceCodec.key,
    );
    expect(nonRegulatedCapability).toBeDefined();
    expect(getPeppolCodecByDocTypeId(nonRegulatedCapability!.docTypeId)).toBe(
      ublFranceCiusInvoiceCodec,
    );
  });

  it("selects the process from the declared business process", () => {
    expect(getFranceBillingProcessId("REGULATED")).toBe(FRANCE_REGULATED_PROCESS_ID);
    expect(getFranceBillingProcessId("NON_REGULATED")).toBe(
      FRANCE_NON_REGULATED_PROCESS_ID
    );
    expect(isFranceBillingProcessId(PEPPOL_BILLING_PROCESS_ID)).toBe(false);

    const nonRegulated = {
      countrySpecific: { ...frenchCountrySpecific, businessProcess: "NON_REGULATED" },
    };
    expect(
      resolveFrenchProcessId(
        FRANCE_REGULATED_PROCESS_ID,
        nonRegulated
      )
    ).toBe(FRANCE_NON_REGULATED_PROCESS_ID);
    expect(
      resolveFrenchProcessId(
        FRANCE_REGULATED_PROCESS_ID,
        nonRegulated
      )
    ).toBe(FRANCE_NON_REGULATED_PROCESS_ID);
    expect(
      resolveFrenchProcessId(FRANCE_NON_REGULATED_PROCESS_ID, {
        countrySpecific: { ...frenchCountrySpecific, businessProcess: "REGULATED" },
      })
    ).toBe(FRANCE_REGULATED_PROCESS_ID);
  });

  it("claims no document it has no say over", () => {
    // Not a French billing process, even though the document declares one.
    expect(
      resolveFrenchProcessId(PEPPOL_BILLING_PROCESS_ID, {
        countrySpecific: { ...frenchCountrySpecific, businessProcess: "NON_REGULATED" },
      })
    ).toBeUndefined();
    // French process, but the document leaves the choice open.
    expect(
      resolveFrenchProcessId(FRANCE_REGULATED_PROCESS_ID, {
        countrySpecific: frenchCountrySpecific,
      })
    ).toBeUndefined();
    expect(
      resolveFrenchProcessId(FRANCE_NON_REGULATED_PROCESS_ID, undefined)
    ).toBeUndefined();
  });

  it("moves an outgoing document onto the process its country selects", () => {
    const ublFormat = getPeppolCodecByDocTypeId(
      ublFranceCiusInvoiceCodec.peppol.docTypeId,
    );
    const facturXFormat = getPeppolCodecByDocTypeId(
      facturXFranceCodec.peppol.docTypeId,
    );
    if (!ublFormat || !facturXFormat) {
      throw new Error("French invoice format is not registered.");
    }
    const resolveFor = (countrySpecific: unknown) =>
      resolvePeppolProcessId(ublFormat, { countrySpecific });

    expect(resolveFor(frenchCountrySpecific)).toBe(FRANCE_REGULATED_PROCESS_ID);
    expect(
      resolveFor({ ...frenchCountrySpecific, businessProcess: "NON_REGULATED" })
    ).toBe(FRANCE_NON_REGULATED_PROCESS_ID);

    expect(
      resolvePeppolProcessId(facturXFormat, {
        countrySpecific: {
          ...frenchCountrySpecific,
          businessProcess: "NON_REGULATED",
        },
      }),
    ).toBe(FRANCE_NON_REGULATED_PROCESS_ID);
  });

  it("leaves documents of other countries on their own process", () => {
    expect(
      resolveCountrySpecificProcessId(PEPPOL_BILLING_PROCESS_ID, {
        countrySpecific: { country: "BE" },
      })
    ).toBe(PEPPOL_BILLING_PROCESS_ID);
    expect(
      resolveCountrySpecificProcessId(FRANCE_NON_REGULATED_PROCESS_ID, undefined)
    ).toBe(FRANCE_NON_REGULATED_PROCESS_ID);
  });

  it("reads the business process from the request document", () => {
    expect(
      getFrenchBusinessProcess({
        countrySpecific: { ...frenchCountrySpecific, businessProcess: "NON_REGULATED" },
      })
    ).toBe("NON_REGULATED");
    expect(getFrenchBusinessProcess({ countrySpecific: frenchCountrySpecific })).toBeUndefined();
    expect(getFrenchBusinessProcess({ countrySpecific: { country: "BE" } })).toBeUndefined();
    expect(getFrenchBusinessProcess("<Invoice/>")).toBeUndefined();
    expect(getFrenchBusinessProcess(undefined)).toBeUndefined();
  });

  it("keeps the business process optional and validated", () => {
    expect(frenchCountrySpecificSchema.safeParse(frenchCountrySpecific).success).toBe(true);
    expect(
      frenchCountrySpecificSchema.safeParse({
        ...frenchCountrySpecific,
        businessProcess: "NON_REGULATED",
      }).success
    ).toBe(true);
    expect(
      frenchCountrySpecificSchema.safeParse({
        ...frenchCountrySpecific,
        businessProcess: "B2C",
      }).success
    ).toBe(false);
  });
});

describe("France sending guard on the non-regulated process", () => {
  const bis3 = peppolUblBis3InvoiceCodec.peppol.docTypeId;
  const frenchCius = ublFranceCiusInvoiceCodec.peppol.docTypeId;
  const belgianCompany = { country: "BE", accessPointProvider: "recommand-ap1" as const };
  const frenchCompany = { country: "FR", accessPointProvider: "at-shared-ap-fr" as const };
  const frenchCompanyOffAccessPoint = {
    country: "FR",
    accessPointProvider: "recommand-ap1" as const,
  };
  const allowed = (
    docTypeId: string,
    processId: string,
    company: typeof belgianCompany | typeof frenchCompany,
  ) =>
    isSendingSupported({ docTypeId, processId, company, isPlayground: false });

  it("lets a company outside France send Peppol BIS 3 over the non-regulated process", () => {
    expect(allowed(bis3, FRANCE_NON_REGULATED_PROCESS_ID, belgianCompany)).toBe(true);
  });

  it("keeps the regulated process and the French formats from a company outside France", () => {
    expect(allowed(bis3, FRANCE_REGULATED_PROCESS_ID, belgianCompany)).toBe(false);
    expect(allowed(frenchCius, FRANCE_NON_REGULATED_PROCESS_ID, belgianCompany)).toBe(false);
  });

  it("keeps a French company to the French access point for both processes", () => {
    expect(allowed(bis3, FRANCE_NON_REGULATED_PROCESS_ID, frenchCompany)).toBe(true);
    expect(allowed(bis3, FRANCE_REGULATED_PROCESS_ID, frenchCompany)).toBe(true);
    expect(
      allowed(bis3, FRANCE_NON_REGULATED_PROCESS_ID, frenchCompanyOffAccessPoint),
    ).toBe(false);
  });
});

describe("French business process on a prepared document", () => {
  const frenchCompany = {
    ...sendingCompany,
    country: "FR",
    vatNumber: "FR40303265045",
    enterpriseNumber: "303265045",
    enterpriseNumberScheme: "0002",
    accessPointProvider: "at-shared-ap-fr",
  };

  it("stores the process a JSON document is sent over", async () => {
    for (const businessProcess of ["REGULATED", "NON_REGULATED"] as const) {
      const input = sendDocumentSchema.parse({
        recipient: "0225:341815675",
        documentType: "invoice",
        doctypeId: ublFranceExtendedInvoiceCodec.peppol.docTypeId,
        document: frenchInvoiceDocument({
          countrySpecific: { ...frenchCountrySpecific, businessProcess },
        }),
      });
      const prepared = await prepareJsonDocument({
        input: input as any,
        company: frenchCompany as any,
        senderAddress: "0225:303265045",
        recipientAddress: "0225:341815675",
        documentId: "doc_fr", language: "en",
      });
      expect(prepared.processId).toBe(getFranceBillingProcessId(businessProcess));
      expect(prepared.parsed.countrySpecific.businessProcess).toBe(businessProcess);
    }
  });

  it("takes the process from the processId when the document leaves it open", async () => {
    const { businessProcess: _, ...withoutProcess } = frenchCountrySpecific as any;
    const prepare = async (processId?: string) => {
      const input = sendDocumentSchema.parse({
        recipient: "0225:341815675",
        documentType: "invoice",
        doctypeId: ublFranceExtendedInvoiceCodec.peppol.docTypeId,
        processId,
        document: frenchInvoiceDocument({ countrySpecific: withoutProcess }),
      });
      return await prepareJsonDocument({
        input: input as any,
        company: frenchCompany as any,
        senderAddress: "0225:303265045",
        recipientAddress: "0225:341815675",
        documentId: "doc_fr", language: "en",
      });
    };

    for (const processId of [FRANCE_NON_REGULATED_PROCESS_ID, FRANCE_REGULATED_PROCESS_ID, undefined]) {
      const expected = processId ?? FRANCE_REGULATED_PROCESS_ID;
      const prepared = await prepare(processId);
      expect(prepared.processId).toBe(expected);
      expect(prepared.parsed.countrySpecific.businessProcess).toBe(
        expected === FRANCE_REGULATED_PROCESS_ID ? "REGULATED" : "NON_REGULATED",
      );
    }
  });

  it("stores the process raw XML is sent over, and the regulated default without one", async () => {
    const xml = ublFranceExtendedInvoiceCodec.encode(
      invoiceDocumentType.documentSchema.parse(
        frenchInvoiceDocument({
          countrySpecific: { ...frenchCountrySpecific, businessProcess: "NON_REGULATED" },
        }),
      ),
      {
        processId: FRANCE_NON_REGULATED_PROCESS_ID,
        senderAddress: "0225:303265045",
        recipientAddress: "0225:341815675",
        isDocumentValidationEnforced: false,
      },
    );
    const prepare = (processId?: string) =>
      prepareXmlDocument({
        documentType: "xml",
        recipient: "0225:341815675",
        document: xml,
        processId,
      } as any);

    expect(prepare(FRANCE_NON_REGULATED_PROCESS_ID)).toMatchObject({
      processId: FRANCE_NON_REGULATED_PROCESS_ID,
      parsed: { countrySpecific: { businessProcess: "NON_REGULATED" } },
    });
    expect(prepare()).toMatchObject({
      processId: FRANCE_REGULATED_PROCESS_ID,
      parsed: { countrySpecific: { businessProcess: "REGULATED" } },
    });
  });
});
