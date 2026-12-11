import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FormField, FormGrid } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { Textarea } from "@core/components/ui/textarea";
import { LineItemsEditor } from "./line-items-editor";
import { PaymentSection, ReferencesSection } from "./document-sections";
import { useFieldError } from "./send-errors";
import type { CompanyDetailsRequest, CompanyDetailsStatus } from "./company-details";
import type { Invoice, Party } from "@peppol/utils/parsing/invoice/schemas";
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

interface InvoiceFormProps {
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

export function InvoiceForm({
  document,
  onChange,
  companyId,
  onCompanyDetailsChange,
  isSelfBilling = false,
  customerParty,
  rowsBefore,
  rowsAfter,
}: InvoiceFormProps) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  // The page owns the document; this form only renders it and sends updates.
  const invoice = document as Partial<Invoice>;
  const setInvoice = onChange;
  const lastAutoInvoiceNumberRef = useRef<string | null>(null);
  const lastAutoIbanRef = useRef<string | null>(null);
  // A new document for each team and document type. The page starts an empty
  // one when the type changes; this fills in the defaults. Choosing another
  // sending company keeps what was entered: the effects below replace the
  // company's details and any number or IBAN that was filled in for it.
  useEffect(() => {
    setInvoice(fillDefaults(() => ({
      invoiceNumber: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      dueDate: format(
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        "yyyy-MM-dd"
      ),
      lines: [],
      attachments: [],
    })));
    lastAutoInvoiceNumberRef.current = null;
    lastAutoIbanRef.current = null;
  }, [activeTeam?.id, isSelfBilling]);

  // What was filled in for the previous company goes at once, so that a
  // document sent before the new company's details arrive, or after they
  // failed to, does not carry the previous company's name, number or IBAN.
  useEffect(() => {
    setInvoice(
      fillDefaults(
        releaseCompanyDetails({
          companyKey: isSelfBilling ? "buyer" : "seller",
          iban: lastAutoIbanRef.current,
          number: lastAutoInvoiceNumberRef.current,
          numberField: "invoiceNumber",
        })
      )
    );
    lastAutoInvoiceNumberRef.current = null;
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

          setInvoice((prev) => ({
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
        ? DocumentType.SELF_BILLING_INVOICE
        : DocumentType.INVOICE;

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

        setInvoice(fillDefaults((prev) => {
          let next = prev;

          // Handle invoice number suggestion
          const currentNumber = (prev.invoiceNumber || "").trim();
          const shouldAutoNumber =
            !currentNumber ||
            currentNumber === lastAutoInvoiceNumberRef.current;

          if (suggestedNumber) {
            if (shouldAutoNumber && currentNumber !== suggestedNumber) {
              lastAutoInvoiceNumberRef.current = suggestedNumber;
              next = { ...next, invoiceNumber: suggestedNumber };
            }
          } else if (
            suggestedNumberRaw === null &&
            lastAutoInvoiceNumberRef.current &&
            currentNumber === lastAutoInvoiceNumberRef.current
          ) {
            // Clear auto-filled number when no suggestion available
            lastAutoInvoiceNumberRef.current = null;
            next = { ...next, invoiceNumber: "" };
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
    setInvoice(
      applyCustomerParty(isSelfBilling ? "seller" : "buyer", customerParty)
    );
  }, [customerParty, isSelfBilling]);

  const handleFieldChange = (field: keyof Invoice, value: any) => {
    setInvoice((prev) => ({ ...prev, [field]: value }));
  };

  const requiresExemptionReason = useMemo(() => {
    return (invoice.lines || []).some(
      (line) => line.vat && isTaxExemptionReasonRequired(line.vat.category)
    );
  }, [invoice.lines]);

  useEffect(() => {
    if (
      !requiresExemptionReason &&
      invoice.vat &&
      typeof invoice.vat === "object" &&
      "exemptionReason" in invoice.vat
    ) {
      setInvoice((prev) => {
        const { vat, ...rest } = prev;
        return rest;
      });
    }
  }, [requiresExemptionReason]);

  const handleVatExemptionReasonChange = (value: string) => {
    setInvoice((prev) => ({
      ...prev,
      vat: value.trim() ? ({ exemptionReason: value } as any) : undefined,
    }));
  };

  const vatExemptionReason =
    invoice.vat &&
    typeof invoice.vat === "object" &&
    "exemptionReason" in invoice.vat
      ? (invoice.vat.exemptionReason as string) || ""
      : "";

  const errors = {
    invoiceNumber: useFieldError("document.invoiceNumber"),
    issueDate: useFieldError("document.issueDate"),
    dueDate: useFieldError("document.dueDate"),
    exemptionReason: useFieldError("document.vat.exemptionReason"),
    vat: useFieldError("document.vat"),
  };
  const isSuggestedNumber =
    !!invoice.invoiceNumber && invoice.invoiceNumber === lastAutoInvoiceNumberRef.current;

  return (
    <div className="flex flex-col gap-6">
      <FormGrid>
        <FormField
          label={t`Invoice number`}
          htmlFor="invoiceNumber"
          help={isSuggestedNumber ? t`Follows the last number you sent. You can change it.` : undefined}
          error={errors.invoiceNumber}
        >
          <Input
            id="invoiceNumber"
            className="font-mono"
            value={invoice.invoiceNumber || ""}
            onChange={(e) => handleFieldChange("invoiceNumber", e.target.value)}
            required
            aria-describedby={isSuggestedNumber ? "invoiceNumber-help" : undefined}
            aria-invalid={!!errors.invoiceNumber || undefined}
          />
        </FormField>
        <FormGrid className="grid-cols-2">
          <FormField label={t`Issue date`} htmlFor="issueDate" error={errors.issueDate}>
            <Input
              id="issueDate"
              type="date"
              value={invoice.issueDate || ""}
              onChange={(e) =>
                handleFieldChange(
                  "issueDate",
                  e.target.value?.trim() ? e.target.value.trim() : null
                )
              }
              aria-invalid={!!errors.issueDate || undefined}
            />
          </FormField>
          <FormField label={t`Due date`} htmlFor="dueDate" optional error={errors.dueDate}>
            <Input
              id="dueDate"
              type="date"
              value={invoice.dueDate || ""}
              onChange={(e) =>
                handleFieldChange(
                  "dueDate",
                  e.target.value?.trim() ? e.target.value.trim() : null
                )
              }
              aria-invalid={!!errors.dueDate || undefined}
            />
          </FormField>
        </FormGrid>
      </FormGrid>

      <LineItemsEditor
        lines={invoice.lines || []}
        onChange={(lines) => handleFieldChange("lines", lines)}
        currency={invoice.currency || "EUR"}
      />

      {requiresExemptionReason && (
        <FormField
          label={t`VAT exemption reason`}
          htmlFor="vatExemptionReason"
          help={t`Why the invoice is exempt from VAT.`}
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
        <PaymentSection
          paymentMeans={invoice.paymentMeans}
          onChange={(paymentMeans) => handleFieldChange("paymentMeans", paymentMeans)}
        />
        <ReferencesSection
          values={invoice}
          onChange={(field, value) => handleFieldChange(field, value)}
        />
        {rowsAfter}
      </div>
    </div>
  );
}
