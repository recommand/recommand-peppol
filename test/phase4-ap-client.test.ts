import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { sendAs4 } from "../data/phase4-ap/client";

// What the Recommand access point's answer says about whether a failed send may have
// gone out, which decides whether it can be retried.

const fetchMock = spyOn(globalThis, "fetch");

afterAll(() => {
  fetchMock.mockRestore();
});

const send = () =>
  sendAs4({
    body: "<Invoice/>",
    countryC1: "BE",
    docTypeId: "doc-type",
    processId: "process",
    receiverId: "0208:0428643097",
    senderId: "0208:0123456749",
    useTestNetwork: true,
  });

const answer = (response: Response) => {
  fetchMock.mockImplementation((async () => response) as unknown as typeof fetch);
};

describe("sendAs4", () => {
  it("reports a send that went out", async () => {
    answer(Response.json({ as4MessageId: "msg-1", overallSuccess: true }));
    const result = await send();
    expect(result.ok).toBe(true);
    expect(result.outcomeUnknown).toBeUndefined();
  });

  it("leaves a failed send it answered unknown, since it may have timed out after delivery", async () => {
    answer(Response.json({ overallSuccess: false, sendingException: { message: "Read timed out" } }));
    const result = await send();
    expect(result.ok).toBe(false);
    expect(result.outcomeUnknown).toBe(true);
  });

  it("reports the errors the receiving access point answered with as a refusal", async () => {
    answer(Response.json({
      overallSuccess: false,
      sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
      as4ResponseError: true,
      as4ResponseErrors: [{
        errorCode: "EBMS:0004",
        severity: "failure",
        category: "Content",
        shortDescription: "Other",
        description: "An undefined error occurred.",
        errorDetails: "Provided Peppol Document has validation errors:\n[error] [BR-01] in [Invoice/DueDate] The due date may not be in the past.",
      }],
    }));
    const result = await send();
    expect(result.ok).toBe(false);
    expect(result.outcomeUnknown).toBeUndefined();
    expect(result.sendingException).toEqual({
      message: "The receiving access point refused the document: EBMS:0004 (Other): Provided Peppol Document has validation errors: [error] [BR-01] in [Invoice/DueDate] The due date may not be in the past.",
      category: "validation",
    });
  });

  it("reports a refusal outside the document's content as rejected by the recipient", async () => {
    answer(Response.json({
      overallSuccess: false,
      as4ResponseErrors: [{
        errorCode: "EBMS:0101",
        severity: "failure",
        category: "Processing",
        shortDescription: "FailedAuthentication",
        description: "The signature could not be verified.",
      }],
    }));
    const result = await send();
    expect(result.outcomeUnknown).toBeUndefined();
    expect(result.sendingException).toEqual({
      message: "The receiving access point refused the document: EBMS:0101 (FailedAuthentication): The signature could not be verified.",
      category: "recipient_rejected",
    });
  });

  it("leaves a send whose answered errors are only warnings unknown", async () => {
    answer(Response.json({
      overallSuccess: false,
      as4ResponseErrors: [{ errorCode: "EBMS:0301", severity: "warning", shortDescription: "MissingReceipt" }],
    }));
    const result = await send();
    expect(result.outcomeUnknown).toBe(true);
    expect(result.sendingException).toEqual({
      message: "The receiving access point answered with: EBMS:0301 (MissingReceipt)",
    });
  });

  it("shortens a long list of errors", async () => {
    answer(Response.json({
      overallSuccess: false,
      as4ResponseErrors: [{ errorCode: "EBMS:0004", severity: "failure", errorDetails: "x".repeat(5000) }],
    }));
    const message = (await send()).sendingException?.message ?? "";
    expect(message.length).toBe(2000);
    expect(message.endsWith("…")).toBe(true);
  });

  it("reports the access point's result when it gives neither errors nor an exception", async () => {
    answer(Response.json({ overallSuccess: false, sendingResult: "NO_SIGNAL_MESSAGE_RECEIVED" }));
    const result = await send();
    expect(result.sendingException).toEqual({ message: "The access point reported NO_SIGNAL_MESSAGE_RECEIVED." });
    expect(result.outcomeUnknown).toBe(true);
  });

  it("reports the status of a request the access point did not answer with a report", async () => {
    answer(new Response("Unavailable", { status: 503 }));
    expect((await send()).sendingException).toEqual({ message: "The access point answered HTTP 503." });
  });

  it("reports a request the access point refused as refused", async () => {
    answer(new Response("Bad request", { status: 400 }));
    expect((await send()).outcomeUnknown).toBeUndefined();
    answer(new Response("Too many requests", { status: 429 }));
    expect((await send()).outcomeUnknown).toBeUndefined();
  });

  it("leaves a timeout or a server error unknown", async () => {
    answer(new Response("Timeout", { status: 408 }));
    expect((await send()).outcomeUnknown).toBe(true);
    answer(new Response("Unavailable", { status: 503 }));
    expect((await send()).outcomeUnknown).toBe(true);
  });

  it("leaves any other 4xx unknown, since it may have come after the access point took the document", async () => {
    answer(new Response("Conflict", { status: 409 }));
    expect((await send()).outcomeUnknown).toBe(true);
  });

  it("leaves a lost connection unknown", async () => {
    fetchMock.mockImplementation((async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    const result = await send();
    expect(result.outcomeUnknown).toBe(true);
    expect(result.sendingException).toEqual({
      message: "The access point could not be reached, or its answer could not be read.",
    });
  });
});
