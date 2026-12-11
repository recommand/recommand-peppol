import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { FormField, FormSection } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Spinner } from "@core/components/ui/spinner";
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
import { Input } from "@core/components/ui/input";
import {
  ensureFileExtension,
  getDocumentFilename,
} from "@peppol/utils/document-filename";
import { useActiveTeam } from "@core/hooks/user";
import type { Customers } from "@peppol/api/customers";
import type { Attachment, Party } from "@peppol/utils/parsing/invoice/schemas";
import { Combobox } from "@core/components/ui/combobox";
import { PartyForm } from "./party-form";
import { useTranslation } from "@core/hooks/use-translation";
import {
  setDocumentField,
  toSendPayload,
  updateFormDocument,
  type DocumentDraft,
  type Updater,
} from "./document-updates";
import {
  parseSendErrors,
  SectionError,
  SendErrorsProvider,
  useFieldError,
  useReadableMessage,
  useSection,
  useSectionError,
  valueAt,
  type SendErrors,
} from "./send-errors";
import { ToggleRow } from "./toggle-row";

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
  | {
      kind: "failed";
      errors: SendErrors;
      /** The value of each field with an error when it was reported, to drop the error once it changes. */
      snapshot: Record<string, string>;
      /** The form as it was, to drop the errors that are not about one field once anything changes. */
      form: Partial<SendDocument>;
      attempt: number;
    }
  | null;

type Customer = {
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
};

interface DocumentFormProps {
  type: "invoice" | "creditNote" | "xml";
  formData: Partial<SendDocument>;
  /** Takes updaters as well as values, like a state setter. */
  onFormChange: Dispatch<SetStateAction<Partial<SendDocument>>>;
  selectedCompanyId: string;
  onCompanyChange: (companyId: string) => void;
  onResponse?: (response: ApiResponse) => void;
  /** Called once the document is sent, with its id. */
  onSent: (documentId: string | null) => void;
}

export function DocumentForm({
  type,
  formData,
  onFormChange,
  selectedCompanyId,
  onCompanyChange,
  onResponse,
  onSent,
}: DocumentFormProps) {
  const { t } = useTranslation();
  const readable = useReadableMessage();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const lastAutoPdfFilenameRef = useRef<string | null>(null);
  const lastAutoRecipientRef = useRef<string | null>(null);
  const activeTeam = useActiveTeam();
  const [customers, setCustomers] = useState<Customer[]>([]);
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the document; the helper reads it.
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
      } catch {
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

  const handleCounterpartyChange = (party: Partial<Party>) => {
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
  const attemptRef = useRef(0);
  const payload = useMemo(() => toSendPayload(formData), [formData]);

  // A change to the document makes an earlier validation stale.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every change of the form.
  useEffect(() => {
    setOutcome((current) => (current?.kind === "validated" ? null : current));
  }, [formData]);

  // The errors of each field stay until that field changes.
  const activeFieldErrors = useMemo(() => {
    if (outcome?.kind !== "failed") return {};
    return Object.fromEntries(
      Object.entries(outcome.errors.fields).filter(
        ([path]) => valueAt(payload, path) === outcome.snapshot[path]
      )
    );
  }, [outcome, payload]);
  const otherErrors =
    outcome?.kind === "failed" && outcome.form === formData ? outcome.errors.other : [];

  const fail = (errors: Record<string, string[] | undefined> | undefined, sent: Partial<SendDocument>) => {
    const parsed = parseSendErrors(errors);
    attemptRef.current += 1;
    setOutcome({
      kind: "failed",
      errors: parsed,
      snapshot: Object.fromEntries(
        Object.keys(parsed.fields).map((path) => [path, valueAt(sent, path)])
      ),
      form: formData,
      attempt: attemptRef.current,
    });
    return parsed;
  };

  // Brings the first marked field into view once the sections with errors have opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per failed attempt.
  useEffect(() => {
    if (outcome?.kind !== "failed") return;
    const handle = window.setTimeout(() => {
      formRef.current
        ?.querySelector('[aria-invalid="true"], [role="alert"]')
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 50);
    return () => window.clearTimeout(handle);
  }, [outcome?.kind === "failed" ? outcome.attempt : 0]);

  const documentKind: "invoice" | "creditNote" | "selfBilling" | null =
    formData.documentType === DocumentType.INVOICE
      ? "invoice"
      : formData.documentType === DocumentType.CREDIT_NOTE
        ? "creditNote"
        : formData.documentType === DocumentType.SELF_BILLING_INVOICE ||
            formData.documentType === DocumentType.SELF_BILLING_CREDIT_NOTE
          ? "selfBilling"
          : null;

  const describePath = (path: string): string => {
    const [root, field, index] = path.split(".");
    if (root === "recipient") return t`Peppol ID`;
    if (root === "email") return t`Delivery options`;
    if (root === "pdfGeneration") return t`Attachments`;
    if (root === "doctypeId") return t`Document type ID`;
    if (root === "processId") return t`Process ID`;
    if (root === "document") {
      switch (field) {
        case undefined:
          return type === "xml" ? t`XML document` : t`Document`;
        case "invoiceNumber":
          return t`Invoice number`;
        case "creditNoteNumber":
          return t`Credit note number`;
        case "issueDate":
          return t`Issue date`;
        case "dueDate":
          return t`Due date`;
        case "lines":
          return index !== undefined && /^\d+$/.test(index) ? t`Line ${Number(index) + 1}` : t`Lines`;
        case "buyer":
          return t`Buyer details`;
        case "seller":
          return t`Seller details`;
        case "paymentMeans":
          return t`Payment`;
        case "buyerReference":
        case "purchaseOrderReference":
        case "note":
          return t`References and notes`;
        case "invoiceReferences":
          return t`Credited invoices`;
        case "attachments":
          return t`Attachments`;
        case "vat":
          return t`VAT exemption reason`;
      }
    }
    return t`Document`;
  };

  const failureSummary = [
    ...Array.from(
      new Set(
        Object.entries(activeFieldErrors).flatMap(([path, messages]) =>
          messages.map((message) => `${describePath(path)}: ${readable(message)}`)
        )
      )
    ),
    ...otherErrors,
  ];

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
    // Validating writes the document for a Peppol recipient, so it needs one.
    if (!formData.recipient?.trim()) {
      fail(
        {
          recipient: [
            formData.email
              ? t`Fill in the recipient's Peppol ID to validate the document.`
              : t`Fill in the recipient's Peppol ID, or turn on email delivery.`,
          ],
        },
        payload
      );
      return;
    }
    setIsValidating(true);
    try {
      // Generating writes and validates the document exactly as sending does,
      // without sending or storing it. It takes no email options.
      const { email: _email, ...request } = payload;
      const json: any = await timed(() =>
        generateClient[":companyId"]["generate"].$post({
          param: { companyId: selectedCompanyId },
          json: request as any,
        }) as any
      );
      if (json.success) {
        setOutcome({ kind: "validated" });
      } else {
        fail(json.errors, request);
      }
    } catch {
      fail({ root: [t`The document could not be validated`] }, payload);
    } finally {
      setIsValidating(false);
    }
  };

  // Enter in a field never sends the document, which a stray keystroke could
  // otherwise do; Cmd or Ctrl+Enter still does, like the Send document button.
  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) formRef.current?.requestSubmit();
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

    if (!hasRecipient && !formData.email) {
      fail({ recipient: [t`Fill in the recipient's Peppol ID, or turn on email delivery.`] }, payload);
      return;
    }

    if (!hasRecipient && !hasEmailRecipients) {
      fail({ "email.to": [t`Add an email recipient, or fill in the recipient's Peppol ID.`] }, payload);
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
      const json: any = await timed(() =>
        client[":companyId"]["sendDocument"].$post({
          param: { companyId: selectedCompanyId },
          json: payload as SendDocument,
        }) as any
      );

      if (!json.success) {
        const parsed = fail(json.errors, payload);
        toast.error(
          Object.keys(parsed.fields).length > 0
            ? t`The document was not sent. Check the marked fields.`
            : t`The document was not sent.`
        );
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
        onSent(json.id ?? null);
      }
    } catch (error) {
      console.error("Error sending document:", error);
      toast.error(t`Failed to send document`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const documentDraft = (formData.document as DocumentDraft) || {};
  const attachments: Attachment[] = Array.isArray(documentDraft.attachments)
    ? documentDraft.attachments
    : [];
  const pdfEnabled = formData.pdfGeneration?.enabled === true;
  const recipientError = activeFieldErrors.recipient?.map(readable).join(" ");

  const counterpartySection = counterpartyKey && (
    <CounterpartySection
      partyKey={counterpartyKey}
      party={counterpartyParty}
      onChange={handleCounterpartyChange}
      customers={customers}
      selectedCustomerId={selectedCustomerId}
      onCustomerChange={setSelectedCustomerId}
      disabled={!activeTeam?.id}
    />
  );

  const attachmentsSection = type !== "xml" && (
    <AttachmentsSection
      attachments={attachments}
      onChange={(update) =>
        updateDocument((prev) => ({
          ...prev,
          attachments: update(Array.isArray(prev.attachments) ? prev.attachments : []),
        }))
      }
      pdfEnabled={pdfEnabled}
      onPdfToggle={handlePdfGenerationToggle}
      pdfFilename={formData.pdfGeneration?.filename ?? ""}
      pdfFilenamePlaceholder={getAutoPdfFilename() ?? "document.pdf"}
      onPdfFilenameChange={handlePdfFilenameChange}
    />
  );

  const deliverySection = (
    <DeliverySection
      email={formData.email}
      hasRecipient={!!formData.recipient?.trim()}
      onChange={handleEmailOptionsChange}
      suggestedEmail={selectedCustomer?.email}
    />
  );

  return (
    <SendErrorsProvider
      value={{
        fields: activeFieldErrors,
        attempt: outcome?.kind === "failed" ? outcome.attempt : 0,
      }}
    >
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} className="flex flex-1 flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t`From`} htmlFor="company">
            <CompanySelector
              id="company"
              value={selectedCompanyId}
              onChange={onCompanyChange}
            />
          </FormField>
          <FormField label={t`To · Peppol ID`} htmlFor="recipient" error={recipientError}>
            <RecipientSelector
              id="recipient"
              value={formData.recipient || ""}
              onChange={handleRecipientChange}
              documentKind={documentKind}
              emailDelivery={!!formData.email}
              invalid={!!recipientError}
            />
          </FormField>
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
            rowsBefore={counterpartySection}
            rowsAfter={
              <>
                {attachmentsSection}
                {deliverySection}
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
            rowsBefore={counterpartySection}
            rowsAfter={
              <>
                {attachmentsSection}
                {deliverySection}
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
            <div className="border-t">{deliverySection}</div>
          </>
        )}

        <div className="sticky bottom-0 z-10 -mx-gutter mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-background px-gutter py-4">
          <div className="min-w-0 flex-1 basis-60 text-xs" aria-live="polite">
            {outcome?.kind === "validated" && (
              <StatusLabel tone="positive" className="text-xs font-normal">
                {t`Validated against the Peppol rules · no issues`}
              </StatusLabel>
            )}
            {outcome?.kind === "failed" && failureSummary.length > 0 && (
              // The clamp sits on the text: on the label it would replace the
              // flex layout that spaces the status square from the text
              <StatusLabel
                tone="attention"
                className="items-start text-xs font-normal [&>[data-slot=status-pixel]]:mt-[3.5px]"
                title={failureSummary.join("\n")}
              >
                <span className="line-clamp-2">
                  {failureSummary.length === 1
                    ? failureSummary[0]
                    : t`${failureSummary.length} problems: ${failureSummary.join("; ")}`}
                </span>
              </StatusLabel>
            )}
            {(!outcome || (outcome.kind === "failed" && failureSummary.length === 0)) && (
              <span className="text-muted-foreground">
                {t`Not validated yet`}
              </span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {type !== "xml" && (
              <Button
                type="button"
                variant="outline"
                onClick={handleValidate}
                disabled={isValidating || isSubmitting}
              >
                {isValidating && <Spinner />}
                {t`Validate only`}
              </Button>
            )}
            <Button type="submit" disabled={isSubmitting || isValidating}>
              {isSubmitting && <Spinner />}
              {t`Send document`}
            </Button>
          </div>
        </div>
      </form>
    </SendErrorsProvider>
  );
}

function CounterpartySection({
  partyKey,
  party,
  onChange,
  customers,
  selectedCustomerId,
  onCustomerChange,
  disabled,
}: {
  partyKey: "buyer" | "seller";
  party: Party | undefined;
  onChange: (party: Partial<Party>) => void;
  customers: Customer[];
  selectedCustomerId: string;
  onCustomerChange: (id: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const path = `document.${partyKey}`;
  const section = useSection([path], party?.name?.trim() || t`Not filled in`);
  const sectionError = useSectionError([path]);

  return (
    <FormSection
      collapsible
      title={partyKey === "seller" ? t`Seller details` : t`Buyer details`}
      {...section}
    >
      <SectionError>{sectionError}</SectionError>
      <FormField label={t`Fill in from a customer`} htmlFor={`${partyKey}-customer`} optional>
        <Combobox
          id={`${partyKey}-customer`}
          value={selectedCustomerId}
          onValueChange={onCustomerChange}
          options={customers.map((c) => ({
            value: c.id,
            label: c.vatNumber ? `${c.name} - ${c.vatNumber}` : c.name,
          }))}
          placeholder={t`Select a customer...`}
          searchPlaceholder={t`Search customers...`}
          emptyText={t`No customers found.`}
          disabled={disabled}
        />
      </FormField>
      <PartyForm party={party || {}} onChange={onChange} required path={path} />
    </FormSection>
  );
}

function AttachmentsSection({
  attachments,
  onChange,
  pdfEnabled,
  onPdfToggle,
  pdfFilename,
  pdfFilenamePlaceholder,
  onPdfFilenameChange,
}: {
  attachments: Attachment[];
  onChange: (update: Updater<Attachment[]>) => void;
  pdfEnabled: boolean;
  onPdfToggle: (enabled: boolean) => void;
  pdfFilename: string;
  pdfFilenamePlaceholder: string;
  onPdfFilenameChange: (filename: string) => void;
}) {
  const { t } = useTranslation();
  const summary =
    [
      pdfEnabled ? t`Generated PDF` : null,
      attachments.length === 1
        ? t`1 attachment`
        : attachments.length > 1
          ? t`${attachments.length} attachments`
          : null,
    ]
      .filter(Boolean)
      .join(" · ") || t`None`;
  const section = useSection(["document.attachments", "pdfGeneration"], summary);
  const sectionError = useSectionError(["document.attachments", "pdfGeneration"]);
  const filenameError = useFieldError("pdfGeneration.filename");

  return (
    <FormSection collapsible title={t`Attachments`} {...section}>
      <SectionError>{sectionError}</SectionError>
      <ToggleRow
        id="pdf-generation-enabled"
        label={t`Include generated PDF`}
        description={t`Generates a PDF of the document and embeds it as an attachment.`}
        checked={pdfEnabled}
        onCheckedChange={onPdfToggle}
      />
      {pdfEnabled && (
        <FormField
          label={t`PDF filename`}
          htmlFor="pdf-generation-filename"
          optional
          error={filenameError}
          className="sm:max-w-[calc(50%-0.5rem)]"
        >
          <Input
            id="pdf-generation-filename"
            className="font-mono"
            value={pdfFilename}
            onChange={(e) => onPdfFilenameChange(e.target.value)}
            placeholder={pdfFilenamePlaceholder}
            aria-invalid={!!filenameError || undefined}
          />
        </FormField>
      )}
      <AttachmentsEditor attachments={attachments} onChange={onChange} />
    </FormSection>
  );
}

function DeliverySection({
  email,
  hasRecipient,
  onChange,
  suggestedEmail,
}: {
  email: Partial<SendDocument>["email"];
  hasRecipient: boolean;
  onChange: (email: any) => void;
  suggestedEmail: string | null | undefined;
}) {
  const { t } = useTranslation();
  const summary = !email
    ? t`Peppol`
    : !hasRecipient
      ? t`Email`
      : email.when === "always"
        ? t`Peppol and email`
        : t`Peppol, email if Peppol fails`;
  const section = useSection(["email"], summary);

  return (
    <FormSection collapsible title={t`Delivery options`} {...section}>
      <EmailOptions value={email ?? undefined} onChange={onChange} suggestedEmail={suggestedEmail} />
    </FormSection>
  );
}
