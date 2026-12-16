import { beforeEach, describe, expect, it, mock } from "bun:test";
import { createHmac } from "node:crypto";
import { Hono } from "hono";

const productionSecret = "production-" + crypto.randomUUID();
const testSecret = "test-" + crypto.randomUUID();
const productionAp = "ap-production";
const testAp = "ap-test";

const reports: unknown[] = [];
const sent: unknown[] = [];
let resolveEnvelope: (() => Promise<string | undefined>) | undefined;
const fetchTransaction = mock(async (_path: string, _options: unknown) => ({
  id: "tx-1", apId: testAp, docInstanceId: "env-1",
}));
let sentOutcome = "sent-by-us";
const alerts: string[] = [];
const alertMessages: string[] = [];
let receivingCompany: { id: string; teamId: string; name: string } | undefined;
let storedIncoming: { id: string }[] = [];
let downloaded: { body: string; contentType: string } | null = null;
let receive: (options: unknown) => Promise<void> = async () => {};

mock.module("@recommand/lib/api", () => ({ Server: Hono }));
mock.module("@recommand/lib/utils", () => ({
  actionSuccess: (value: unknown) => ({ success: true, ...(value as object) }),
  actionFailure: (value: unknown) => ({ success: false, error: String(value) }),
}));
mock.module("@peppol/utils/util", () => ({ UserFacingError: class extends Error {} }));
mock.module("@peppol/db/schema", () => ({ transmittedDocuments: { id: "id", apTransactionId: "ap", direction: "direction" } }));
mock.module("@recommand/db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => storedIncoming }) }) }) },
}));
mock.module("@peppol/data/at/ap", () => ({ downloadBusinessDocument: async () => downloaded }));
mock.module("@peppol/data/at/client", () => ({
  fetchArratechJson: fetchTransaction,
  getArratechConfig: (useTestNetwork: boolean) => ({ orgId: "org", apRef: useTestNetwork ? testAp : productionAp }),
}));
mock.module("@peppol/data/provider-sent", () => ({
  recordProviderSentTransaction: async (transaction: unknown) => {
    sent.push(transaction);
    return sentOutcome;
  },
}));
// The webhook only interprets the report; what it does to a delivery is the model's
// business and is tested there. The interpretation itself is the real one.
const model = await import("../../data/deliveries/model");
mock.module("@peppol/data/deliveries", () => ({
  ...model,
  applyProviderDeliveryReport: async (report: unknown, resolve?: typeof resolveEnvelope) => {
    resolveEnvelope = resolve;
    reports.push(report);
    return "applied";
  },
}));
mock.module("@peppol/utils/pipelines/receiving", () => ({
  receivingPipeline: (options: unknown) => receive(options),
}));
mock.module("@peppol/utils/system-notifications/telegram", () => ({
  sendSystemAlert: (title: string, message: string) => {
    alerts.push(title);
    alertMessages.push(message);
  },
}));
const findCompanyByPeppolId = mock(async (_options: unknown) => receivingCompany);
mock.module("@peppol/data/companies", () => ({ findCompanyByPeppolId }));

const { default: server } = await import("../../api/internal/arratech-webhook");

const failedPayload = {
  id: "tx-1",
  transactionStatus: "FAILED",
  createdAt: "2026-09-09T10:00:00Z",
  apId: productionAp,
  docInstanceId: "env-1",
  serviceError: {
    code: "TXE-1005",
    message: "The document could not be delivered to the recipient.",
    category: "TRANSPORT_ERROR",
  },
};

async function post(body: object, secret: string | null) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = {};
  if (secret !== null) {
    headers["x-arratech-webhook-sign"] = createHmac("sha256", secret).update(raw).digest("hex");
  }
  const response = await server.request("/arratech", { method: "POST", body: raw, headers });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function event(payload: object, eventType = "transaction.send_failed") {
  return { id: "evt-1", eventType, payload };
}

beforeEach(() => {
  reports.length = 0;
  sent.length = 0;
  sentOutcome = "sent-by-us";
  alerts.length = 0;
  alertMessages.length = 0;
  receivingCompany = undefined;
  findCompanyByPeppolId.mockClear();
  storedIncoming = [];
  downloaded = null;
  receive = async () => {};
  process.env.ARRATECH_WEBHOOK_SECRET = productionSecret;
  process.env.ARRATECH_TEST_WEBHOOK_SECRET = testSecret;
});

describe("transaction.send_failed", () => {
  it("continues processing failed sends with null addressing fields", async () => {
    const result = await post(event({ ...failedPayload, receiverId: null, senderId: null, docTypeId: null }), productionSecret);
    expect(result.status).toBe(200);
    expect(reports).toHaveLength(1);
  });

  it("recovers only the signed network's own transaction envelope", async () => {
    await post(event({ id: "tx-1" }), testSecret);
    expect(await resolveEnvelope?.()).toBe("env-1");
    expect(fetchTransaction).toHaveBeenCalledWith("/orgs/org/transactions/tx-1",
      expect.objectContaining({ useTestNetwork: true }));
    await post(event({ id: "tx-1" }), productionSecret);
    expect(await resolveEnvelope?.()).toBeUndefined();
    await post(event({ id: "tx-2" }), testSecret);
    expect(await resolveEnvelope?.()).toBeUndefined();
  });

  it("fails the transaction's delivery with the provider's error mapped to a category", async () => {
    const result = await post(event(failedPayload), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.outcome).toBe("applied");
    expect(reports).toEqual([
      {
        channel: "peppol",
        provider: "at-shared-ap-fr",
        providerTransactionId: "tx-1",
        useTestNetwork: false,
        status: "failed",
        failure: {
          category: "transport",
          message: "The document could not be delivered to the recipient.",
          providerCode: "TXE-1005",
        },
        eventId: "evt-1",
        eventType: "transaction.send_failed",
        payload: failedPayload,
      },
    ]);
    expect(sent).toEqual([]);
  });

  it("accepts a failure without error details or addressing, which the provider omits rather than nulls", async () => {
    const result = await post(event({ id: "tx-2", transactionStatus: "REJECTED", createdAt: "2026-09-09T10:00:00Z", apId: productionAp }), productionSecret);

    expect(result.status).toBe(200);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      providerTransactionId: "tx-2",
      status: "failed",
      failure: { category: "other", message: null, providerCode: null },
    });
  });

  it("takes the network from the signature when the access point is omitted", async () => {
    const { apId: _omitted, ...withoutAp } = failedPayload;

    const production = await post(event(withoutAp), productionSecret);
    const test = await post(event(withoutAp), testSecret);

    expect(production.status).toBe(200);
    expect(test.status).toBe(200);
    expect(reports.map((report) => (report as { useTestNetwork: boolean }).useTestNetwork)).toEqual([false, true]);
  });

  it("refuses to guess the network when both secrets match and no access point is reported", async () => {
    process.env.ARRATECH_TEST_WEBHOOK_SECRET = productionSecret;
    const { apId: _omitted, ...withoutAp } = failedPayload;

    const result = await post(event(withoutAp), productionSecret);

    expect(result.status).toBe(400);
    expect(reports).toEqual([]);
  });

  it("requires the signature to belong to the reported access point's network", async () => {
    const result = await post(event({ ...failedPayload, apId: testAp }), productionSecret);

    expect(result.status).toBe(401);
    expect(reports).toEqual([]);
  });

  it("ignores a failure for an access point that is not ours", async () => {
    const result = await post(event({ ...failedPayload, apId: "someone-elses-ap" }), productionSecret);

    expect(result.status).toBe(200);
    expect(reports).toEqual([]);
  });

  it("rejects a failure without a transaction id", async () => {
    const { id: _omitted, ...withoutId } = failedPayload;

    const result = await post(event(withoutId), productionSecret);

    expect(result.status).toBe(400);
    expect(reports).toEqual([]);
  });

  it("rejects an unsigned or wrongly signed report", async () => {
    expect((await post(event(failedPayload), null)).status).toBe(401);
    expect((await post(event(failedPayload), "not-a-secret")).status).toBe(401);
    expect(reports).toEqual([]);
  });
});

describe("other transaction events", () => {
  it("still ignores event types it does not handle", async () => {
    for (const eventType of ["mls.received", "webhooks.test"]) {
      const result = await post(event(failedPayload, eventType), productionSecret);
      expect(result.status).toBe(200);
      expect(result.body.message).toBe("Event type not processed");
    }
    expect(reports).toEqual([]);
    expect(sent).toEqual([]);
  });

  const completedPayload = {
    id: "tx-3",
    apId: productionAp,
    senderId: "0225:123456789",
    receiverId: "0208:0123456789",
    docTypeId: "doc-type",
    processId: "process",
    transactionStatus: "COMPLETED",
    docInstanceId: "env-3",
  };

  it("confirms the delivery of our own send when its transaction completes", async () => {
    const result = await post(event({ ...completedPayload }, "transaction.sent"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.outcome).toBe("sent-by-us");
    expect(result.body.delivery).toBe("applied");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ apTransactionId: "tx-3", useTestNetwork: false, docInstanceId: "env-3" });
    expect(reports).toEqual([
      {
        channel: "peppol",
        provider: "at-shared-ap-fr",
        providerTransactionId: "tx-3",
        useTestNetwork: false,
        status: "delivered",
        failure: null,
        eventId: "evt-1",
        eventType: "transaction.sent",
        payload: completedPayload,
      },
    ]);
  });

  it("confirms the delivery of a document the provider sent on our behalf just the same", async () => {
    sentOutcome = "recorded";
    const result = await post(event({ ...completedPayload, id: "tx-5" }, "transaction.sent"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.outcome).toBe("recorded");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ providerTransactionId: "tx-5", status: "delivered" });
  });

  it("does not turn a transaction.sent that is not completed into a failure", async () => {
    const payload = {
      id: "tx-4",
      apId: productionAp,
      senderId: "0225:123456789",
      receiverId: "0208:0123456789",
      docTypeId: "doc-type",
      processId: "process",
      transactionStatus: "FAILED",
    };

    const result = await post(event(payload, "transaction.sent"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.message).toBe("Transaction not completed");
    expect(sent).toEqual([]);
    expect(reports).toEqual([]);
  });
});

describe("transaction.received", () => {
  const receivedPayload = {
    id: "tx-6",
    apId: productionAp,
    senderId: "0225:123456789",
    receiverId: "0225:987654321",
    docTypeId: "doc-type",
    processId: "process",
    transactionStatus: "COMPLETED",
  };

  it("receives the document the provider delivered", async () => {
    downloaded = { body: "<Invoice />", contentType: "application/xml" };
    const received: unknown[] = [];
    receive = async (options) => {
      received.push(options);
    };

    const result = await post(event(receivedPayload, "transaction.received"), productionSecret);

    expect(result.status).toBe(200);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ apTransactionId: "tx-6", receiverId: "0225:987654321", useTestNetwork: false });
    expect(alerts).toEqual([]);
  });

  it("answers a receipt it cannot complete as a server error and alerts, so the provider retries", async () => {
    downloaded = { body: "<Invoice />", contentType: "application/xml" };
    receive = async () => {
      // What the pipeline throws for an address no company of ours holds, which used
      // to be answered as a bad request.
      const { UserFacingError } = await import("@peppol/utils/util");
      throw new UserFacingError("Company not found");
    };

    const result = await post(event(receivedPayload, "transaction.received"), productionSecret);

    expect(result.status).toBe(500);
    expect(alerts).toEqual(["Arratech Receipt Failed"]);
  });

  it("acknowledges a concurrent receipt only when the incoming transaction was stored", async () => {
    downloaded = { body: "<Invoice />", contentType: "application/xml" };
    receive = async () => {
      storedIncoming = [{ id: "doc_other_request" }];
      throw new Error("Insert failed", { cause: { code: "23505" } });
    };

    const result = await post(event(receivedPayload, "transaction.received"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.message).toBe("Already processed");
    expect(alerts).toEqual([]);
  });

  it("retries unrelated unique violations without disclosing query parameters", async () => {
    downloaded = { body: "<Invoice />", contentType: "application/xml" };
    receive = async () => {
      throw Object.assign(new Error("params: private-invoice-xml"), { code: "23505" });
    };

    const result = await post(event(receivedPayload, "transaction.received"), productionSecret);

    expect(result.status).toBe(500);
    expect(alertMessages).toHaveLength(1);
    expect(alertMessages[0]).toContain("tx-6");
    expect(alertMessages[0]).not.toContain("private-invoice-xml");
    expect(JSON.stringify(result.body)).not.toContain("private-invoice-xml");
  });

  it("acknowledges a transaction it already received without receiving it again", async () => {
    storedIncoming = [{ id: "doc_1" }];
    let received = 0;
    receive = async () => {
      received++;
    };

    const result = await post(event(receivedPayload, "transaction.received"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.message).toBe("Already processed");
    expect(received).toBe(0);
  });
});

describe("transaction.receive_failed", () => {
  const receiveFailed = {
    id: "tx-7",
    transactionStatus: "FAILED",
    createdAt: "2026-12-08T10:00:00Z",
    apId: productionAp,
    senderId: "0208:0123456789",
    receiverId: "0225:987654321",
    docTypeId: "doc-type",
    serviceError: { code: "TXE-1004", message: "The document failed validation.", category: "VALIDATION_ERROR" },
  };

  it("alerts support against the company the document was addressed to", async () => {
    receivingCompany = { id: "c_fr", teamId: "team_fr", name: "Exemple SARL" };

    const result = await post(event(receiveFailed, "transaction.receive_failed"), productionSecret);

    expect(result.status).toBe(200);
    expect(alerts).toEqual(["Arratech Receive Failed"]);
    expect(alertMessages[0]).toContain("Exemple SARL (company c_fr, team team_fr)");
    expect(alertMessages[0]).toContain("TXE-1004 (VALIDATION_ERROR)");
    expect(reports).toEqual([]);
  });

  it("only identifies registered receivers on the signed network", async () => {
    await post(event({ ...receiveFailed, apId: testAp }, "transaction.receive_failed"), testSecret);
    expect(findCompanyByPeppolId).toHaveBeenCalledWith({
      peppolId: receiveFailed.receiverId, useTestNetwork: true, requireSmpRecipient: true,
    });
  });

  it("still alerts when optional addressing fields are null", async () => {
    const payload = { ...receiveFailed, receiverId: null, senderId: null, docTypeId: null };
    const result = await post(event(payload, "transaction.receive_failed"), productionSecret);
    expect(result.status).toBe(200);
    expect(findCompanyByPeppolId).not.toHaveBeenCalled();
    expect(alertMessages[0]).toContain("an unreported receiver (production)");
  });

  it("reports the identifier when company lookup fails", async () => {
    findCompanyByPeppolId.mockRejectedValueOnce(new Error("Lookup unavailable"));
    await post(event(receiveFailed, "transaction.receive_failed"), productionSecret);
    expect(alertMessages[0]).toContain("0225:987654321 (production)");
  });

  it("ignores an unknown access point without looking up a company", async () => {
    const result = await post(event({ ...receiveFailed, apId: "unknown" }, "transaction.receive_failed"), productionSecret);
    expect(result.status).toBe(200);
    expect(findCompanyByPeppolId).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
  });

  it("reports an unmatched identifier without claiming ownership or relaying free-form provider text", async () => {
    const result = await post(event(receiveFailed, "transaction.receive_failed"), productionSecret);

    expect(result.status).toBe(200);
    expect(alertMessages).toHaveLength(1);
    expect(alertMessages[0]).toContain("0225:987654321 (production)");
    expect(alertMessages[0]).toContain("TXE-1004 (VALIDATION_ERROR)");
    expect(alertMessages[0]).not.toContain(receiveFailed.serviceError.message);
  });

  it("rejects receive failures signed for a different network", async () => {
    const result = await post(event(receiveFailed, "transaction.receive_failed"), testSecret);

    expect(result.status).toBe(401);
    expect(alerts).toEqual([]);
  });

  it("alerts for a minimal report without addressing or details, on the network of the signature", async () => {
    const result = await post(
      event({ id: "tx-8", transactionStatus: "FAILED", createdAt: "2026-12-08T10:00:00Z" }, "transaction.receive_failed"),
      testSecret
    );

    expect(result.status).toBe(200);
    expect(alertMessages[0]).toContain("an unreported receiver (test network)");
    expect(alertMessages[0]).toContain("No error details were reported.");
  });

  it("does not alert for a duplicate of a document already received", async () => {
    const duplicate = { ...receiveFailed, serviceError: { code: "TXE-1011", message: "Already received", category: "DUPLICATE" } };

    const result = await post(event(duplicate, "transaction.receive_failed"), productionSecret);

    expect(result.status).toBe(200);
    expect(result.body.message).toBe("Duplicate");
    expect(alerts).toEqual([]);
  });

  it("does not alert when the transaction's document was received after all", async () => {
    storedIncoming = [{ id: "doc_7" }];

    const result = await post(event(receiveFailed, "transaction.receive_failed"), productionSecret);

    expect(result.body.message).toBe("Already received");
    expect(alerts).toEqual([]);
  });
});
