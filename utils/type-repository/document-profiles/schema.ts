import { z } from "zod";
import {
  documentProfiles,
  type DocumentProfileId,
  type ProfileOperation,
} from "@peppol/utils/type-repository/document-profiles/catalogue";

export function profileSchema(operation: ProfileOperation) {
  const ids = documentProfiles
    .filter(({ capabilities }) =>
      Object.values(capabilities).some((ops) => ops.includes(operation)),
    )
    .map(({ id }) => id);
  return z.enum(ids as [DocumentProfileId, ...DocumentProfileId[]]);
}

// An invoice and its credit note share their profiles, so they share one component.
const profileGroups: Record<string, string> = {
  invoice: "Billing",
  creditNote: "Billing",
  selfBillingInvoice: "SelfBilling",
  selfBillingCreditNote: "SelfBilling",
  invoiceResponse: "InvoiceResponse",
  messageLevelResponse: "MessageLevelResponse",
  frenchInvoicingCdar: "FrenchInvoicingCdar",
  order: "Order",
  orderResponse: "OrderResponse",
  despatchAdvice: "DespatchAdvice",
};

const operationNames: Partial<Record<ProfileOperation, string>> = {
  generate: "Generation",
  peppolSend: "Peppol",
  parse: "Parsed",
};

const documentTypeProfiles = new Map<string, ReturnType<typeof profileSchema>>();

/**
 * The profiles of an operation for one document type, as a named component such as
 * `BillingGenerationDocumentProfile`.
 *
 * Validation accepts every profile of the operation, as `profileSchema` does, so a
 * profile another document type supports still reaches the selection, which names
 * the field and the reason it is refused. Only the published schema lists the
 * profiles of this document type, so a client sees which ones it can choose.
 */
export function documentTypeProfileSchema(
  operation: "generate" | "peppolSend" | "parse",
  documentType: string,
) {
  const ref = `${profileGroups[documentType]}${operationNames[operation]}DocumentProfile`;
  const known = documentTypeProfiles.get(ref);
  if (known) return known;
  const ids = documentProfiles
    .filter(({ capabilities }) =>
      (capabilities as Partial<Record<string, readonly ProfileOperation[]>>)[documentType]?.includes(operation),
    )
    .map(({ id }) => id);
  const schema = profileSchema(operation).openapi({ ref, enum: ids });
  documentTypeProfiles.set(ref, schema);
  return schema;
}
