import { useTranslation } from '@core/hooks/use-translation';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

// The API reports a request that does not match its schema per field, keyed by
// the field's path in the request ("document.buyer.name") with the path
// repeated in front of each message. Errors from the document's own validation
// rules come under "root" or under names that are not request paths.

const REQUEST_PATH =
  /^(recipient|documentType|document|email|pdfGeneration|language|doctypeId|processId)(\.|$)/;

export type SendErrors = {
  /** Messages per request path, without the path in front. */
  fields: Record<string, string[]>;
  /** Messages that do not belong to a field of the request. */
  other: string[];
};

// A document that fails its validation rules comes back with a general
// headline next to the rules it broke. The headline adds nothing to a list of
// those rules, so it is only kept when it is all there is.
const GENERAL_VALIDATION_HEADLINE = /^Document validation failed\b/;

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
  const specific = other.filter((message) => !GENERAL_VALIDATION_HEADLINE.test(message));
  const hasSpecific = specific.length > 0 || Object.keys(fields).length > 0;
  return { fields, other: hasSpecific ? specific : other };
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

/**
 * Whether a message of the request schema says that a value is missing: a
 * field left out, sent empty or sent as null.
 */
export function isMissingValueMessage(message: string): boolean {
  return (
    message === 'Required' ||
    /^Expected [\w ]+, received (null|undefined)$/.test(message) ||
    /^String must contain at least 1 character\(s\)$/.test(message) ||
    /^Array must contain at least 1 element\(s\)$/.test(message)
  );
}

/**
 * Turns the request schema's generic messages into readable ones. Messages of
 * the document's own rules, such as the Peppol business rules, pass unchanged.
 */
export function useReadableMessage() {
  const { t } = useTranslation();
  return (message: string) => {
    if (isMissingValueMessage(message)) return t`Required`;
    if (message === 'Invalid email') return t`Enter a valid email address`;
    if (message === 'Invalid date') return t`Enter a valid date`;
    if (/^Expected number, received \w+$/.test(message)) return t`Enter a number`;
    if (/^Expected (string|boolean|array|object), received \w+$/.test(message)) {
      return t`Enter a valid value`;
    }
    if (message.startsWith('Invalid enum value.')) return t`Choose one of the options`;
    const atMost = message.match(/^String must contain at most (\d+) character\(s\)$/);
    if (atMost) return t`Use at most ${atMost[1]} characters`;
    const atLeast = message.match(/^String must contain at least (\d+) character\(s\)$/);
    if (atLeast) return t`Use at least ${atLeast[1]} characters`;
    return message;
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

/** Whether the errors of a field only say that it is empty. */
export function useOnlyMissing(): (path: string) => boolean {
  const { fields } = useContext(SendErrorsContext);
  return (path) => {
    const messages = fields[path];
    return !!messages && messages.length > 0 && messages.every(isMissingValueMessage);
  };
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
    .map((message) =>
      isMissingValueMessage(message) ? t`Fill in this section.` : readable(message),
    )
    .join(' ');
}

/**
 * The errors of a section, above its fields. Once its errors are resolved, its
 * space stays taken until the next attempt: the fields under it would
 * otherwise move up while they are being filled in.
 */
export function SectionError({ children }: { children?: ReactNode }) {
  const { attempt } = useContext(SendErrorsContext);
  const ref = useRef<HTMLParagraphElement>(null);
  const [kept, setKept] = useState<{ attempt: number; height: number } | null>(null);

  useLayoutEffect(() => {
    if (!children || !ref.current) return;
    const height = ref.current.offsetHeight;
    setKept((current) =>
      current?.attempt === attempt && current.height === height ? current : { attempt, height },
    );
  });

  if (!children) {
    return kept?.attempt === attempt ? <div aria-hidden="true" style={{ height: kept.height }} /> : null;
  }
  return (
    <p ref={ref} role="alert" className="text-xs text-destructive">
      {children}
    </p>
  );
}
