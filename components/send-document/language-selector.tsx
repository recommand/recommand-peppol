import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { languageOptionLabel } from "@core/lib/languages";
import {
  DEFAULT_DOCUMENT_LANGUAGE,
  DOCUMENT_LANGUAGES,
  toDocumentLanguage,
  type DocumentLanguage,
} from "@peppol/utils/document-language";

const TEAM_DEFAULT = "team";

/** The language a document renders in when none is chosen. */
export function useTeamDocumentLanguage(): DocumentLanguage {
  return toDocumentLanguage(useActiveTeam()?.language) ?? DEFAULT_DOCUMENT_LANGUAGE;
}

/** The language a document renders in; undefined leaves it to the team's language, which is named. */
export function LanguageSelector({ id, value, onChange, describedBy }: {
  id: string;
  value: DocumentLanguage | undefined;
  onChange: (language: DocumentLanguage | undefined) => void;
  describedBy?: string;
}) {
  const { t, language } = useTranslation();
  const teamLanguage = useTeamDocumentLanguage();
  const label = (code: DocumentLanguage) => languageOptionLabel(code, language);
  const teamDefault = t`${label(teamLanguage)} (team default)`;

  return (
    <Select value={value ?? TEAM_DEFAULT} onValueChange={(next) => onChange(DOCUMENT_LANGUAGES.find((code) => code === next))}>
      <SelectTrigger id={id} className="w-full" aria-describedby={describedBy}>
        <SelectValue>{value ? label(value) : teamDefault}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TEAM_DEFAULT}>{teamDefault}</SelectItem>
        {DOCUMENT_LANGUAGES.map((code) => (
          <SelectItem key={code} value={code}>{label(code)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
