import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { Textarea } from "@core/components/ui/textarea";
import { Button } from "@core/components/ui/button";
import { LineItemsEditor } from "./line-items-editor";
import { PaymentMeansForm } from "./payment-means-form";
import { FieldLabel, FormRow } from "./form-row";
import { Plus, Trash2 } from "lucide-react";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { Party } from "@peppol/utils/parsing/invoice/schemas";
import { format } from "date-fns";
import { useTranslation } from "@core/hooks/use-translation";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useActiveTeam } from "@core/hooks/user";
import { isTaxExemptionReasonRequired } from "@peppol/utils/parsing/invoice/calculations";
import type { DocumentDefaults } from "@peppol/api/document-defaults";
import { DocumentType } from "@peppol/utils/parsing/send-document";
import {
  applyCustomerParty,
  type DocumentDraft,
  type Updater,
} from "./document-updates";

const companiesClient = rc<Companies>("peppol");
const sendDocumentClient = rc<DocumentDefaults>("peppol");

interface CreditNoteFormProps {
  document: DocumentDraft;
  /** Receives an updater, applied to the latest document. */
  onChange: (update: Updater<DocumentDraft>) => void;
  companyId: string;
  isSelfBilling?: boolean;
  customerParty?: Party;
  /** Rows of the shared form shown before and after this document's own. */
  rowsBefore?: ReactNode;
  rowsAfter?: ReactNode;
}

export function CreditNoteForm({
  document,
  onChange,
  companyId,
  isSelfBilling = false,
  customerParty,
  rowsBefore,
  rowsAfter,
}: CreditNoteFormProps) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  // The page owns the document; this form only renders it and sends updates.
  const creditNote = document as Partial<CreditNote>;
  const setCreditNote = onChange;
  const lastAutoCreditNoteNumberRef = useRef<string | null>(null);
  const lastAutoIbanRef = useRef<string | null>(null);
  // A new document for each team, company and document type. The page starts
  // an empty one when the type changes; this fills in the defaults.
  useEffect(() => {
    setCreditNote(() => ({
      creditNoteNumber: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      lines: [],
      invoiceReferences: [],
      attachments: [],
    }));
    lastAutoCreditNoteNumberRef.current = null;
    lastAutoIbanRef.current = null;
  }, [activeTeam?.id, companyId, isSelfBilling]);

  // Auto-populate company info when company changes
  useEffect(() => {
    // A late answer must not land in the next document: this form may be gone,
    // or showing another company, by the time it arrives.
    let cancelled = false;
    const loadCompanyInfo = async () => {
      if (!companyId || !activeTeam?.id) return;

      try {
        const response = await companiesClient[":teamId"]["companies"][
          ":companyId"
        ].$get({
          param: { teamId: activeTeam.id, companyId },
        });
        const json = await response.json();

        if (cancelled) return;
        if (json.success && json.company) {
          const company = json.company;
          const companyInfo = {
            vatNumber: company.vatNumber || "",
            enterpriseNumber: company.enterpriseNumber || null,
            enterpriseNumberScheme: company.enterpriseNumberScheme || null,
            name: company.name,
            street: company.address,
            city: company.city,
            postalZone: company.postalCode,
            country: company.country,
            email: company.email || null,
            phone: company.phone || null,
          };

          setCreditNote((prev) => ({
            ...prev,
            ...(isSelfBilling
              ? { buyer: companyInfo }
              : { seller: companyInfo }),
          }));
        }
      } catch (error) {
        console.error("Failed to load company info:", error);
      }
    };

    loadCompanyInfo();
    return () => {
      cancelled = true;
    };
  }, [companyId, activeTeam?.id, isSelfBilling]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!companyId) return;

      const documentType = isSelfBilling
        ? DocumentType.SELF_BILLING_CREDIT_NOTE
        : DocumentType.CREDIT_NOTE;

      try {
        const response = await sendDocumentClient[":companyId"][
          "documentDefaults"
        ].$get({
          param: { companyId },
          query: { documentType },
        });
        const json: any = await response.json();
        if (cancelled || !json?.success) return;

        const suggestedNumberRaw = json?.documentNumber;
        const suggestedNumber =
          typeof suggestedNumberRaw === "string"
            ? suggestedNumberRaw.trim()
            : "";

        const suggestedIbanRaw = json?.iban;
        const suggestedIban =
          typeof suggestedIbanRaw === "string" ? suggestedIbanRaw.trim() : "";

        setCreditNote((prev) => {
          let next = prev;

          // Handle credit note number suggestion
          const currentNumber = (prev.creditNoteNumber || "").trim();
          const shouldAutoNumber =
            !currentNumber ||
            currentNumber === lastAutoCreditNoteNumberRef.current;

          if (suggestedNumber) {
            if (shouldAutoNumber && currentNumber !== suggestedNumber) {
              lastAutoCreditNoteNumberRef.current = suggestedNumber;
              next = { ...next, creditNoteNumber: suggestedNumber };
            }
          } else if (
            suggestedNumberRaw === null &&
            lastAutoCreditNoteNumberRef.current &&
            currentNumber === lastAutoCreditNoteNumberRef.current
          ) {
            // Clear auto-filled number when no suggestion available
            lastAutoCreditNoteNumberRef.current = null;
            next = { ...next, creditNoteNumber: "" };
          }

          // Handle IBAN suggestion
          const pm = Array.isArray(prev.paymentMeans) ? prev.paymentMeans : [];
          const currentIbans = pm
            .map((p: any) => (typeof p?.iban === "string" ? p.iban.trim() : ""))
            .filter(Boolean);
          const currentIban = currentIbans[0] ?? "";
          const shouldAutoIban =
            currentIbans.length === 0 ||
            currentIban === lastAutoIbanRef.current;

          if (suggestedIban) {
            if (shouldAutoIban && currentIban !== suggestedIban) {
              lastAutoIbanRef.current = suggestedIban;
              const nextPaymentMeans =
                pm.length === 0
                  ? [
                      {
                        paymentMethod: "credit_transfer",
                        reference: "",
                        iban: suggestedIban,
                      },
                    ]
                  : pm.map((p: any, idx: number) =>
                      idx === 0 ? { ...p, iban: suggestedIban } : p
                    );
              next = { ...next, paymentMeans: nextPaymentMeans as any };
            }
          } else if (
            suggestedIbanRaw === null &&
            lastAutoIbanRef.current &&
            currentIban === lastAutoIbanRef.current
          ) {
            // Clear auto-filled IBAN when no suggestion available
            lastAutoIbanRef.current = null;
            const nextPaymentMeans = pm.map((p: any, idx: number) =>
              idx === 0 ? { ...p, iban: "" } : p
            );
            next = { ...next, paymentMeans: nextPaymentMeans as any };
          }

          return next;
        });
      } catch {
        return;
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [companyId, isSelfBilling]);

  useEffect(() => {
    if (!customerParty) return;
    setCreditNote(
      applyCustomerParty(isSelfBilling ? "seller" : "buyer", customerParty)
    );
  }, [customerParty, isSelfBilling]);

  const handleFieldChange = (field: keyof CreditNote, value: any) => {
    setCreditNote((prev) => ({ ...prev, [field]: value }));
  };

  const requiresExemptionReason = useMemo(() => {
    return (creditNote.lines || []).some(
      (line) => line.vat && isTaxExemptionReasonRequired(line.vat.category)
    );
  }, [creditNote.lines]);

  useEffect(() => {
    if (
      !requiresExemptionReason &&
      creditNote.vat &&
      typeof creditNote.vat === "object" &&
      "exemptionReason" in creditNote.vat
    ) {
      setCreditNote((prev) => {
        const { vat, ...rest } = prev;
        return rest;
      });
    }
  }, [requiresExemptionReason]);

  const handleVatExemptionReasonChange = (value: string) => {
    setCreditNote((prev) => ({
      ...prev,
      vat: value.trim() ? ({ exemptionReason: value } as any) : undefined,
    }));
  };

  const vatExemptionReason =
    creditNote.vat &&
    typeof creditNote.vat === "object" &&
    "exemptionReason" in creditNote.vat
      ? (creditNote.vat.exemptionReason as string) || ""
      : "";

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="creditNoteNumber">{t`Credit note number`}</FieldLabel>
          <Input
            id="creditNoteNumber"
            className="font-mono"
            value={creditNote.creditNoteNumber || ""}
            onChange={(e) =>
              handleFieldChange("creditNoteNumber", e.target.value)
            }
            placeholder="CN-2026-001"
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel htmlFor="issueDate">{t`Issue date`}</FieldLabel>
            <Input
              id="issueDate"
              type="date"
              value={creditNote.issueDate || ""}
              onChange={(e) =>
                handleFieldChange(
                  "issueDate",
                  e.target.value?.trim() ? e.target.value.trim() : null
                )
              }
            />
          </div>
        </div>
      </div>

      <LineItemsEditor
        lines={creditNote.lines || []}
        onChange={(lines) => handleFieldChange("lines", lines)}
        currency={creditNote.currency || "EUR"}
        isCreditNote
      />

      {requiresExemptionReason && (
        <div>
          <FieldLabel htmlFor="vatExemptionReason">{t`VAT exemption reason`}</FieldLabel>
          <Textarea
            id="vatExemptionReason"
            value={vatExemptionReason}
            onChange={(e) => handleVatExemptionReasonChange(e.target.value)}
            placeholder={t`Reason why the credit note is exempt from VAT`}
            rows={3}
            required
          />
        </div>
      )}

      <div className="border-t">
        {rowsBefore}
        <FormRow
          title={t`Credited invoices`}
          summary={
            (creditNote.invoiceReferences || [])
              .map((ref) => ref.id)
              .filter(Boolean)
              .join(", ") || t`None`
          }
        >
          <div className="space-y-4">
            {(creditNote.invoiceReferences || []).map((ref, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: references have no id of their own.
              <div key={index} className="flex gap-2 items-end">
                <div className="flex-1">
                  <Label htmlFor={`invoiceRef-${index}-id`}>{t`Invoice ID *`}</Label>
                  <Input
                    id={`invoiceRef-${index}-id`}
                    value={ref.id || ""}
                    onChange={(e) => {
                      const newRefs = [...(creditNote.invoiceReferences || [])];
                      newRefs[index] = { ...ref, id: e.target.value };
                      handleFieldChange("invoiceReferences", newRefs);
                    }}
                    placeholder="INV-2024-001"
                  />
                </div>
                <div className="flex-1">
                  <Label htmlFor={`invoiceRef-${index}-date`}>{t`Issue Date`}</Label>
                  <Input
                    id={`invoiceRef-${index}-date`}
                    type="date"
                    value={ref.issueDate || ""}
                    onChange={(e) => {
                      const newRefs = [...(creditNote.invoiceReferences || [])];
                      newRefs[index] = {
                        ...ref,
                        issueDate:
                          e.target.value.length > 0
                            ? e.target.value.trim()
                            : null,
                      };
                      handleFieldChange("invoiceReferences", newRefs);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    const newRefs = (creditNote.invoiceReferences || []).filter(
                      (_, i) => i !== index
                    );
                    handleFieldChange("invoiceReferences", newRefs);
                  }}
                  aria-label={t`Remove`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const newRefs = [
                  ...(creditNote.invoiceReferences || []),
                  { id: "", issueDate: null },
                ];
                handleFieldChange("invoiceReferences", newRefs);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              {t`Add Invoice Reference`}
            </Button>
          </div>
        </FormRow>
        <FormRow
          title={t`Payment`}
          summary={paymentSummary(creditNote.paymentMeans) ?? t`None`}
        >
          <PaymentMeansForm
            paymentMeans={creditNote.paymentMeans || []}
            onChange={(paymentMeans) =>
              handleFieldChange("paymentMeans", paymentMeans)
            }
          />
        </FormRow>
        <FormRow
          title={t`References and notes`}
          summary={
            [creditNote.buyerReference, creditNote.purchaseOrderReference, creditNote.note]
              .filter((value) => typeof value === "string" && value.trim())
              .join(" · ") || t`None`
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="buyerReference">{t`Buyer Reference`}</Label>
              <Input
                id="buyerReference"
                value={creditNote.buyerReference || ""}
                onChange={(e) =>
                  handleFieldChange("buyerReference", e.target.value)
                }
                placeholder={t`An identifier assigned by the buyer for internal routing purposes.`}
              />
            </div>
            <div>
              <Label htmlFor="purchaseOrderReference">{t`Purchase Order Reference`}</Label>
              <Input
                id="purchaseOrderReference"
                value={creditNote.purchaseOrderReference || ""}
                onChange={(e) =>
                  handleFieldChange(
                    "purchaseOrderReference",
                    e.target.value.trim() ? e.target.value : null
                  )
                }
                placeholder="4500012345"
              />
            </div>
            <div className="col-span-2">
              <Label htmlFor="note">{t`Note`}</Label>
              <Textarea
                id="note"
                value={creditNote.note || ""}
                onChange={(e) => handleFieldChange("note", e.target.value)}
                placeholder={t`Reason for credit note`}
                rows={3}
              />
            </div>
          </div>
        </FormRow>
        {rowsAfter}
      </div>
    </div>
  );
}

function paymentSummary(paymentMeans: unknown): string | null {
  if (!Array.isArray(paymentMeans)) return null;
  const ibans = paymentMeans
    .map((means: { iban?: unknown }) => (typeof means?.iban === "string" ? means.iban.trim() : ""))
    .filter(Boolean);
  return ibans.length > 0 ? ibans.join(", ") : null;
}
