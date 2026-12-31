import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";

mock.module("@recommand/db", () => ({ db: {} }));

// Spied on rather than replaced as modules, so the files that test the real lookups keep them.
const naptr = await import("../utils/naptr");
const naptrSpy = spyOn(naptr, "resolveNaptr");
const teams = await import("../data/teams");
const teamSpy = spyOn(teams, "getTeamExtension").mockResolvedValue(null);

const { lookUpDocumentSupport, lookUpRecipient } = await import("../data/recipient-lookup");

const INVOICE =
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";

const serviceGroup = `
  <ServiceGroup>
    <ServiceMetadataReferenceCollection>
      <ServiceMetadataReference href="https://smp.example/iso6523-actorid-upis::0208:0123456789/services/busdox-docid-qns::${encodeURIComponent(INVOICE)}" />
    </ServiceMetadataReferenceCollection>
  </ServiceGroup>
`;

const serviceMetadata = (certificateExpiry?: string) => `
  <ServiceMetadata>
    <ServiceInformation>
      <ProcessList>
        <Process>
          <ProcessIdentifier>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ProcessIdentifier>
          <ServiceEndpointList>
            <Endpoint>
              <EndpointReference><Address>https://ap.example/as4</Address></EndpointReference>
              ${certificateExpiry ? `<Certificate>${certificateExpiry}</Certificate>` : ""}
            </Endpoint>
          </ServiceEndpointList>
        </Process>
      </ProcessList>
    </ServiceInformation>
  </ServiceMetadata>
`;

const fetchMock = spyOn(globalThis, "fetch");

function answer(respond: (url: string) => Response | Promise<Response>) {
  fetchMock.mockImplementation(
    Object.assign(async (input: URL | RequestInfo) => respond(String(input)), { preconnect: globalThis.fetch.preconnect }),
  );
}

beforeEach(() => {
  naptrSpy.mockResolvedValue({ status: "found", smpUrl: "https://smp.example" });
});

afterEach(() => {
  fetchMock.mockReset();
  naptrSpy.mockReset();
});

afterAll(() => {
  fetchMock.mockRestore();
  naptrSpy.mockRestore();
  teamSpy.mockRestore();
});

const steps = (result: Record<string, unknown>) =>
  (result.lookupTrace as { step: string; outcome: string }[]).map(({ step, outcome }) => `${step}:${outcome}`);

describe("lookUpRecipient", () => {
  it("says an address the SML has no entry for is not registered", async () => {
    naptrSpy.mockResolvedValue({ status: "absent" });
    const result = await lookUpRecipient("team", { peppolAddress: "0208:0123456789", includeLookupTrace: true });
    expect(result).toMatchObject({ isValid: false, failureReason: "not-registered" });
    expect(steps(result)).toEqual(["sml:not-found"]);
  });

  it("does not call an address unregistered when the SML gives no answer", async () => {
    naptrSpy.mockResolvedValue({ status: "unknown" });
    const result = await lookUpRecipient("team", { peppolAddress: "0208:0123456789" });
    expect(result).toMatchObject({ isValid: false, failureReason: "sml-unavailable" });
    expect(result.lookupTrace).toBeUndefined();
  });

  it("reports an SMP that answers with an error", async () => {
    answer(() => new Response("", { status: 500 }));
    const result = await lookUpRecipient("team", { peppolAddress: "0208:0123456789", includeLookupTrace: true });
    expect(result).toMatchObject({ isValid: false, failureReason: "smp-error" });
    expect(steps(result)).toEqual(["sml:ok", "service-group:error"]);
    expect(String(result.failureMessage)).toContain("it answered 500");
  });

  it("lists every step of a lookup that succeeds", async () => {
    answer((url) => new Response(url.includes("/services/") ? serviceMetadata() : serviceGroup));
    const result = await lookUpRecipient("team", {
      peppolAddress: "0208:0123456789",
      includeEndpointDetails: true,
      includeLookupTrace: true,
    });
    expect(result).toMatchObject({ isValid: true });
    expect(result.failureReason).toBeUndefined();
    expect(steps(result)).toEqual(["sml:ok", "service-group:ok", "service-metadata:ok"]);
  });
});

describe("lookUpDocumentSupport", () => {
  it("says a participant is not registered for a document type its SMP does not list", async () => {
    answer(() => new Response("", { status: 404 }));
    const result = await lookUpDocumentSupport("team", {
      peppolAddress: "0208:0123456789",
      registrations: [{ docTypeId: INVOICE }],
      includeLookupTrace: true,
    });
    expect(result).toMatchObject({ isValid: false, failureReason: "document-type-not-registered" });
    expect(steps(result)).toEqual(["sml:ok", "service-metadata:not-found"]);
  });

  it("reports an SMP that does not answer", async () => {
    answer(() => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    const result = await lookUpDocumentSupport("team", { peppolAddress: "0208:0123456789", registrations: [{ docTypeId: INVOICE }] });
    expect(result).toMatchObject({ isValid: false, failureReason: "smp-error" });
  });

  it("returns the endpoint when the participant is registered", async () => {
    answer(() => new Response(serviceMetadata()));
    const result = await lookUpDocumentSupport("team", { peppolAddress: "0208:0123456789", registrations: [{ docTypeId: INVOICE }] });
    expect(result).toMatchObject({ isValid: true, serviceEndpoint: "https://ap.example/as4" });
    expect(result.lookupTrace).toBeUndefined();
  });

  it("tries the next registration when the participant lacks the first", async () => {
    answer((url) => (url.includes("Other") ? new Response("", { status: 404 }) : new Response(serviceMetadata())));
    const result = await lookUpDocumentSupport("team", {
      peppolAddress: "0208:0123456789",
      registrations: [{ docTypeId: "Other" }, { docTypeId: INVOICE }],
      includeLookupTrace: true,
    });
    expect(result).toMatchObject({ isValid: true });
    expect(steps(result)).toEqual(["sml:ok", "service-metadata:not-found", "service-metadata:ok"]);
  });

  it("does not call a registration missing when the SMP failed on one of them", async () => {
    answer((url) => new Response("", { status: url.includes("Other") ? 500 : 404 }));
    const result = await lookUpDocumentSupport("team", {
      peppolAddress: "0208:0123456789",
      registrations: [{ docTypeId: "Other" }, { docTypeId: INVOICE }],
    });
    expect(result).toMatchObject({ isValid: false, failureReason: "smp-error" });
  });
});
