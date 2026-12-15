import { z } from "zod";
import { Decimal } from "decimal.js";
import "zod-openapi/extend";
import { zCurrencies, zReceivedCurrencies } from "@peppol/utils/currencies";
import { PAYMENT_MEANS } from "@peppol/utils/payment-means";
import { ITEM_TYPE_IDENTIFICATION_CODES } from "@peppol/utils/item-type-identification-codes";
import { zodValidIsoIcdSchemeIdentifiers } from "@peppol/utils/iso-icd-scheme-identifiers";
import { countrySpecificSchema } from "../country-specific/schemas";

export const VAT_CATEGORIES = {
  AE: "Vat Reverse Charge",
  E: "Exempt from Tax",
  S: "Standard rate",
  Z: "Zero rated goods",
  G: "Free export item, VAT not charged",
  O: "Services outside scope of tax",
  K: "VAT exempt for EEA intra-community supply",
  L: "Canary Islands general indirect tax",
  M: "Tax for production, services and importation in Ceuta and Melilla",
  B: "Transferred (VAT), In Italy",
} as const;

export type VatCategory = keyof typeof VAT_CATEGORIES;

const toDecimalString = (val: number | string) => new Decimal(val).toFixed(2);
const toUnlimitedDecimalString = (val: number | string) =>
  new Decimal(val).toString();
// Prices keep unlimited precision but always show at least 2 decimal places,
// so a value like "12.40" is preserved instead of being normalized to "12.4".
const toPriceDecimalString = (val: number | string) => {
  const decimal = new Decimal(val);
  return decimal.toFixed(Math.max(2, decimal.decimalPlaces()));
};

// Create a reusable decimal transform schema
export const decimalSchema = z
  .union([z.number(), z.string()])
  .refine(
    (val) => {
      try {
        const decimal = new Decimal(val);
        return decimal.isNaN() === false && decimal.isFinite() === true;
      } catch (error) {
        return false;
      }
    },
    { message: "Invalid decimal" }
  )
  .transform(toDecimalString)
  .openapi({
    type: "string",
    examples: ["21.00"],
    description: "Decimal number as a string with 2 decimal places",
  });

export const unlimitedDecimalSchema = z
  .union([z.number(), z.string()])
  .refine(
    (val) => {
      try {
        const decimal = new Decimal(val);
        return decimal.isNaN() === false && decimal.isFinite() === true;
      } catch (error) {
        return false;
      }
    },
    { message: "Invalid decimal" }
  )
  .transform(toUnlimitedDecimalString)
  .openapi({
    type: "string",
    examples: ["21.00"],
    description: "Decimal number as a string with flexible precision",
  });

export const priceDecimalSchema = z
  .union([z.number(), z.string()])
  .refine(
    (val) => {
      try {
        const decimal = new Decimal(val);
        return decimal.isNaN() === false && decimal.isFinite() === true;
      } catch (error) {
        return false;
      }
    },
    { message: "Invalid decimal" }
  )
  .transform(toPriceDecimalString)
  .openapi({
    type: "string",
    examples: ["12.40"],
    description:
      "Decimal number as a string with flexible precision",
  });

export const partyIdentifierSchema = z
  .object({
    identifier: z.string().min(1).openapi({
      examples: ["50012345"],
      description: "The identifier itself.",
    }),
    scheme: z.string().nullish().openapi({
      examples: ["0088"],
      description:
        "The ISO/IEC 6523 scheme the identifier is issued under, as listed [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/ICD/). Leave it out for an identifier without a registered scheme, such as a supplier number the buyer assigned to you.",
    }),
  })
  .openapi({
    ref: "PartyIdentifier",
    description:
      "An identifier of a party other than its VAT number, its enterprise number or its Peppol address.",
  });

export const partySchema = z
  .object({
    vatNumber: z.string().nullish().openapi({
      examples: ["BE1234567894"],
      description:
        "The VAT number including its country prefix, for example BE0123456789.",
    }),
    enterpriseNumberScheme: zodValidIsoIcdSchemeIdentifiers.nullish().openapi({ description: "The scheme that corresponds to the enterprise number. Can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/ICD/)." }),
    enterpriseNumber: z.string().nullish().openapi({
      examples: ["1234567894"],
      description:
        "The national registration number without a country prefix, paired with `enterpriseNumberScheme`.",
    }),
    taxRegistrationId: z.string().min(1).nullish().openapi({
      examples: ["Foretaksregisteret"],
      description:
        "The seller's tax registration identifier (BT-32): a local tax number, or a statement of the seller's registered tax status that the seller's country requires. A Norwegian AS or ASA states `Foretaksregisteret`, a Swedish seller approved for F-tax states `Godkänd för F-skatt`. Only the seller has one: it is refused on the buyer, and not read from a received buyer.",
    }),
    partyIdentifiers: z.array(partyIdentifierSchema).nullish().openapi({
      examples: [[{ identifier: "50012345" }]],
      description:
        "The seller identifier (BT-29) on the seller and the buyer identifier (BT-46) on the buyer, for example the supplier number a public buyer assigned to you, or the code a public buyer is known by. The seller can have several identifiers, the buyer at most one.",
    }),
    name: z.string().openapi({
      examples: ["Example Company"],
      description: "The registered name of the party.",
    }),
    street: z.string().openapi({
      examples: ["Example Street 1"],
      description: "The street name and number of the party's address.",
    }),
    street2: z.string().nullish().openapi({
      examples: ["Suite 100"],
      description:
        "An extra address line, for example a suite or a building name.",
    }),
    city: z.string().openapi({
      examples: ["Brussels"],
      description: "The city of the party's address.",
    }),
    postalZone: z.string().openapi({
      examples: ["1000"],
      description: "The postal code of the party's address.",
    }),
    country: z
      .string()
      .length(2, "Country code must be in ISO 3166-1:Alpha2 format")
      .openapi({
        examples: ["BE"],
        description:
          "The country of the party's address, as an ISO 3166-1 alpha-2 code.",
      }),
    email: z.string().nullish().openapi({
      examples: ["email@example.com"],
      description:
        "The email address of the party. If not provided, the email address will not be included in the document.",
    }),
    phone: z.string().nullish().openapi({
      examples: ["887 654 321"],
      description:
        "The phone number of the party. Must contain at least 3 digits. If not provided, the phone number will not be included in the document.",
    }),
  })
  .openapi({ ref: "Party" });

export const deliverySchema = z
  .object({
    date: z.string().date().nullish().openapi({
      examples: ["2025-03-20"],
      description: "The date of the delivery.",
    }),
    locationIdentifier: z
      .object({
        scheme: z.string().openapi({ examples: ["0088"] }),
        identifier: z.string().openapi({ examples: ["123456789"] }),
      })
      .openapi({
        description:
          "The identifier of a delivery location within a registered scheme. Schemes can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/ICD/).",
        examples: [{ identifier: "123456789", scheme: "0088" }],
        ref: "LocationIdentifier",
      })
      .nullish(),
    location: z
      .object({
        city: z.string().nullish().openapi({ examples: ["Brussels"] }),
        country: z
          .string()
          .length(2, "Country code must be in ISO 3166-1:Alpha2 format")
          .openapi({ examples: ["BE"] }),
        postalZone: z.string().nullish().openapi({ examples: ["1000"] }),
        street: z.string().nullish().openapi({ examples: ["Example Street 1"] }),
        street2: z.string().nullish().openapi({ examples: ["Suite 100"] }),
      })
      .openapi({ ref: "DeliveryLocation" }),
    recipientName: z.string().openapi({
      examples: ["Company Ltd."],
      description:
        "The name of the party to which the goods and services are delivered.",
    }),
  })
  .partial()
  .openapi({ ref: "Delivery" });

export const periodSchema = z
  .object({
    startDate: z.string().date().nullish().openapi({
      examples: ["2025-03-01"],
      description: "The first day of the period.",
    }),
    endDate: z.string().date().nullish().openapi({
      examples: ["2025-03-31"],
      description: "The last day of the period.",
    }),
  })
  .refine((period) => period.startDate || period.endDate, {
    message: "A period needs a startDate or an endDate.",
  })
  .refine(
    (period) => !period.startDate || !period.endDate || period.startDate <= period.endDate,
    { message: "The endDate of a period must not be before its startDate." }
  )
  .openapi({
    ref: "Period",
    description:
      "A period of time. Give at least a startDate or an endDate; the endDate must not be before the startDate.",
  });

export type Period = z.infer<typeof periodSchema>;

export const paymentMandateSchema = z
  .object({
    reference: z.string().min(1).openapi({
      examples: ["MANDATE-2026-001"],
      description:
        "The reference of the mandate under which the amount is collected (BT-89), as agreed with the buyer.",
    }),
    debitedAccount: z.string().nullish().openapi({
      examples: ["BE71096123456769"],
      description:
        "The buyer's account the amount is collected from (BT-91), usually an IBAN.",
    }),
  })
  .openapi({
    ref: "PaymentMandate",
    description:
      "The direct debit mandate the amount is collected under. A SEPA direct debit (`sepa_direct_debit`) needs one: Peppol rule PEPPOL-EN16931-R061 refuses a direct debit without a mandate reference.",
  });

export const paymentMeansSchema = z
  .object({
    name: z.string().nullish().openapi({
      examples: ["Credit Transfer"],
      description: "The name of the payment means.",
    }),
    paymentMethod: z
      .enum([
        ...(PAYMENT_MEANS.map((payment) => payment.key) as [
          string,
          ...string[],
        ]),
        "other",
      ])
      .default("credit_transfer")
      .openapi({
        examples: ["credit_transfer"],
        description: `How the invoice is to be paid. Defaults to \`credit_transfer\`. Accepted values: ${[
          ...PAYMENT_MEANS.map((payment) => `\`${payment.key}\``),
          "`other`",
        ].join(", ")}.`,
      }),
    reference: z.string().default("").openapi({
      examples: ["INV-2026-001"],
      description:
        "The payment reference the buyer should quote when paying, such as a structured communication.",
    }),
    iban: z.string().nullish().openapi({
      examples: ["BE1234567890"],
      description:
        "The account the payment is to be made to, usually an IBAN. A credit transfer needs one. Leave it out when there is no account to pay into, as with a direct debit or a card payment.",
    }),
    financialInstitutionBranch: z.string().nullish().openapi({
      description:
        "An identifier for the payment service provider where a payment account is located. Such as a BIC or a national clearing code where required.",
    }),
    mandate: paymentMandateSchema.nullish(),
  })
  .openapi({ ref: "PaymentMeans" });

export const paymentTermsSchema = z
  .object({
    note: z.string().openapi({
      description: "The payment terms as free text.",
      examples: ["Net 30"],
    }),
  })
  .openapi({ description: "Optional payment terms.", ref: "PaymentTerms" });

export const vatCategoryEnum = z
  .enum(Object.keys(VAT_CATEGORIES) as [VatCategory, ...VatCategory[]])
  .openapi({
    description:
      "VAT category code. All codes can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL5305/). When sending regular invoices, you should most often use the `S` category. When sending an invoice to another EU country, use the `AE` category for VAT Reverse Charge. In those cases, it is still recommended to include a note in the invoice explaining that the VAT Reverse Charge applies.",
    examples: ["S"],
    ref: "VatCategory",
  });

export const vatSchema = z
  .object({
    category: vatCategoryEnum.default("S"),
    percentage: decimalSchema.openapi({
      description: "The VAT rate as a percentage, for example 21.00.",
    }),
  })
  .openapi({ ref: "VAT" });

export const vatSubtotalSchema = z
  .object({
    taxableAmount: decimalSchema.openapi({
      description:
        "The total amount in this VAT category and rate that the VAT is calculated on.",
    }),
    vatAmount: decimalSchema.openapi({
      description: "The VAT amount for this VAT category and rate.",
    }),
    category: vatCategoryEnum,
    percentage: decimalSchema.openapi({
      description: "The VAT rate as a percentage, for example 21.00.",
    }),
    exemptionReasonCode: z.string().nullish().openapi({
      description:
        "If the invoice is exempt from VAT, this (or exemptionReason) is required. The exemption reason code identifier must belong to the CEF VATEX code list	found [here](https://docs.peppol.eu/poacc/billing/3.0/2024-Q4/codelist/vatex/).",
    }),
    exemptionReason: z.string().nullish().openapi({
      description:
        "If the invoice is exempt from VAT, this (or exemptionReasonCode) is required. The exemption reason must be a textual statement of the reason why the amount is exempt from VAT or why no VAT is charged.",
    }),
  })
  .openapi({ ref: "VATSubtotal" });

export const totalsSchema = z
  .object({
    linesAmount: decimalSchema.nullish().openapi({
      description:
        "The tax exclusive total amount of all lines. Rounded to 2 decimal places.",
    }),
    discountAmount: decimalSchema.nullish().openapi({
      description:
        "The tax exclusive total amount of all discounts. If not provided, this will be calculated automatically.",
    }),
    surchargeAmount: decimalSchema.nullish().openapi({
      description:
        "The tax exclusive total amount of all surcharges. If not provided, this will be calculated automatically.",
    }),
    taxExclusiveAmount: decimalSchema.openapi({
      description:
        "The tax exclusive total amount of all lines, discounts and surcharges. Rounded to 2 decimal places.",
    }),
    taxInclusiveAmount: decimalSchema.openapi({
      description:
        "The tax inclusive total amount of all lines, discounts and surcharges. Rounded to 2 decimal places.",
    }),
    payableAmount: decimalSchema.nullish().openapi({
      description:
        "The amount to be paid. If not provided, this will be taxInclusiveAmount. Can be used in combination with paidAmount to indicate partial payment or payment rounding. Rounded to 2 decimal places.",
    }),
    paidAmount: decimalSchema.nullish().openapi({
      description:
        "The amount paid. If not provided, this will be taxInclusiveAmount - payableAmount. Can be used in combination with payableAmount to indicate partial payment or payment rounding. Rounded to 2 decimal places.",
    }),
  })
  .openapi({
    ref: "Totals",
    description:
      "If not provided, the totals will be calculated from the document lines.",
  });

export const lineDiscountSchema = z
  .object({
    reasonCode: z.string().nullish().openapi({
      examples: ["95"],
      description:
        "The reason code for the discount. This must be one of the codes in the [UNCL5189 subset](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL5189/) code list. For example, `95` for regular discounts. Either reason or reasonCode must be provided.",
    }),
    reason: z.string().nullish().openapi({
      examples: ["Discount"],
      description:
        "The reason for the discount. This is a free text field. Either reason or reasonCode must be provided.",
    }),
    amount: decimalSchema,
  })
  .refine((data) => data.reasonCode || data.reason, {
    message: "Either reason or reasonCode must be provided.",
  })
  .openapi({ ref: "LineDiscount" });

export const lineSurchargeSchema = z
  .object({
    reasonCode: z.string().nullish().openapi({
      examples: ["FC"],
      description:
        "The reason code for the surcharge. This must be one of the codes in the [UNCL7161 subset](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL7161/) code list. For example, `FC` for freight services. Either reason or reasonCode must be provided.",
    }),
    reason: z.string().nullish().openapi({
      examples: ["Freight services"],
      description:
        "The reason for the surcharge. This is a free text field. Either reason or reasonCode must be provided.",
    }),
    amount: decimalSchema,
  })
  .refine((data) => data.reasonCode || data.reason, {
    message: "Either reason or reasonCode must be provided.",
  })
  .openapi({ ref: "LineSurcharge" });

export const additionalItemPropertySchema = z
  .object({
    name: z.string().openapi({ examples: ["Color"] }),
    value: z.string().openapi({ examples: ["Red"] }),
  })
  .openapi({ ref: "AdditionalItemProperty" });

export const itemClassificationCodeSchema = z
  .object({
    scheme: z.enum(ITEM_TYPE_IDENTIFICATION_CODES.map((code) => code.key) as [string, ...string[]]).openapi({ examples: ["SN"], description: "The scheme of the item classification code. Can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL7143/)." }),
    schemeVersion: z.string().nullish(),
    value: z.string().min(1).openapi({ examples: ["123456"], description: "The value of the item classification code." }),
  })
  .openapi({ ref: "ItemClassificationCode" });

export const lineSchema = z
  .object({
    id: z.string().nullish().openapi({
      examples: ["1"],
      description:
        "A line number. If not provided, it will be calculated automatically.",
    }),
    name: z.string().default("").openapi({
      examples: ["Consulting Services"],
      description: "The name of the item or service being billed.",
    }),
    description: z.string().nullish().openapi({
      examples: ["Professional consulting services"],
      description: "A longer description of the item or service.",
    }),
    note: z.string().nullish().openapi({
      description:
        "A textual note that gives unstructured information that is relevant to this line.",
    }),
    buyersId: z.string().nullish().openapi({
      examples: ["CS-001"],
      description: "The item identifier of the item as defined by the buyer.",
    }),
    sellersId: z.string().nullish().openapi({
      examples: ["CS-001"],
      description:
        "The item identifier of the item as defined by the seller. This is typically a product code or SKU.",
    }),
    standardId: z
      .object({
        scheme: z.string().openapi({ examples: ["0160"] }),
        identifier: z.string().openapi({ examples: ["10986700"] }),
      })
      .openapi({
        description:
          "The standard identifier of the item based on a registered scheme. Schemes can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/ICD/).",
        ref: "StandardId",
      })
      .nullish(),
    documentReference: z.string().nullish().openapi({
      examples: ["INV-2024-001"],
      description:
        "A reference to a related document, mostly used to refer to a related invoice.",
    }),
    orderLineReference: z.string().nullish().openapi({
      description: "A reference to a related order line.",
    }),
    billingPeriod: periodSchema.nullish().openapi({
      description:
        "The period this line bills for (BG-26), for example the month of a subscription. When the document has a billing period too, this period must fall within it.",
    }),
    commodityClassifications: z.array(itemClassificationCodeSchema).nullish().openapi({ description: "Optional commodity classifications" }),
    additionalItemProperties: z
      .array(additionalItemPropertySchema)
      .nullish()
      .openapi({ description: "Optional additional item properties" }),
    originCountry: z
      .string()
      .length(2, "Country code must be in ISO 3166-1:Alpha2 format")
      .nullish()
      .openapi({
        examples: ["BE"],
        description: "The country of origin of the item.",
      }),
    quantity: unlimitedDecimalSchema.default("1.00").openapi({
      description:
        "The number of units billed on this line, expressed in `unitCode`.",
    }),
    unitCode: z.string().default("C62").openapi({
      examples: ["HUR"],
      description:
        "Recommended unit codes can be found [here](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNECERec20/).",
    }),
    netPriceAmount: priceDecimalSchema.openapi({
      description:
        "The price of one unit excluding VAT, after any discount that is already reflected in the price.",
    }),
    baseQuantity: unlimitedDecimalSchema.nullish().openapi({
      examples: ["1"],
      description:
        "The number of units to which the price refers. When greater than 1, the price is for a batch/pack of this size. The actual unit price is netPriceAmount / baseQuantity.",
    }),
    discounts: z
      .array(lineDiscountSchema)
      .nullish()
      .openapi({ description: "Optional discounts for the line" }),
    surcharges: z
      .array(lineSurchargeSchema)
      .nullish()
      .openapi({ description: "Optional surcharges for the line" }),
    netAmount: decimalSchema.nullish().openapi({
      description:
        "The total net amount of the line: quantity * netPriceAmount. Rounded to 2 decimal places. If not provided, it will be calculated automatically.",
    }),
    vat: vatSchema,
  })
  .openapi({ ref: "Line" });

export const discountSchema = z
  .object({
    reasonCode: z.string().nullish().openapi({
      examples: ["95"],
      description:
        "The reason code for the discount. This must be one of the codes in the [UNCL5189 subset](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL5189/) code list. For example, `95` for regular discounts. Either reason or reasonCode must be provided.",
    }),
    reason: z.string().nullish().openapi({
      examples: ["Discount"],
      description:
        "The reason for the discount. This is a free text field. Either reason or reasonCode must be provided.",
    }),
    amount: decimalSchema,
    vat: vatSchema,
  })
  .refine((data) => data.reasonCode || data.reason, {
    message: "Either reason or reasonCode must be provided.",
  })
  .openapi({ ref: "Discount" });

export const surchargeSchema = z
  .object({
    reasonCode: z.string().nullish().openapi({
      examples: ["FC"],
      description:
        "The reason code for the surcharge. This must be one of the codes in the [UNCL7161 subset](https://docs.peppol.eu/poacc/billing/3.0/codelist/UNCL7161/) code list. For example, `FC` for freight services. Either reason or reasonCode must be provided.",
    }),
    reason: z.string().nullish().openapi({
      examples: ["Freight services"],
      description:
        "The reason for the surcharge. This is a free text field. Either reason or reasonCode must be provided.",
    }),
    amount: decimalSchema,
    vat: vatSchema,
  })
  .refine((data) => data.reasonCode || data.reason, {
    message: "Either reason or reasonCode must be provided.",
  })
  .openapi({ ref: "Surcharge" });

export const vatTotalsSchema = z
  .object({
    totalVatAmount: decimalSchema.openapi({
      description:
        "The total VAT amount of the document, the sum of the VAT amounts of all subtotals.",
    }),
    subtotals: z.array(vatSubtotalSchema).openapi({
      description:
        "One entry for every combination of VAT category and rate used in the document.",
    }),
  })
  .openapi({ ref: "VatTotals", title: "Provided VAT totals" });

export const attachmentSchema = z
  .object({
    id: z.string().openapi({
      examples: ["ATT-001"],
      description: "An identifier for the attachment within the document.",
    }),
    mimeCode: z.string().default("application/pdf").openapi({
      examples: ["application/pdf"],
      description:
        "MIME type of the document (e.g. application/pdf, text/csv, image/png)",
    }),
    filename: z.string().openapi({
      examples: ["contract.pdf"],
      description:
        "Filename for an embedded attachment. This is included in the Peppol XML only when `embeddedDocument` is provided. For URL-only attachments, the document contains an external reference and the filename is not embedded.",
    }),
    description: z.string().nullish().openapi({
      examples: ["Signed contract"],
      description: "A short description of what the attachment contains.",
    }),
    embeddedDocument: z.string().nullish().openapi({
      description:
        "The contents of the attachment, base64 encoded. Provide this or `url`.",
    }),
    url: z.string().nullish().openapi({
      examples: ["https://example.com/contract.pdf"],
      description:
        "A link to the attachment, for when the contents are not embedded. Provide this or `embeddedDocument`.",
    }),
  })
  .openapi({ ref: "Attachment" });

export const baseInvoiceSchema = z.object({
  invoiceNumber: z.string().openapi({
    examples: ["INV-2024-001"],
    description: "The number the seller assigned to the invoice.",
  }),
  issueDate: z.string().date().openapi({
    examples: ["2024-03-20"],
    description: "The date the invoice was issued.",
  }),
  dueDate: z.string().date().nullish().openapi({
    examples: ["2024-04-20"],
    description: "The date the payment is due.",
  }),
  note: z.string().nullish().openapi({
    examples: ["Thank you for your business"],
    description: "A free text note about the invoice as a whole.",
  }),
  buyerReference: z.string().nullish().openapi({
    examples: ["CC-4120"],
    description:
      "A reference the buyer asked you to put on the invoice so they can route it internally (BT-10). If neither this nor `purchaseOrderReference` is provided, the invoice number is used, as it is when seller and buyer are both located in Germany, where this field is required. For a German public authority addressed by its Leitweg-ID (recipient scheme `0204`), this must be a Leitweg-ID: the recipient's is filled in when left out, a different Leitweg-ID the authority asked for is kept, and any other value is refused.",
  }),
  purchaseOrderReference: z.string().nullish().openapi({
    examples: ["4500012345"],
    description:
      "The buyer's purchase order number (BT-13), written to the order reference.",
  }),
  salesOrderReference: z.string().nullish().openapi({ examples: ["SO-2024-001"], description: "A reference to a related sales order." }),
  despatchReference: z.string().nullish().openapi({
    examples: ["DE-2024-001"],
    description:
      "A reference to a related despatch advice document (e.g. packing slip)",
  }),
  contractReference: z.string().nullish().openapi({
    examples: ["CT-2024-017"],
    description:
      "The identifier of the contract the invoice is issued under (BT-12).",
  }),
  billingPeriod: periodSchema.nullish().openapi({
    description:
      "The period the document bills for (BG-14), for example the month of a subscription.",
  }),
  seller: partySchema,
  buyer: partySchema,
  delivery: deliverySchema
    .nullish()
    .openapi({ description: "Optional delivery information." }),
  paymentMeans: z.array(paymentMeansSchema).nullish().openapi({
    description:
      "Optional payment information. For most invoices, this should be provided. For prepaid invoices, this could be omitted.",
  }),
  paymentTerms: paymentTermsSchema.nullish(),
  lines: z.array(lineSchema).min(1).openapi({
    description: "The invoice lines. At least one line is required.",
  }),
  discounts: z
    .array(discountSchema)
    .nullish()
    .openapi({ description: "Optional global discounts" }),
  surcharges: z
    .array(surchargeSchema)
    .nullish()
    .openapi({ description: "Optional global surcharges" }),
  totals: totalsSchema.nullish(),
  vat: vatTotalsSchema.nullish().openapi({
    description:
      "The VAT totals of the invoice, broken down per VAT category and rate.",
  }),
  attachments: z
    .array(attachmentSchema)
    .nullish()
    .openapi({ description: "Optional attachments to the invoice" }),
  currency: zReceivedCurrencies.default("EUR").openapi({
    examples: ["EUR"],
    description: "The currency of the invoice. Defaults to EUR.",
  }),
});

export type DocumentLine = z.infer<typeof lineSchema>;
export type Party = z.infer<typeof partySchema>;
export type PartyIdentifier = z.infer<typeof partyIdentifierSchema>;
export type PaymentMeans = z.infer<typeof paymentMeansSchema>;
export type PaymentTerms = z.infer<typeof paymentTermsSchema>;
export type Item = z.infer<typeof lineSchema>;
export type Vat = z.infer<typeof vatSchema>;
export type VatSubtotal = z.infer<typeof vatSubtotalSchema>;
export type Totals = z.infer<typeof totalsSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;

export const _invoiceSchema = baseInvoiceSchema.extend({
  countrySpecific: countrySpecificSchema.nullish().openapi({
    description:
      "Structured country-specific requirements. The FR variant is required for French regulated UBL, CII, and Factur-X document types.",
  }),
});

export const invoiceSchema = _invoiceSchema.openapi({ ref: "Invoice" });

export const sendVatTotalsSchema = z.union([
  vatTotalsSchema,
  z
    .object({
      exemptionReasonCode: z.string().nullish().openapi({
        description:
          "If the invoice is exempt from VAT, this (or exemptionReason) is required. The exemption reason code identifier must belong to the CEF VATEX code list	found [here](https://docs.peppol.eu/poacc/billing/3.0/2024-Q4/codelist/vatex/).",
      }),
      exemptionReason: z.string().nullish().openapi({
        description:
          "If the invoice is exempt from VAT, this (or exemptionReasonCode) is required. The exemption reason must be a textual statement of the reason why the amount is exempt from VAT or why no VAT is charged.",
      }),
    })
    .openapi({
      ref: "VatTotalsAutoCalculation",
      title: "VAT totals auto calculation",
      description:
        "Recommand will automatically calculate the VAT totals based on the document lines. For invoices that are exempt from VAT, you can provide the exemption reason or reason code here to inform the recipient of the reason why the amount is exempt from VAT.",
    }),
]);

export const _sendInvoiceSchema = invoiceSchema.extend({
  currency: zCurrencies.default("EUR").openapi({ description: "The currency of the invoice. Defaults to EUR.", examples: ["EUR"] }),
  issueDate: z.string().date().nullish().openapi({
    examples: ["2024-03-20"],
    description: "If not provided, the issue date will be the current date.",
  }),
  dueDate: z.string().date().nullish().openapi({
    examples: ["2024-04-20"],
    description:
      "If not provided, the due date will be 1 month from the issue date.",
  }),
  seller: partySchema.nullish().openapi({
    description:
      "If not provided, the seller will be the company that is sending the invoice.",
  }),
  vat: sendVatTotalsSchema.nullish().openapi({
    description:
      "If not provided, the VAT totals will be calculated from the document lines.",
  }),
});

export const sendInvoiceSchema = _sendInvoiceSchema.openapi({
  ref: "SendInvoice",
  title: "Invoice to send",
  description: "Invoice to send to a recipient",
});

export type Invoice = z.infer<typeof invoiceSchema>;
