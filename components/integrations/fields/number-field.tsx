import { Input } from "@core/components/ui/input";
import { FormField } from "@core/components/form-section";
import type { IntegrationConfigurationField } from "@peppol/types/integration";

export default function NumberField({
    field,
    value,
    onChange,
    required,
    title,
    description,
}: {
    field: IntegrationConfigurationField & { type: "number" };
    value: number | undefined;
    onChange: (value: number | undefined) => void;
    required: boolean;
    title: string;
    description: string;
}) {
    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const inputValue = e.target.value;
        if (inputValue === "") {
            onChange(undefined);
        } else {
            const numValue = parseFloat(inputValue);
            if (!isNaN(numValue)) {
                onChange(numValue);
            }
        }
    };

    return (
        <FormField label={title} htmlFor={field.id} optional={!required} help={description || undefined}>
            <Input
                id={field.id}
                aria-describedby={description ? `${field.id}-help` : undefined}
                type="number"
                value={value === undefined ? "" : value}
                onChange={handleChange}
                required={required}
            />
        </FormField>
    );
}
