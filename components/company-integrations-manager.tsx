import { usePermissionChecker } from "@core/hooks/user";
import { useState, useEffect } from "react";
import { Button } from "@core/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@core/components/ui/radio-group";
import { toast } from "@core/components/ui/sonner";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { FormDialog } from "@core/components/form-dialog";
import { Section } from "@core/components/section";
import { Trash2 } from "lucide-react";
import { rc } from "@recommand/lib/client";
import type { Integrations } from "@peppol/api/integrations";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { BUILT_IN_INTEGRATIONS, getBuiltInIntegration } from "@peppol/utils/integrations";
import { Link, useNavigate } from "react-router-dom";
import type { Integration } from "@peppol/types/integration";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { InlineList, InlineListItem } from "@peppol/components/companies/inline-list";

const client = rc<Integrations>("peppol");

type CompanyIntegrationsManagerProps = {
  teamId: string;
  companyId: string;
  /** Called after an integration was deleted. */
  onChange?: () => void;
};

export function CompanyIntegrationsManager({ teamId, companyId, onChange }: CompanyIntegrationsManagerProps) {
  const { t } = useTranslation();
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);
  const navigate = useNavigate();
  const hasPermission = usePermissionChecker();
  const canAdd = hasPermission("exchange.integrations.write");
  const canDelete = hasPermission("exchange.integrations.delete");

  useEffect(() => {
    fetchIntegrations();
  }, [teamId, companyId]);

  const fetchIntegrations = async () => {
    try {
      const response = await client[":teamId"]["integrations"].$get({
        param: { teamId },
        query: { companyId },
      });
      const json = await response.json();

      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }

      setIntegrations(json.integrations || []);
    } catch (error) {
      console.error("Error fetching integrations:", error);
      toast.error(t`Failed to load integrations: ${error}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateIntegration = async () => {
    const builtInIntegration = BUILT_IN_INTEGRATIONS.find((integration) => integration.url === selectedUrl);
    if (!builtInIntegration) return false;
    const response = await client[":teamId"]["integrations"].$post({
      param: { teamId },
      json: {
        companyId,
        url: builtInIntegration.url,
      },
    });

    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }

    toast.success(t`Integration added successfully`);
    const integration = json.integration as Integration;
    navigate(`/companies/${companyId}/integrations/${integration.id}`);
  };

  const handleDelete = async (integrationId: string) => {
    const response = await client[":teamId"]["integrations"][":integrationId"].$delete({
      param: { teamId, integrationId },
    });
    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }
    toast.success(t`Integration deleted successfully`);
    await fetchIntegrations();
    onChange?.();
  };

  return (
    <Section
      title={t`Integrations`}
      description={t`Connect external services to automate document processing and workflows.`}
      action={
        canAdd && (
          <FormDialog
            open={isDialogOpen}
            onOpenChange={setIsDialogOpen}
            onClosed={() => setSelectedUrl(null)}
            title={t`Add integration`}
            description={t`Select an integration to connect to this company.`}
            submitLabel={t`Add integration`}
            canSubmit={selectedUrl !== null}
            onSubmit={handleCreateIntegration}
            trigger={
              <Button variant="outline" size="sm">
                {t`Add integration`}
              </Button>
            }
          >
            <RadioGroup
              value={selectedUrl}
              onValueChange={(value) => setSelectedUrl(value as string)}
              aria-label={t`Integration`}
              className="gap-2"
            >
              {BUILT_IN_INTEGRATIONS.map((integration) => (
                <label
                  key={integration.url}
                  htmlFor={`integration-${integration.url}`}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors",
                    selectedUrl === integration.url ? "border-primary bg-active" : "hover:bg-accent",
                  )}
                >
                  <RadioGroupItem id={`integration-${integration.url}`} value={integration.url} className="mt-0.5" />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">{t(integration.name)}</span>
                    {integration.description && (
                      <span className="text-xs text-muted-foreground">{t(integration.description)}</span>
                    )}
                  </span>
                </label>
              ))}
            </RadioGroup>
          </FormDialog>
        )
      }
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
      ) : integrations.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t`No integrations yet.`}</p>
      ) : (
        <InlineList>
          {integrations.map((integration) => {
            const name = t(integration.manifest.name);
            return (
              <InlineListItem key={integration.id} className="p-0">
                <Link
                  to={`/companies/${companyId}/integrations/${integration.id}`}
                  className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md py-3 pl-4 hover:text-muted-foreground"
                >
                  <span className="truncate text-sm">{name}</span>
                  {integration.manifest.description && (
                    <span className="truncate text-xs text-muted-foreground">
                      {t(getBuiltInIntegration(integration.manifest.url)?.description || integration.manifest.description)}
                    </span>
                  )}
                </Link>
                {canDelete && (
                  <div className="shrink-0 pr-4">
                    <ConfirmDialog
                      title={t`Delete integration`}
                      description={t`${name} stops processing documents for this company. Its configuration and state are deleted.`}
                      confirmButtonText={t`Delete integration`}
                      onConfirm={() => handleDelete(integration.id)}
                      trigger={
                        <Button
                          variant="ghost-destructive"
                          size="icon-sm"
                          aria-label={t`Delete ${name}`}
                          title={t`Delete`}
                        >
                          <Trash2 />
                        </Button>
                      }
                    />
                  </div>
                )}
              </InlineListItem>
            );
          })}
        </InlineList>
      )}
    </Section>
  );
}
