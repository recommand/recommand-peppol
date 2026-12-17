import { DetailSection } from "@core/components/detail-list";
import { FormField } from "@core/components/form-section";
import { Button, ButtonLink } from "@core/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import { cn } from "@core/lib/utils";
import type { ReceivingCapabilities } from "@peppol/api/receiving-capabilities";
import { comparePresets } from "@peppol/components/company-document-types-manager";
import type { ReceivingCapability } from "@peppol/utils/type-repository/receiving-capabilities/types";
import { rc } from "@recommand/lib/client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  accessPointOf,
  checkAddresses,
  lookupStepsOf,
  overallStatus,
  type AddressResult,
  type AddressStatus,
  type DocumentTypeChoice,
  type LookupStep,
} from "./check-recipient";
import { outcomeHints, type OutcomeHint } from "./outcome-hints";
import { addRecentCheck, readRecentChecks, type RecentCheck } from "./recent-checks";
import { RecipientField, SuggestionFlag, SuggestionText } from "./recipient-field";
import { parseRecipientInput, type SchemeSuggestion } from "./recipient-input";
import { useTeamCountries } from "./team-countries";

const capabilitiesClient = rc<ReceivingCapabilities>("peppol");

const ANY_DOCUMENT_TYPE = "any";

type Check =
  | { state: "idle" }
  | { state: "checking"; recipient: string }
  | { state: "done"; recipient: string; documentType: DocumentTypeChoice | null; results: AddressResult[] };

function choiceKey(choice: DocumentTypeChoice | null) {
  return choice ? `${choice.docTypeId}::${choice.processId}` : ANY_DOCUMENT_TYPE;
}

/**
 * Verify recipient: whether a recipient can receive over Peppol, and what it is
 * registered for. The recipient and document type are kept in the URL, and a URL
 * that has a recipient runs the check, so other pages can link to a check.
 *
 * One address is checked at a time. A number that can be more than one address, a
 * bare number or a VAT number with several, is checked once the address meant is picked.
 */
export function VerifyRecipient() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedRecipient = searchParams.get("recipient") ?? "";
  const requestedDocTypeId = searchParams.get("documentType");
  const requestedProcessId = searchParams.get("processId");
  const requestedDocumentType = useMemo<DocumentTypeChoice | null>(
    () =>
      requestedDocTypeId && requestedProcessId
        ? { docTypeId: requestedDocTypeId, processId: requestedProcessId }
        : null,
    [requestedDocTypeId, requestedProcessId],
  );

  const [recipient, setRecipient] = useState(requestedRecipient);
  const [documentType, setDocumentType] = useState<DocumentTypeChoice | null>(requestedDocumentType);
  const [capabilities, setCapabilities] = useState<ReceivingCapability[]>([]);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [recentChecks, setRecentChecks] = useState<RecentCheck[]>([]);
  const [runCount, setRunCount] = useState(0);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await capabilitiesClient.receivingCapabilities.$get();
        const json = await response.json();
        if (json.success) setCapabilities([...json.receivingCapabilities].sort(comparePresets));
      } catch {
        setCapabilities([]);
      }
    };
    load();
  }, []);

  useEffect(() => {
    setRecentChecks(activeTeam?.id ? readRecentChecks(activeTeam.id) : []);
  }, [activeTeam?.id]);

  // The form follows the URL, as a link or Back can change it.
  useEffect(() => {
    setRecipient(requestedRecipient);
    setDocumentType(requestedDocumentType);
  }, [requestedRecipient, requestedDocumentType]);

  const teamCountries = useTeamCountries(activeTeam?.id);
  const parsedRequest = useMemo(
    () => parseRecipientInput(requestedRecipient, { preferredCountries: teamCountries }),
    [requestedRecipient, teamCountries],
  );
  // The one address to check, kept apart from the parse so the team's countries arriving do not check it again.
  const requestedAddress = parsedRequest.kind === "address" ? parsedRequest.address : null;

  // What the field suggests while typing, before anything is checked.
  const typed = useMemo(() => {
    const input = parseRecipientInput(recipient, { preferredCountries: teamCountries });
    if (input.kind !== "choose") return { suggestions: [], heading: "" };
    return {
      suggestions: input.suggestions,
      heading:
        input.from === "bare-number"
          ? t`No scheme or country prefix. Which address do you mean?`
          : t`A company can be registered under any of these addresses. Which one do you mean?`,
    };
  }, [recipient, teamCountries, t]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runCount checks again when the same check is asked for.
  useEffect(() => {
    const teamId = activeTeam?.id;
    if (!teamId || !requestedAddress) {
      setCheck({ state: "idle" });
      return;
    }
    let cancelled = false;
    setCheck({ state: "checking", recipient: requestedRecipient });
    checkAddresses(teamId, [requestedAddress], requestedDocumentType).then((results) => {
      if (cancelled) return;
      setCheck({ state: "done", recipient: requestedRecipient, documentType: requestedDocumentType, results });
      setRecentChecks(
        addRecentCheck(teamId, {
          recipient: requestedRecipient.trim(),
          documentType: requestedDocumentType,
          status: overallStatus(results),
          checkedAt: new Date().toISOString(),
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, requestedAddress, requestedRecipient, requestedDocumentType, runCount]);

  const runCheck = (nextRecipient: string, nextDocumentType: DocumentTypeChoice | null) => {
    // A new recipient or type runs once the URL has it; only the same check again needs a nudge,
    // as nudging first would run the previous check again before the URL changes.
    const sameCheck =
      nextRecipient.trim() === requestedRecipient.trim() && choiceKey(nextDocumentType) === choiceKey(requestedDocumentType);
    setRecipient(nextRecipient);
    setDocumentType(nextDocumentType);
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        if (nextRecipient.trim()) updated.set("recipient", nextRecipient.trim());
        else updated.delete("recipient");
        if (nextDocumentType) {
          updated.set("documentType", nextDocumentType.docTypeId);
          updated.set("processId", nextDocumentType.processId);
        } else {
          updated.delete("documentType");
          updated.delete("processId");
        }
        return updated;
      },
      { replace: sameCheck },
    );
    if (sameCheck) setRunCount((count) => count + 1);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    runCheck(recipient, documentType);
  };

  const documentTypeTitle = (choice: DocumentTypeChoice | null) => {
    if (!choice) return null;
    const capability = capabilities.find(
      (candidate) => candidate.docTypeId === choice.docTypeId && candidate.processId === choice.processId,
    );
    return capability ? t(capability.translatableTitle) : choice.docTypeId;
  };

  return (
    // The side column starts at the top, beside the form, so the space next to the form is used.
    <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <form onSubmit={handleSubmit} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-3">
            <FormField label={t`Recipient`} htmlFor="verify-recipient" className="w-full sm:min-w-56 sm:flex-1">
              <RecipientField
                id="verify-recipient"
                value={recipient}
                onValueChange={setRecipient}
                suggestions={typed.suggestions}
                heading={typed.heading}
                onPick={(address) => runCheck(address, documentType)}
              />
            </FormField>
            <FormField label={t`Document type`} htmlFor="verify-document-type" className="w-full sm:min-w-56 sm:flex-1">
              <Select
                value={choiceKey(documentType)}
                onValueChange={(value) => {
                  const capability = capabilities.find((candidate) => choiceKey(candidate) === value);
                  setDocumentType(
                    capability ? { docTypeId: capability.docTypeId, processId: capability.processId } : null,
                  );
                }}
              >
                <SelectTrigger id="verify-document-type" className="w-full">
                  <SelectValue>{documentTypeTitle(documentType) ?? t`Any document type`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY_DOCUMENT_TYPE}>{t`Any document type`}</SelectItem>
                  {capabilities.map((capability) => (
                    <SelectItem key={choiceKey(capability)} value={choiceKey(capability)}>
                      {t(capability.translatableTitle)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <Button type="submit" disabled={!recipient.trim() || check.state === "checking"}>
              {check.state === "checking" ? t`Checking…` : t`Check`}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t`A Peppol ID, a VAT number or an enterprise number.`}
          </p>
        </form>

        <div className="flex min-w-0 flex-col gap-4">
          {parsedRequest.kind === "choose" && (
            <ChooseAddress
              number={parsedRequest.number}
              from={parsedRequest.from}
              suggestions={parsedRequest.suggestions}
              onChoose={(address) => runCheck(address, documentType)}
            />
          )}
          {parsedRequest.kind === "invalid" && (
            <Notice>
              {t`This is not a Peppol ID, a VAT number or an enterprise number.`}
            </Notice>
          )}
          {check.state === "checking" && (
            <p className="text-sm text-muted-foreground">{t`Looking up ${check.recipient} on the Peppol network…`}</p>
          )}
          {check.state === "done" && (
            <CheckResult
              key={`${check.recipient}|${choiceKey(check.documentType)}|${runCount}`}
              recipient={check.recipient}
              results={check.results}
              documentTypeTitle={documentTypeTitle(check.documentType)}
              documentType={check.documentType}
              onCheck={(address) => runCheck(address, check.documentType)}
            />
          )}
          {check.state === "idle" && parsedRequest.kind === "empty" && (
            <p className="text-sm text-muted-foreground">
              {t`Check whether a recipient can receive documents over Peppol, and which document types it is registered for.`}
            </p>
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-8 self-start">
        {check.state === "done" && (
          <LookupTraces results={check.results} />
        )}
        <RecentChecks
          checks={recentChecks}
          documentTypeTitle={documentTypeTitle}
          onChoose={(entry) => runCheck(entry.recipient, entry.documentType)}
        />
      </div>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border bg-surface px-4 py-3 text-sm">{children}</div>;
}

const SHOWN_CHOICES = 6;

/**
 * A number that can be more than one address: the addresses it could be, each with its
 * country, to check the one meant. Nothing is looked up until one is picked.
 */
function ChooseAddress({
  number,
  from,
  suggestions,
  onChoose,
}: {
  number: string;
  from: "vat-number" | "bare-number";
  suggestions: SchemeSuggestion[];
  onChoose: (address: string) => void;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? suggestions : suggestions.slice(0, SHOWN_CHOICES);

  if (suggestions.length === 0) {
    return (
      <Notice>
        {t`${number} has no scheme or country prefix, and it does not match a number format we know. Add a scheme, such as 0208:${number}, or a country prefix to a VAT number.`}
      </Notice>
    );
  }

  return (
    <div className="@container flex flex-col gap-3 rounded-lg border p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-title">{t`Which address do you mean?`}</h2>
        <p className="text-sm text-muted-foreground">
          {from === "bare-number"
            ? t`${number} has no scheme or country prefix, so it could be any of these addresses. Check the one the recipient uses.`
            : t`A company with VAT number ${number} can be registered under any of these addresses. Check the one the recipient uses.`}
        </p>
      </div>
      <ul className="-mx-2 flex flex-col text-sm">
        {shown.map((suggestion) => (
          <li
            key={suggestion.address}
            className="flex flex-col gap-1.5 rounded-md px-2 py-1.5 @md:flex-row @md:items-center @md:justify-between @md:gap-4"
          >
            <span className="flex min-w-0 items-center gap-3">
              <SuggestionFlag country={suggestion.country} />
              <SuggestionText suggestion={suggestion} />
            </span>
            <span className="pl-8 @md:pl-0">
              <Button variant="outline" size="sm" onClick={() => onChoose(suggestion.address)}>
                {t`Check`}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {!showAll && suggestions.length > SHOWN_CHOICES && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            {t`Show all ${suggestions.length}`}
          </Button>
        </div>
      )}
    </div>
  );
}

function statusTone(status: AddressStatus) {
  if (status === "receives") return "positive";
  return status === "not-registered" ? "normal" : "attention";
}

/** Why the address could not be used, in a sentence; null when it can. */
function useFailureText() {
  const { t } = useTranslation();
  return (result: AddressResult, documentTypeTitle: string | null) => {
    const smpReason = lookupStepsOf(result).find((step) => step.outcome === "error")?.result;
    switch (result.status) {
      case "receives":
        return null;
      case "not-for-type":
        return t`${result.address} is registered on Peppol, but not for ${documentTypeTitle ?? ""}. Send another document type, or ask the recipient to register this one with their Peppol provider.`;
      case "not-registered":
        return t`The SML has no entry for ${result.address}, so it is not registered on the Peppol network. Check the scheme and the number, or ask the recipient for their Peppol ID.`;
      case "sml-unavailable":
        return t`The SML gave no answer about ${result.address}. It may still be registered: try again in a moment.`;
      case "smp-error":
        return smpReason
          ? t`${result.address} is registered, but its SMP gave no usable answer: ${smpReason}. Documents cannot be delivered until it does. If this persists, the recipient's Peppol provider has to fix it.`
          : t`${result.address} is registered, but its SMP gave no usable answer. Documents cannot be delivered until it does. If this persists, the recipient's Peppol provider has to fix it.`;
      case "failed":
        return t`The lookup could not be completed. Try again in a moment.`;
    }
  };
}

function statusShape(status: AddressStatus) {
  return status === "not-registered" ? "unknown" : "filled";
}

/** The result of a check of one address, with what to do with it. */
function CheckResult({
  results,
  documentType,
  documentTypeTitle,
  onCheck,
}: {
  recipient: string;
  results: AddressResult[];
  documentType: DocumentTypeChoice | null;
  documentTypeTitle: string | null;
  onCheck: (address: string) => void;
}) {
  const { t } = useTranslation();
  const [result] = results;
  if (!result) return null;

  const copyJson = () => {
    const json = {
      peppolAddress: result.address,
      verify: result.verify,
      ...(documentType ? { documentSupport: result.documentSupport } : {}),
    };
    navigator.clipboard
      .writeText(JSON.stringify(json, null, 2))
      .then(() => toast.success(t`Result copied as JSON`))
      .catch(() => toast.error(t`Could not copy the result`));
  };

  return (
    <div className="flex flex-col gap-4">
      <AddressCard result={result} documentType={documentType} documentTypeTitle={documentTypeTitle} onCheck={onCheck} />
      <div className="flex flex-wrap gap-2">
        {result.status === "receives" && (
          <ButtonLink render={<Link to={`/send-document?recipient=${encodeURIComponent(result.address)}`} />}>
            {t`Send a document to this recipient`}
          </ButtonLink>
        )}
        <Button variant="outline" onClick={copyJson}>
          {t`Copy result as JSON`}
        </Button>
      </div>
    </div>
  );
}

function AddressCard({
  result,
  documentType,
  documentTypeTitle,
  onCheck,
}: {
  result: AddressResult;
  documentType: DocumentTypeChoice | null;
  documentTypeTitle: string | null;
  onCheck: (address: string) => void;
}) {
  const { t } = useTranslation();
  const { format } = useDateFormat();
  const failureText = useFailureText();
  const verify = result.verify;
  const registered = result.status === "receives" || result.status === "not-for-type";
  const explanation = failureText(result, documentTypeTitle);

  const heading = (() => {
    switch (result.status) {
      case "receives":
        return documentTypeTitle ? t`Can receive ${documentTypeTitle}` : t`Registered on Peppol`;
      case "not-for-type":
        return t`Not registered for ${documentTypeTitle ?? ""}`;
      case "not-registered":
        return t`Not found on Peppol`;
      case "sml-unavailable":
        return t`No answer from the SML`;
      case "smp-error":
        return t`SMP error`;
      case "failed":
        return t`The lookup failed`;
    }
  })();

  const accessPoint = accessPointOf(result);
  const certificateExpiry = accessPoint.certificateExpiry ? new Date(accessPoint.certificateExpiry) : null;
  const certificateExpired = certificateExpiry !== null && certificateExpiry.getTime() < Date.now();

  const documents = uniqueDocuments(verify?.supportedDocuments ?? []);
  const hints = outcomeHints(
    result.address,
    result.status,
    documents.map((document) => document.docTypeId),
  );
  const chosenListed = documentType ? documents.some((document) => document.docTypeId === documentType.docTypeId) : true;

  return (
    <section className="flex flex-col gap-5 rounded-lg border p-5" aria-label={result.address}>
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-2 text-base font-title">
          <StatusPixel tone={statusTone(result.status)} shape={statusShape(result.status)} />
          {heading}
        </h2>
        {explanation && <p className="text-sm text-muted-foreground">{explanation}</p>}
      </div>

      {hints.map((hint) => (
        <OutcomeHintNotice key={hint.kind} hint={hint} onCheck={onCheck} />
      ))}

      <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <Fact label={t`Participant`} mono>
          {`iso6523-actorid-upis::${result.address}`}
        </Fact>
        {registered && verify?.companyName && (
          <Fact label={t`Name in directory`}>
            {[verify.companyName, verify.countryCode].filter(Boolean).join(" · ")}
          </Fact>
        )}
        {registered && accessPoint.serviceEndpoint && (
          <Fact label={t`Access point`} mono>
            {accessPoint.serviceEndpoint}
          </Fact>
        )}
        {registered && certificateExpiry && (
          <Fact label={t`Certificate`}>
            <span className={cn(certificateExpired && "text-warning-foreground")}>
              {certificateExpired
                ? t`expired on ${format(certificateExpiry, "date")}`
                : t`valid until ${format(certificateExpiry, "date")}`}
            </span>
          </Fact>
        )}
      </dl>

      {registered && (
        <DetailSection title={t`Registered document types`} className="border-t pt-4">
          <ul className="flex flex-col gap-2 text-sm">
            {documents.map((document) => (
              <li key={document.docTypeId} className="flex items-center gap-3">
                <StatusPixel tone={document.docTypeId === documentType?.docTypeId ? "positive" : "normal"} />
                <span className="min-w-0 truncate" title={document.docTypeId}>
                  {document.name}
                </span>
              </li>
            ))}
            {documentType && !chosenListed && (
              <li className="flex items-center gap-3 text-muted-foreground">
                <StatusPixel shape="unknown" />
                <span className="min-w-0 truncate">{documentTypeTitle}</span>
                <span className="text-xs">{t`Not registered`}</span>
              </li>
            )}
            {documents.length === 0 && !documentType && (
              <li className="text-muted-foreground">{t`No document types are published.`}</li>
            )}
          </ul>
        </DetailSection>
      )}
    </section>
  );
}

/** What a known case means and what to do, in the words support uses for it. */
function OutcomeHintNotice({ hint, onCheck }: { hint: OutcomeHint; onCheck: (address: string) => void }) {
  const { t } = useTranslation();
  switch (hint.kind) {
    case "responses-only":
      return (
        <Notice>
          {t`This participant is registered only for response documents, such as the Invoice Response. It cannot receive invoices or credit notes over Peppol. Ask the recipient to register for invoices with their Peppol provider, or ask for another Peppol ID.`}
        </Notice>
      );
    case "not-registered-here":
      return (
        <Notice>
          <div className="flex flex-col gap-3">
            <p>
              {hint.otherAddresses.length === 0
                ? t`Large companies are often registered under a GLN (scheme 0088) instead, so invoices reach the right department, or under their VAT number (scheme 9925). Confirm the address with your contact, or search the Peppol Directory by name.`
                : hint.enterpriseNumber
                  ? t`A company is often registered under one of its numbers only, so check its other address too. Large companies are also often registered under a GLN (scheme 0088), so invoices reach the right department: confirm the address with your contact, or search the Peppol Directory by name.`
                  : t`A company is often registered under one of its numbers only, so check its other address too, or confirm the address with your contact.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {hint.otherAddresses.map((other) => (
                <Button key={other.address} variant="outline" size="sm" onClick={() => onCheck(other.address)}>
                  {t`Check`} <span className="font-mono">{other.address}</span>
                </Button>
              ))}
              {hint.enterpriseNumber && (
                <ButtonLink variant="ghost" size="sm" render={<Link to="/network-tools?tab=directory" />}>
                  {t`Search the Peppol Directory`}
                </ButtonLink>
              )}
            </div>
          </div>
        </Notice>
      );
    case "vat-without-prefix": {
      const corrected = hint.corrected;
      return (
        <Notice>
          <div className="flex flex-col gap-3">
            <p>
              {t`Scheme 9925 takes a VAT number with its country prefix, such as 9925:BE0723941187. Without the prefix, the address is not the one the recipient registered.`}
            </p>
            {corrected && (
              <div>
                <Button variant="outline" size="sm" onClick={() => onCheck(corrected)}>
                  {t`Check`} <span className="font-mono">{corrected}</span>
                </Button>
              </div>
            )}
          </div>
        </Notice>
      );
    }
  }
}

function Fact({ label, mono, children }: { label: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0", mono ? "font-mono text-xs leading-5 break-all" : "break-words")}>{children}</dd>
    </>
  );
}

function uniqueDocuments(documents: NonNullable<AddressResult["verify"]>["supportedDocuments"] & {}) {
  const seen = new Set<string>();
  return documents.filter((document) => {
    if (seen.has(document.docTypeId)) return false;
    seen.add(document.docTypeId);
    return true;
  });
}

function RecentChecks({
  checks,
  documentTypeTitle,
  onChoose,
}: {
  checks: RecentCheck[];
  documentTypeTitle: (choice: DocumentTypeChoice | null) => string | null;
  onChoose: (check: RecentCheck) => void;
}) {
  const { t } = useTranslation();
  const outcome = (status: AddressStatus) => {
    switch (status) {
      case "receives":
        return t`Receives`;
      case "not-for-type":
        return t`Not for this type`;
      case "not-registered":
        return t`Not on Peppol`;
      case "sml-unavailable":
        return t`SML no answer`;
      case "smp-error":
        return t`SMP error`;
      case "failed":
        return t`Lookup failed`;
    }
  };
  return (
    <DetailSection title={t`Recent checks`}>
      {checks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t`Recipients you check appear here.`}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {checks.map((check) => {
            const typeTitle = documentTypeTitle(check.documentType);
            return (
              <li key={`${check.recipient}|${choiceKey(check.documentType)}`}>
                <button
                  type="button"
                  onClick={() => onChoose(check)}
                  className="flex w-full items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-mono text-xs">{check.recipient}</span>
                    {typeTitle && <span className="truncate text-xs text-muted-foreground">{typeTitle}</span>}
                  </span>
                  <StatusLabel
                    tone={statusTone(check.status)}
                    shape={statusShape(check.status)}
                    className="shrink-0 font-normal"
                  >
                    {outcome(check.status)}
                  </StatusLabel>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </DetailSection>
  );
}

/** The steps of each address's lookup, as the design's lookup trace. */
function LookupTraces({ results }: { results: AddressResult[] }) {
  const traced = results.map((result) => ({ result, steps: lookupStepsOf(result) })).filter(({ steps }) => steps.length > 0);
  if (traced.length === 0) return null;
  return (
    <div className="flex flex-col gap-8">
      {traced.map(({ result, steps }) => (
        <LookupTrace key={result.address} address={traced.length > 1 ? result.address : null} steps={steps} />
      ))}
    </div>
  );
}

function LookupTrace({ address, steps }: { address: string | null; steps: LookupStep[] }) {
  const { t } = useTranslation();
  const total = steps.reduce((sum, step) => sum + step.durationMs, 0);
  const kind = (step: LookupStep) => {
    switch (step.step) {
      case "sml":
        return t`SML`;
      case "service-group":
      case "service-metadata":
        return t`SMP`;
      case "certificate":
        return t`Cert`;
    }
  };
  const title = (step: LookupStep) => {
    switch (step.step) {
      case "sml":
        return t`NAPTR record`;
      case "service-group":
        return t`Service group`;
      case "service-metadata":
        return t`Service metadata`;
      case "certificate":
        return t`Access point certificate`;
    }
  };
  const heading = address ? t`Lookup trace · ${address} · ${total} ms` : t`Lookup trace · ${total} ms`;
  return (
    <DetailSection title={heading}>
      <ol className="flex flex-col">
        {steps.map((step) => (
          <li key={step.step} className="flex gap-3 border-b py-3 first:pt-0 last:border-b-0">
            <StatusPixel
              className="mt-1"
              tone={step.outcome === "error" ? "attention" : "normal"}
              shape={step.outcome === "not-found" ? "unknown" : "filled"}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                <span className="uppercase tracking-wide">{kind(step)}</span>
                <span className="tabular-nums">{t`${step.durationMs} ms`}</span>
              </div>
              <span className="text-sm">{title(step)}</span>
              <span className={cn("text-xs", step.outcome === "error" ? "text-warning-foreground" : "text-muted-foreground")}>
                {step.result}
              </span>
              <span className="truncate font-mono text-[11px] text-muted-foreground" title={step.target}>
                {step.target}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </DetailSection>
  );
}
