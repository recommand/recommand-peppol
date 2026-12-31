import { describe, expect, it } from "bun:test";
import type { SendDocument } from "../utils/parsing/send-document";
import type { Party } from "../utils/parsing/invoice/schemas";
import {
  companyDetailsStatus,
  recordCompanyDetails,
} from "../components/send-document/company-details";
import {
  applyCustomerParty,
  releaseCompanyDetails,
  setDocumentField,
  updateFormDocument,
  updatePdfGeneration,
  type Updater,
} from "../components/send-document/document-updates";

// The send-document form keeps one copy of the document and changes it with
// updaters. These tests apply updates the way React applies queued state
// updates: in order, each to the result of the previous one. Several updates
// are often queued from the same render, for example a keystroke and a field
// filled in by a request that has just returned. None of them may undo
// another.

function formState(initial: Partial<SendDocument>) {
  let state = initial;
  return {
    get: () => state,
    dispatch: (update: Updater<Partial<SendDocument>>) => {
      state = update(state);
    },
  };
}

const acme: Party = {
  name: "Acme",
  street: "Main Street 1",
  street2: null,
  city: "Brussels",
  postalZone: "1000",
  country: "BE",
  vatNumber: "BE0123456749",
  enterpriseNumber: null,
  email: null,
  phone: null,
};

describe("send-document updates", () => {
  it("keeps every keystroke when other updates land in between", () => {
    const form = formState({
      documentType: "invoice" as any,
      document: { invoiceNumber: "", lines: [], buyer: { ...acme, name: "" } } as any,
    });
    const typed = "A buyer name longer than thirty-two characters";

    for (let i = 0; i < typed.length; i++) {
      // The party form builds the party from what it rendered.
      const rendered = form.get().document as any;
      const party = { ...rendered.buyer, name: typed.slice(0, i + 1) };
      // A request started earlier (document number, own company details)
      // returns between the render and the keystroke being applied.
      form.dispatch(
        updateFormDocument(setDocumentField("invoiceNumber", `INV-${i}`))
      );
      form.dispatch(updateFormDocument(setDocumentField("buyer", party)));
    }

    const document = form.get().document as any;
    expect(document.buyer.name).toBe(typed);
    expect(document.invoiceNumber).toBe(`INV-${typed.length - 1}`);
  });

  it("keeps a counterparty edit queued in the same render as a document edit", () => {
    const form = formState({
      recipient: "",
      document: { invoiceNumber: "", lines: [] } as any,
    });

    form.dispatch(updateFormDocument(setDocumentField("buyer", acme)));
    form.dispatch(updateFormDocument(setDocumentField("seller", { ...acme, name: "Own company" })));
    form.dispatch((prev) => ({ ...prev, recipient: "0208:0123456749" }));
    form.dispatch(updateFormDocument(setDocumentField("invoiceNumber", "INV-1")));

    expect(form.get() as any).toEqual({
      recipient: "0208:0123456749",
      document: {
        invoiceNumber: "INV-1",
        lines: [],
        buyer: acme,
        seller: { ...acme, name: "Own company" },
      },
    });
  });

  it("starts from an empty document when the form holds none", () => {
    const update = updateFormDocument(setDocumentField("invoiceNumber", "INV-1"));
    expect(update({}).document as any).toEqual({ invoiceNumber: "INV-1" });
  });

  it("leaves a raw XML document alone", () => {
    const update = updateFormDocument(setDocumentField("invoiceNumber", "INV-1"));
    const xml: Partial<SendDocument> = { documentType: "xml" as any, document: "<Invoice/>" as any };
    expect(update(xml)).toBe(xml);
  });

  describe("applyCustomerParty", () => {
    it("fills in the selected customer as the counterparty", () => {
      expect(applyCustomerParty("buyer", acme)({ lines: [] })).toEqual({
        lines: [],
        buyer: acme,
      });
      expect(applyCustomerParty("seller", acme)({ lines: [] })).toEqual({
        lines: [],
        seller: acme,
      });
    });

    it("leaves edits to the same customer in place", () => {
      const edited = { lines: [], buyer: { ...acme, email: "billing@example.com" } };
      expect(applyCustomerParty("buyer", acme)(edited)).toBe(edited);
    });

    it("replaces a different counterparty", () => {
      const other = { lines: [], buyer: { ...acme, name: "Other" } };
      expect(applyCustomerParty("buyer", acme)(other).buyer).toEqual(acme);
    });
  });

  describe("releaseCompanyDetails", () => {
    const filled = {
      companyKey: "seller" as const,
      iban: "BE68539007547034",
      number: "INV-7",
      numberField: "invoiceNumber" as const,
    };

    it("drops the previous company's party, and the number and IBAN filled in for it", () => {
      const draft = {
        buyer: acme,
        invoiceNumber: "INV-7",
        lines: [{ name: "Consulting" }],
        paymentMeans: [{ iban: "BE68539007547034", paymentMethod: "credit_transfer", reference: "" }],
        seller: { ...acme, name: "Previous company" },
      };

      expect(releaseCompanyDetails(filled)(draft)).toEqual({
        buyer: acme,
        invoiceNumber: "",
        lines: [{ name: "Consulting" }],
        paymentMeans: [{ iban: "", paymentMethod: "credit_transfer", reference: "" }],
      });
    });

    it("keeps a number and IBAN the user changed", () => {
      const draft = {
        invoiceNumber: "MY-1",
        paymentMeans: [{ iban: "NL91ABNA0417164300", paymentMethod: "credit_transfer", reference: "" }],
        seller: { ...acme, name: "Previous company" },
      };

      expect(releaseCompanyDetails(filled)(draft)).toEqual({
        invoiceNumber: "MY-1",
        paymentMeans: [{ iban: "NL91ABNA0417164300", paymentMethod: "credit_transfer", reference: "" }],
      });
    });

    it("drops the buyer of a self-billing document and keeps its seller", () => {
      const draft = { buyer: { ...acme, name: "Previous company" }, seller: acme };

      expect(releaseCompanyDetails({ ...filled, companyKey: "buyer" })(draft)).toEqual({ seller: acme });
    });

    it("leaves a document without anything to drop unchanged", () => {
      const draft = { invoiceNumber: "", lines: [] };

      expect(releaseCompanyDetails(filled)(draft)).toBe(draft);
    });
  });

  describe("company details", () => {
    it("loads until both requests for the company have answered", () => {
      const started = recordCompanyDetails("company-b", "company", "loading")(null);
      const companyLoaded = recordCompanyDetails("company-b", "company", "loaded")(started);
      const bothLoaded = recordCompanyDetails("company-b", "defaults", "loaded")(companyLoaded);

      expect(companyDetailsStatus(started, "company-b")).toBe("loading");
      expect(companyDetailsStatus(companyLoaded, "company-b")).toBe("loading");
      expect(companyDetailsStatus(bothLoaded, "company-b")).toBe("loaded");
    });

    it("loads again for another company, ignoring what came back for the previous one", () => {
      const loaded = recordCompanyDetails(
        "company-a",
        "defaults",
        "loaded"
      )(recordCompanyDetails("company-a", "company", "loaded")(null));

      expect(companyDetailsStatus(loaded, "company-b")).toBe("loading");
      expect(recordCompanyDetails("company-b", "company", "loaded")(loaded)).toEqual({
        company: "loaded",
        companyId: "company-b",
      });
    });

    it("fails once both have answered and either failed", () => {
      const failed = recordCompanyDetails("company-b", "company", "failed")(null);

      expect(companyDetailsStatus(failed, "company-b")).toBe("loading");
      expect(companyDetailsStatus(recordCompanyDetails("company-b", "defaults", "loaded")(failed), "company-b")).toBe(
        "failed"
      );
    });
  });
});

describe("the options of the generated PDF", () => {
  it("keep each other when one changes", () => {
    const form = formState({ pdfGeneration: { enabled: true, filename: "invoice.pdf" } });
    form.dispatch(updatePdfGeneration({ template: "<p>{{documentNumber}}</p>" }));
    form.dispatch(updatePdfGeneration({ filename: "INV-1.pdf" }));
    expect(form.get().pdfGeneration).toEqual({
      enabled: true,
      filename: "INV-1.pdf",
      template: "<p>{{documentNumber}}</p>",
    });

    form.dispatch(updatePdfGeneration({ template: undefined }));
    expect(JSON.parse(JSON.stringify(form.get().pdfGeneration))).toEqual({ enabled: true, filename: "INV-1.pdf" });
  });

  it("stay away once the PDF is turned off", () => {
    const form = formState({ pdfGeneration: undefined });
    form.dispatch(updatePdfGeneration({ template: "<p></p>" }));
    expect(form.get().pdfGeneration).toBeUndefined();
  });
});
