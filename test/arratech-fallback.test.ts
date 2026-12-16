import { afterEach, beforeEach, expect, it } from "bun:test";
import { company, send, useSendingPipeline } from "./utils/sending-pipeline";
import { invoiceDocument } from "./e2e/documents";

const arratech = await import("@peppol/data/at/ap");
const recipient = await import("@peppol/data/recipient");
const capabilities = await import("@peppol/data/recipient-capabilities");
const claims = await import("@peppol/data/provider-sent/claims");
const { stub, sendAs4, recorded, sentEmails } = useSendingPipeline({
  transmission: () => ({ ok: true }),
});
const settings = ["API_KEY", "ORG_ID", "SMP_REF", "AP_REF"].map(key => "ARRATECH_TEST_" + key);
const previous = new Map(settings.map(key => [key, process.env[key]]));
const provider = company.accessPointProvider;

beforeEach(() => {
  company.accessPointProvider = "at-shared-ap-fr";
  for (const key of settings) process.env[key] = "test";
  stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);
  stub(capabilities, "getRecipientCapabilities").mockResolvedValue(null);
  stub(recipient, "verifyDocumentSupport").mockResolvedValue(undefined);
  stub(claims, "claimOutgoingEnvelope").mockResolvedValue(undefined);
  sendAs4.mockImplementation(arratech.sendAs4);
});

afterEach(() => {
  company.accessPointProvider = provider;
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function sendWithResponse(status: number) {
  const post = stub(globalThis, "fetch").mockImplementation(
    async () => new Response("Transaction rejected", { status })
  );
  const response = await send({
    documentType: "invoice",
    document: invoiceDocument(),
    recipient: "0208:0598726857",
    email: { when: "on_peppol_failure", to: ["buyer@example.org"] },
  }, { useTestNetwork: true });
  expect(post).toHaveBeenCalledWith(expect.stringContaining("/transactions?"), expect.objectContaining({ method: "POST" }));
  return response;
}

it.each([400, 401, 413, 422, 431])("sends the fallback immediately after a definitive HTTP %i refusal", async status => {
  const response = await sendWithResponse(status);
  expect(response.status).toBe(200);
  expect(sentEmails.map(email => email.to)).toEqual(["buyer@example.org"]);
  expect(recorded[0].delivery.emailFallback).toBeNull();
});

it.each([408, 409, 425, 429, 503])("keeps the fallback pending when HTTP %i leaves acceptance uncertain", async status => {
  const response = await sendWithResponse(status);
  expect(response.status).toBe(422);
  expect(response.body.outcomeUnknown).toBe(true);
  expect(sentEmails).toHaveLength(0);
  expect(recorded[0].delivery.emailFallback.to).toEqual(["buyer@example.org"]);
});
