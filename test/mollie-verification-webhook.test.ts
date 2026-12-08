import { afterAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";

// Mollie posts only the payment's id, form encoded; the payment itself is read back
// from Mollie by syncVerificationPayment, which is replaced here.
mock.module("@recommand/db", () => ({ db: {} }));
const verificationPayment = await import("@peppol/data/verification-payment");
const { default: server } = await import("../api/internal/mollie-verification-webhook");

const synced: string[] = [];
let syncFails = false;
const sync = spyOn(verificationPayment, "syncVerificationPayment").mockImplementation(async (paymentId: string) => {
  if (syncFails) throw new Error("Mollie is down");
  synced.push(paymentId);
  return null;
});
afterAll(() => sync.mockRestore());

beforeEach(() => {
  synced.length = 0;
  syncFails = false;
});

function send(body: string) {
  return server.request("/mollie-verification", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
}

describe("the Mollie verification webhook", () => {
  it("reads the payment back from Mollie by the id it was given", async () => {
    expect((await send("id=tr_WDqYK6vllg")).status).toBe(200);
    expect(synced).toEqual(["tr_WDqYK6vllg"]);
  });

  it("refuses a call without a payment id", async () => {
    expect((await send("")).status).toBe(400);
    expect(synced).toEqual([]);
  });

  it("answers an error while Mollie cannot be read, so that Mollie tries again", async () => {
    syncFails = true;
    expect((await send("id=tr_WDqYK6vllg")).status).toBe(500);
  });
});
