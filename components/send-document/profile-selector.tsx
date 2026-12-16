import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { useTranslation } from "@core/hooks/use-translation";
import type { DocumentProfile, DocumentProfileId } from "@peppol/utils/type-repository/document-profiles/catalogue";

export type OutputChoice = DocumentProfileId | "pdf" | undefined;

export function ProfileSelector({ id, profiles, visualPdf, value, onChange }: {
  id: string;
  profiles: DocumentProfile[];
  visualPdf?: boolean;
  value: OutputChoice;
  onChange: (choice: OutputChoice) => void;
}) {
  const { t } = useTranslation();
  const options = [
    { id: "automatic", title: t`Automatic` },
    ...(visualPdf ? [{ id: "pdf", title: t`Visual PDF` }] : []),
    ...profiles,
  ];
  return (
    <Select value={value ?? "automatic"} onValueChange={(next) => {
      onChange(next === "pdf" ? "pdf" : profiles.find((profile) => profile.id === next)?.id);
    }}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue>{options.find((option) => option.id === (value ?? "automatic"))?.title}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>{option.title}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
