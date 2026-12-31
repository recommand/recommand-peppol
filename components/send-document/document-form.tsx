import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { FormField, FormSection, KeepFieldErrorSpace } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Spinner } from "@core/components/ui/spinner";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { rc } from "@recommand/lib/client";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import type { SendDocument as SendDocumentAPI } from "@peppol/api/send-document";
import type { GenerateDocument } from "@peppol/api/generate-document";
import { LanguageSelector, useTeamDocumentLanguage } from "./language-selector";
import { languageOptionLabel } from "@core/lib/languages";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import { TemplateField } from "./template-field";
import { ProfileSelector, type OutputChoice } from "./profile-selector";
import { getDocumentProfilesFor, getDocumentProfile, isHybridProfile, type DocumentProfile } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { DocumentType, TEMPLATE_NOT_USED_WARNING } from "@peppol/utils/parsing/send-document";
import { downloadFilename } from "@peppol/utils/attachment-filenames";
import { InvoiceForm } from "./invoice-form";
import { CreditNoteForm } from "./credit-note-form";
import { XmlForm } from "./xml-form";
import { RecipientSelector } from "./recipient-selector";
import { CompanySelector } from "./company-selector";
import type { CompanyDetailsLoad, CompanyDetailsRequest, CompanyDetailsStatus } from "./company-details";
import { companyDetailsStatus, recordCompanyDetails } from "./company-details";
import { EmailOptions } from "./email-options";
import { AttachmentsEditor } from "./attachments-editor";
import { Input } from "@core/components/ui/input";
import {
  ensureFileExtension,
  getDocumentFilename,
} from "@peppol/utils/document-filename";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import type { Customers } from "@peppol/api/customers";
import type { Attachment, Party } from "@peppol/utils/parsing/invoice/schemas";
import { Combobox } from "@core/components/ui/combobox";
import { PartyForm } from "./party-form";
import { useTranslation } from "@core/hooks/use-translation";
import {
  setDocumentField,
  toSendPayload,
  updateFormDocument,
  updatePdfGeneration,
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
import { findMissingFields } from "./missing-fields";
import { createVerificationSession } from "@peppol/components/companies/verification-callout";
import { cn } from "@core/lib/utils";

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
  | { kind: "validated"; hybrid?: boolean; peppol?: boolean }
  | {
      kind: "failed";
      errors: SendErrors;
      /** The value of each field with an error when it was reported, to drop the error once it changes. */
      snapshot: Record<string, string>;
      /** The form as it was, to drop the errors that are not about one field once anything changes. */
      form: Partial<SendDocument>;
      attempt: number;
      /** Set when the company has to be verified before it can send: the company it was. */
      unverifiedCompanyId?: string;
    }
  | null;

/** The API's answer to a send from a company that has to be verified first. */
const UNVERIFIED_COMPANY = /must be verified before sending/i;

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
  const [availableProfiles, setAvailableProfiles] = useState<string[]>();
  const [downloadChoice, setDownloadChoice] = useState<OutputChoice>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [companyDetailsLoad, setCompanyDetailsLoad] = useState<CompanyDetailsLoad | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const lastAutoPdfFilenameRef = useRef<string | null>(null);
  const lastAutoRecipientRef = useRef<string | null>(null);
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canReadCustomers = hasPermission("exchange.customers.read");
  const canGenerate = hasPermission("exchange.documents.generate");
  const canVerifyCompany = hasPermission("exchange.companies.write");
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
    onFormChange(updatePdfGeneration({ filename: auto }));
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
      if (!activeTeam?.id || !canReadCustomers) {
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
  }, [activeTeam?.id, canReadCustomers]);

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
    onFormChange((prev) => ({ ...prev, recipient, documentProfile: recipient.trim() ? prev.documentProfile : undefined }));
  };

  const handleEmailOptionsChange = (email: SendDocument["email"]) => {
    onFormChange((prev) => ({ ...prev, email }));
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
    onFormChange(updatePdfGeneration({ filename: filename.trim() ? filename : undefined }));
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
  // The company's verification is not a matter of the form, so a change to it
  // leaves that error in place.
  const needsVerification =
    outcome?.kind === "failed" &&
    !!outcome.unverifiedCompanyId &&
    outcome.unverifiedCompanyId === selectedCompanyId;
  const otherErrors =
    outcome?.kind === "failed" && (outcome.form === formData || needsVerification)
      ? outcome.errors.other
      : [];

  const fail = (
    errors: Record<string, string[] | undefined> | undefined,
    sent: Partial<SendDocument>,
    status?: number
  ) => {
    const parsed = parseSendErrors(errors);
    const unverified =
      status === 403 && parsed.other.some((message) => UNVERIFIED_COMPANY.test(message));
    attemptRef.current += 1;
    setOutcome({
      kind: "failed",
      errors: parsed,
      snapshot: Object.fromEntries(
        Object.keys(parsed.fields).map((path) => [path, valueAt(sent, path)])
      ),
      form: formData,
      attempt: attemptRef.current,
      unverifiedCompanyId: unverified ? selectedCompanyId : undefined,
    });
    return { ...parsed, unverified };
  };

  // Checks the fields the form asks for, and reports every empty one at once.
  const failOnMissingFields = (forValidation: boolean) => {
    const missing = findMissingFields(formData, {
      type,
      counterparty: counterpartyKey,
      forValidation,
      messages: {
        recipient: t`Fill in the recipient's Peppol ID, or turn on email delivery.`,
        recipientToValidate: t`Fill in the recipient's Peppol ID to validate the document.`,
        emailRecipient: t`Add an email recipient, or fill in the recipient's Peppol ID.`,
        lines: t`Add at least one line.`,
      },
    });
    if (Object.keys(missing).length === 0) return false;
    fail(missing, payload);
    return true;
  };

  // Starts the company's verification in a new tab, so the document being
  // written stays open here. The tab opens on the click itself, before the
  // session exists, because a browser blocks one opened later.
  const startVerification = async () => {
    if (!activeTeam?.id || !selectedCompanyId) return;
    const tab = window.open("", "_blank");
    // The pages the tab goes on to, such as the verification provider's, get
    // no hold on this one. `noopener` would also hide the tab from this page,
    // which still has to send it to the session.
    if (tab) {
      tab.opener = null;
    }

    try {
      const { verificationUrl } = await createVerificationSession(activeTeam.id, selectedCompanyId);
      if (tab) {
        tab.location.href = verificationUrl;
        return;
      }

      // Leaving this page for the verification would lose the document.
      toast.info(t`Your browser blocked the tab for the verification.`, {
        action: {
          label: t`Open verification`,
          onClick: () => {
            window.open(verificationUrl, "_blank", "noopener");
          },
        },
        duration: Infinity,
      });
    } catch (error) {
      tab?.close();
      toast.error(
        t`Failed to create verification session: ${error instanceof Error ? error.message : String(error)}`
      );
    }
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

  const partyFieldLabels: Record<string, string> = {
    name: t`Company name`,
    vatNumber: t`VAT number`,
    street: t`Street address`,
    street2: t`Address line 2`,
    postalZone: t`Postal code`,
    city: t`City`,
    country: t`Country`,
  };
  const lineFieldLabels: Record<string, string> = {
    name: t`Description`,
    quantity: t`Quantity`,
    netPriceAmount: t`Unit price`,
    vat: t`VAT`,
    unitCode: t`Unit`,
    description: t`Description`,
  };
  const withField = (section: string, label: string | undefined) =>
    label ? `${section} · ${label}` : section;

  const describePath = (path: string): string => {
    const [root, field, index, subfield] = path.split(".");
    if (root === "recipient") return t`Peppol ID`;
    if (root === "email") return t`Delivery options`;
    if (root === "pdfGeneration") return t`Attachments`;
    if (root === "documentProfile") return t`Peppol profile`;
    if (root === "language") return t`Document language`;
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
          return index !== undefined && /^\d+$/.test(index)
            ? withField(t`Line ${Number(index) + 1}`, subfield && lineFieldLabels[subfield])
            : t`Lines`;
        case "buyer":
          return withField(t`Buyer details`, index && partyFieldLabels[index]);
        case "seller":
          return withField(t`Seller details`, index && partyFieldLabels[index]);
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
    return { json, status: response.status };
  };

  const handleCompanyDetailsChange = (
    companyId: string,
    request: CompanyDetailsRequest,
    status: CompanyDetailsStatus
  ) => setCompanyDetailsLoad(recordCompanyDetails(companyId, request, status));

  // A structured document waits for the sending company's details, so that it
  // never goes out with the previous company's, or without the number and IBAN
  // about to be filled in. If they fail to load, the form says so and the
  // document can be sent: it then carries no company party, which the API fills
  // in from the sending company itself.
  const companyDetails =
    type !== "xml" && companyDetailsLoad?.companyId === selectedCompanyId ? companyDetailsLoad : null;
  const isLoadingCompanyDetails =
    type !== "xml" &&
    !!selectedCompanyId &&
    companyDetailsStatus(companyDetailsLoad, selectedCompanyId) === "loading";

  const billingType = payload.documentType === "xml" ? undefined : payload.documentType;
  const eligible = (profile: DocumentProfile) => availableProfiles?.includes(profile.id) ?? !profile.restriction;
  const peppolProfiles = billingType ? getDocumentProfilesFor(billingType, "peppolSend").filter(eligible) : [];
  const downloadProfiles = billingType ? getDocumentProfilesFor(billingType, "generate").filter(eligible) : [];
  const emailProfiles = billingType ? getDocumentProfilesFor(billingType,
    !payload.recipient ? "emailOnly" : payload.email?.when === "always" ? "emailCopy" : "emailFallback",
  ).filter(eligible) : [];

  useEffect(() => {
    if (downloadChoice && downloadChoice !== "pdf" && !downloadProfiles.some((p) => p.id === downloadChoice)) {
      setDownloadChoice(undefined);
    }
    const clearPeppol = payload.documentProfile && (!payload.recipient || !peppolProfiles.some((p) => p.id === payload.documentProfile));
    const clearEmail = payload.email?.documentProfile && !emailProfiles.some((p) => p.id === payload.email?.documentProfile);
    if (clearPeppol || clearEmail || (!billingType && payload.email?.format)) {
      onFormChange((prev) => ({
        ...prev,
        documentProfile: clearPeppol ? undefined : prev.documentProfile,
        email: prev.email && (clearEmail || !billingType)
          ? { ...prev.email, documentProfile: undefined, format: undefined }
          : prev.email,
      }));
    }
  }, [billingType, availableProfiles, payload.recipient, payload.documentProfile, payload.email, downloadChoice]);

  const layoutWarning = (warnings: string) =>
    warnings.includes(TEMPLATE_NOT_USED_WARNING)
      ? t`The Factur-X / ZUGFeRD PDF has the layout of the PDF you attached, not of your custom template.`
      : t`The supplied PDF could not be used. The generated layout was used instead.`;

  const generateFile = async (choice: OutputChoice, download: boolean) => {
    if (!billingType || !selectedCompanyId) return false;
    const profile = choice && choice !== "pdf" ? getDocumentProfile(choice) : undefined;
    const pdf = choice === "pdf" || profile?.format === "pdf";
    const response = await generateClient[":companyId"].generate.$post({
      param: { companyId: selectedCompanyId },
      json: {
        documentType: billingType,
        document: payload.document,
        recipient: payload.recipient,
        pdfGeneration: payload.pdfGeneration,
        language: payload.language,
        ...(choice === "pdf" ? { format: "pdf" } : { documentProfile: profile?.id }),
      } as Extract<SendDocument, { documentType: typeof billingType }> & { format?: "pdf" },
    }, { headers: { Accept: pdf ? "application/pdf" : "application/xml" } });
    if (!response.ok) {
      const body = await response.json() as { errors: Record<string, string[]> };
      fail(body.errors, payload, response.status);
      return false;
    }
    if (!response.headers.get("content-type")?.startsWith(pdf ? "application/pdf" : "application/xml")) throw new Error();
    if (response.headers.get("X-Recommand-Warning")) {
      const header = response.headers.get("X-Recommand-Warning") ?? "";
      const warning = layoutWarning(header);
      const isReplaced = !header.includes(TEMPLATE_NOT_USED_WARNING);
      if (download && isReplaced && !window.confirm(warning + " " + t`Download the replacement?`)) return false;
      if (!download || !isReplaced) toast.warning(warning);
    }
    if (download) {
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadFilename(response.headers.get("Content-Disposition")) ?? (pdf ? "document.pdf" : "document.xml");
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    return true;
  };

  const handleDownload = async () => {
    if (!selectedCompanyId) return toast.error(t`Please select a company`);
    if (!downloadChoice && failOnMissingFields(true)) return;
    setIsValidating(true);
    try {
      await generateFile(downloadChoice, true);
    } catch {
      toast.error(t`Could not download the document`);
    } finally {
      setIsValidating(false);
    }
  };

  const handleValidate = async () => {
    if (!selectedCompanyId) return toast.error(t`Please select a company`);
    if (isLoadingCompanyDetails) return;
    const attachment = payload.email?.documentProfile ?? payload.email?.format;
    if (failOnMissingFields(!!payload.recipient || !attachment)) return;
    setIsValidating(true);
    try {
      if (payload.recipient || !attachment) {
        const { email: _email, ...request } = payload;
        const { json, status }: { json: any; status: number } = await timed(() =>
          generateClient[":companyId"].generate.$post({
            param: { companyId: selectedCompanyId },
            json: request as any,
          }) as any
        );
        if (!json.success) {
          fail(json.errors, request, status);
          return;
        }
      }
      if (attachment && !await generateFile(attachment, false)) return;
      const hybrid = isHybridProfile(attachment);
      setOutcome({ kind: "validated", hybrid, peppol: hybrid && !!payload.recipient });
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

    // Cmd or Ctrl+Enter submits the form while the button is disabled too.
    if (isLoadingCompanyDetails) {
      return;
    }

    const hasRecipient = !!formData.recipient?.trim();
    const billingTypes: DocumentType[] = [
      DocumentType.INVOICE,
      DocumentType.CREDIT_NOTE,
      DocumentType.SELF_BILLING_INVOICE,
      DocumentType.SELF_BILLING_CREDIT_NOTE,
    ];
    const isBillingType = billingTypes.includes(
      formData.documentType as DocumentType
    );

    if (failOnMissingFields(false)) return;

    if (!hasRecipient && !isBillingType) {
      toast.error(
        t`Email-only delivery is only supported for (self-billing) invoices and credit notes`
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const { json, status }: { json: any; status: number } = await timed(() =>
        client[":companyId"]["send"].$post({
          param: { companyId: selectedCompanyId },
          json: payload as SendDocument,
        }) as any
      );

      if (!json.success) {
        const parsed = fail(json.errors, payload, status);
        if (json.outcomeUnknown) {
          toast.warning(t`Delivery is uncertain. Check the document before retrying.`);
          if (json.id) onSent(json.id);
        } else if (parsed.unverified) {
          toast.error(t`The document was not sent: the company has to be verified first.`, {
            action: canVerifyCompany
              ? { label: t`Start verification`, onClick: () => void startVerification() }
              : undefined,
          });
        } else {
          toast.error(
            Object.keys(parsed.fields).length > 0
              ? t`The document was not sent. Check the marked fields.`
              : t`The document was not sent.`
          );
        }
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
        if (json.warnings?.length) {
          toast.warning(layoutWarning(json.warnings.join(" ")));
        }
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
      customers={canReadCustomers ? customers : null}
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
      template={formData.pdfGeneration?.template}
      onTemplateChange={(template) => onFormChange(updatePdfGeneration({ template }))}
    />
  );

  const deliverySection = (
    <DeliverySection
      emailProfiles={emailProfiles}
      email={formData.email}
      hasRecipient={!!formData.recipient?.trim()}
      onChange={handleEmailOptionsChange}
      suggestedEmail={selectedCustomer?.email}
      language={formData.language}
      onLanguageChange={(language) => onFormChange((prev) => ({ ...prev, language }))}
    />
  );

  return (
    <SendErrorsProvider
      value={{
        fields: activeFieldErrors,
        attempt: outcome?.kind === "failed" ? outcome.attempt : 0,
      }}
    >
      {/* The form checks its fields itself, to report every empty one at once
          rather than the browser's first. */}
      <KeepFieldErrorSpace.Provider value={true}>
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} noValidate className="flex flex-1 flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t`From`} htmlFor="company">
            <CompanySelector
              id="company"
              value={selectedCompanyId}
              onChange={onCompanyChange}
              onProfilesChange={setAvailableProfiles}
            />
          </FormField>
          <FormField label={t`To · Peppol ID`} htmlFor="recipient" error={recipientError}>
            <RecipientSelector
              id="recipient"
              value={formData.recipient || ""}
              onChange={handleRecipientChange}
              documentKind={documentKind}
              documentProfile={payload.documentProfile}
              documentType={payload.documentType}
              emailDelivery={!!formData.email}
              invalid={!!recipientError}
            />
          </FormField>
        </div>

        {billingType && payload.recipient && (
          <FormField label={t`Peppol profile`} htmlFor="peppol-profile" error={activeFieldErrors.documentProfile?.map(readable).join(" ")}>
            <ProfileSelector
              id="peppol-profile"
              profiles={peppolProfiles}
              value={payload.documentProfile}
              onChange={(choice) => onFormChange((prev) => ({
                ...prev, documentProfile: choice === "pdf" ? undefined : choice,
              }))}
            />
          </FormField>
        )}

        {type === "invoice" && (
          <InvoiceForm
            document={documentDraft}
            onChange={updateDocument}
            companyId={selectedCompanyId}
            onCompanyDetailsChange={handleCompanyDetailsChange}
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
            onCompanyDetailsChange={handleCompanyDetailsChange}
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
            {isLoadingCompanyDetails ? (
              <p className="text-muted-foreground">
                {t`Loading the sending company's details…`}
              </p>
            ) : null}

            {companyDetails?.company === "failed" ? (
              <StatusLabel className="flex text-xs font-normal" tone="attention">
                {t`The sending company's details could not be loaded: they are added when the document is sent.`}
              </StatusLabel>
            ) : null}

            {companyDetails?.defaults === "failed" ? (
              <StatusLabel className="flex text-xs font-normal" tone="attention">
                {t`The next number and IBAN for this company could not be loaded: fill them in yourself.`}
              </StatusLabel>
            ) : null}

            {outcome?.kind === "validated" && (
              <StatusLabel tone="positive" className="text-xs font-normal">
                {outcome.peppol ? t`Peppol and ZUGFeRD validated` : outcome.hybrid
                  ? t`ZUGFeRD PDF and XML validated`
                  : t`Document validated`}
              </StatusLabel>
            )}
            {outcome?.kind === "failed" && failureSummary.length > 0 && (
              <FailureSummary
                key={outcome.attempt}
                problems={failureSummary}
                action={
                  needsVerification && canVerifyCompany && activeTeam?.id ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="text-xs"
                      onClick={() => void startVerification()}
                    >
                      {t`Start verification`}
                    </Button>
                  ) : null
                }
              />
            )}
            {canGenerate && (!outcome || (outcome.kind === "failed" && failureSummary.length === 0)) && (
              <span className="text-muted-foreground">
                {t`Not validated yet`}
              </span>
            )}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {canGenerate && billingType && (
              <div className="flex items-center gap-2">
                <label htmlFor="download-profile" className="sr-only">{t`Download format`}</label>
                <div className="w-52">
                  <ProfileSelector id="download-profile" profiles={downloadProfiles} visualPdf value={downloadChoice} onChange={setDownloadChoice} />
                </div>
                <Button type="button" variant="outline" onClick={handleDownload} disabled={isValidating || isSubmitting || isLoadingCompanyDetails}>
                  {t`Download`}
                </Button>
              </div>
            )}
            {canGenerate && type !== "xml" && (!payload.documentProfile || downloadProfiles.some(p => p.id === payload.documentProfile)) && (
              <Button
                type="button"
                variant="outline"
                onClick={handleValidate}
                disabled={isValidating || isSubmitting || isLoadingCompanyDetails}
              >
                {isValidating && <Spinner />}
                {t`Validate only`}
              </Button>
            )}
            <Button type="submit" disabled={isSubmitting || isValidating || isLoadingCompanyDetails}>
              {isSubmitting || isLoadingCompanyDetails ? <Spinner /> : null}
              {t`Send document`}
            </Button>
          </div>
        </div>
      </form>
      </KeepFieldErrorSpace.Provider>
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
  /** The team's customers to fill the details in from, or null for who may not see them. */
  customers: Customer[] | null;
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
      {customers && (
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
      )}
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
  template,
  onTemplateChange,
}: {
  attachments: Attachment[];
  onChange: (update: Updater<Attachment[]>) => void;
  pdfEnabled: boolean;
  onPdfToggle: (enabled: boolean) => void;
  pdfFilename: string;
  pdfFilenamePlaceholder: string;
  onPdfFilenameChange: (filename: string) => void;
  template: string | undefined;
  onTemplateChange: (template: string | undefined) => void;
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
      {pdfEnabled && <TemplateField template={template} onChange={onTemplateChange} />}
      <AttachmentsEditor attachments={attachments} onChange={onChange} />
    </FormSection>
  );
}

function DeliverySection({
  emailProfiles,
  email,
  hasRecipient,
  onChange,
  suggestedEmail,
  language,
  onLanguageChange,
}: {
  emailProfiles: DocumentProfile[];
  email: Partial<SendDocument>["email"];
  hasRecipient: boolean;
  onChange: (email: SendDocument["email"]) => void;
  suggestedEmail: string | null | undefined;
  language: DocumentLanguage | undefined;
  onLanguageChange: (language: DocumentLanguage | undefined) => void;
}) {
  const { t } = useTranslation();
  const teamLanguage = useTeamDocumentLanguage();
  const languageError = useFieldError("language");
  const usedLanguage = language ?? teamLanguage;
  const delivery = !email
    ? t`Peppol`
    : !hasRecipient
      ? t`Email`
      : email.when === "always"
        ? t`Peppol and email`
        : t`Peppol, email if Peppol fails`;
  // Named in the language itself: the row has no room for both names.
  const summary = `${delivery} · ${languageOptionLabel(usedLanguage, usedLanguage)}`;
  const section = useSection(["language", "email"], summary);

  return (
    <FormSection collapsible title={t`Delivery options`} {...section}>
      <FormField
        label={t`Document language`}
        htmlFor="document-language"
        help={t`Used for the PDF and the default email. Text you enter is not translated.`}
        error={languageError}
        className="sm:max-w-[calc(50%-0.5rem)]"
      >
        <LanguageSelector
          id="document-language"
          describedBy="document-language-help"
          value={language}
          onChange={onLanguageChange}
        />
      </FormField>
      <EmailOptions
        value={email ?? undefined}
        onChange={onChange}
        suggestedEmail={suggestedEmail}
        profiles={emailProfiles}
      />
    </FormSection>
  );
}

/** Joins problems into one line, without doubling the punctuation they end in. */
function joinProblems(problems: string[]) {
  return problems.map((problem) => problem.trim().replace(/[\s.;:,]+$/, "")).join("; ");
}

/**
 * What stopped the last attempt, by the send button. Two lines at most, so the
 * buttons stay put; "Show all" lists every problem.
 */
function FailureSummary({ problems, action }: { problems: string[]; action: ReactNode }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  const textRef = useRef<HTMLSpanElement>(null);
  const listId = useId();
  const single = problems.length === 1;

  // A single problem only needs "Show all" when it does not fit its two lines.
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || expanded) return;
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [problems, expanded]);

  const canExpand = !single || clamped || expanded;

  return (
    <div className="flex flex-col gap-1">
      {/* The clamp sits on the text: on the label it would replace the flex
          layout that spaces the status square from the text. */}
      <StatusLabel
        tone="attention"
        className="items-start text-xs font-normal [&>[data-slot=status-pixel]]:mt-[3.5px]"
      >
        <span ref={textRef} className={cn("min-w-0", !expanded && "line-clamp-2")}>
          {single
            ? problems[0]
            : expanded
              ? t`${problems.length} problems`
              : t`${problems.length} problems: ${joinProblems(problems)}`}
        </span>
      </StatusLabel>
      {expanded && !single && (
        <ul
          id={listId}
          className="flex max-h-48 list-disc flex-col gap-0.5 overflow-y-auto pl-[calc(17px+1rem)] text-warning-foreground"
        >
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {(canExpand || action) && (
        <div className="flex flex-wrap items-center gap-x-4 pl-[17px]">
          {canExpand && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="text-xs"
              aria-expanded={expanded}
              aria-controls={expanded && !single ? listId : undefined}
              onClick={() => setExpanded((current) => !current)}
            >
              {expanded ? t`Show less` : t`Show all`}
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
