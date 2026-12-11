import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FormField, FormGrid } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { Textarea } from "@core/components/ui/textarea";
import { LineItemsEditor } from "./line-items-editor";
import {
  CreditedInvoicesSection,
  PaymentSection,
  ReferencesSection,
} from "./document-sections";
import { useFieldError } from "./send-errors";
import type { CompanyDetailsRequest, CompanyDetailsStatus } from "./company-details";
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
  fillDefaults,
  releaseCompanyDetails,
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
  /** Told how far the requests for the sending company's details have come. */
  onCompanyDetailsChange?: (
    companyId: string,
    request: CompanyDetailsRequest,
    status: CompanyDetailsStatus
  ) => void;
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
  onCompanyDetailsChange,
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
  // A new document for each team and document type. The page starts an empty
  // one when the type changes; this fills in the defaults. Choosing another
  // sending company keeps what was entered: the effects below replace the
  // company's details and any number or IBAN that was filled in for it.
  useEffect(() => {
    setCreditNote(fillDefaults(() => ({
      creditNoteNumber: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      lines: [],
      invoiceReferences: [],
      attachments: [],
    })));
    lastAutoCreditNoteNumberRef.current = null;
    lastAutoIbanRef.current = null;
  }, [activeTeam?.id, isSelfBilling]);

  // What was filled in for the previous company goes at once, so that a
  // document sent before the new company's details arrive, or after they
  // failed to, does not carry the previous company's name, number or IBAN.
  useEffect(() => {
    setCreditNote(
      fillDefaults(
        releaseCompanyDetails({
          companyKey: isSelfBilling ? "buyer" : "seller",
          iban: lastAutoIbanRef.current,
          number: lastAutoCreditNoteNumberRef.current,
          numberField: "creditNoteNumber",
        })
      )
    );
    lastAutoCreditNoteNumberRef.current = null;
    lastAutoIbanRef.current = null;
  }, [companyId]);

  // Auto-populate company info when company changes
  useEffect(() => {
    // A late answer must not land in the next document: this form may be gone,
    // or showing another company, by the time it arrives.
    let cancelled = false;
    const loadCompanyInfo = async () => {
      if (!companyId || !activeTeam?.id) return;

      onCompanyDetailsChange?.(companyId, "company", "loading");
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
            vatNumber: company.vatNumber || null,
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
          onCompanyDetailsChange?.(companyId, "company", "loaded");
        } else {
          onCompanyDetailsChange?.(companyId, "company", "failed");
        }
      } catch (error) {
        console.error("Failed to load company info:", error);
        if (!cancelled) {
          onCompanyDetailsChange?.(companyId, "company", "failed");
        }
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

      onCompanyDetailsChange?.(companyId, "defaults", "loading");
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
        if (cancelled) return;
        if (!json?.success) {
          onCompanyDetailsChange?.(companyId, "defaults", "failed");
          return;
        }

        const suggestedNumberRaw = json?.documentNumber;
        const suggestedNumber =
          typeof suggestedNumberRaw === "string"
            ? suggestedNumberRaw.trim()
            : "";

        const suggestedIbanRaw = json?.iban;
        const suggestedIban =
          typeof suggestedIbanRaw === "string" ? suggestedIbanRaw.trim() : "";

        setCreditNote(fillDefaults((prev) => {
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
        }));
        onCompanyDetailsChange?.(companyId, "defaults", "loaded");
      } catch {
        if (!cancelled) {
          onCompanyDetailsChange?.(companyId, "defaults", "failed");
        }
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

  const errors = {
    creditNoteNumber: useFieldError("document.creditNoteNumber"),
    issueDate: useFieldError("document.issueDate"),
    exemptionReason: useFieldError("document.vat.exemptionReason"),
    vat: useFieldError("document.vat"),
  };
  const isSuggestedNumber =
    !!creditNote.creditNoteNumber &&
    creditNote.creditNoteNumber === lastAutoCreditNoteNumberRef.current;

  return (
    <div className="flex flex-col gap-6">
      <FormGrid>
        <FormField
          label={t`Credit note number`}
          htmlFor="creditNoteNumber"
          help={isSuggestedNumber ? t`Follows the last number you sent. You can change it.` : undefined}
          error={errors.creditNoteNumber}
        >
          <Input
            id="creditNoteNumber"
            className="font-mono"
            value={creditNote.creditNoteNumber || ""}
            onChange={(e) =>
              handleFieldChange("creditNoteNumber", e.target.value)
            }
            required
            aria-describedby={isSuggestedNumber ? "creditNoteNumber-help" : undefined}
            aria-invalid={!!errors.creditNoteNumber || undefined}
          />
        </FormField>
        <FormGrid className="grid-cols-2">
          <FormField label={t`Issue date`} htmlFor="issueDate" error={errors.issueDate}>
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
              aria-invalid={!!errors.issueDate || undefined}
            />
          </FormField>
        </FormGrid>
      </FormGrid>

      <LineItemsEditor
        lines={creditNote.lines || []}
        onChange={(lines) => handleFieldChange("lines", lines)}
        currency={creditNote.currency || "EUR"}
        isCreditNote
      />

      {requiresExemptionReason && (
        <FormField
          label={t`VAT exemption reason`}
          htmlFor="vatExemptionReason"
          help={t`Why the credit note is exempt from VAT.`}
          error={errors.exemptionReason ?? errors.vat}
        >
          <Textarea
            id="vatExemptionReason"
            value={vatExemptionReason}
            onChange={(e) => handleVatExemptionReasonChange(e.target.value)}
            rows={3}
            required
            aria-describedby="vatExemptionReason-help"
            aria-invalid={!!(errors.exemptionReason ?? errors.vat) || undefined}
          />
        </FormField>
      )}

      <div className="border-t">
        {rowsBefore}
        <CreditedInvoicesSection
          references={creditNote.invoiceReferences}
          onChange={(references) => handleFieldChange("invoiceReferences", references)}
        />
        <PaymentSection
          paymentMeans={creditNote.paymentMeans}
          onChange={(paymentMeans) => handleFieldChange("paymentMeans", paymentMeans)}
        />
        <ReferencesSection
          values={creditNote}
          onChange={(field, value) => handleFieldChange(field, value)}
        />
        {rowsAfter}
      </div>
    </div>
  );
}
