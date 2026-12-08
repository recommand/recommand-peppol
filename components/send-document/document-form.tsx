import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Button } from "@core/components/ui/button";
import { Label } from "@core/components/ui/label";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { rc } from "@recommand/lib/client";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import type { SendDocument as SendDocumentAPI } from "@peppol/api/send-document";
import type { GenerateDocument } from "@peppol/api/generate-document";
import { DocumentType } from "@peppol/utils/parsing/send-document";
import { InvoiceForm } from "./invoice-form";
import { CreditNoteForm } from "./credit-note-form";
import { XmlForm } from "./xml-form";
import { RecipientSelector } from "./recipient-selector";
import { CompanySelector } from "./company-selector";
import { EmailOptions } from "./email-options";
import { AttachmentsEditor } from "./attachments-editor";
import { FieldLabel, FormRow } from "./form-row";
import { Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Switch } from "@core/components/ui/switch";
import { Input } from "@core/components/ui/input";
import {
  ensureFileExtension,
  getDocumentFilename,
} from "@peppol/utils/document-filename";
import { useActiveTeam } from "@core/hooks/user";
import type { Customers } from "@peppol/api/customers";
import type { Party } from "@peppol/utils/parsing/invoice/schemas";
import { Combobox } from "@core/components/ui/combobox";
import { PartyForm } from "./party-form";
import { useTranslation } from "@core/hooks/use-translation";
import {
  setDocumentField,
  updateFormDocument,
  type DocumentDraft,
  type Updater,
} from "./document-updates";

const client = rc<SendDocumentAPI>("peppol");
const generateClient = rc<GenerateDocument>("peppol");
const customersClient = rc<Customers>("v1");

/** What the API answered to the last send or validation, for the API panel. */
export type ApiResponse = {
  status: number;
  durationMs: number;
  body: unknown;
};

type Outcome =
  | { kind: "validated" }
  | { kind: "failed"; message: string }
  | null;

interface DocumentFormProps {
  type: "invoice" | "creditNote" | "xml";
  formData: Partial<SendDocument>;
  /** Takes updaters as well as values, like a state setter. */
  onFormChange: Dispatch<SetStateAction<Partial<SendDocument>>>;
  selectedCompanyId: string;
  onCompanyChange: (companyId: string) => void;
  onResponse?: (response: ApiResponse) => void;
  /** Shown above the parties, such as the choice of self-billing document. */
  header?: ReactNode;
}

export function DocumentForm({
  type,
  formData,
  onFormChange,
  selectedCompanyId,
  onCompanyChange,
  onResponse,
  header,
}: DocumentFormProps) {
  const { t } = useTranslation();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const navigate = useNavigate();
  const lastAutoPdfFilenameRef = useRef<string | null>(null);
  const lastAutoRecipientRef = useRef<string | null>(null);
  const activeTeam = useActiveTeam();
  const [customers, setCustomers] = useState<
    Array<{
      id: string;
      name: string;
      vatNumber: string | null;
      enterpriseNumber: string | null;
      peppolAddresses: string[];
      address: string;
      city: string;
      postalCode: string;
      country: string;
      email: string | null;
      phone: string | null;
    }>
  >([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");

  const getAutoPdfFilename = (): string | null => {
    const docType = formData.documentType;
    const doc: any = formData.document;
    if (
      docType === DocumentType.INVOICE ||
      docType === DocumentType.SELF_BILLING_INVOICE
    ) {
      const invoiceNumber =
        typeof doc?.invoiceNumber === "string" ? doc.invoiceNumber.trim() : "";
      if (!invoiceNumber) {
        return null;
      }
      const base = getDocumentFilename(docType, doc);
      return ensureFileExtension(base, "pdf");
    }
    if (
      docType === DocumentType.CREDIT_NOTE ||
      docType === DocumentType.SELF_BILLING_CREDIT_NOTE
    ) {
      const creditNoteNumber =
        typeof doc?.creditNoteNumber === "string"
          ? doc.creditNoteNumber.trim()
          : "";
      if (!creditNoteNumber) {
        return null;
      }
      const base = getDocumentFilename(docType, doc);
      return ensureFileExtension(base, "pdf");
    }
    return null;
  };

  useEffect(() => {
    if (!formData.pdfGeneration?.enabled) {
      return;
    }
    const auto = getAutoPdfFilename();
    if (!auto) {
      return;
    }
    const current = formData.pdfGeneration.filename;
    const isAuto =
      current === undefined || current === lastAutoPdfFilenameRef.current;
    if (!isAuto || current === auto) {
      return;
    }
    lastAutoPdfFilenameRef.current = auto;
    onFormChange((prev) =>
      prev.pdfGeneration?.enabled
        ? { ...prev, pdfGeneration: { enabled: true, filename: auto } }
        : prev
    );
  }, [
    formData,
    formData.documentType,
    formData.document,
    formData.pdfGeneration?.enabled,
    formData.pdfGeneration?.filename,
    onFormChange,
  ]);

  useEffect(() => {
    const fetchCustomers = async () => {
      if (!activeTeam?.id) {
        setCustomers([]);
        return;
      }

      try {
        const response = await customersClient[":teamId"]["customers"].$get({
          param: { teamId: activeTeam.id },
          query: { page: 1, limit: 100 },
        });
        const json = await response.json();
        if (!json.success || !Array.isArray(json.customers)) {
          setCustomers([]);
          return;
        }
        setCustomers(
          json.customers.map((c: any) => ({
            id: c.id,
            name: c.name,
            vatNumber: c.vatNumber ?? null,
            enterpriseNumber: c.enterpriseNumber ?? null,
            peppolAddresses: Array.isArray(c.peppolAddresses)
              ? c.peppolAddresses
              : [],
            address: c.address,
            city: c.city,
            postalCode: c.postalCode,
            country: c.country,
            email: c.email ?? null,
            phone: c.phone ?? null,
          }))
        );
      } catch (error) {
        setCustomers([]);
      }
    };

    fetchCustomers();
  }, [activeTeam?.id]);

  const selectedCustomer = useMemo(() => {
    if (!selectedCustomerId || customers.length === 0) {
      return null;
    }
    return customers.find((c) => c.id === selectedCustomerId) ?? null;
  }, [customers, selectedCustomerId]);

  const customerParty: Party | undefined = useMemo(() => {
    if (!selectedCustomer) {
      return undefined;
    }
    return {
      name: selectedCustomer.name,
      street: selectedCustomer.address,
      street2: null,
      city: selectedCustomer.city,
      postalZone: selectedCustomer.postalCode,
      country: selectedCustomer.country,
      vatNumber: selectedCustomer.vatNumber,
      enterpriseNumber: selectedCustomer.enterpriseNumber,
      email: selectedCustomer.email,
      phone: selectedCustomer.phone,
    };
  }, [selectedCustomer]);

  const counterpartyKey: "buyer" | "seller" | null = useMemo(() => {
    if (type === "xml") return null;
    if (
      formData.documentType === DocumentType.SELF_BILLING_INVOICE ||
      formData.documentType === DocumentType.SELF_BILLING_CREDIT_NOTE
    ) {
      return "seller";
    }
    return "buyer";
  }, [formData.documentType, type]);

  const counterpartyLabel = useMemo(() => {
    return counterpartyKey === "seller" ? t`Seller details` : t`Buyer details`;
  }, [counterpartyKey, t]);

  const counterpartyParty: Party | undefined = useMemo(() => {
    if (!counterpartyKey) return undefined;
    const doc: any = formData.document;
    const party = doc?.[counterpartyKey];
    return party && typeof party === "object" ? (party as Party) : undefined;
  }, [counterpartyKey, formData.document]);

  const updateDocument = useCallback(
    (update: Updater<DocumentDraft>) =>
      onFormChange(updateFormDocument(update)),
    [onFormChange]
  );

  const handleCounterpartyChange = (party: Party) => {
    if (!counterpartyKey) return;
    updateDocument(setDocumentField(counterpartyKey, party));
  };

  useEffect(() => {
    if (!selectedCustomer) {
      lastAutoRecipientRef.current = null;
      return;
    }

    const autoRecipientRaw = selectedCustomer.peppolAddresses?.[0];
    const autoRecipient =
      typeof autoRecipientRaw === "string" ? autoRecipientRaw.trim() : "";
    if (!autoRecipient) {
      return;
    }

    const currentRecipient =
      typeof formData.recipient === "string" ? formData.recipient.trim() : "";

    const shouldAutoUpdate =
      (!currentRecipient && lastAutoRecipientRef.current === null) ||
      currentRecipient === lastAutoRecipientRef.current;

    if (shouldAutoUpdate && currentRecipient !== autoRecipient) {
      lastAutoRecipientRef.current = autoRecipient;
      onFormChange((prev) => ({ ...prev, recipient: autoRecipient }));
    }
  }, [selectedCustomer, formData.recipient, onFormChange]);

  const handleXmlChange = (xml: string) => {
    onFormChange((prev) => ({ ...prev, document: xml }) as Partial<SendDocument>);
  };

  const handleRecipientChange = (recipient: string) => {
    onFormChange((prev) => ({ ...prev, recipient }));
  };

  const handleEmailOptionsChange = (emailOptions: any) => {
    onFormChange((prev) => ({ ...prev, email: emailOptions }));
  };

  const handlePdfGenerationToggle = (enabled: boolean) => {
    const auto = enabled ? getAutoPdfFilename() : null;
    if (auto) {
      lastAutoPdfFilenameRef.current = auto;
    }
    const pdfGeneration = enabled
      ? auto
        ? { enabled: true, filename: auto }
        : { enabled: true }
      : undefined;
    onFormChange((prev) => ({ ...prev, pdfGeneration }));
  };

  const handlePdfFilenameChange = (filename: string) => {
    const nextFilename = filename.trim().length > 0 ? filename : undefined;
    onFormChange((prev) => ({
      ...prev,
      pdfGeneration: {
        enabled: true,
        ...(nextFilename ? { filename: nextFilename } : {}),
      },
    }));
  };

  const [isValidating, setIsValidating] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  // A change to the document makes an earlier validation stale.
  useEffect(() => {
    setOutcome(null);
  }, [formData]);

  const documentKind: "invoice" | "creditNote" | "selfBilling" | null =
    formData.documentType === DocumentType.INVOICE
      ? "invoice"
      : formData.documentType === DocumentType.CREDIT_NOTE
        ? "creditNote"
        : formData.documentType === DocumentType.SELF_BILLING_INVOICE ||
            formData.documentType === DocumentType.SELF_BILLING_CREDIT_NOTE
          ? "selfBilling"
          : null;

  const timed = async <T,>(request: () => Promise<Response & { json(): Promise<T> }>) => {
    const startedAt = performance.now();
    const response = await request();
    const json = await response.json();
    onResponse?.({
      status: response.status,
      durationMs: Math.round(performance.now() - startedAt),
      body: json,
    });
    return json;
  };

  const handleValidate = async () => {
    if (!selectedCompanyId) {
      toast.error(t`Please select a company`);
      return;
    }
    setIsValidating(true);
    try {
      // Generating writes and validates the document exactly as sending does,
      // without sending or storing it. It takes no email options.
      const { email: _email, ...payload } = {
        ...formData,
        recipient: formData.recipient?.trim() || null,
      };
      const json: any = await timed(() =>
        generateClient[":companyId"]["generate"].$post({
          param: { companyId: selectedCompanyId },
          json: payload as any,
        }) as any
      );
      setOutcome(
        json.success
          ? { kind: "validated" }
          : { kind: "failed", message: stringifyActionFailure(json.errors) }
      );
    } catch {
      setOutcome({ kind: "failed", message: t`The document could not be validated` });
    } finally {
      setIsValidating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedCompanyId) {
      toast.error(t`Please select a company`);
      return;
    }

    const hasRecipient = !!formData.recipient?.trim();
    const hasEmailRecipients =
      (formData.email?.to?.filter((e) => e).length ?? 0) > 0;
    const billingTypes: DocumentType[] = [
      DocumentType.INVOICE,
      DocumentType.CREDIT_NOTE,
      DocumentType.SELF_BILLING_INVOICE,
      DocumentType.SELF_BILLING_CREDIT_NOTE,
    ];
    const isBillingType = billingTypes.includes(
      formData.documentType as DocumentType
    );

    if (!hasRecipient && !hasEmailRecipients) {
      toast.error(
        t`Please enter a recipient Peppol ID or configure email delivery`
      );
      return;
    }

    if (!hasRecipient && !isBillingType) {
      toast.error(
        t`Email-only delivery is only supported for (self-billing) invoices and credit notes`
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const payload = {
        ...formData,
        recipient: formData.recipient?.trim() || null,
      } as SendDocument;

      const json: any = await timed(() =>
        client[":companyId"]["sendDocument"].$post({
          param: { companyId: selectedCompanyId },
          json: payload,
        }) as any
      );

      if (!json.success) {
        const message = stringifyActionFailure(json.errors);
        setOutcome({ kind: "failed", message });
        toast.error(message);
      } else {
        toast.success(
          <div className="flex flex-col gap-1">
            <p className="font-semibold">{t`Document sent successfully!`}</p>
            {json.sentOverPeppol && (
              <p className="text-xs">{t`✓ Sent over Peppol network`}</p>
            )}
            {json.sentOverEmail && (
              <p className="text-xs">
                {t`✓ Sent to ${json.emailRecipients?.join(", ")}`}
              </p>
            )}
          </div>
        );

        navigate(
          json.id
            ? `/documents?document=${json.id}`
            : "/documents"
        );
      }
    } catch (error) {
      console.error("Error sending document:", error);
      toast.error(t`Failed to send document`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const documentDraft = (formData.document as DocumentDraft) || {};
  const attachments = Array.isArray(documentDraft.attachments)
    ? documentDraft.attachments
    : [];
  const pdfEnabled = formData.pdfGeneration?.enabled === true;

  const counterpartyRow = counterpartyKey && (
    <FormRow
      title={counterpartyLabel}
      summary={counterpartyParty?.name || t`Not filled in`}
    >
      <div className="space-y-4">
        <div>
          <Label htmlFor="customer">{t`Fill in from a customer`}</Label>
          <Combobox
            value={selectedCustomerId}
            onValueChange={setSelectedCustomerId}
            options={customers.map((c) => ({
              value: c.id,
              label: c.vatNumber ? `${c.name} - ${c.vatNumber}` : c.name,
            }))}
            placeholder={t`Select a customer...`}
            searchPlaceholder={t`Search customers...`}
            emptyText={t`No customers found.`}
            disabled={!activeTeam?.id}
          />
        </div>
        <PartyForm
          party={counterpartyParty || {}}
          onChange={handleCounterpartyChange as any}
          required
          disabled={false}
        />
      </div>
    </FormRow>
  );

  const attachmentsSummary = [
    pdfEnabled ? t`Generated PDF included` : null,
    attachments.length > 0 ? t`${attachments.length} attached` : null,
  ]
    .filter(Boolean)
    .join(" · ") || t`None`;

  const attachmentsRow = type !== "xml" && (
    <FormRow title={t`Attachments`} summary={attachmentsSummary}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="pdf-generation-enabled">
              {t`Include generated PDF`}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t`Generates a PDF of the document and embeds it as an attachment.`}
            </p>
          </div>
          <Switch
            id="pdf-generation-enabled"
            checked={pdfEnabled}
            onCheckedChange={handlePdfGenerationToggle}
          />
        </div>
        {pdfEnabled && (
          <div className="space-y-2">
            <Label htmlFor="pdf-generation-filename">{t`PDF filename`}</Label>
            <Input
              id="pdf-generation-filename"
              value={formData.pdfGeneration?.filename ?? ""}
              onChange={(e) => handlePdfFilenameChange(e.target.value)}
              placeholder={getAutoPdfFilename() ?? "document.pdf"}
            />
          </div>
        )}
        <AttachmentsEditor
          attachments={attachments}
          onChange={(next) => updateDocument(setDocumentField("attachments", next))}
        />
      </div>
    </FormRow>
  );

  const deliverySummary = !formData.email
    ? t`Peppol only`
    : !formData.recipient?.trim()
      ? t`Email only`
      : formData.email.when === "always"
        ? t`Peppol and email`
        : t`Email only if Peppol fails`;

  const deliveryRow = (
    <FormRow title={t`Delivery options`} summary={deliverySummary}>
      <EmailOptions
        value={formData.email}
        onChange={handleEmailOptionsChange}
        suggestedEmail={selectedCustomer?.email}
      />
    </FormRow>
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-6">
      {header}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="company">{t`From`}</FieldLabel>
          <CompanySelector
            id="company"
            value={selectedCompanyId}
            onChange={onCompanyChange}
          />
        </div>
        <div>
          <FieldLabel htmlFor="recipient">{t`To · Peppol ID`}</FieldLabel>
          <RecipientSelector
            id="recipient"
            value={formData.recipient || ""}
            onChange={handleRecipientChange}
            documentKind={documentKind}
            optional
          />
        </div>
      </div>

      {type === "invoice" && (
        <InvoiceForm
          document={documentDraft}
          onChange={updateDocument}
          companyId={selectedCompanyId}
          isSelfBilling={
            formData.documentType === DocumentType.SELF_BILLING_INVOICE
          }
          customerParty={customerParty}
          rowsBefore={counterpartyRow}
          rowsAfter={
            <>
              {attachmentsRow}
              {deliveryRow}
            </>
          }
        />
      )}
      {type === "creditNote" && (
        <CreditNoteForm
          document={documentDraft}
          onChange={updateDocument}
          companyId={selectedCompanyId}
          isSelfBilling={
            formData.documentType === DocumentType.SELF_BILLING_CREDIT_NOTE
          }
          customerParty={customerParty}
          rowsBefore={counterpartyRow}
          rowsAfter={
            <>
              {attachmentsRow}
              {deliveryRow}
            </>
          }
        />
      )}
      {type === "xml" && (
        <>
          <XmlForm
            document={(formData.document as string) || ""}
            onChange={handleXmlChange}
            doctypeId={formData.doctypeId}
            onDoctypeIdChange={(id) =>
              onFormChange((prev) => ({ ...prev, doctypeId: id }))
            }
            processId={formData.processId}
            onProcessIdChange={(id) =>
              onFormChange((prev) => ({ ...prev, processId: id }))
            }
          />
          <div className="border-t">{deliveryRow}</div>
        </>
      )}

      <div className="sticky bottom-0 z-10 -mx-gutter mt-auto flex items-center justify-between gap-4 bg-background px-gutter py-4">
        <div className="min-w-0 text-xs">
          {outcome?.kind === "validated" && (
            <StatusLabel tone="positive" className="text-xs font-normal">
              {t`Validated against the Peppol rules · no issues`}
            </StatusLabel>
          )}
          {outcome?.kind === "failed" && (
            <StatusLabel tone="attention" className="line-clamp-2 text-xs font-normal">
              {outcome.message}
            </StatusLabel>
          )}
          {!outcome && (
            <span className="text-muted-foreground">
              {t`Not validated yet`}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {type !== "xml" && (
            <Button
              type="button"
              variant="outline"
              onClick={handleValidate}
              disabled={isValidating || isSubmitting}
            >
              {isValidating && <Loader2 className="animate-spin" />}
              {t`Validate only`}
            </Button>
          )}
          <Button type="submit" disabled={isSubmitting || isValidating}>
            {isSubmitting && <Loader2 className="animate-spin" />}
            {t`Send document`}
          </Button>
        </div>
      </div>
    </form>
  );
}
