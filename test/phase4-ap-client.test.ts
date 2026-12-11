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

  it("reports the receiving access point's refusal with its reason", async () => {
    answer(
      Response.json({
        overallSuccess: false,
        sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
        as4MessageId: "msg-1",
        as4ResponseErrors: [
          {
            errorCode: "EBMS:0004",
            severity: "failure",
            shortDescription: "Other",
            errorDetails:
              "[BR-SBDH-1]-The value of the SBDH element Receiver/Identifier SHALL match the Party/EndpointID element value of the receiver party.",
            refToMessageInError: "msg-1",
          },
        ],
      })
    );
    const result = await send();
    expect(result.ok).toBe(false);
    expect(result.outcomeUnknown).toBeUndefined();
    expect(result.sendingException).toEqual({
      message:
        "The receiving access point refused it: [BR-SBDH-1]-The value of the SBDH element Receiver/Identifier SHALL match the Party/EndpointID element value of the receiver party. (EBMS:0004)",
      category: "recipient_rejected",
    });
  });

  it("reports a refusal without a reason as a refusal", async () => {
    answer(
      Response.json({
        overallSuccess: false,
        sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
        as4ResponseErrors: [{}],
      })
    );
    const result = await send();
    expect(result.outcomeUnknown).toBeUndefined();
    expect(result.sendingException?.message).toBe(
      "The receiving access point refused it without giving a reason."
    );
  });

  it("leaves an AS4 error about another message unknown", async () => {
    answer(
      Response.json({
        overallSuccess: false,
        sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
        as4MessageId: "msg-1",
        as4ResponseErrors: [{ errorCode: "EBMS:0004", refToMessageInError: "msg-2" }],
      })
    );
    const result = await send();
    expect(result.outcomeUnknown).toBe(true);
    expect(result.sendingException).toBeUndefined();
  });

  it("names only the failures when the reply also holds warnings", async () => {
    answer(
      Response.json({
        overallSuccess: false,
        sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
        as4ResponseErrors: [
          { errorCode: "EBMS:0004", severity: "warning", description: "Ignored header" },
          { errorCode: "EBMS:0010", severity: "failure", description: "Payload rejected" },
        ],
      })
    );
    expect((await send()).sendingException?.message).toBe(
      "The receiving access point refused it: Payload rejected (EBMS:0010)"
    );
  });

  it("shortens a very long reason", async () => {
    answer(
      Response.json({
        overallSuccess: false,
        sendingResult: "AS4_ERROR_MESSAGE_RECEIVED",
        as4ResponseErrors: [{ errorDetails: "x".repeat(5000) }],
      })
    );
    const message = (await send()).sendingException?.message ?? "";
    expect(message.length).toBeLessThan(1100);
    expect(message.endsWith("…")).toBe(true);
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
    expect((await send()).outcomeUnknown).toBe(true);
  });
});
