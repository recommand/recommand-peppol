import { describe, expect, it } from "bun:test";
import { receivingCapabilities } from "../utils/type-repository/receiving-capabilities";
import codeList from "../utils/data/peppol-document-types-v9.8.json";

describe("Peppol code lists", () => {
  it("only advertises active document types and their registered processes", () => {
    for (const capability of receivingCapabilities) {
      const entry = codeList.values.find((item) => item.value === capability.docTypeId);
      expect(entry?.state).toBe("active");
      expect(entry?.["process-ids"]?.map((process) => process.value)).toContain(capability.processId);
    }
  });
});
