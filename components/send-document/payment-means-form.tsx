import { FormField, FormGrid } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { useTranslation } from "@core/hooks/use-translation";
import type { PaymentMeans } from "@peppol/utils/parsing/invoice/schemas";
import { Plus, Trash2 } from "lucide-react";
import { SectionError, useFieldError, useSectionError } from "./send-errors";

const PAYMENT_METHODS = [
  "credit_transfer",
  "sepa_credit_transfer",
  "sepa_direct_debit",
  "debit_transfer",
  "bank_card",
  "credit_card",
  "debit_card",
  "cash",
  "other",
] as const;

/** Methods that pay into the seller's account, which a credit transfer must name. */
const ACCOUNT_METHODS = ["credit_transfer", "sepa_credit_transfer", "debit_transfer"];
const ACCOUNT_REQUIRED_METHODS = ["credit_transfer", "sepa_credit_transfer"];

export function usePaymentMethodLabel() {
  const { t } = useTranslation();
  return (method: string | undefined) => {
    switch (method) {
      case "sepa_credit_transfer":
        return t`SEPA credit transfer`;
      case "sepa_direct_debit":
        return t`SEPA direct debit`;
      case "debit_transfer":
        return t`Debit transfer`;
      case "bank_card":
        return t`Bank card`;
      case "credit_card":
        return t`Credit card`;
      case "debit_card":
        return t`Debit card`;
      case "cash":
        return t`Cash`;
      case "other":
        return t`Other`;
      default:
        return t`Credit transfer`;
    }
  };
}

interface PaymentMeansFormProps {
  paymentMeans: PaymentMeans[];
  onChange: (paymentMeans: PaymentMeans[]) => void;
  /** The list's path in the request, for its field errors. */
  path?: string;
}

export function PaymentMeansForm({
  paymentMeans,
  onChange,
  path = "document.paymentMeans",
}: PaymentMeansFormProps) {
  const { t } = useTranslation();
  const sectionError = useSectionError([path]);

  const addPaymentMeans = () => {
    onChange([
      ...paymentMeans,
      {
        paymentMethod: "credit_transfer",
        reference: "",
        iban: "",
      },
    ]);
  };

  const updatePaymentMeans = (index: number, patch: Partial<PaymentMeans>) => {
    onChange(paymentMeans.map((payment, i) => (i === index ? { ...payment, ...patch } : payment)));
  };

  const changeMethod = (index: number, method: string) => {
    const { iban, mandate, ...rest } = paymentMeans[index];
    onChange(
      paymentMeans.map((payment, i) =>
        i === index
          ? ({
              ...rest,
              paymentMethod: method,
              ...(ACCOUNT_METHODS.includes(method) ? { iban: iban ?? "" } : {}),
              ...(method === "sepa_direct_debit" ? { mandate: mandate ?? { reference: "" } } : {}),
            } as PaymentMeans)
          : payment
      )
    );
  };

  const removePaymentMeans = (index: number) => {
    onChange(paymentMeans.filter((_, i) => i !== index));
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionError>{sectionError}</SectionError>
      {paymentMeans.length === 0 && (
        <p className="text-sm text-muted-foreground">{t`No payment method yet.`}</p>
      )}
      {paymentMeans.map((payment, index) => (
        <PaymentMeansFields
          // biome-ignore lint/suspicious/noArrayIndexKey: payment means have no id of their own.
          key={index}
          index={index}
          count={paymentMeans.length}
          payment={payment}
          path={`${path}.${index}`}
          onChange={(patch) => updatePaymentMeans(index, patch)}
          onMethodChange={(method) => changeMethod(index, method)}
          onRemove={() => removePaymentMeans(index)}
        />
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={addPaymentMeans}>
          <Plus />
          {t`Add payment method`}
        </Button>
      </div>
    </div>
  );
}

function PaymentMeansFields({
  index,
  count,
  payment,
  path,
  onChange,
  onMethodChange,
  onRemove,
}: {
  index: number;
  count: number;
  payment: PaymentMeans;
  path: string;
  onChange: (patch: Partial<PaymentMeans>) => void;
  onMethodChange: (method: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const methodLabel = usePaymentMethodLabel();
  const method = payment.paymentMethod || "credit_transfer";
  const hasAccount = ACCOUNT_METHODS.includes(method);
  const accountRequired = ACCOUNT_REQUIRED_METHODS.includes(method);
  const isDirectDebit = method === "sepa_direct_debit";
  const id = (field: string) => `payment-${index}-${field}`;
  const errors = {
    method: useFieldError(`${path}.paymentMethod`),
    iban: useFieldError(`${path}.iban`),
    reference: useFieldError(`${path}.reference`),
    mandate: useFieldError(`${path}.mandate`),
    mandateReference: useFieldError(`${path}.mandate.reference`),
    debitedAccount: useFieldError(`${path}.mandate.debitedAccount`),
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {count > 1 ? t`Payment method ${index + 1}` : t`Payment method`}
        </span>
        <Button
          type="button"
          variant="ghost-destructive"
          size="icon-sm"
          onClick={onRemove}
          aria-label={t`Remove payment method`}
          title={t`Remove payment method`}
        >
          <Trash2 />
        </Button>
      </div>
      <FormGrid>
        <FormField label={t`Type`} htmlFor={id("method")} error={errors.method}>
          <Select value={method} onValueChange={(value) => onMethodChange(value as string)}>
            <SelectTrigger id={id("method")} className="w-full" aria-invalid={!!errors.method || undefined}>
              <SelectValue>{methodLabel(method)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {PAYMENT_METHODS.map((key) => (
                <SelectItem key={key} value={key}>
                  {methodLabel(key)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField
          label={t`Payment reference`}
          htmlFor={id("reference")}
          optional
          help={t`The reference the buyer quotes when paying, such as a structured communication.`}
          error={errors.reference}
        >
          <Input
            id={id("reference")}
            value={payment.reference ?? ""}
            onChange={(e) => onChange({ reference: e.target.value })}
            aria-invalid={!!errors.reference || undefined}
            aria-describedby={`${id("reference")}-help`}
          />
        </FormField>
        {hasAccount && (
          <FormField label={t`IBAN`} htmlFor={id("iban")} optional={!accountRequired} error={errors.iban}>
            <Input
              id={id("iban")}
              className="font-mono"
              value={payment.iban ?? ""}
              onChange={(e) => onChange({ iban: e.target.value })}
              required={accountRequired}
              aria-invalid={!!errors.iban || undefined}
              aria-describedby={errors.iban ? `${id("iban")}-error` : undefined}
            />
          </FormField>
        )}
        {isDirectDebit && (
          <>
            <FormField
              label={t`Mandate reference`}
              htmlFor={id("mandate")}
              error={errors.mandateReference ?? errors.mandate}
            >
              <Input
                id={id("mandate")}
                value={payment.mandate?.reference ?? ""}
                onChange={(e) =>
                  onChange({ mandate: { ...payment.mandate, reference: e.target.value } })
                }
                required
                aria-invalid={!!(errors.mandateReference ?? errors.mandate) || undefined}
              />
            </FormField>
            <FormField
              label={t`Debited account`}
              htmlFor={id("debitedAccount")}
              optional
              help={t`The buyer's account the amount is collected from, usually an IBAN.`}
              error={errors.debitedAccount}
            >
              <Input
                id={id("debitedAccount")}
                className="font-mono"
                value={payment.mandate?.debitedAccount ?? ""}
                onChange={(e) =>
                  onChange({
                    mandate: {
                      reference: payment.mandate?.reference ?? "",
                      debitedAccount: e.target.value.trim() ? e.target.value : null,
                    },
                  })
                }
                aria-invalid={!!errors.debitedAccount || undefined}
                aria-describedby={`${id("debitedAccount")}-help`}
              />
            </FormField>
          </>
        )}
      </FormGrid>
    </div>
  );
}
