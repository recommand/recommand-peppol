type Entry = { key: string; code: string; name: string };

/** UNCL4343 subset T111: https://docs.peppol.eu/poacc/upgrade-3/codelist/UNCL4343-T111/ */
export const INVOICE_RESPONSE_STATUSES = [
    { key: "acknowledged", code: "AB", name: "Acknowledged" },
    { key: "in_process", code: "IP", name: "In process" },
    { key: "under_query", code: "UQ", name: "Under query" },
    { key: "conditionally_accepted", code: "CA", name: "Conditionally accepted" },
    { key: "rejected", code: "RE", name: "Rejected" },
    { key: "accepted", code: "AP", name: "Accepted" },
    { key: "paid", code: "PD", name: "Paid" },
] as const satisfies readonly Entry[];

/** OPStatusReason, why the invoice has its status: https://docs.peppol.eu/poacc/upgrade-3/codelist/OPStatusReason/ */
export const INVOICE_RESPONSE_REASONS = [
    { key: "no_issue", code: "NON", name: "No issue" },
    { key: "references_incorrect", code: "REF", name: "References incorrect" },
    { key: "legal_information_incorrect", code: "LEG", name: "Legal information incorrect" },
    { key: "receiver_unknown", code: "REC", name: "Receiver unknown" },
    { key: "item_quality_insufficient", code: "QUA", name: "Item quality insufficient" },
    { key: "delivery_issues", code: "DEL", name: "Delivery issues" },
    { key: "prices_incorrect", code: "PRI", name: "Prices incorrect" },
    { key: "quantity_incorrect", code: "QTY", name: "Quantity incorrect" },
    { key: "items_incorrect", code: "ITM", name: "Items incorrect" },
    { key: "payment_terms_incorrect", code: "PAY", name: "Payment terms incorrect" },
    { key: "not_recognized", code: "UNR", name: "Not recognized" },
    { key: "finance_incorrect", code: "FIN", name: "Finance incorrect" },
    { key: "partially_paid", code: "PPD", name: "Partially paid" },
    { key: "other", code: "OTH", name: "Other" },
] as const satisfies readonly Entry[];

/** OPStatusAction, what the buyer asks the seller to do: https://docs.peppol.eu/poacc/upgrade-3/codelist/OPStatusAction/ */
export const INVOICE_RESPONSE_ACTIONS = [
    { key: "no_action_required", code: "NOA", name: "No action required" },
    { key: "provide_information", code: "PIN", name: "Provide information" },
    { key: "issue_new_invoice", code: "NIN", name: "Issue new invoice" },
    { key: "credit_fully", code: "CNF", name: "Credit fully" },
    { key: "credit_partially", code: "CNP", name: "Credit partially" },
    { key: "credit_the_amount", code: "CNA", name: "Credit the amount" },
    { key: "other", code: "OTH", name: "Other" },
] as const satisfies readonly Entry[];

export type InvoiceResponseStatusKey = (typeof INVOICE_RESPONSE_STATUSES)[number]["key"];
export type InvoiceResponseReasonKey = (typeof INVOICE_RESPONSE_REASONS)[number]["key"];
export type InvoiceResponseActionKey = (typeof INVOICE_RESPONSE_ACTIONS)[number]["key"];
export type InvoiceResponseClarificationType = "reason" | "action";

const CLARIFICATIONS: Record<InvoiceResponseClarificationType, readonly Entry[]> = {
    reason: INVOICE_RESPONSE_REASONS,
    action: INVOICE_RESPONSE_ACTIONS,
};

export function keysOf<const T extends readonly Entry[]>(entries: T) {
    return entries.map((entry) => entry.key) as [T[number]["key"], ...T[number]["key"][]];
}

/** Lists a code list as "`key` (name), ..." for an API description. */
export function describeKeys(entries: readonly Entry[]): string {
    return entries.map((entry) => `\`${entry.key}\` (${entry.name.toLowerCase()})`).join(", ");
}

export function findInvoiceResponseStatus(key: string): Entry | undefined {
    return INVOICE_RESPONSE_STATUSES.find((entry) => entry.key === key);
}

export function getInvoiceResponseStatusCodeByKey(key: string): string {
    return findInvoiceResponseStatus(key)?.code ?? key;
}

/** The key of a code, or the code itself when it has none, so the schema refuses it. */
export function getInvoiceResponseStatusKeyByCode(code: string): string {
    return INVOICE_RESPONSE_STATUSES.find((entry) => entry.code === code.trim())?.key ?? code;
}

export function findInvoiceResponseClarification(
    type: InvoiceResponseClarificationType,
    key: string,
): Entry | undefined {
    return CLARIFICATIONS[type].find((entry) => entry.key === key);
}

export function getInvoiceResponseClarificationCodeByKey(
    type: InvoiceResponseClarificationType,
    key: string,
): string {
    return findInvoiceResponseClarification(type, key)?.code ?? key;
}

/** The key of a code, or the code itself when its list does not have it. */
export function getInvoiceResponseClarificationKeyByCode(
    type: InvoiceResponseClarificationType | null,
    code: string,
): string {
    if (!type) return code;
    return CLARIFICATIONS[type].find((entry) => entry.code === code.trim())?.key ?? code;
}
