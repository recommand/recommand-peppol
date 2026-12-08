import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { connectTestDatabase, testDatabaseUrl } from "./harness";
import type { MolliePayment } from "../../data/mollie/client";

// The €0.01 iDEAL payment of a Dutch verification belongs to one session. Starting it
// records it on the session, Mollie's webhook brings its outcome to the session that
// still holds it, and the check after the identity check reads it from there.

const TEAM = "team_nl";
const COMPANY = "c_nl";
const SESSION = "cvl_nl";

let pool: Pool;
let payments: typeof import("../../data/verification-payment");
let verification: typeof import("../../data/company-verification");
let getCompanyById: typeof import("../../data/companies").getCompanyById;
const originalBaseUrl = process.env.BASE_URL;

async function storedPayment() {
  const { rows } = await pool.query("SELECT verification_payment AS payment FROM company_verification_log WHERE id = $1", [SESSION]);
  return rows[0].payment;
}

const molliePayment = (overrides: Partial<MolliePayment> = {}): MolliePayment => ({
  id: "tr_first",
  status: "open",
  metadata: { companyVerificationLogId: SESSION },
  _links: { checkout: { href: "https://www.mollie.com/checkout/select-issuer/ideal/tr_first" } },
  ...overrides,
});

describe.skipIf(!testDatabaseUrl)("the verification payment of a Dutch company", () => {
  beforeAll(async () => {
    process.env.BASE_URL = "https://app.example.com";
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    payments = await import("../../data/verification-payment");
    verification = await import("../../data/company-verification");
    ({ getCompanyById } = await import("../../data/companies"));
    await pool.query(`INSERT INTO teams (id, name) VALUES ($1, $1)`, [TEAM]);
    await pool.query(
      `INSERT INTO peppol_team_extensions (id, is_playground, use_test_network, verification_requirements) VALUES ($1, false, false, 'strict')`,
      [TEAM]
    );
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, enterprise_number_scheme, enterprise_number,
         vat_number, is_smp_recipient, access_point_provider, smp_provider)
       VALUES ($1, $2, 'Bakkerij Jansen B.V.', 'Dorpsstraat 1', '1234AB', 'Utrecht', 'NL', '0106', '12345678', 'NL123456789B01',
         true, 'recommand-ap1', 'recommand-smp1')`,
      [COMPANY, TEAM]
    );
  });

  afterAll(async () => {
    await pool?.end();
    if (originalBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = originalBaseUrl;
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM company_verification_log");
    await pool.query(
      `INSERT INTO company_verification_log (id, company_id, status, company_name, enterprise_number, address, postal_code, city, country)
       VALUES ($1, $2, 'opened', 'Bakkerij Jansen B.V.', '12345678', 'Dorpsstraat 1', '1234AB', 'Utrecht', 'NL')`,
      [SESSION, COMPANY]
    );
  });

  // Mollie as it knows the payments it created.
  let mollie: Map<string, MolliePayment>;
  let mollieReads: string[];
  const getPayment = async (paymentId: string) => {
    mollieReads.push(paymentId);
    return mollie.get(paymentId) ?? null;
  };
  const molliePays = (paymentId: string, consumerName: string | null = "BAKKERIJ JANSEN BV") => {
    mollie.set(paymentId, { ...mollie.get(paymentId)!, status: "paid", details: { consumerName } });
  };

  beforeEach(() => {
    mollie = new Map();
    mollieReads = [];
  });

  async function start(created: MolliePayment = molliePayment(), log?: Awaited<ReturnType<typeof verification.getCompanyVerificationLog>>) {
    const requests: Parameters<typeof import("../../data/mollie/client").createMolliePayment>[0][] = [];
    const company = (await getCompanyById(COMPANY))!;
    const checkoutUrl = await payments.startVerificationPayment(log ?? (await verification.getCompanyVerificationLog(SESSION))!, company, {
      createPayment: async (request) => {
        requests.push(request);
        mollie.set(created.id, created);
        return created;
      },
      getPayment,
    });
    return { checkoutUrl, requests };
  }

  it("asks Mollie for €0.01 by iDEAL for this session and records the payment on it", async () => {
    const { checkoutUrl, requests } = await start();
    expect(checkoutUrl).toBe("https://www.mollie.com/checkout/select-issuer/ideal/tr_first");
    expect(requests).toEqual([
      {
        amount: "0.01",
        method: "ideal",
        description: "Verificatie Recommand Peppol",
        redirectUrl: `https://app.example.com/company-verification/${SESSION}/verify`,
        webhookUrl: "https://app.example.com/api/v1/internal/mollie-verification",
        metadata: { companyVerificationLogId: SESSION },
      },
    ]);
    expect(await storedPayment()).toEqual({ id: "tr_first", status: "open", payerName: null });
  });

  it("brings Mollie's outcome to the session, with the payer's name only", async () => {
    await start();
    molliePays("tr_first");
    expect(await payments.syncVerificationPayment("tr_first", { getPayment })).toEqual({
      id: "tr_first", status: "paid", payerName: "BAKKERIJ JANSEN BV",
    });
    expect(await storedPayment()).toEqual({ id: "tr_first", status: "paid", payerName: "BAKKERIJ JANSEN BV" });
  });

  it("gives the page of a payment that is still open again rather than replace it", async () => {
    await start();
    const again = await start(molliePayment({ id: "tr_second" }));
    expect(again.checkoutUrl).toBe("https://www.mollie.com/checkout/select-issuer/ideal/tr_first");
    expect(again.requests).toEqual([]);
    expect((await storedPayment()).id).toBe("tr_first");
  });

  it("asks to wait rather than replace a payment the bank is still processing", async () => {
    await start();
    mollie.set("tr_first", { ...mollie.get("tr_first")!, status: "pending" });
    await expect(start(molliePayment({ id: "tr_second" }))).rejects.toThrow("still being processed");
    expect((await storedPayment()).id).toBe("tr_first");
  });

  it("replaces a payment that expired, and no longer asks Mollie about the old one", async () => {
    await start();
    mollie.set("tr_first", { ...mollie.get("tr_first")!, status: "expired" });
    const replaced = await start(molliePayment({ id: "tr_second", _links: { checkout: { href: "https://www.mollie.com/checkout/tr_second" } } }));
    expect(replaced.checkoutUrl).toBe("https://www.mollie.com/checkout/tr_second");
    mollieReads = [];
    expect(await payments.syncVerificationPayment("tr_first", { getPayment })).toBeNull();
    expect(mollieReads).toEqual([]);
    expect(await storedPayment()).toEqual({ id: "tr_second", status: "open", payerName: null });
  });

  it("never takes a paid payment back to open, whatever an earlier read of Mollie says", async () => {
    await start();
    molliePays("tr_first");
    await payments.syncVerificationPayment("tr_first", { getPayment });
    mollie.set("tr_first", { ...mollie.get("tr_first")!, status: "open" });
    await payments.syncVerificationPayment("tr_first", { getPayment });
    expect((await storedPayment()).status).toBe("paid");
  });

  it("does not ask Mollie about an id no session holds, or that is no payment id", async () => {
    await start();
    mollieReads = [];
    expect(await payments.syncVerificationPayment("tr_unknown", { getPayment })).toBeNull();
    expect(await payments.syncVerificationPayment("tr_first' OR 1=1", { getPayment })).toBeNull();
    expect(mollieReads).toEqual([]);
    expect((await storedPayment()).status).toBe("open");
  });

  it("refreshes a payment that is not final when the representative is back, and keeps a final one", async () => {
    await start();
    molliePays("tr_first");
    mollieReads = [];
    const open = (await verification.getCompanyVerificationLog(SESSION))!;
    expect((await payments.refreshVerificationPayment(open, { getPayment }))?.status).toBe("paid");
    const paid = (await verification.getCompanyVerificationLog(SESSION))!;
    expect((await payments.refreshVerificationPayment(paid, { getPayment }))?.status).toBe("paid");
    expect(mollieReads).toEqual(["tr_first"]);
  });

  it("does not start a second payment once the first was paid, also before Mollie's webhook said so", async () => {
    await start();
    molliePays("tr_first");
    await expect(start(molliePayment({ id: "tr_second" }))).rejects.toThrow("already been made");
    expect((await storedPayment()).id).toBe("tr_first");
  });

  it("never replaces a paid payment, even for a session read before it was paid", async () => {
    const stale = (await verification.getCompanyVerificationLog(SESSION))!;
    await start();
    molliePays("tr_first");
    await payments.syncVerificationPayment("tr_first", { getPayment });
    await expect(start(molliePayment({ id: "tr_second" }), stale)).rejects.toThrow("payment has already been made");
    expect(await storedPayment()).toEqual({ id: "tr_first", status: "paid", payerName: "BAKKERIJ JANSEN BV" });
  });

  it("gives the page of the payment a request started at the same time rather than replace it", async () => {
    const readBefore = (await verification.getCompanyVerificationLog(SESSION))!;
    await start();
    const second = await start(molliePayment({ id: "tr_second", _links: { checkout: { href: "https://www.mollie.com/checkout/tr_second" } } }), readBefore);
    expect(second.requests).toHaveLength(1);
    expect(second.checkoutUrl).toBe("https://www.mollie.com/checkout/select-issuer/ideal/tr_first");
    expect((await storedPayment()).id).toBe("tr_first");
  });

  it("gives the paid payment, not the caller's open copy, when Mollie's answer comes too late to change it", async () => {
    await start();
    const stale = (await verification.getCompanyVerificationLog(SESSION))!;
    molliePays("tr_first");
    await payments.syncVerificationPayment("tr_first", { getPayment });
    mollie.set("tr_first", { ...mollie.get("tr_first")!, status: "open" });
    expect(await payments.refreshVerificationPayment(stale, { getPayment })).toEqual({
      id: "tr_first", status: "paid", payerName: "BAKKERIJ JANSEN BV",
    });
  });

  it("does not start a payment after the identity check started", async () => {
    await pool.query("UPDATE company_verification_log SET status = 'idVerificationRequested' WHERE id = $1", [SESSION]);
    await expect(start()).rejects.toThrow("already been submitted");
  });

  it("decides on the payment as Mollie knows it, also before its webhook arrived, and tells support about it", async () => {
    await start();
    molliePays("tr_first", "P. Jansen");
    const log = (await verification.getCompanyVerificationLog(SESSION))!;
    expect(log.verificationPayment?.status).toBe("open");
    const company = (await getCompanyById(COMPANY))!;
    const seen: unknown[] = [];
    const held = await verification.holdVerificationForRepresentativeReview(
      { log, company, verificationProofReference: "didit_session_1" },
      {
        findReview: async (_company, _name, session) => {
          seen.push(`${session.verificationPayment?.status} ${session.verificationPayment?.payerName}`);
          return "The name of the account the iDEAL payment came from does not match the company's name.";
        },
        notifySupport: async (review) => {
          seen.push(`${review.payment?.status} ${review.payment?.payerName}`);
        },
        refreshPayment: (current) => payments.refreshVerificationPayment(current, { getPayment }),
      }
    );
    expect(held).toBe(true);
    expect(seen).toEqual(["paid P. Jansen", "paid P. Jansen"]);
    expect((await storedPayment()).status).toBe("paid");
  });
});
