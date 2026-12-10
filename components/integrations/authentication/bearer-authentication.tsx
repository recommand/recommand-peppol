import { Input } from "@core/components/ui/input";
import { FormField } from "@core/components/form-section";
import type { Integration } from "@peppol/types/integration";
import { useTranslation } from "@core/hooks/use-translation";

export default function BearerAuthentication({
    integration,
    onChange,
}: {
    integration: Integration;
    onChange: (integration: Integration) => void;
}) {
    const { t } = useTranslation();
    return (
        <FormField
            label={t`Token`}
            htmlFor="integration-token"
            help={t`The token is used to authenticate the integration with the external service.`}
        >
                <Input
                    id="integration-token"
                    className="font-mono"
                    autoComplete="off"
                    aria-describedby="integration-token-help"
                    value={integration.configuration?.auth.token || ""}
                    onChange={(e) => onChange({ 
                        ...integration,
                        configuration: {
                            auth: { type: "bearer", token: e.target.value },
                            fields: integration.configuration?.fields || [],
                            capabilities: integration.configuration?.capabilities || []
                        }
                    })}
                    required
                />
        </FormField>
    );
}
