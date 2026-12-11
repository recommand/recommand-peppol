import { Fragment, useState } from "react";
import { FormField } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Textarea } from "@core/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import type { DocumentLine } from "@peppol/utils/parsing/invoice/schemas";
import { VAT_CATEGORIES } from "@peppol/utils/parsing/invoice/schemas";
import { useTranslation } from "@core/hooks/use-translation";
import { formatAmount } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
import { SectionError, useFieldErrors, useHasErrorUnder } from "./send-errors";

interface LineItemsEditorProps {
  lines: DocumentLine[];
  onChange: (lines: DocumentLine[]) => void;
  isCreditNote?: boolean;
  currency?: string;
  /** The lines' path in the request, for their errors. */
  path?: string;
}

/** An input that reads as table text until it is focused. */
const cellInput =
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm outline-none transition-colors hover:border-input focus:border-input focus:bg-background focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive";

/**
 * A number cell without the browser's stepper arrows: in a column this narrow
 * they cover the number itself.
 */
const numberCellInput = cn(
  cellInput,
  "text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
);

function hasAmount(value: string | number | null | undefined) {
  return value != null && String(value).trim() !== "";
}

function amount(value: string | undefined) {
  const parsed = Number.parseFloat(value || "0");
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * The lines of an invoice or credit note as a table: what, how many, at what
 * price and VAT rate, and the line total. The unit, the VAT category and a
 * longer description of a line fold out under it.
 */
export function LineItemsEditor({
  lines,
  onChange,
  isCreditNote = false,
  currency = "EUR",
  path = "document.lines",
}: LineItemsEditorProps) {
  const { t, language } = useTranslation();
  const [openLine, setOpenLine] = useState<number | null>(null);
  const format = (value: number) => formatAmount(value, currency, language);
  const fieldError = useFieldErrors();
  const hasLineErrors = useHasErrorUnder([path]);

  const addLine = () => {
    onChange([
      ...lines,
      {
        name: "",
        quantity: "1",
        unitCode: "C62",
        netPriceAmount: "0",
        vat: { category: "S", percentage: "21" },
      },
    ]);
  };

  const updateLine = (index: number, patch: Partial<DocumentLine>) => {
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const removeLine = (index: number) => {
    onChange(lines.filter((_, i) => i !== index));
    setOpenLine(null);
  };

  const lineNet = (line: DocumentLine) => amount(line.quantity) * amount(line.netPriceAmount);
  const totalNet = lines.reduce((sum, line) => sum + lineNet(line), 0);
  const totalVat = lines.reduce(
    (sum, line) => sum + lineNet(line) * (amount(line.vat?.percentage) / 100),
    0
  );

  const lineFieldLabels: Record<string, string> = {
    name: t`Description`,
    quantity: t`Quantity`,
    netPriceAmount: t`Unit price`,
    vat: t`VAT`,
    unitCode: t`Unit`,
    description: t`Description`,
  };
  const errorMessages = [
    fieldError(path) ? `${t`Lines`}: ${fieldError(path)}` : null,
    ...lines.flatMap((_, index) =>
      ["name", "quantity", "netPriceAmount", "vat", "vat.category", "vat.percentage", "unitCode", "description"].map(
        (field) => {
          const error = fieldError(`${path}.${index}.${field}`);
          const label = lineFieldLabels[field.split(".")[0]];
          return error ? `${t`Line ${index + 1}`} · ${label}: ${error}` : null;
        }
      )
    ),
    ...lines.map((_, index) => {
      const error = fieldError(`${path}.${index}`);
      return error ? `${t`Line ${index + 1}`}: ${error}` : null;
    }),
  ].filter(Boolean);
  const invalid = (index: number, field: string) =>
    fieldError(`${path}.${index}.${field}`) ? true : undefined;

  return (
    <div className="flex flex-col gap-2">
      <div className={cn("overflow-hidden rounded-lg border", hasLineErrors && "border-destructive")}>
        {/* On a phone the columns do not fit: the lines scroll sideways, the totals below stay put. */}
        <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]">
              <th className="px-4 py-2.5 text-left font-[inherit]">{t`Description`}</th>
              <th className="w-16 px-2 py-2.5 text-right font-[inherit]">{t`Qty`}</th>
              <th className="w-32 px-2 py-2.5 text-right font-[inherit]">{t`Unit price`}</th>
              <th className="w-20 px-2 py-2.5 text-right font-[inherit]">{t`VAT`}</th>
              <th className="w-32 px-4 py-2.5 text-right font-[inherit]">{t`Total`}</th>
              <th className="w-9">
                <span className="sr-only">{t`Line details`}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const isOpen = openLine === index;
              const detailId = (field: string) => `line-${index}-${field}`;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id of their own.
                <Fragment key={index}>
                  <tr className={cn("group/line", !isOpen && "border-b")}>
                    <td className="py-1.5 pr-1 pl-2">
                      <input
                        className={cellInput}
                        value={line.name}
                        onChange={(e) => updateLine(index, { name: e.target.value })}
                        placeholder={isCreditNote ? t`Credit item` : t`Product or service`}
                        aria-label={t`Description`}
                        aria-invalid={invalid(index, "name")}
                        required
                      />
                    </td>
                    <td className="px-1 py-1.5">
                      <input
                        className={numberCellInput}
                        type="number"
                        step="any"
                        value={line.quantity}
                        onChange={(e) => updateLine(index, { quantity: e.target.value })}
                        aria-label={t`Quantity`}
                        aria-invalid={invalid(index, "quantity")}
                        required
                      />
                    </td>
                    <td className="px-1 py-1.5">
                      {/* Reads as an amount, like the line total, until it is focused. An empty price stays empty, so a required field does not look filled. */}
                      <div className="relative">
                        <input
                          className={cn(
                            numberCellInput,
                            "peer",
                            hasAmount(line.netPriceAmount) && "[&:not(:focus)]:text-transparent",
                          )}
                          type="number"
                          step="0.01"
                          value={line.netPriceAmount}
                          onChange={(e) => updateLine(index, { netPriceAmount: e.target.value })}
                          aria-label={t`Unit price`}
                          aria-invalid={invalid(index, "netPriceAmount")}
                          required
                        />
                        {hasAmount(line.netPriceAmount) && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 whitespace-nowrap tabular-nums peer-focus:hidden"
                          >
                            {format(amount(line.netPriceAmount))}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-1 py-1.5">
                      <div className="relative">
                        <input
                          className={cn(numberCellInput, "pr-5")}
                          type="number"
                          step="0.01"
                          value={line.vat?.percentage ?? ""}
                          onChange={(e) =>
                            updateLine(index, {
                              vat: { ...line.vat, category: line.vat?.category ?? "S", percentage: e.target.value },
                            })
                          }
                          aria-label={t`VAT %`}
                          aria-invalid={invalid(index, "vat.percentage") ?? invalid(index, "vat")}
                        />
                        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground">
                          %
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-1.5 text-right whitespace-nowrap tabular-nums">
                      {format(lineNet(line))}
                    </td>
                    <td className="py-1.5 pr-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setOpenLine(isOpen ? null : index)}
                        aria-label={t`Line details`}
                        title={t`Line details`}
                        aria-expanded={isOpen}
                        className="text-muted-foreground"
                      >
                        <ChevronDown className={cn("transition-transform", isOpen && "rotate-180")} />
                      </Button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b bg-muted/30">
                      <td colSpan={6} className="px-4 py-3">
                        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                          <FormField label={t`Unit`} htmlFor={detailId("unit")}>
                            <Select
                              value={line.unitCode}
                              onValueChange={(value) => updateLine(index, { unitCode: value as string })}
                            >
                              <SelectTrigger id={detailId("unit")} className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="C62">{t`One`}</SelectItem>
                                <SelectItem value="HUR">{t`Hour`}</SelectItem>
                                <SelectItem value="DAY">{t`Day`}</SelectItem>
                                <SelectItem value="MON">{t`Month`}</SelectItem>
                                <SelectItem value="KGM">{t`Kilogram`}</SelectItem>
                                <SelectItem value="MTR">{t`Meter`}</SelectItem>
                                <SelectItem value="LTR">{t`Liter`}</SelectItem>
                                <SelectItem value="MWH">{t`Megawatt hour (MWh)`}</SelectItem>
                              </SelectContent>
                            </Select>
                          </FormField>
                          <FormField label={t`VAT category`} htmlFor={detailId("vat-category")}>
                            <Select
                              value={line.vat?.category || "S"}
                              onValueChange={(value) =>
                                updateLine(index, {
                                  vat: { ...line.vat, category: value as string } as DocumentLine["vat"],
                                })
                              }
                            >
                              <SelectTrigger id={detailId("vat-category")} className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {Object.entries(VAT_CATEGORIES).map(([code, name]) => (
                                  <SelectItem key={code} value={code}>
                                    {code}: {t(name)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </FormField>
                          <Button
                            type="button"
                            variant="ghost-destructive"
                            onClick={() => removeLine(index)}
                          >
                            <Trash2 />
                            {t`Remove line`}
                          </Button>
                          <FormField
                            label={t`Description`}
                            htmlFor={detailId("description")}
                            optional
                            className="sm:col-span-3"
                          >
                            <Textarea
                              id={detailId("description")}
                              value={line.description || ""}
                              onChange={(e) => updateLine(index, { description: e.target.value })}
                              rows={2}
                            />
                          </FormField>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4 px-4 py-4">
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus />
            {t`Add line`}
          </Button>
          {lines.length > 0 && (
            <dl className="grid grid-cols-[auto_auto] items-baseline gap-x-6 gap-y-0.5 text-right">
              <dt className="text-xs text-muted-foreground">{t`Subtotal`}</dt>
              <dd className="text-xs tabular-nums text-muted-foreground">{format(totalNet)}</dd>
              <dt className="text-xs text-muted-foreground">{t`VAT`}</dt>
              <dd className="text-xs tabular-nums text-muted-foreground">{format(totalVat)}</dd>
              <dt className="mt-0.5 text-sm font-medium">{t`Total`}</dt>
              <dd className="mt-0.5 text-base font-medium tabular-nums">{format(totalNet + totalVat)}</dd>
            </dl>
          )}
        </div>
      </div>
      {errorMessages.length > 0 && (
        <SectionError>
          {errorMessages.map((message) => (
            <span key={message} className="block">
              {message}
            </span>
          ))}
        </SectionError>
      )}
    </div>
  );
}
