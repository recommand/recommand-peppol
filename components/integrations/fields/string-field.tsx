import { Input } from "@core/components/ui/input";
import { FormField } from "@core/components/form-section";
import type { IntegrationConfigurationField } from "@peppol/types/integration";

export default function StringField({
    field,
    value,
    onChange,
    required,
    title,
    description,
}: {
    field: IntegrationConfigurationField & { type: "string" };
    value: string;
    onChange: (value: string) => void;
    required: boolean;
    title: string;
    description: string;
}) {
    return (
        <FormField label={title} htmlFor={field.id} optional={!required} help={description || undefined}>
            <Input
                id={field.id}
                aria-describedby={description ? `${field.id}-help` : undefined}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                required={required}
            />
        </FormField>
    );
}

