import { useState, useEffect, useRef } from "react";
import { FormField, FormGrid, FormLabel } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { Textarea } from "@core/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { Button } from "@core/components/ui/button";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";
import { SectionError, useFieldError, useFieldErrors, useSectionError } from "./send-errors";
import type { OutputFormat, SendDocument } from "@peppol/utils/parsing/send-document";
import { ToggleRow } from "./toggle-row";

interface EmailOptionsProps {
  value?: SendDocument["email"];
  onChange: (value: SendDocument["email"]) => void;
  showFormats: boolean;
  suggestedEmail?: string | null;
}

/**
 * The position of an address in the request, which leaves out empty fields,
 * so errors about `email.to.<n>` reach the field they are about. Null for an
 * empty field.
 */
export function sentEmailIndex(emails: string[], index: number): number | null {
  if (!emails[index]) return null;
  return emails.slice(0, index).filter((email) => email).length;
}

export function EmailOptions({
  value,
  onChange,
  suggestedEmail,
  showFormats,
}: EmailOptionsProps) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(!!value);
  const [emails, setEmails] = useState(value?.to || [""]);
  const [when, setWhen] = useState(value?.when || "on_peppol_failure");
  const [subject, setSubject] = useState(value?.subject || "");
  const [htmlBody, setHtmlBody] = useState(value?.htmlBody || "");
  const fieldError = useFieldErrors();
  const sectionError = useSectionError(["email", "email.to"]);
  const whenError = useFieldError("email.when");
  const subjectError = useFieldError("email.subject");
  const bodyError = useFieldError("email.htmlBody");
  const lastAutoEmailRef = useRef<string | null>(null);

  useEffect(() => {
    if (!suggestedEmail) {
      lastAutoEmailRef.current = null;
      return;
    }

    const currentFirstEmail = emails[0]?.trim() || "";
    const shouldAutoUpdate =
      (!currentFirstEmail && lastAutoEmailRef.current === null) ||
      currentFirstEmail === lastAutoEmailRef.current;

    if (shouldAutoUpdate && currentFirstEmail !== suggestedEmail) {
      lastAutoEmailRef.current = suggestedEmail;
      const newEmails = [suggestedEmail, ...emails.slice(1)];
      setEmails(newEmails);
    }
  }, [suggestedEmail]);

  const updateEmailOptions = (changes: Partial<NonNullable<SendDocument["email"]>>) => {
    onChange({
      ...value,
      when,
      to: emails.filter(Boolean),
      subject: subject || undefined,
      htmlBody: htmlBody || undefined,
      ...changes,
    });
  };

  const handleToggle = (checked: boolean) => {
    setEnabled(checked);
    if (checked) updateEmailOptions({});
    else onChange(undefined);
  };

  const addEmail = () => {
    const newEmails = [...emails, ""];
    setEmails(newEmails);
    updateEmailOptions({ to: newEmails.filter(Boolean) });
  };

  const updateEmail = (index: number, value: string) => {
    const newEmails = [...emails];
    newEmails[index] = value;
    setEmails(newEmails);
    updateEmailOptions({ to: newEmails.filter(Boolean) });
  };

  const removeEmail = (index: number) => {
    const newEmails = emails.filter((_, i) => i !== index);
    setEmails(newEmails);
    updateEmailOptions({ to: newEmails.filter(Boolean) });
  };

  const handleWhenChange = (when: "always" | "on_peppol_failure") => {
    setWhen(when);
    updateEmailOptions({ when });
  };

  const handleSubjectChange = (subject: string) => {
    setSubject(subject);
    updateEmailOptions({ subject: subject || undefined });
  };

  const handleBodyChange = (htmlBody: string) => {
    setHtmlBody(htmlBody);
    updateEmailOptions({ htmlBody: htmlBody || undefined });
  };

  const formatLabels: Record<OutputFormat, string> = {
    auto: t`Automatic`,
    xml: "XML",
    pdf: "PDF",
    zugferd: "ZUGFeRD",
  };
  const format = value?.format ?? "auto";

  return (
    <div className="flex flex-col gap-4">
      <ToggleRow
        id="email-enabled"
        label={t`Send via email`}
        description={t`Also deliver the document by email. Without a Peppol ID, email is the only delivery.`}
        checked={enabled}
        onCheckedChange={handleToggle}
      />
      <SectionError>{sectionError}</SectionError>

      {enabled && (
        <FormGrid>
          <FormField
            label={t`When to send email`}
            htmlFor="email-when"
            help={t`If no Peppol recipient is provided, email will be the primary delivery method regardless of this setting.`}
            error={whenError}
          >
            <Select value={when} onValueChange={(value) => handleWhenChange(value as typeof when)}>
              <SelectTrigger id="email-when" className="w-full" aria-describedby="email-when-help">
                <SelectValue>
                  {when === "always" ? t`Always (in addition to Peppol)` : t`Only if Peppol fails`}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="on_peppol_failure">
                  {t`Only if Peppol fails`}
                </SelectItem>
                <SelectItem value="always">
                  {t`Always (in addition to Peppol)`}
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          {showFormats && (
            <FormField
              label={t`Email attachment format`}
              htmlFor="email-format"
              help={format === "zugferd"
                ? t`Embed the invoice XML in the first attached PDF or a generated layout. Peppol delivery stays unchanged.`
                : t`This choice applies to email copies and fallback. Peppol delivery stays unchanged.`}
            >
              <Select value={format} onValueChange={(next) => updateEmailOptions({ format: next as OutputFormat })}>
                <SelectTrigger id="email-format" className="w-full" aria-describedby="email-format-help">
                  <SelectValue>{formatLabels[format]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(formatLabels).map(([key, label]) => (
                    <SelectItem key={key} value={key}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}

          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <FormLabel htmlFor="email-to-0">{t`Email recipients`}</FormLabel>
            {emails.map((email, index) => {
              const sentIndex = sentEmailIndex(emails, index);
              const error = sentIndex === null ? undefined : fieldError(`email.to.${sentIndex}`);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: addresses have no id of their own and may repeat while typed.
                <div key={index} className="flex flex-col gap-1.5">
                  <div className="flex gap-2">
                    <Input
                      id={`email-to-${index}`}
                      type="email"
                      value={email}
                      onChange={(e) => updateEmail(index, e.target.value)}
                      placeholder="name@company.com"
                      aria-label={index > 0 ? t`Email recipient ${index + 1}` : undefined}
                      aria-invalid={!!error || undefined}
                      required
                    />
                    {emails.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost-destructive"
                        size="icon"
                        onClick={() => removeEmail(index)}
                        aria-label={t`Remove recipient`}
                        title={t`Remove recipient`}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  {error && (
                    <p role="alert" className="text-xs text-destructive">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
            <div>
              <Button type="button" variant="outline" size="sm" onClick={addEmail}>
                <Plus />
                {t`Add recipient`}
              </Button>
            </div>
          </div>

          <FormField
            label={t`Email subject`}
            htmlFor="email-subject"
            optional
            help={t`Leave empty for the default subject with the document number.`}
            error={subjectError}
            className="sm:col-span-2"
          >
            <Input
              id="email-subject"
              value={subject}
              onChange={(e) => handleSubjectChange(e.target.value)}
              aria-describedby="email-subject-help"
              aria-invalid={!!subjectError || undefined}
            />
          </FormField>

          <FormField
            label={t`Email body (HTML)`}
            htmlFor="email-body"
            optional
            help={t`Leave empty for the default message. You can use HTML tags for formatting.`}
            error={bodyError}
            className="sm:col-span-2"
          >
            <Textarea
              id="email-body"
              value={htmlBody}
              onChange={(e) => handleBodyChange(e.target.value)}
              rows={4}
              aria-describedby="email-body-help"
              aria-invalid={!!bodyError || undefined}
            />
          </FormField>
        </FormGrid>
      )}
    </div>
  );
}
