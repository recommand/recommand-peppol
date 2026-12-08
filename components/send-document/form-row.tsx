import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@core/components/ui/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A part of the send form that is folded away until needed: a row with its
 * title and, on the right, a summary of what it holds. It opens in place.
 */
export function FormRow({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group/row border-b">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="text-sm">{title}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="truncate">{summary}</span>
          <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-open/row:rotate-90" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-5">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** A form label in the style of a table head: small, muted, in the theme's case. */
export function FieldLabel({ htmlFor, children }: { htmlFor?: string; children: ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-2 block text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]"
    >
      {children}
    </label>
  );
}
