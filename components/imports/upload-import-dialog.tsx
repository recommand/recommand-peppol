import { useState } from "react";
import { FormDialog } from "@core/components/form-dialog";
import { Button } from "@core/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@core/components/ui/field";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { type Import, v2Request } from "@peppol/lib/client/intake";
import { useIntakeDocumentTypes } from "@peppol/lib/client/use-intake-document-types";

const DETECT = "detect";

type Props = {
  companies: { id: string; name: string }[];
  defaultCompanyId: string | null;
  onUploaded: (created: Import) => void;
};

/** Upload one PDF or XML file as an import of a company. */
export function UploadImportDialog({ companies, defaultCompanyId, onUploaded }: Props) {
  const { t } = useTranslation();
  // A PDF can be checked against a type AI can extract. XML files are parsed whatever
  // their type, so they need no type.
  const pdfTypes = useIntakeDocumentTypes().filter((documentType) => documentType.aiIntake);
  const typeLabels: Record<string, string> = {
    [DETECT]: t`Detect automatically`,
    ...Object.fromEntries(pdfTypes.map(({ key }) => [key, getDocumentTypeLabel(t, key)])),
  };
  const directionLabels = {
    incoming: t`Received`,
    outgoing: t`Sent or made by the company`,
  };
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [type, setType] = useState<string>(DETECT);
  const [direction, setDirection] = useState<"incoming" | "outgoing">("incoming");
  const [file, setFile] = useState<File | null>(null);
  const selectedCompanyId = companyId ?? defaultCompanyId;

  const upload = async () => {
    if (!selectedCompanyId || !file) return false;
    const body = new FormData();
    const request = { companyId: selectedCompanyId, direction, ...(type === DETECT ? {} : { type }) };
    body.append("request", new Blob([JSON.stringify(request)], { type: "application/json" }));
    body.append("file", file);
    const created = await v2Request<Import>("/imports", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body,
    });
    toast.success(t`The file was uploaded and is being processed`);
    onUploaded(created);
  };

  const reset = () => {
    setCompanyId(null);
    setType(DETECT);
    setDirection("incoming");
    setFile(null);
  };

  return (
    <FormDialog
      title={t`Upload document`}
      description={t`Upload a PDF or XML invoice, credit note, order or delivery note. XML and PDFs with embedded XML are read as they are; the content of other PDFs is extracted with AI.`}
      submitLabel={t`Upload`}
      canSubmit={Boolean(file && selectedCompanyId)}
      onSubmit={upload}
      onClosed={reset}
      trigger={<Button disabled={companies.length === 0}>{t`Upload document`}</Button>}
    >
      <FieldGroup>
        {companies.length > 1 && (
          <Field>
            <FieldLabel htmlFor="import-company">{t`Company`}</FieldLabel>
            <Select
              value={selectedCompanyId ?? undefined}
              onValueChange={setCompanyId}
              items={Object.fromEntries(companies.map((company) => [company.id, company.name]))}
            >
              <SelectTrigger id="import-company" className="w-full">
                <SelectValue placeholder={t`Select a company`} />
              </SelectTrigger>
              <SelectContent>
                {companies.map((company) => (
                  <SelectItem key={company.id} value={company.id}>
                    {company.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="import-type">{t`Document type`}</FieldLabel>
          <Select value={type} onValueChange={(next) => setType(next ?? DETECT)} items={typeLabels}>
            <SelectTrigger id="import-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(typeLabels).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            {t`With a type, a file that contains another type of document fails instead of being processed.`}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="import-direction">{t`Direction`}</FieldLabel>
          <Select
            value={direction}
            onValueChange={(next) => setDirection(next === "outgoing" ? "outgoing" : "incoming")}
            items={directionLabels}
          >
            <SelectTrigger id="import-direction" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="incoming">{directionLabels.incoming}</SelectItem>
              <SelectItem value="outgoing">{directionLabels.outgoing}</SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription>
            {t`An outgoing document is recorded as a document of the company. It is not sent.`}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="import-file">{t`File`}</FieldLabel>
          <Input
            id="import-file"
            type="file"
            accept=".pdf,.xml,application/pdf,application/xml,text/xml"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          <FieldDescription>{t`One PDF or XML file of at most 25 MB.`}</FieldDescription>
        </Field>
      </FieldGroup>
    </FormDialog>
  );
}
