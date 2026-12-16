import { Input } from "@core/components/ui/input";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import type { Recipients } from "@peppol/api/recipients";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const client = rc<Recipients>("peppol");

type Lookup =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "unregistered" }
  | { state: "registered"; name: string | null; accepts: boolean };

interface RecipientSelectorProps {
  value: string;
  onChange: (value: string) => void;
  /** Whether email delivery is on, so the document can go without a Peppol ID. */
  emailDelivery?: boolean;
  /** The kind of document being sent, to say whether the recipient accepts it. */
  documentProfile?: SendDocument["documentProfile"];
  documentType?: SendDocument["documentType"];
  documentKind?: "invoice" | "creditNote" | "selfBilling" | null;
  id?: string;
  invalid?: boolean;
}

const PEPPOL_ADDRESS = /^\d{4}:\S+$/;

/**
 * The recipient's Peppol address. Under it, once it looks like an address, the
 * result of looking it up on the network: who it is and whether it receives
 * this kind of document.
 */
export function RecipientSelector({
  value,
  onChange,
  emailDelivery = false,
  documentKind = null,
  documentProfile,
  documentType,
  id,
  invalid = false,
}: RecipientSelectorProps) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  const address = value.trim();

  useEffect(() => {
    if (!activeTeam?.id || !PEPPOL_ADDRESS.test(address)) {
      setLookup({ state: "idle" });
      return;
    }
    let cancelled = false;
    setLookup({ state: "loading" });
    const handle = window.setTimeout(async () => {
      try {
        const response = await client[":teamId"]["verify"].$post({
          param: { teamId: activeTeam.id },
          json: { peppolAddress: address, includeBusinessCard: true },
        });
        const json = (await response.json()) as {
          success: boolean;
          isValid?: boolean;
          companyName?: string | null;
          supportedDocuments?: { docTypeId: string }[];
        };
        if (cancelled) return;
        if (!json.success || !json.isValid) {
          setLookup({ state: "unregistered" });
          return;
        }
        const docTypeIds = (json.supportedDocuments ?? []).map((document) => document.docTypeId);
        let supported = documentKind === null || docTypeIds.some((docTypeId) => accepts(docTypeId, documentKind));
        if (documentProfile && documentType) {
          const check = await client["verify-document-support"].$post({
            json: { peppolAddress: address, documentProfile, documentType },
          }, { headers: { "Recommand-Team": activeTeam.id } });
          const result = await check.json();
          if (cancelled) return;
          if (!result.success) {
            setLookup({ state: "idle" });
            return;
          }
          supported = result.isValid;
        }
        setLookup({
          state: "registered",
          name: json.companyName ?? null,
          accepts: supported,
        });
      } catch {
        if (!cancelled) setLookup({ state: "idle" });
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [activeTeam?.id, address, documentKind, documentType, documentProfile]);

  const kindLabel = documentProfile ? t`the selected profile` :
    documentKind === "creditNote"
      ? t`credit notes`
      : documentKind === "selfBilling"
        ? t`self-billing documents`
        : t`invoices`;

  // While the field shows its error and there is no lookup to report, the
  // status line would only leave an empty row between the field and the error.
  const showStatus = !(invalid && lookup.state === "idle");
  const describedBy = [invalid && `${id}-error`, showStatus && `${id}-status`]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-2">
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t`scheme:identifier`}
        className="font-mono"
        aria-required={!emailDelivery}
        aria-invalid={invalid || undefined}
        aria-describedby={id && describedBy ? describedBy : undefined}
      />
      {showStatus && (
        <div id={id ? `${id}-status` : undefined} className="min-h-4 text-xs">
        {lookup.state === "loading" && (
          <span className="text-muted-foreground">{t`Looking up the recipient…`}</span>
        )}
        {lookup.state === "registered" && (
          <StatusLabel
            tone={lookup.accepts ? "positive" : "attention"}
            className="text-xs font-normal"
          >
            {[
              lookup.name,
              lookup.accepts
                ? t`registered, accepts ${kindLabel}`
                : t`registered, does not accept ${kindLabel}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </StatusLabel>
        )}
        {lookup.state === "unregistered" && (
          <StatusLabel tone="attention" className="text-xs font-normal">
            {t`Not registered on the Peppol network`}
          </StatusLabel>
        )}
        {lookup.state === "idle" && !address && !invalid && (
          <span className="text-muted-foreground">
            {emailDelivery
              ? t`Leave empty to send by email only.`
              : t`A scheme code and an identifier, such as 0208:0123456789.`}
          </span>
        )}
        </div>
      )}
    </div>
  );
}

function accepts(docTypeId: string, kind: "invoice" | "creditNote" | "selfBilling") {
  const selfBilling = docTypeId.includes("selfbilling");
  if (kind === "selfBilling") return selfBilling;
  if (selfBilling) return false;
  return kind === "creditNote"
    ? docTypeId.includes("CreditNote-2::CreditNote")
    : docTypeId.includes("Invoice-2::Invoice");
}
