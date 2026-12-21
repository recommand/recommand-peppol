import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import type { VerificationPayment } from "@peppol/data/verification-payment";

// The Dutch checks are tested through their dependencies and never reach the
// database. The alert and the email are caught.
mock.module("@recommand/db", () => ({ db: {} }));
const alerts: string[] = [];
const emails: Record<string, unknown>[] = [];
const telegram = await import("@peppol/utils/system-notifications/telegram");
const email = await import("@core/lib/email");
const spies = [
  spyOn(telegram, "sendSystemAlert"),
  spyOn(email, "sendEmail"),
];
beforeAll(() => {
  spies[0].mockImplementation((async (title: string, message: string) => { alerts.push(`${title}: ${message}`); }) as any);
  spies[1].mockImplementation((async (options: { email: { props: Record<string, unknown> } }) => { emails.push(options.email.props); }) as any);
});
afterAll(() => {
  for (const spy of spies) spy.mockRestore();
});

const {
  checkRepresentative,
  findRepresentativeReview,
  listRepresentatives,
  notifySupportOfRepresentativeReview,
  representativeCheckNeedsEnterpriseNumber,
} = await import(
  "@peppol/data/representative-checks"
);
const { requiresVerificationPayment } = await import("@peppol/data/verification-payment");
const { ViesUnavailableError, checkVatNumber } = await import("@peppol/data/vies/client");
const { getDiditWorkflowId } = await import("@peppol/data/didit/client");
type Dependencies = NonNullable<Parameters<typeof checkRepresentative>[2]>;

const company = { id: "c_nl", teamId: "team_1", name: "Bakkerij Jansen B.V.", country: "NL", enterpriseNumber: "12345678", vatNumber: "NL123456789B01" };
const withoutVat = { ...company, vatNumber: null };
const name = { firstName: "Piet", lastName: "Jansen" };

const paid = (payerName: string | null): VerificationPayment => ({ id: "tr_1", status: "paid", payerName });
const session = (verificationPayment: VerificationPayment | null) => ({ verificationPayment });

function dependencies({
  vat = { valid: true, name: "BAKKERIJ JANSEN B.V." },
}: { vat?: { valid: boolean; name: string | null } | Error } = {}) {
  const lookups: string[] = [];
  const deps: Dependencies = {
    getEnterpriseData: async () => { throw new Error("must not be called"); },
    fetchSigningAuthority: async () => { throw new Error("must not be called"); },
    checkVatNumber: async (vatNumber) => {
      lookups.push(`VIES:${vatNumber}`);
      if (vat instanceof Error) throw vat;
      return vat;
    },
  };
  return { deps, lookups };
}

afterEach(() => {
  alerts.length = 0;
  emails.length = 0;
});

describe("the representative of a Dutch company before the identity check", () => {
  it("lets them through on their typed name when the VAT number is valid", async () => {
    const { deps, lookups } = dependencies();
    expect(await checkRepresentative(company, name, deps)).toEqual(name);
    expect(lookups).toEqual(["VIES:NL123456789B01"]);
  });

  it("offers no list and asks for the typed name", async () => {
    const { deps, lookups } = dependencies();
    expect(await listRepresentatives(company, deps)).toEqual({
      representatives: [],
      nameWithoutList: "typed",
      registerUnavailable: false,
      companyNotInRegister: false,
    });
    expect(lookups).toEqual([]);
  });

  it("refuses a VAT number VIES does not know as valid", async () => {
    const { deps } = dependencies({ vat: { valid: false, name: null } });
    await expect(checkRepresentative(company, name, deps)).rejects.toThrow("not valid according to VIES");
  });

  it("lets them through without a VAT number, and without asking VIES", async () => {
    const { deps, lookups } = dependencies();
    expect(await checkRepresentative(withoutVat, name, deps)).toEqual(name);
    expect(lookups).toEqual([]);
  });

  it("lets them through while VIES cannot be reached", async () => {
    const { deps } = dependencies({ vat: new ViesUnavailableError("MS_UNAVAILABLE") });
    expect(await checkRepresentative(company, name, deps)).toEqual(name);
  });

  it("lets them through without an enterprise number", async () => {
    const { deps } = dependencies();
    expect(await checkRepresentative({ ...company, enterpriseNumber: null }, name, deps)).toEqual(name);
  });
});

describe("a Dutch company's verification form", () => {
  it("opens without an enterprise number", () => {
    const withoutEnterpriseNumber = { ...company, enterpriseNumber: null };
    expect(representativeCheckNeedsEnterpriseNumber(withoutEnterpriseNumber)).toBe(false);
    expect(representativeCheckNeedsEnterpriseNumber({ ...withoutEnterpriseNumber, country: "BE" })).toBe(true);
  });

  it("asks every Dutch company for the payment, outside playgrounds", () => {
    expect(requiresVerificationPayment(company, false)).toBe(true);
    expect(requiresVerificationPayment(company, true)).toBe(false);
    expect(requiresVerificationPayment({ ...company, country: "BE" }, false)).toBe(false);
  });
});

describe("the representative of a Dutch company after the identity check", () => {
  it("verifies when the payer and VIES carry the company's name", async () => {
    const { deps } = dependencies();
    expect(await findRepresentativeReview(company, name, session(paid("BAKKERIJ JANSEN BV")), deps)).toBeNull();
  });

  it("verifies a company without a VAT number on the payment alone", async () => {
    const { deps, lookups } = dependencies();
    expect(await findRepresentativeReview(withoutVat, name, session(paid("Bakkerij Jansen B.V.")), deps)).toBeNull();
    expect(lookups).toEqual([]);
  });

  it("holds the session when the payer carries another name, such as the owner's own", async () => {
    const { deps } = dependencies();
    const finding = await findRepresentativeReview(company, name, session(paid("P. Jansen")), deps);
    expect(finding).toBe("The name of the account the iDEAL payment came from does not match the company's name.");
    // The alert channel gets the finding, so it names no person.
    expect(finding).not.toContain("Jansen");
  });

  it("holds the session without a payment, or with one that was not paid", async () => {
    const { deps } = dependencies();
    expect(await findRepresentativeReview(company, name, session(null), deps)).toContain("No iDEAL payment");
    const failed: VerificationPayment = { id: "tr_1", status: "failed", payerName: null };
    expect(await findRepresentativeReview(company, name, session(failed), deps)).toContain("not completed (failed)");
    expect(await findRepresentativeReview(company, name, session(paid(null)), deps)).toContain("no name");
  });

  it("holds the session while VIES cannot be reached", async () => {
    const { deps } = dependencies({ vat: new ViesUnavailableError("TIMEOUT") });
    expect(await findRepresentativeReview(company, name, session(paid("Bakkerij Jansen B.V.")), deps)).toBe(
      "VIES could not be reached to check the VAT number."
    );
  });

  it("holds the session when VIES does not know the VAT number as valid", async () => {
    const { deps } = dependencies({ vat: { valid: false, name: null } });
    expect(await findRepresentativeReview(company, name, session(paid("Bakkerij Jansen B.V.")), deps)).toBe(
      "VIES does not know VAT number NL123456789B01 as valid."
    );
  });

  it("holds the session when VIES gives no name to tie the VAT number to the company", async () => {
    const { deps } = dependencies({ vat: { valid: true, name: null } });
    expect(await findRepresentativeReview(company, name, session(paid("Bakkerij Jansen B.V.")), deps)).toBe(
      "VIES gives no name for the VAT number, so nothing ties it to the company."
    );
  });

  it("holds the session when VIES registers the VAT number under another company's name", async () => {
    const { deps } = dependencies({ vat: { valid: true, name: "SLAGERIJ DE VRIES B.V." } });
    expect(await findRepresentativeReview(company, name, session(paid("Bakkerij Jansen B.V.")), deps)).toBe(
      "VIES registers the VAT number under another name than the company's."
    );
  });
});

describe("telling support about a held Dutch verification", () => {
  it("alerts without the names of people and emails support the payer", async () => {
    await notifySupportOfRepresentativeReview({
      company,
      sessionId: "cvl_nl",
      representativeName: "Piet Jansen",
      finding: "The name of the account the iDEAL payment came from does not match the company's name.",
      payment: paid("P. de Vries"),
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("enterprise number 12345678");
    expect(alerts[0]).not.toContain("Piet");
    expect(alerts[0]).not.toContain("de Vries");
    expect(emails).toEqual([
      expect.objectContaining({
        enterpriseNumber: "12345678",
        vatNumber: "NL123456789B01",
        representativeName: "Piet Jansen",
        paymentStatus: "paid",
        payerName: "P. de Vries",
      }),
    ]);
  });
});

describe("checking a VAT number in VIES", () => {
  const answer = (body: object, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("asks the member state by its prefix and gives the registered name", async () => {
    let url = "";
    const fetchImpl = (async (input: string | URL | Request) => {
      url = String(input);
      return new Response(JSON.stringify({ isValid: true, userError: "VALID", name: "ACME B.V." }));
    }) as typeof fetch;
    expect(await checkVatNumber("NL 1234.56789B01", { fetch: fetchImpl })).toEqual({ valid: true, name: "ACME B.V." });
    expect(url).toBe("https://ec.europa.eu/taxation_customs/vies/rest-api/ms/NL/vat/123456789B01");
  });

  it("gives no name where the member state shares none", async () => {
    expect(await checkVatNumber("NL123456789B01", { fetch: answer({ isValid: true, userError: "VALID", name: "---" }) })).toEqual({ valid: true, name: null });
  });

  it("knows an invalid number", async () => {
    expect(await checkVatNumber("NL123456789B01", { fetch: answer({ isValid: false, userError: "INVALID", name: "---" }) })).toEqual({ valid: false, name: null });
  });

  it("is unavailable when the member state cannot answer", async () => {
    await expect(checkVatNumber("NL123456789B01", { fetch: answer({ isValid: false, userError: "MS_UNAVAILABLE" }) })).rejects.toThrow(ViesUnavailableError);
    await expect(checkVatNumber("NL123456789B01", { fetch: answer({}, 503) })).rejects.toThrow(ViesUnavailableError);
  });
});

describe("the Didit workflow", () => {
  const original = { plain: process.env.DIDIT_WORKFLOW_ID, liveness: process.env.DIDIT_MATCH_LIVENESS_WORKFLOW_ID };
  afterEach(() => {
    for (const [variable, value] of [["DIDIT_WORKFLOW_ID", original.plain], ["DIDIT_MATCH_LIVENESS_WORKFLOW_ID", original.liveness]] as const) {
      if (value === undefined) delete process.env[variable];
      else process.env[variable] = value;
    }
  });

  it("adds face match and liveness for Dutch companies only", () => {
    process.env.DIDIT_WORKFLOW_ID = "plain";
    process.env.DIDIT_MATCH_LIVENESS_WORKFLOW_ID = "liveness";
    expect(getDiditWorkflowId("NL")).toBe("liveness");
    expect(getDiditWorkflowId("BE")).toBe("plain");
  });

  it("refuses to start without the workflow the company needs", () => {
    process.env.DIDIT_WORKFLOW_ID = "plain";
    delete process.env.DIDIT_MATCH_LIVENESS_WORKFLOW_ID;
    expect(() => getDiditWorkflowId("NL")).toThrow("DIDIT_MATCH_LIVENESS_WORKFLOW_ID");
    expect(getDiditWorkflowId("NO")).toBe("plain");
  });
});
