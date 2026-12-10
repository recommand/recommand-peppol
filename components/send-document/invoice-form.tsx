import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { Textarea } from "@core/components/ui/textarea";
import { LineItemsEditor } from "./line-items-editor";
import { PaymentMeansForm } from "./payment-means-form";
import { FieldLabel, FormRow } from "./form-row";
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
  // A new document for each team, company and document type. The page starts
  // an empty one when the type changes; this fills in the defaults.
  useEffect(() => {
    setInvoice(() => ({
      invoiceNumber: "",
      issueDate: format(new Date(), "yyyy-MM-dd"),
      dueDate: format(
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        "yyyy-MM-dd"
      ),
      lines: [],
      attachments: [],
    }));
    lastAutoInvoiceNumberRef.current = null;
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

          setInvoice((prev) => ({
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
        if (cancelled || !json?.success) return;

        const suggestedNumberRaw = json?.documentNumber;
        const suggestedNumber =
          typeof suggestedNumberRaw === "string"
            ? suggestedNumberRaw.trim()
            : "";

        const suggestedIbanRaw = json?.iban;
        const suggestedIban =
          typeof suggestedIbanRaw === "string" ? suggestedIbanRaw.trim() : "";

        setInvoice((prev) => {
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

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="invoiceNumber">{t`Invoice number`}</FieldLabel>
          <Input
            id="invoiceNumber"
            className="font-mono"
            value={invoice.invoiceNumber || ""}
            onChange={(e) => handleFieldChange("invoiceNumber", e.target.value)}
            placeholder="INV-2026-001"
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel htmlFor="issueDate">{t`Issue date`}</FieldLabel>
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
            />
          </div>
          <div>
            <FieldLabel htmlFor="dueDate">{t`Due date`}</FieldLabel>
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
            />
          </div>
        </div>
      </div>

      <LineItemsEditor
        lines={invoice.lines || []}
        onChange={(lines) => handleFieldChange("lines", lines)}
        currency={invoice.currency || "EUR"}
      />

      {requiresExemptionReason && (
        <div>
          <FieldLabel htmlFor="vatExemptionReason">{t`VAT exemption reason`}</FieldLabel>
          <Textarea
            id="vatExemptionReason"
            value={vatExemptionReason}
            onChange={(e) => handleVatExemptionReasonChange(e.target.value)}
            placeholder={t`Reason why the invoice is exempt from VAT`}
            rows={3}
            required
          />
        </div>
      )}

      <div className="border-t">
        {rowsBefore}
        <FormRow
          title={t`Payment`}
          summary={paymentSummary(invoice.paymentMeans) ?? t`None`}
        >
          <PaymentMeansForm
            paymentMeans={invoice.paymentMeans || []}
            onChange={(paymentMeans) =>
              handleFieldChange("paymentMeans", paymentMeans)
            }
          />
        </FormRow>
        <FormRow
          title={t`References and notes`}
          summary={
            [invoice.buyerReference, invoice.purchaseOrderReference, invoice.note]
              .filter((value) => typeof value === "string" && value.trim())
              .join(" · ") || t`None`
          }
        >
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="buyerReference">{t`Buyer Reference`}</Label>
              <Input
                id="buyerReference"
                value={invoice.buyerReference || ""}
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
                value={invoice.purchaseOrderReference || ""}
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
                value={invoice.note || ""}
                onChange={(e) => handleFieldChange("note", e.target.value)}
                placeholder={t`Thank you for your business`}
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
