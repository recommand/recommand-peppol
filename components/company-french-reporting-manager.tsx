import { useHasPermission } from "@core/hooks/user";
import { useEffect, useState } from "react";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import { FormField, FormGrid } from "@core/components/form-section";
import { Section } from "@core/components/section";
import { DetailItem, DetailList } from "@core/components/detail-list";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { AsyncButton } from "@core/components/async-button";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import type { FrenchReporting } from "@peppol/api/reporting";

const client = rc<FrenchReporting>("v1");

type VatRegime = "REEL_NORMAL_MENSUEL" | "REEL_SIMPLIFIE" | "FRANCHISE_EN_BASE";
type VatExigibility = "ENCAISSEMENTS" | "DEBITS";

type Declarant = {
  environment: "PROD" | "TEST";
  siren: string;
  issuerName: string;
  vatRegime: VatRegime;
  vatExigibility: VatExigibility;
  enabled: boolean;
  state: "pending" | "registered" | "blocked";
  simulated: boolean;
  lastError: string | null;
  registeredAt: string | null;
};

type CompanyFrenchReportingManagerProps = {
  companyId: string;
  isVerified: boolean;
};

/**
 * Registers a French company as an e-reporting declarant and shows where that
 * registration stands. Reports themselves are submitted through the API.
 */
export function CompanyFrenchReportingManager({ companyId, isVerified }: CompanyFrenchReportingManagerProps) {
  const { t } = useTranslation();
  const canWrite = useHasPermission("exchange.reporting.write");
  const [declarant, setDeclarant] = useState<Declarant | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [vatRegime, setVatRegime] = useState<VatRegime | "">("");
  const [vatExigibility, setVatExigibility] = useState<VatExigibility | "">("");

  const regimeLabels: Record<VatRegime, string> = {
    REEL_NORMAL_MENSUEL: t`Régime réel normal (monthly)`,
    REEL_SIMPLIFIE: t`Régime réel simplifié`,
    FRANCHISE_EN_BASE: t`Franchise en base de TVA`,
  };
  const exigibilityLabels: Record<VatExigibility, string> = {
    DEBITS: t`On invoicing (TVA sur les débits)`,
    ENCAISSEMENTS: t`On payment (TVA sur les encaissements)`,
  };

  useEffect(() => {
    fetchDeclarant();
  }, [companyId]);

  const fetchDeclarant = async () => {
    try {
      setIsLoading(true);
      const response = await client[":companyId"]["reporting"]["fr"]["declarant"].$get({
        param: { companyId },
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(t`Failed to load the e-reporting registration`);
        return;
      }
      setDeclarant(json.declarant);
      if (json.declarant) {
        setVatRegime(json.declarant.vatRegime);
        setVatExigibility(json.declarant.vatExigibility);
      }
    } catch (error) {
      console.error("Error fetching French reporting registration:", error);
      toast.error(t`Failed to load the e-reporting registration`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegister = async () => {
    if (!vatRegime || !vatExigibility) {
      toast.error(t`Choose the VAT regime and when VAT becomes due first`);
      return;
    }
    try {
      const response = await client[":companyId"]["reporting"]["fr"]["declarant"].$put({
        param: { companyId },
        json: { vatRegime, vatExigibility },
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      setDeclarant(json.declarant);
      setIsEditing(false);
      if (json.declarant.state === "registered") {
        toast.success(t`The company is registered for French e-reporting`);
      } else if (json.declarant.state === "pending") {
        toast.info(t`The registration is being completed in the background`);
      } else {
        toast.error(t`The registration needs support; see the details below`);
      }
    } catch (error) {
      console.error("Error registering for French reporting:", error);
      toast.error(t`Failed to register the company for e-reporting`);
    }
  };

  const stateBadge = (state: Declarant["state"], enabled: boolean) => {
    if (!enabled) {
      return <Badge variant="secondary">{t`Suspended`}</Badge>;
    }
    switch (state) {
      case "registered":
        return <Badge>{t`Registered`}</Badge>;
      case "pending":
        return <Badge variant="secondary">{t`Pending`}</Badge>;
      case "blocked":
        return <Badge variant="destructive">{t`Needs support`}</Badge>;
    }
  };

  const form = (
    <div className="space-y-4">
      <FormGrid>
        <FormField
          label={t`VAT regime`}
          htmlFor="fr-reporting-vat-regime"
          help={t`The regime determines how often the reports are filed with the tax administration.`}
        >
          <Select value={vatRegime} onValueChange={(value) => setVatRegime(value as VatRegime)}>
            <SelectTrigger id="fr-reporting-vat-regime" className="w-full" aria-describedby="fr-reporting-vat-regime-help">
              <SelectValue placeholder={t`Select the VAT regime`} />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(regimeLabels) as VatRegime[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {regimeLabels[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField
          label={t`VAT becomes due`}
          htmlFor="fr-reporting-vat-exigibility"
          help={t`Payment reports are only filed when VAT becomes due on payment.`}
        >
          <Select
            value={vatExigibility}
            onValueChange={(value) => setVatExigibility(value as VatExigibility)}
          >
            <SelectTrigger id="fr-reporting-vat-exigibility" className="w-full" aria-describedby="fr-reporting-vat-exigibility-help">
              <SelectValue placeholder={t`Select when VAT becomes due`} />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(exigibilityLabels) as VatExigibility[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {exigibilityLabels[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </FormGrid>
      {declarant && (
        <p className="text-xs text-muted-foreground">
          {t`Changing the regime during a reporting period can leave that period unfiled. Coordinate such a change with support.`}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {declarant && (
          <Button variant="outline" size="sm" onClick={() => setIsEditing(false)}>
            {t`Cancel`}
          </Button>
        )}
        <AsyncButton size="sm" onClick={handleRegister} disabled={!isVerified && !declarant?.simulated}>
          {declarant ? t`Update registration` : t`Register for e-reporting`}
        </AsyncButton>
      </div>
    </div>
  );

  return (
    <Section
      title={t`French e-reporting`}
      description={t`Daily B2C totals and cross-border invoices are reported to the French tax administration on the company's behalf. Register the company once, then submit reports through the API.`}
      action={
        canWrite && declarant && !isEditing && (
          <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>
            {t`Change VAT settings`}
          </Button>
        )
      }
    >
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
        ) : !declarant || isEditing ? (
          <div className="space-y-4">
            {!declarant && !canWrite && (
              <p className="text-sm text-muted-foreground">{t`The company is not registered yet.`}</p>
            )}
            {!declarant && canWrite && !isVerified && (
              <p className="text-sm text-muted-foreground">
                {t`Verify the company first. The signed French mandate is what allows us to report on its behalf.`}
              </p>
            )}
            {canWrite && form}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {stateBadge(declarant.state, declarant.enabled)}
              {declarant.simulated && <Badge variant="outline">{t`Simulated`}</Badge>}
              <span className="text-sm text-muted-foreground">
                {t`SIREN ${declarant.siren}`}
              </span>
            </div>
            <DetailList>
              <DetailItem label={t`VAT regime`}>{regimeLabels[declarant.vatRegime]}</DetailItem>
              <DetailItem label={t`VAT becomes due`}>{exigibilityLabels[declarant.vatExigibility]}</DetailItem>
            </DetailList>
            {declarant.state === "pending" && (
              <p className="text-sm text-muted-foreground">
                {t`The registration is being completed with our French reporting partner. Reports can be submitted once it is registered.`}
              </p>
            )}
            {declarant.state === "blocked" && (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <p className="font-medium">{t`The registration could not be completed.`}</p>
                <p className="text-muted-foreground">
                  {t`Our support team has been notified and will contact you. You can also reach us at support@recommand.eu.`}
                </p>
                {declarant.lastError && (
                  <p className="mt-2 font-mono text-xs text-muted-foreground">{declarant.lastError}</p>
                )}
              </div>
            )}
            {declarant.simulated && (
              <p className="text-sm text-muted-foreground">
                {t`Playground and test-network teams do not file with the tax administration. Reports are accepted and recorded, but simulated.`}
              </p>
            )}
          </div>
        )}
    </Section>
  );
}
