import { useTranslation } from '@core/hooks/use-translation';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

// The API reports a request that does not match its schema per field, keyed by
// the field's path in the request ("document.buyer.name") with the path
// repeated in front of each message. Errors from the document's own validation
// rules come under "root" or under names that are not request paths.

const REQUEST_PATH =
  /^(recipient|documentType|document|email|pdfGeneration|doctypeId|processId)(\.|$)/;

export type SendErrors = {
  /** Messages per request path, without the path in front. */
  fields: Record<string, string[]>;
  /** Messages that do not belong to a field of the request. */
  other: string[];
};

export function parseSendErrors(
  errors: Record<string, string[] | undefined> | undefined,
): SendErrors {
  const fields: Record<string, string[]> = {};
  const other: string[] = [];
  for (const [key, messages] of Object.entries(errors ?? {})) {
    if (!messages) continue;
    if (!REQUEST_PATH.test(key)) {
      other.push(...messages);
      continue;
    }
    fields[key] = messages.map((message) =>
      message.startsWith(`${key}: `) ? message.slice(key.length + 2) : message,
    );
  }
  return { fields, other };
}

/** The value at a dotted path of the request, to tell whether it changed since. */
export function valueAt(payload: unknown, path: string): string {
  let current: unknown = payload;
  for (const part of path.split('.')) {
    if (current === null || typeof current !== 'object') return 'undefined';
    current = (current as Record<string, unknown>)[part];
  }
  return JSON.stringify(current) ?? 'undefined';
}

export function isUnder(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}.`);
}

type SendErrorsValue = {
  fields: Record<string, string[]>;
  /** Counts the attempts that failed, so sections open again on each one. */
  attempt: number;
};

const SendErrorsContext = createContext<SendErrorsValue>({ fields: {}, attempt: 0 });

export function SendErrorsProvider({
  value,
  children,
}: {
  value: SendErrorsValue;
  children: ReactNode;
}) {
  return <SendErrorsContext.Provider value={value}>{children}</SendErrorsContext.Provider>;
}

/** Turns the schema's most common messages into readable ones. */
export function useReadableMessage() {
  const { t } = useTranslation();
  return (message: string) => {
    switch (message) {
      case 'Required':
        return t`Required`;
      case 'Invalid email':
        return t`Enter a valid email address`;
      case 'Invalid date':
        return t`Enter a valid date`;
      default:
        return message;
    }
  };
}

/** Looks up the error of a field by its path, for fields rendered in a loop. */
export function useFieldErrors(): (path: string) => string | undefined {
  const { fields } = useContext(SendErrorsContext);
  const readable = useReadableMessage();
  return (path) => {
    const messages = fields[path];
    return messages && messages.length > 0 ? messages.map(readable).join(' ') : undefined;
  };
}

/** The error of one field, for `FormField error`. */
export function useFieldError(path: string): string | undefined {
  return useFieldErrors()(path);
}

/** Whether any field under one of the paths has an error. */
export function useHasErrorUnder(prefixes: string[]): boolean {
  const { fields } = useContext(SendErrorsContext);
  return Object.keys(fields).some((path) => prefixes.some((prefix) => isUnder(path, prefix)));
}

/**
 * The open state of a folding section, opened when a failed attempt finds an
 * error in it, and its summary, which then says so.
 */
export function useSection(prefixes: string[], summary: ReactNode) {
  const { t } = useTranslation();
  const { attempt } = useContext(SendErrorsContext);
  const hasError = useHasErrorUnder(prefixes);
  const [open, setOpen] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: opens once per failed attempt, not on every change.
  useEffect(() => {
    if (hasError) setOpen(true);
  }, [attempt]);

  return {
    open,
    onOpenChange: setOpen,
    summary: hasError ? <span className="text-destructive">{t`Needs attention`}</span> : summary,
  };
}

/** The errors of a section that are about the section as a whole, such as a missing buyer. */
export function useSectionError(paths: string[]): string | undefined {
  const { t } = useTranslation();
  const { fields } = useContext(SendErrorsContext);
  const readable = useReadableMessage();
  const messages = paths.flatMap((path) => fields[path] ?? []);
  if (messages.length === 0) return undefined;
  return messages
    .map((message) => (message === 'Required' ? t`Fill in this section.` : readable(message)))
    .join(' ');
}

export function SectionError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-xs text-destructive">
      {children}
    </p>
  );
}
