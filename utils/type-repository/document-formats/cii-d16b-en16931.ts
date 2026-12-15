import { ciiD22bEn16931Format } from "./cii-d22b-en16931";

const processId = "urn:fdc:peppol.eu:poacc:en16931:any";
const translatableTitle = "EN 16931 CII Invoice + Credit Note D16B";

export const ciiD16bEn16931Format: typeof ciiD22bEn16931Format = {
  ...ciiD22bEn16931Format,
  key: "cii-d16b-en16931",
  translatableTitle,
  docTypeId: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100::CrossIndustryInvoice##urn:cen.eu:en16931:2017::D16B",
  supportedProcessIds: [processId],
  smpRegistration: [{ processId, translatableTitle }],
};
