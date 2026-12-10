import { FormField, FormGrid, FormSection } from '@core/components/form-section';
import { Button } from '@core/components/ui/button';
import { Input } from '@core/components/ui/input';
import { Textarea } from '@core/components/ui/textarea';
import { useTranslation } from '@core/hooks/use-translation';
import type { PaymentMeans } from '@peppol/utils/parsing/invoice/schemas';
import { Plus, Trash2 } from 'lucide-react';
import { PaymentMeansForm, usePaymentMethodLabel } from './payment-means-form';
import {
  SectionError,
  useFieldError,
  useFieldErrors,
  useSection,
  useSectionError,
} from './send-errors';

export function PaymentSection({
  paymentMeans,
  onChange,
}: {
  paymentMeans: PaymentMeans[] | null | undefined;
  onChange: (paymentMeans: PaymentMeans[]) => void;
}) {
  const { t } = useTranslation();
  const methodLabel = usePaymentMethodLabel();
  const list = Array.isArray(paymentMeans) ? paymentMeans : [];
  const section = useSection(
    ['document.paymentMeans'],
    list.length === 0
      ? t`None`
      : list.length === 1
        ? methodLabel(list[0]?.paymentMethod)
        : t`${list.length} payment methods`,
  );

  return (
    <FormSection collapsible title={t`Payment`} {...section}>
      <PaymentMeansForm paymentMeans={list} onChange={onChange} />
    </FormSection>
  );
}

type References = {
  buyerReference?: string | null;
  purchaseOrderReference?: string | null;
  note?: string | null;
};

export function ReferencesSection({
  values,
  onChange,
}: {
  values: References;
  onChange: (field: keyof References, value: string | null) => void;
}) {
  const { t } = useTranslation();
  const filled = [values.buyerReference, values.purchaseOrderReference, values.note].filter(
    (value) => typeof value === 'string' && value.trim(),
  ).length;
  const section = useSection(
    ['document.buyerReference', 'document.purchaseOrderReference', 'document.note'],
    filled === 0 ? t`None` : t`${filled} of 3 filled in`,
  );
  const errors = {
    buyerReference: useFieldError('document.buyerReference'),
    purchaseOrderReference: useFieldError('document.purchaseOrderReference'),
    note: useFieldError('document.note'),
  };

  return (
    <FormSection collapsible title={t`References and notes`} {...section}>
      <FormGrid>
        <FormField
          label={t`Buyer reference`}
          htmlFor="buyerReference"
          help={t`An identifier assigned by the buyer for internal routing purposes.`}
          error={errors.buyerReference}
        >
          <Input
            id="buyerReference"
            value={values.buyerReference || ''}
            onChange={(e) => onChange('buyerReference', e.target.value)}
            aria-describedby="buyerReference-help"
            aria-invalid={!!errors.buyerReference || undefined}
          />
        </FormField>
        <FormField
          label={t`Purchase order reference`}
          htmlFor="purchaseOrderReference"
          error={errors.purchaseOrderReference}
        >
          <Input
            id="purchaseOrderReference"
            value={values.purchaseOrderReference || ''}
            onChange={(e) =>
              onChange('purchaseOrderReference', e.target.value.trim() ? e.target.value : null)
            }
            aria-invalid={!!errors.purchaseOrderReference || undefined}
          />
        </FormField>
        <FormField label={t`Note`} htmlFor="note" error={errors.note} className="sm:col-span-2">
          <Textarea
            id="note"
            value={values.note || ''}
            onChange={(e) => onChange('note', e.target.value)}
            rows={3}
            aria-invalid={!!errors.note || undefined}
          />
        </FormField>
      </FormGrid>
    </FormSection>
  );
}

type InvoiceReference = { id: string; issueDate?: string | null };

export function CreditedInvoicesSection({
  references,
  onChange,
}: {
  references: InvoiceReference[] | null | undefined;
  onChange: (references: InvoiceReference[]) => void;
}) {
  const { t } = useTranslation();
  const list = Array.isArray(references) ? references : [];
  const ids = list.map((ref) => ref.id).filter(Boolean);
  const section = useSection(['document.invoiceReferences'], ids.join(', ') || t`None`);
  const sectionError = useSectionError(['document.invoiceReferences']);
  const fieldError = useFieldErrors();

  const update = (index: number, patch: Partial<InvoiceReference>) =>
    onChange(list.map((ref, i) => (i === index ? { ...ref, ...patch } : ref)));

  return (
    <FormSection collapsible title={t`Credited invoices`} {...section}>
      <SectionError>{sectionError}</SectionError>
      {list.length === 0 && (
        <p className="text-sm text-muted-foreground">{t`No credited invoice yet.`}</p>
      )}
      {list.map((ref, index) => {
        const idError = fieldError(`document.invoiceReferences.${index}.id`);
        const dateError = fieldError(`document.invoiceReferences.${index}.issueDate`);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: references have no id of their own.
          <div key={index} className="flex items-start gap-2">
            <FormGrid className="flex-1">
              <FormField
                label={t`Invoice number`}
                htmlFor={`invoiceRef-${index}-id`}
                error={idError}
              >
                <Input
                  id={`invoiceRef-${index}-id`}
                  className="font-mono"
                  value={ref.id || ''}
                  onChange={(e) => update(index, { id: e.target.value })}
                  required
                  aria-invalid={!!idError || undefined}
                />
              </FormField>
              <FormField
                label={t`Issue date`}
                htmlFor={`invoiceRef-${index}-date`}
                optional
                error={dateError}
              >
                <Input
                  id={`invoiceRef-${index}-date`}
                  type="date"
                  value={ref.issueDate || ''}
                  onChange={(e) =>
                    update(index, {
                      issueDate: e.target.value.length > 0 ? e.target.value.trim() : null,
                    })
                  }
                  aria-invalid={!!dateError || undefined}
                />
              </FormField>
            </FormGrid>
            <Button
              type="button"
              variant="ghost-destructive"
              size="icon"
              className="mt-5"
              onClick={() => onChange(list.filter((_, i) => i !== index))}
              aria-label={t`Remove invoice reference`}
              title={t`Remove invoice reference`}
            >
              <Trash2 />
            </Button>
          </div>
        );
      })}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...list, { id: '', issueDate: null }])}
        >
          <Plus />
          {t`Add invoice reference`}
        </Button>
      </div>
    </FormSection>
  );
}
