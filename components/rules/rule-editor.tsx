import type {
  ConditionFieldDefinition,
  ConditionPickerOptions,
} from "@core/components/rules/condition-fields/types";
import { ConditionValueRenderer } from "@core/components/rules/condition-fields/value-input";
import {
  emptyEmailAction,
  emptyWebhookAction,
  wildcardEventType,
} from "@core/components/rules/rule-constants";
import {
  isIncompleteConditionRow,
  isValidEmail,
  isValidUrl,
  normalizeConditionValueForOperator,
  parseRecipients,
} from "@core/components/rules/rule-helpers";
import type { EventTypeDto, RuleEditorDraft } from "@core/components/rules/types";
import { FormField, FormLabel, fieldLabelClassName } from "@core/components/form-section";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import { Checkbox } from "@core/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@core/components/ui/dropdown-menu";
import { Input } from "@core/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@core/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { useTranslation } from "@core/hooks/use-translation";
import type { TranslationFunction } from "@core/lib/translations";
import type { EventFieldOperator, VersionedAction } from "@core/lib/rules/types";
import { cn } from "@core/lib/utils";
import { ChevronDown, X } from "lucide-react";
import { type Dispatch, type ReactNode, type SetStateAction, useId, useState } from "react";

type SetDraft = Dispatch<SetStateAction<RuleEditorDraft>>;

/** One numbered step of the rule: When, Only if, Then. */
export function StepCard({
  step,
  title,
  aside,
  children,
}: {
  step: number;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-primary text-xs text-primary-foreground">
            {step}
          </span>
          <h2 className="text-base font-semibold">{title}</h2>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A removable value, such as an email address or a chosen company. */
function Chip({
  children,
  onRemove,
  removeLabel,
  invalid,
  className,
}: {
  children: ReactNode;
  onRemove?: () => void;
  removeLabel?: string;
  /** The value is not accepted, such as a mistyped email address. */
  invalid?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-sm px-2 py-1 text-xs whitespace-nowrap",
        invalid ? "bg-warning-soft text-warning-foreground" : "bg-accent",
        className
      )}
    >
      <span className="truncate">{children}</span>
      {onRemove && (
        <button
          type="button"
          className={cn("-mr-0.5 hover:text-foreground", invalid ? "text-warning-foreground" : "text-muted-foreground")}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={removeLabel}
          title={removeLabel}
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

/** Picks several values from a list, shown as chips, for "is one of" conditions. */
function ChipMultiSelect({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const [query, setQuery] = useState("");
  const allOptions = [
    ...options,
    ...value
      .filter((entry) => !options.some((option) => option.value === entry))
      .map((entry) => ({ value: entry, label: entry })),
  ];
  const labelOf = (entry: string) => allOptions.find((option) => option.value === entry)?.label ?? entry;
  const visibleOptions = query
    ? allOptions.filter((option) => option.label.toLowerCase().includes(query.toLowerCase()))
    : allOptions;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex min-h-control w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2 py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
        }
      >
        {value.length === 0 ? (
          <span className="px-1 text-placeholder">{t`Select values`}</span>
        ) : (
          value.map((entry) => (
            <Chip
              key={entry}
              onRemove={() => onChange(value.filter((item) => item !== entry))}
              removeLabel={t`Remove ${labelOf(entry)}`}
            >
              {labelOf(entry)}
            </Chip>
          ))
        )}
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        {allOptions.length > 8 && (
          <div className="border-b p-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t`Search...`} />
          </div>
        )}
        <div className="flex max-h-72 flex-col gap-1 overflow-y-auto p-2">
          {visibleOptions.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">{t`No options available.`}</p>
          ) : (
            visibleOptions.map((option) => {
              const id = `${idPrefix}-${option.value}`;
              const checked = value.includes(option.value);
              return (
                <label
                  key={option.value}
                  htmlFor={id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    onCheckedChange={(next) =>
                      onChange(next ? [...value, option.value] : value.filter((entry) => entry !== option.value))
                    }
                  />
                  {option.label}
                </label>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The addresses that are not valid email addresses, as one message, or undefined. */
function describeInvalidRecipients(to: string[], t: TranslationFunction) {
  const invalid = to.filter((entry) => !isValidEmail(entry));
  if (invalid.length === 0) return undefined;
  return invalid.length === 1
    ? t`${invalid[0]} is not a valid email address`
    : t`These are not valid email addresses: ${invalid.join(", ")}`;
}

/**
 * Email addresses as chips; type or paste one or more and press Enter or a
 * comma. An address that is not valid is kept as a marked chip, so it can be
 * seen and corrected, and the rule cannot be saved until it is.
 */
function RecipientInput({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: string[];
  onChange: (value: string[]) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");

  function commit(raw: string) {
    const added = parseRecipients(raw).filter((entry) => !value.includes(entry));
    if (added.length > 0) onChange([...value, ...added]);
    setInput("");
  }

  return (
    <div
      className={cn(
        "flex min-h-control w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2 py-1 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
        invalid && "border-warning"
      )}
    >
      {value.map((entry) => {
        const isInvalid = !isValidEmail(entry);
        return (
          <Chip
            key={entry}
            invalid={isInvalid}
            className="font-mono"
            onRemove={() => onChange(value.filter((item) => item !== entry))}
            removeLabel={t`Remove ${entry}`}
          >
            {entry}
          </Chip>
        );
      })}
      <input
        id={id}
        type="email"
        multiple
        value={input}
        onChange={(event) => {
          const next = event.target.value;
          if (/[,\n]/.test(next)) commit(next);
          else setInput(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit(input);
          } else if (event.key === "Backspace" && input === "" && value.length > 0) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => commit(input)}
        placeholder={value.length === 0 ? "name@company.com" : t`+ address`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="h-7 min-w-32 flex-1 bg-transparent px-1 font-mono text-xs outline-none placeholder:font-sans placeholder:text-sm placeholder:text-placeholder"
      />
    </div>
  );
}

/** What is wrong with a rule draft, per field, in words for the user. */
export type RuleDraftErrors = {
  name?: string;
  /** For the list of actions as a whole, such as an empty list. */
  actionList?: string;
  actions: Record<number, { url?: string; to?: string }>;
};

/** Checks a draft the way the rules API does, so a mistake shows at its field. */
export function validateRuleDraft(draft: RuleEditorDraft, t: TranslationFunction): RuleDraftErrors {
  const errors: RuleDraftErrors = { actions: {} };
  if (!draft.name.trim()) errors.name = t`Name is required`;
  if (draft.actions.length === 0) errors.actionList = t`Add at least one webhook or email.`;
  draft.actions.forEach((action, index) => {
    if (action.type === "webhook") {
      if (!isValidUrl(action.config.url)) {
        errors.actions[index] = {
          url: action.config.url.trim() ? t`Enter a valid URL` : t`Enter the URL of your endpoint`,
        };
      }
      return;
    }
    const to =
      action.config.to.length === 0 ? t`Add at least one email address` : describeInvalidRecipients(action.config.to, t);
    if (to) errors.actions[index] = { to };
  });
  return errors;
}

/** The first problem of a draft, for a message beside the field markers, or undefined. */
export function firstRuleDraftError(errors: RuleDraftErrors) {
  if (errors.name) return errors.name;
  if (errors.actionList) return errors.actionList;
  for (const actionErrors of Object.values(errors.actions)) {
    if (actionErrors.url) return actionErrors.url;
    if (actionErrors.to) return actionErrors.to;
  }
  return undefined;
}

export function getOperatorLabel(operator: EventFieldOperator, t: ReturnType<typeof useTranslation>["t"]) {
  switch (operator) {
    case "eq":
      return t`equals`;
    case "neq":
      return t`doesn't equal`;
    case "in":
      return t`is one of`;
    case "notIn":
      return t`is not one of`;
    case "contains":
      return t`contains`;
    case "exists":
      return t`exists`;
  }
}

function initialValueFor(field: ConditionFieldDefinition) {
  if (field.valueType === "boolean") return false;
  const operator = field.operators[0];
  return operator === "in" || operator === "notIn" ? [] : "";
}

/** Step 2: the conditions an event has to meet. */
export function ConditionsStep({
  draft,
  eventType,
  conditionOptions,
  setDraft,
  showIncomplete = false,
  isReadOnly = false,
}: {
  draft: RuleEditorDraft;
  eventType: EventTypeDto | undefined;
  conditionOptions: ConditionPickerOptions;
  setDraft: SetDraft;
  /** Marks the conditions that still need a value, once saving was tried. */
  showIncomplete?: boolean;
  /** For who may see the rule and not change it: no way to add or remove a condition. */
  isReadOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [openSelectId, setOpenSelectId] = useState<string | null>(null);
  const fields = eventType?.conditionFields ?? [];
  const isWildcard = draft.eventType === wildcardEventType;

  function updateRow(id: string, update: (row: RuleEditorDraft["conditionRows"][number]) => RuleEditorDraft["conditionRows"][number]) {
    setDraft((current) => ({
      ...current,
      conditionRows: current.conditionRows.map((row) => (row.id === id ? update(row) : row)),
    }));
  }

  function addRow() {
    const field = fields[0];
    if (!field) return;
    setDraft((current) => ({
      ...current,
      conditionRows: [
        ...current.conditionRows,
        { id: crypto.randomUUID(), path: field.path, operator: field.operators[0] ?? "eq", value: initialValueFor(field) },
      ],
    }));
  }

  return (
    <StepCard
      step={2}
      title={t`Only if`}
      aside={
        draft.conditionRows.length > 1 && (
          <span className={fieldLabelClassName}>
            {t`All conditions must match`}
          </span>
        )
      }
    >
      {isWildcard ? (
        <p className="text-sm text-muted-foreground">
          {t`A rule for all supported webhook events runs for every event; it cannot have conditions.`}
        </p>
      ) : (
        <>
          {draft.conditionRows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t`No conditions yet. This rule will run for every event of the selected type.`}
            </p>
          )}
          {draft.conditionRows.map((row, index) => {
            const field = fields.find((entry) => entry.path === row.path);
            if (!field) return null;
            const isList = row.operator === "in" || row.operator === "notIn";
            const listOptions = field.picker
              ? (conditionOptions[field.picker] ?? [])
              : field.valueType === "enum"
                ? (field.enumOptions ?? (field.enumValues ?? []).map((value) => ({ value, label: value })))
                : null;

            const isIncomplete = showIncomplete && isIncompleteConditionRow(row);

            return (
              <div key={row.id} className="flex flex-col gap-1">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <span className={cn("w-12 shrink-0 sm:pt-2.5", fieldLabelClassName)}>
                  {index === 0 ? t`Where` : t`And`}
                </span>
                <Select
                  value={row.path}
                  onValueChange={(path) => {
                    const nextField = fields.find((entry) => entry.path === path);
                    if (!nextField) return;
                    updateRow(row.id, (current) => ({
                      ...current,
                      path: String(path),
                      operator: nextField.operators[0] ?? "eq",
                      value: initialValueFor(nextField),
                    }));
                  }}
                >
                  <SelectTrigger className="w-full sm:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {fields.map((entry) => (
                      <SelectItem key={entry.path} value={entry.path}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={row.operator}
                  onValueChange={(operator) =>
                    updateRow(row.id, (current) => ({
                      ...current,
                      operator: operator as EventFieldOperator,
                      value: normalizeConditionValueForOperator(current.value, operator as EventFieldOperator),
                    }))
                  }
                >
                  <SelectTrigger className="w-full sm:w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {field.operators.map((operator) => (
                      <SelectItem key={operator} value={operator}>
                        {getOperatorLabel(operator, t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="min-w-0 flex-1">
                  {isList && listOptions ? (
                    <ChipMultiSelect
                      options={listOptions}
                      value={Array.isArray(row.value) ? row.value.filter((entry): entry is string => typeof entry === "string") : []}
                      onChange={(value) => updateRow(row.id, (current) => ({ ...current, value }))}
                    />
                  ) : (
                    <ConditionValueRenderer
                      field={field}
                      operator={row.operator}
                      value={row.value}
                      selectId={`condition-value-${row.id}`}
                      openSelectId={openSelectId}
                      conditionOptions={conditionOptions}
                      onChange={(value) => updateRow(row.id, (current) => ({ ...current, value }))}
                      onOpenSelectChange={(selectId, open) => setOpenSelectId(open ? selectId : null)}
                    />
                  )}
                </div>
                {!isReadOnly && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={t`Remove condition`}
                    title={t`Remove condition`}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        conditionRows: current.conditionRows.filter((entry) => entry.id !== row.id),
                      }))
                    }
                  >
                    <X />
                  </Button>
                )}
              </div>
              {isIncomplete && (
                <p role="alert" className="text-xs text-destructive sm:pl-14">
                  {t`Choose a value or remove this condition.`}
                </p>
              )}
              </div>
            );
          })}
          {!isReadOnly && fields.length > 0 && (
            <div className={cn(draft.conditionRows.length > 0 && "sm:pl-14")}>
              <Button variant="link" className="font-semibold" onClick={addRow}>
                {t`+ Add condition`}
              </Button>
            </div>
          )}
        </>
      )}
    </StepCard>
  );
}

function ActionCard({
  tag,
  title,
  onRemove,
  children,
}: {
  tag: string;
  title: string;
  onRemove?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 rounded-md border bg-muted p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge variant="tag">{tag}</Badge>
          <span className="text-sm font-semibold">{title}</span>
        </div>
        {onRemove && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={t`Remove action`}
            title={t`Remove action`}
            onClick={onRemove}
          >
            <X />
          </Button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Step 3: the webhooks and emails the rule sends. */
export function ActionsStep({
  draft,
  eventType,
  setDraft,
  errors,
  isReadOnly = false,
}: {
  draft: RuleEditorDraft;
  eventType: EventTypeDto | undefined;
  setDraft: SetDraft;
  /** Problems to show at their fields, once the user tried to save. */
  errors?: RuleDraftErrors;
  /** For who may see the rule and not change it: no way to add or remove an action. */
  isReadOnly?: boolean;
}) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const isWildcard = draft.eventType === wildcardEventType;
  const canEmail = !isWildcard && Boolean(eventType?.email);
  const attachments = eventType?.email?.attachments ?? [];

  function updateAction(index: number, update: (action: VersionedAction) => VersionedAction) {
    setDraft((current) => ({
      ...current,
      actions: current.actions.map((action, actionIndex) => (actionIndex === index ? update(action) : action)),
    }));
  }

  function addAction(action: VersionedAction) {
    setDraft((current) => ({ ...current, actions: [...current.actions, structuredClone(action)] }));
  }

  const canRemove = !isReadOnly && (draft.actions.length > 1 || !isWildcard);

  return (
    <StepCard step={3} title={t`Then`}>
      {draft.actions.length === 0 && (
        <p className={cn("text-sm", errors?.actionList ? "text-destructive" : "text-muted-foreground")}>
          {t`Add at least one webhook or email.`}
        </p>
      )}
      {draft.actions.map((action, index) => {
        const remove = canRemove
          ? () => setDraft((current) => ({ ...current, actions: current.actions.filter((_, i) => i !== index) }))
          : undefined;

        const actionErrors = errors?.actions[index];

        if (action.type === "webhook") {
          const urlId = `${idPrefix}-url-${index}`;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: actions have no identity of their own.
            <ActionCard key={index} tag={t`Webhook`} title={t`POST to your endpoint`} onRemove={remove}>
              <div className="flex flex-col gap-3 sm:flex-row">
                <FormField label={t`URL`} htmlFor={urlId} error={actionErrors?.url} className="flex-1">
                  <Input
                    id={urlId}
                    type="url"
                    required
                    aria-invalid={Boolean(actionErrors?.url) || undefined}
                    aria-describedby={actionErrors?.url ? `${urlId}-error` : undefined}
                    className="font-mono text-xs"
                    value={action.config.url}
                    onChange={(event) =>
                      updateAction(index, (current) =>
                        current.type === "webhook" ? { ...current, config: { ...current.config, url: event.target.value } } : current
                      )
                    }
                    placeholder="https://…"
                  />
                </FormField>
                <div className="flex flex-col gap-1.5 sm:w-56">
                  <FormLabel htmlFor={`${idPrefix}-secret-${index}`} optional>
                    {t`Signing secret`}
                  </FormLabel>
                  <Input
                    id={`${idPrefix}-secret-${index}`}
                    className="font-mono text-xs"
                    value={action.config.secret ?? ""}
                    onChange={(event) =>
                      updateAction(index, (current) =>
                        current.type === "webhook"
                          ? { ...current, config: { ...current.config, secret: event.target.value || undefined } }
                          : current
                      )
                    }
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {action.config.secret
                  ? t`Each request carries X-Signature: sha256=<hex>, an HMAC of the raw body with this secret.`
                  : t`With a signing secret, each request carries X-Signature: sha256=<hex>, an HMAC of the raw body.`}
              </p>
            </ActionCard>
          );
        }

        const toId = `${idPrefix}-to-${index}`;
        // An address that is not valid shows at once; an empty list only once saving was tried.
        const toError = describeInvalidRecipients(action.config.to, t) ?? actionErrors?.to;

        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: actions have no identity of their own.
          <ActionCard key={index} tag={t`Email`} title={t`Email a copy`} onRemove={remove}>
            <FormField label={t`Recipients`} htmlFor={toId} error={toError}>
              <RecipientInput
                id={toId}
                value={action.config.to}
                invalid={Boolean(toError)}
                describedBy={toError ? `${toId}-error` : undefined}
                onChange={(to) =>
                  updateAction(index, (current) =>
                    current.type === "email" ? { ...current, config: { ...current.config, to } } : current
                  )
                }
              />
            </FormField>
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {attachments.map((attachment) => {
                  const id = `${idPrefix}-attach-${index}-${attachment.key}`;
                  return (
                    <label
                      key={attachment.key}
                      htmlFor={id}
                      className="flex cursor-pointer items-center gap-1.5 text-sm"
                      title={attachment.description}
                    >
                      <Checkbox
                        id={id}
                        disabled={isReadOnly}
                        checked={Boolean(action.config.attach?.[attachment.key])}
                        onCheckedChange={(checked) =>
                          updateAction(index, (current) =>
                            current.type === "email"
                              ? {
                                  ...current,
                                  config: {
                                    ...current.config,
                                    attach: { ...current.config.attach, [attachment.key]: Boolean(checked) },
                                  },
                                }
                              : current
                          )
                        }
                      />
                      {attachment.label}
                    </label>
                  );
                })}
              </div>
            )}
          </ActionCard>
        );
      })}
      {!isReadOnly &&
        !isWildcard &&
        (canEmail ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="link" className="self-start font-semibold" />}>
              {t`+ Add action`}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => addAction(emptyWebhookAction)}>{t`Webhook`}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => addAction(emptyEmailAction)}>{t`Email`}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button variant="link" className="self-start font-semibold" onClick={() => addAction(emptyWebhookAction)}>
            {t`+ Add webhook`}
          </Button>
        ))}
    </StepCard>
  );
}

/** A field the rules API rejected, named the way the editor shows it, or undefined. */
function describeRejectedField(path: string, draft: RuleEditorDraft, t: TranslationFunction) {
  if (path === "name") return t`Name is required`;
  if (path === "actions") return t`Add at least one webhook or email.`;
  const recipient = /^actions\.(\d+)\.config\.to\.(\d+)$/.exec(path);
  if (recipient) {
    const action = draft.actions[Number(recipient[1])];
    const address = action?.type === "email" ? action.config.to[Number(recipient[2])] : undefined;
    return address ? t`${address} is not a valid email address` : t`Enter a valid email address`;
  }
  if (/^actions\.\d+\.config\.to$/.test(path)) return t`Add at least one email address`;
  if (/^actions\.\d+\.config\.url$/.test(path)) return t`Enter a valid URL`;
  return undefined;
}

/**
 * Why the rules API did not save a rule, in words for the user. The API lists
 * its errors by the path of the field they are about: a field the editor knows
 * becomes what to fix in it, and any other error keeps its message without the
 * path in front of it.
 */
export function describeRuleSaveFailure(
  errors: Record<string, string[] | undefined> | undefined,
  draft: RuleEditorDraft,
  t: TranslationFunction
) {
  const messages = Object.entries(errors ?? {}).flatMap(([path, entries]) => {
    const known = describeRejectedField(path, draft, t);
    if (known) return [known];
    return (entries ?? []).map((message) =>
      t(message.startsWith(`${path}: `) ? message.slice(path.length + 2) : message)
    );
  });
  const unique = [...new Set(messages)];
  return unique.length > 0 ? unique.join("; ") : t`Failed to save rule`;
}
