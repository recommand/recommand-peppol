import { isTaxExemptionReasonRequired } from "@peppol/utils/parsing/invoice/calculations";
import type { SendDocument } from "@peppol/utils/parsing/send-document";

// The form checks the fields it asks for before it sends anything, and reports
// every one that is still empty at once, keyed by its path in the request like
// the API's own errors. The API checks the rest.

/** The schema's message for a value that is missing, which the form shows as "Required". */
const REQUIRED = "Required";

export type MissingFieldMessages = {
  /** No Peppol ID, and email delivery is off. */
  recipient: string;
  /** No Peppol ID, which validating needs even with email delivery on. */
  recipientToValidate: string;
  /** No Peppol ID, and email delivery has no addresses. */
  emailRecipient: string;
  /** A document without lines. */
  lines: string;
};

type Options = {
  /** Which document the form edits: a structured one, or raw XML. */
  type: "invoice" | "creditNote" | "xml";
  /** The party the user fills in; the form fills in the other from the company. */
  counterparty: "buyer" | "seller" | null;
  /** Validating writes the document for a Peppol recipient, so it needs one. */
  forValidation: boolean;
  messages: MissingFieldMessages;
};

const PARTY_FIELDS = ["name", "street", "postalZone", "city", "country"] as const;

function isBlank(value: unknown) {
  return value == null || (typeof value === "string" && !value.trim());
}

/** The fields the form asks for that are still empty, as request paths with their messages. */
export function findMissingFields(
  form: Partial<SendDocument>,
  { type, counterparty, forValidation, messages }: Options
): Record<string, string[]> {
  const missing: Record<string, string[]> = {};
  const add = (path: string, message = REQUIRED) => {
    missing[path] = [message];
  };

  const hasRecipient = !isBlank(form.recipient);
  if (!hasRecipient) {
    if (forValidation) {
      add("recipient", form.email ? messages.recipientToValidate : messages.recipient);
    } else if (!form.email) {
      add("recipient", messages.recipient);
    } else if (!(form.email.to ?? []).some((address) => !isBlank(address))) {
      add("email.to", messages.emailRecipient);
    }
  }

  if (type === "xml") {
    if (isBlank(form.document)) add("document");
    return missing;
  }

  const document = (form.document && typeof form.document === "object" ? form.document : {}) as Record<
    string,
    any
  >;

  const numberField = type === "creditNote" ? "creditNoteNumber" : "invoiceNumber";
  if (isBlank(document[numberField])) add(`document.${numberField}`);
  if (type === "invoice" && isBlank(document.issueDate)) add("document.issueDate");

  const lines: any[] = Array.isArray(document.lines) ? document.lines : [];
  if (lines.length === 0) add("document.lines", messages.lines);
  lines.forEach((line, index) => {
    for (const field of ["name", "quantity", "netPriceAmount"]) {
      if (isBlank(line?.[field])) add(`document.lines.${index}.${field}`);
    }
  });

  const needsExemptionReason = lines.some(
    (line) => line?.vat?.category && isTaxExemptionReasonRequired(line.vat.category)
  );
  if (needsExemptionReason && isBlank(document.vat?.exemptionReason)) {
    add("document.vat.exemptionReason");
  }

  if (counterparty) {
    const party = document[counterparty];
    for (const field of PARTY_FIELDS) {
      if (isBlank(party?.[field])) add(`document.${counterparty}.${field}`);
    }
  }

  const paymentMeans: any[] = Array.isArray(document.paymentMeans) ? document.paymentMeans : [];
  paymentMeans.forEach((payment, index) => {
    const method = payment?.paymentMethod || "credit_transfer";
    if (["credit_transfer", "sepa_credit_transfer"].includes(method) && isBlank(payment?.iban)) {
      add(`document.paymentMeans.${index}.iban`);
    }
    if (method === "sepa_direct_debit" && isBlank(payment?.mandate?.reference)) {
      add(`document.paymentMeans.${index}.mandate.reference`);
    }
  });

  if (type === "creditNote") {
    const references: any[] = Array.isArray(document.invoiceReferences) ? document.invoiceReferences : [];
    references.forEach((reference, index) => {
      if (isBlank(reference?.id)) add(`document.invoiceReferences.${index}.id`);
    });
  }

  return missing;
}
