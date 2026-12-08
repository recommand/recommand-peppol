import { Fragment, useState } from "react";
import { Button } from "@core/components/ui/button";
import { Textarea } from "@core/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { ChevronDown, Trash2 } from "lucide-react";
import type { DocumentLine } from "@peppol/utils/parsing/invoice/schemas";
import { VAT_CATEGORIES } from "@peppol/utils/parsing/invoice/schemas";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";

interface LineItemsEditorProps {
  lines: DocumentLine[];
  onChange: (lines: DocumentLine[]) => void;
  isCreditNote?: boolean;
  currency?: string;
}

/** An input that reads as table text until it is focused. */
const cellInput =
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm outline-none transition-colors hover:border-input focus:border-input focus:bg-background focus-visible:ring-2 focus-visible:ring-ring/30";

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
}: LineItemsEditorProps) {
  const { t, language } = useTranslation();
  const [openLine, setOpenLine] = useState<number | null>(null);
  const format = (value: number) =>
    value.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

  return (
    <div className="overflow-hidden rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]">
            <th className="px-4 py-2.5 text-left font-[inherit]">{t`Description`}</th>
            <th className="w-16 px-2 py-2.5 text-right font-[inherit]">{t`Qty`}</th>
            <th className="w-28 px-2 py-2.5 text-right font-[inherit]">{t`Unit price`}</th>
            <th className="w-20 px-2 py-2.5 text-right font-[inherit]">{t`VAT`}</th>
            <th className="w-28 px-4 py-2.5 text-right font-[inherit]">{t`Total`}</th>
            <th className="w-9" aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const isOpen = openLine === index;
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
                      required
                    />
                  </td>
                  <td className="px-1 py-1.5">
                    <input
                      className={cn(cellInput, "text-right")}
                      type="number"
                      step="any"
                      value={line.quantity}
                      onChange={(e) => updateLine(index, { quantity: e.target.value })}
                      aria-label={t`Quantity`}
                      required
                    />
                  </td>
                  <td className="px-1 py-1.5">
                    <input
                      className={cn(cellInput, "text-right")}
                      type="number"
                      step="0.01"
                      value={line.netPriceAmount}
                      onChange={(e) => updateLine(index, { netPriceAmount: e.target.value })}
                      aria-label={t`Unit price`}
                      required
                    />
                  </td>
                  <td className="px-1 py-1.5">
                    <div className="relative">
                      <input
                        className={cn(cellInput, "pr-5 text-right")}
                        type="number"
                        step="0.01"
                        value={line.vat?.percentage ?? ""}
                        onChange={(e) =>
                          updateLine(index, {
                            vat: { ...line.vat, category: line.vat?.category ?? "S", percentage: e.target.value },
                          })
                        }
                        aria-label={t`VAT %`}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground">
                        %
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-1.5 text-right whitespace-nowrap">{format(lineNet(line))}</td>
                  <td className="py-1.5 pr-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setOpenLine(isOpen ? null : index)}
                      aria-label={t`Line details`}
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
                      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                        <div>
                          <span className="mb-1.5 block text-xs text-muted-foreground">{t`Unit`}</span>
                          <Select
                            value={line.unitCode}
                            onValueChange={(value) => updateLine(index, { unitCode: value as string })}
                          >
                            <SelectTrigger className="w-full">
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
                        </div>
                        <div>
                          <span className="mb-1.5 block text-xs text-muted-foreground">{t`VAT Category`}</span>
                          <Select
                            value={line.vat?.category || "S"}
                            onValueChange={(value) =>
                              updateLine(index, {
                                vat: { ...line.vat, category: value as string } as DocumentLine["vat"],
                              })
                            }
                          >
                            <SelectTrigger className="w-full">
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
                        </div>
                        <Button
                          type="button"
                          variant="ghost-destructive"
                          onClick={() => removeLine(index)}
                        >
                          <Trash2 />
                          {t`Remove line`}
                        </Button>
                        <div className="col-span-3">
                          <span className="mb-1.5 block text-xs text-muted-foreground">{t`Description`}</span>
                          <Textarea
                            value={line.description || ""}
                            onChange={(e) => updateLine(index, { description: e.target.value })}
                            placeholder={t`Optional description`}
                            rows={2}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div className="flex items-end justify-between gap-4 px-4 py-4">
        <Button type="button" variant="link" onClick={addLine}>
          {t`+ Add line`}
        </Button>
        {lines.length > 0 && (
          <div className="flex flex-col items-end gap-0.5 text-right">
            <span className="text-xs text-muted-foreground">
              {t`excl. VAT`} {format(totalNet)}
            </span>
            <span className="text-xs text-muted-foreground">
              {t`VAT`} {format(totalVat)}
            </span>
            <span className="mt-0.5 text-base font-medium">
              {currency} {format(totalNet + totalVat)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
