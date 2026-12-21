import { DateTime } from "@core/components/date-time";
import { EntityPanel, useEntityPanel, type EntityPanelController } from "@core/components/entity-panel";
import { PageTemplate } from "@core/components/page-template";
import { SidePanel } from "@core/components/side-panel";
import { Button, ButtonLink } from "@core/components/ui/button";
import { Card, CardFooter } from "@core/components/ui/card";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@core/components/ui/command";
import { Field, FieldDescription, FieldLabel } from "@core/components/ui/field";
import { Input } from "@core/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@core/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { Switch } from "@core/components/ui/switch";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { Companies } from "@peppol/api/companies";
import {
  EventDetails,
  EventRulesSummary,
  countDeliveries,
  describeRules,
  groupByRule,
  useSimulationActivity,
} from "@peppol/components/playground/simulation-details";
import { getPlayground, type PlaygroundType } from "@peppol/lib/client/playgrounds";
import {
  simulationsClient,
  type SimulationActivity,
  type SimulationEvent,
  type PlaygroundSimulation,
  type PlaygroundSimulationType,
  type SampleDocument,
  type SimulatedDeliveryOutcome,
  type SimulatedInvoiceResponseStatus,
} from "@peppol/lib/client/playground-simulations";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Check, ChevronDown, Download, FileCheck2, Play, Upload, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";

const companiesClient = rc<Companies>("v1");

type Company = { id: string; name: string };

/** A Belgian enterprise number with a valid check digit, so the sample passes validation. */
const DEFAULT_COUNTERPARTY = "0208:0750000040";

type Option<Value extends string = string> = { value: Value; label: string; description?: string };

type ApiResult = { success: true; simulation: PlaygroundSimulation } | { success: false; errors: Record<string, string[] | undefined> };

type ScenarioGroup = "incoming" | "outgoing" | "responses";

/** A simulation the page can run. The scenario decides which settings the form asks for. */
type Scenario = {
  type: PlaygroundSimulationType;
  group: ScenarioGroup;
  icon: LucideIcon;
  title: string;
  description: string;
};

/** Every setting of the form. A scenario sends only the ones it shows. */
type Settings = {
  scenario: PlaygroundSimulationType;
  companyId: string;
  counterparty: string;
  sample: SampleDocument;
  outcome: SimulatedDeliveryOutcome;
  status: SimulatedInvoiceResponseStatus;
  runRules: boolean;
};

function useScenarios(): Scenario[] {
  const { t } = useTranslation();
  return [
    {
      type: "incoming_document",
      group: "incoming",
      icon: Download,
      title: t`Invoice or credit note`,
      description: t`A supplier sends your company an invoice or credit note.`,
    },
    {
      type: "outgoing_document",
      group: "outgoing",
      icon: Upload,
      title: t`Document over Peppol`,
      description: t`You send a document and pick how its delivery ends.`,
    },
    {
      type: "invoice_response",
      group: "responses",
      icon: FileCheck2,
      title: t`Invoice Response`,
      description: t`Your customer answers the last invoice your company sent.`,
    },
  ];
}

function useScenarioGroups(): { key: ScenarioGroup; label: string }[] {
  const { t } = useTranslation();
  return [
    { key: "incoming", label: t`Incoming` },
    { key: "outgoing", label: t`Outgoing` },
    { key: "responses", label: t`Responses` },
  ];
}

function useSampleLabels(): Record<SampleDocument, string> {
  const { t } = useTranslation();
  return { invoice: t`Invoice · 3 lines`, creditNote: t`Credit note · 1 line` };
}

async function runSimulation(teamId: string, settings: Settings): Promise<ApiResult> {
  const simulations = simulationsClient[":teamId"].playground.simulations;
  const param = { teamId };
  const counterparty = settings.counterparty.trim();
  switch (settings.scenario) {
    case "incoming_document": {
      const response = await simulations["incoming-document"].$post({
        param,
        json: {
          companyId: settings.companyId,
          senderId: counterparty,
          sample: settings.sample,
          runRules: settings.runRules,
        },
      });
      return (await response.json()) as ApiResult;
    }
    case "outgoing_document": {
      const response = await simulations["outgoing-document"].$post({
        param,
        json: {
          companyId: settings.companyId,
          recipientId: counterparty,
          sample: settings.sample,
          outcome: settings.outcome,
          runRules: settings.runRules,
        },
      });
      return (await response.json()) as ApiResult;
    }
    case "invoice_response": {
      const response = await simulations["invoice-response"].$post({
        param,
        json: {
          companyId: settings.companyId,
          status: settings.status,
          runRules: settings.runRules,
        },
      });
      return (await response.json()) as ApiResult;
    }
  }
}

export default function Page() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [playground, setPlayground] = useState<PlaygroundType | null | undefined>(undefined);

  useEffect(() => {
    setPlayground(undefined);
    if (!activeTeam) return;
    let isCurrent = true;
    getPlayground(activeTeam.id).then((result) => {
      if (isCurrent) setPlayground(result);
    });
    return () => {
      isCurrent = false;
    };
  }, [activeTeam]);

  if (playground === undefined || !activeTeam) {
    return <PageTemplate breadcrumbs={[{ label: t`Playground` }]}>{null}</PageTemplate>;
  }
  // Simulations only exist in a playground: a production team has nothing to show here.
  if (!playground?.isPlayground) {
    return <Navigate to="/" replace />;
  }

  if (playground.useTestNetwork) {
    return (
      <PageTemplate
        breadcrumbs={[{ label: t`Playground` }]}
        title={t`Playground`}
        description={t`Simulate what the Peppol network does, and watch how your integration responds.`}
      >
        <div className="rounded-lg bg-muted px-5 py-4 text-sm text-muted-foreground">
          {t`This playground is connected to the Peppol test network, where documents and responses come from real test access points. Simulations are only available in a playground that is not connected to the test network.`}
        </div>
      </PageTemplate>
    );
  }
  return <SimulationsPage key={activeTeam.id} teamId={activeTeam.id} />;
}

/**
 * The classes that put the form and the history side by side once the window has
 * room for both. Side by side, the page fills the window and only the history
 * scrolls, so the form stays in view. With the side panel open that takes a wider
 * window. Written out in full for each, so Tailwind finds every class.
 */
const LAYOUTS = {
  normal: {
    page: "min-[75rem]:min-h-0 min-[75rem]:flex-1 min-[75rem]:[&>div]:min-h-0",
    main: "min-[75rem]:flex min-[75rem]:min-h-0 min-[75rem]:flex-col",
    columns: "min-[75rem]:min-h-0 min-[75rem]:flex-1 min-[75rem]:flex-row",
    form: "min-[75rem]:w-[440px] min-[75rem]:shrink-0 min-[75rem]:self-start",
    history: "min-[75rem]:min-h-0",
    list: "min-[75rem]:min-h-36 min-[75rem]:overflow-y-auto",
  },
  withPanel: {
    page: "min-[100rem]:min-h-0 min-[100rem]:flex-1 min-[100rem]:[&>div]:min-h-0",
    main: "min-[100rem]:flex min-[100rem]:min-h-0 min-[100rem]:flex-col",
    columns: "min-[100rem]:min-h-0 min-[100rem]:flex-1 min-[100rem]:flex-row",
    form: "min-[100rem]:w-[440px] min-[100rem]:shrink-0 min-[100rem]:self-start",
    history: "min-[100rem]:min-h-0",
    list: "min-[100rem]:min-h-36 min-[100rem]:overflow-y-auto",
  },
};
type Layout = (typeof LAYOUTS)["normal"];

/**
 * The simulations of a playground: the form to run one beside the history, and
 * the details of the simulation opened from the history in the side panel.
 */
function SimulationsPage({ teamId }: { teamId: string }) {
  const { t } = useTranslation();
  const history = useSimulationHistory(teamId);
  const panel = useEntityPanel({
    param: "simulation",
    visibleIds: history.simulations?.map((simulation) => simulation.id) ?? null,
  });
  const opened = history.simulations?.find((simulation) => simulation.id === panel.openId) ?? null;
  const layout = panel.isLargeScreen && opened !== null ? LAYOUTS.withPanel : LAYOUTS.normal;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Playground` }]}
      title={t`Playground`}
      description={t`Simulate what the Peppol network does, and watch how your integration responds.`}
      className={layout.page}
      mainClassName={layout.main}
      // Wide enough for a webhook body's ids on one line.
      asideClassName="w-[29rem]"
      aside={
        <EntityPanel panel={panel}>
          {opened && (
            <SimulationDetails
              key={opened.id}
              teamId={teamId}
              simulation={opened}
              onClose={() => panel.close()}
            />
          )}
        </EntityPanel>
      }
    >
      <Simulations teamId={teamId} history={history} panel={panel} layout={layout} />
    </PageTemplate>
  );
}

function Simulations({
  teamId,
  history,
  panel,
  layout,
}: {
  teamId: string;
  history: SimulationHistory;
  panel: EntityPanelController;
  layout: Layout;
}) {
  const { t } = useTranslation();
  // `null` while loading, so neither empty state shows before its answer is in.
  const [companies, setCompanies] = useState<Company[] | null>(null);

  useEffect(() => {
    let isCurrent = true;
    setCompanies(null);
    (async () => {
      const response = await companiesClient[":teamId"].companies.$get({ param: { teamId }, query: {} });
      const json = await response.json();
      if (!isCurrent || !json.success) return;
      setCompanies(json.companies.map((company) => ({ id: company.id, name: company.name })));
    })();
    return () => {
      isCurrent = false;
    };
  }, [teamId]);

  if (companies === null) return null;

  if (companies.length === 0) {
    return (
      <div className="rounded-lg bg-muted px-5 py-4 text-sm text-muted-foreground">
        {t`Add a company to this playground first: simulations act for one of its companies.`}{" "}
        <Link to="/companies" className="font-medium text-foreground underline underline-offset-4">
          {t`Companies`}
        </Link>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-6", layout.columns)}>
      <NewSimulation key={teamId} teamId={teamId} companies={companies} onDone={history.add} layout={layout} />
      <RecentSimulations teamId={teamId} history={history} panel={panel} layout={layout} />
    </div>
  );
}

type SimulationHistory = ReturnType<typeof useSimulationHistory>;

/**
 * The team's simulations, newest first, loaded a page at a time. A simulation run
 * from the page is added at the top, so the pages already loaded stay in place.
 */
function useSimulationHistory(teamId: string) {
  // `null` until the first page is in, so the empty state does not flash.
  const [simulations, setSimulations] = useState<PlaygroundSimulation[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  // Changes with the team, so a page that arrives for the previous team is dropped.
  const generationRef = useRef(0);
  const isLoadingMoreRef = useRef(false);

  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const response = await simulationsClient[":teamId"].playground.simulations.$get({
        param: { teamId },
        query: cursor ? { cursor } : {},
      });
      const json = await response.json();
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      return json;
    },
    [teamId],
  );

  const loadFirstPage = useCallback(async () => {
    const generation = ++generationRef.current;
    isLoadingMoreRef.current = false;
    setSimulations(null);
    setNextCursor(null);
    setIsLoadingMore(false);
    setError(false);
    try {
      const page = await fetchPage(null);
      if (generationRef.current !== generation) return;
      setSimulations(page.simulations);
      setNextCursor(page.nextCursor);
    } catch (cause) {
      console.error(cause);
      if (generationRef.current !== generation) return;
      setSimulations([]);
      setError(true);
    }
  }, [fetchPage]);

  useEffect(() => {
    loadFirstPage();
  }, [loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || isLoadingMoreRef.current) return;
    const generation = generationRef.current;
    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);
    setError(false);
    try {
      const page = await fetchPage(nextCursor);
      if (generationRef.current !== generation) return;
      setSimulations((current) => {
        const loaded = new Set((current ?? []).map((simulation) => simulation.id));
        return [...(current ?? []), ...page.simulations.filter((simulation) => !loaded.has(simulation.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (cause) {
      console.error(cause);
      if (generationRef.current === generation) setError(true);
    } finally {
      if (generationRef.current === generation) {
        isLoadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [fetchPage, nextCursor]);

  const add = useCallback((simulation: PlaygroundSimulation) => {
    setSimulations((current) => [simulation, ...(current ?? []).filter((loaded) => loaded.id !== simulation.id)]);
  }, []);

  return {
    simulations,
    hasMore: nextCursor !== null,
    isLoadingMore,
    error,
    loadMore,
    retry: simulations === null || simulations.length === 0 ? loadFirstPage : loadMore,
    add,
  };
}

function NewSimulation({
  teamId,
  companies,
  onDone,
  layout,
}: {
  teamId: string;
  companies: Company[];
  onDone: (simulation: PlaygroundSimulation) => void;
  layout: Layout;
}) {
  const { t } = useTranslation();
  const scenarios = useScenarios();
  const sampleLabels = useSampleLabels();
  const [settings, setSettings] = useState<Settings>(() => ({
    scenario: "outgoing_document",
    companyId: companies[0]!.id,
    counterparty: DEFAULT_COUNTERPARTY,
    sample: "invoice",
    outcome: "delivered",
    status: "acknowledged",
    runRules: true,
  }));
  const [isRunning, setIsRunning] = useState(false);
  const change = (changes: Partial<Settings>) => setSettings((current) => ({ ...current, ...changes }));
  const scenario = scenarios.find((candidate) => candidate.type === settings.scenario)!;

  const run = async () => {
    setIsRunning(true);
    try {
      const result = await runSimulation(teamId, settings);
      if (!result.success) {
        toast.error(stringifyActionFailure(result.errors));
        return;
      }
      toast.success(t`Simulation ran: ${scenario.title}`);
      onDone(result.simulation);
    } catch (error) {
      console.error(error);
      toast.error(t`The simulation failed.`);
    } finally {
      setIsRunning(false);
    }
  };

  const company = (label: string) => (
    <SelectField
      label={label}
      value={settings.companyId}
      onChange={(companyId) => change({ companyId })}
      options={companies.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
    />
  );
  const counterparty = (label: string) => (
    <FormField label={label}>
      {(id) => (
        <Input
          id={id}
          className="font-mono text-xs"
          value={settings.counterparty}
          onChange={(event) => change({ counterparty: event.target.value })}
        />
      )}
    </FormField>
  );
  const sample = (
    <SelectField
      label={t`Sample document`}
      value={settings.sample}
      onChange={(value) => change({ sample: value })}
      options={[
        { value: "invoice", label: sampleLabels.invoice },
        { value: "creditNote", label: sampleLabels.creditNote },
      ]}
    />
  );

  return (
    <Card className={cn("gap-0 py-0", layout.form)}>
      <div className="flex h-13 shrink-0 items-center border-b px-5">
        <h2 className="text-base font-title">{t`New simulation`}</h2>
      </div>
      <div className="flex flex-col gap-4 p-5">
        <FormField label={t`Scenario`} description={scenario.description} className="pb-1">
          {(id) => (
            <ScenarioPicker
              id={id}
              scenarios={scenarios}
              value={settings.scenario}
              onChange={(value) => change({ scenario: value })}
            />
          )}
        </FormField>

        {settings.scenario === "incoming_document" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              {counterparty(t`From`)}
              {company(t`To`)}
            </div>
            {sample}
          </>
        )}

        {settings.scenario === "outgoing_document" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              {company(t`From`)}
              {counterparty(t`To`)}
            </div>
            {sample}
            <SelectField
              label={t`Delivery outcome`}
              value={settings.outcome}
              onChange={(outcome) => change({ outcome })}
              options={[
                {
                  value: "delivered",
                  label: t`Delivered`,
                  description: t`The receiving access point confirms the delivery.`,
                },
                {
                  value: "transport",
                  label: t`Access point unreachable`,
                  description: t`The receiving access point cannot be reached, so the delivery fails.`,
                },
                {
                  value: "recipient_rejected",
                  label: t`Refused by the access point`,
                  description: t`The receiving access point refuses the document, so the delivery fails.`,
                },
                {
                  value: "unknown_outcome",
                  label: t`Never confirmed`,
                  description: t`No delivery confirmation arrives, so the delivery stays pending.`,
                },
              ]}
            />
          </>
        )}

        {settings.scenario === "invoice_response" && (
          <>
            {company(t`To`)}
            <SelectField
              label={t`Status`}
              value={settings.status}
              onChange={(status) => change({ status })}
              options={[
                { value: "acknowledged", label: t`Acknowledged` },
                { value: "in_process", label: t`In process` },
                { value: "under_query", label: t`Under query` },
                { value: "conditionally_accepted", label: t`Conditionally accepted` },
                { value: "rejected", label: t`Rejected` },
                { value: "accepted", label: t`Accepted` },
                { value: "paid", label: t`Paid` },
              ]}
            />
          </>
        )}
      </div>
      <CardFooter className="flex-wrap justify-between gap-3 px-5 py-4">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={settings.runRules} onCheckedChange={(runRules) => change({ runRules })} />
          {t`Run my rules and webhooks`}
        </label>
        <Button onClick={run} disabled={isRunning}>
          <Play className="size-3 fill-current" aria-hidden="true" />
          {isRunning ? t`Running…` : t`Run simulation`}
        </Button>
      </CardFooter>
    </Card>
  );
}

/** A label above a control, with an optional line below that explains the current choice. */
function FormField({
  label,
  description,
  className,
  children,
}: {
  label: string;
  description?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <Field className={cn("min-w-0 gap-1.5", className)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id)}
      {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
    </Field>
  );
}

/** A select in a form field. The description of the chosen option shows below it. */
function SelectField<Value extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: Option<Value>[];
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <FormField label={label} description={selected?.description}>
      {(id) => (
        <Select
          value={value}
          onValueChange={(next) => onChange(next as Value)}
          items={Object.fromEntries(options.map((option) => [option.value, option.label]))}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );
}

/** Picks the scenario from a searchable list, grouped by the direction of the traffic. */
function ScenarioPicker({
  id,
  scenarios,
  value,
  onChange,
}: {
  id: string;
  scenarios: Scenario[];
  value: PlaygroundSimulationType;
  onChange: (value: PlaygroundSimulationType) => void;
}) {
  const { t } = useTranslation();
  const groups = useScenarioGroups();
  const [open, setOpen] = useState(false);
  const selected = scenarios.find((scenario) => scenario.type === value)!;
  const groupLabel = (key: ScenarioGroup) => groups.find((group) => group.key === key)!.label;
  const Icon = selected.icon;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            className="flex h-11 w-full items-center gap-3 rounded-lg border border-input bg-background px-3 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
        }
      >
        <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-semibold">{selected.title}</span>
        <span className="shrink-0 text-muted-foreground">{groupLabel(selected.group)}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="w-(--anchor-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder={t`Search scenarios`} />
          <CommandList>
            <CommandEmpty>{t`No scenarios found.`}</CommandEmpty>
            {groups.map((group) => {
              const items = scenarios.filter((scenario) => scenario.group === group.key);
              if (items.length === 0) return null;
              return (
                <CommandGroup key={group.key} heading={group.label}>
                  {items.map((scenario) => {
                    const isSelected = scenario.type === value;
                    return (
                      <CommandItem
                        key={scenario.type}
                        value={scenario.title}
                        keywords={[group.label]}
                        onSelect={() => {
                          onChange(scenario.type);
                          setOpen(false);
                        }}
                        className={cn("h-control-lg", isSelected && "bg-active font-semibold")}
                      >
                        <span className="min-w-0 flex-1 truncate">{scenario.title}</span>
                        {isSelected && <Check className="size-3.5 text-primary" aria-hidden="true" />}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function RecentSimulations({
  teamId,
  history,
  panel,
  layout,
}: {
  teamId: string;
  history: SimulationHistory;
  panel: EntityPanelController;
  layout: Layout;
}) {
  const { t } = useTranslation();
  const { simulations } = history;
  const [latest, ...earlier] = simulations ?? [];

  return (
    <section className={cn("@container flex min-w-0 flex-1 flex-col gap-3", layout.history)}>
      <div className="flex h-13 shrink-0 items-center">
        <h2 className="text-base font-title">{t`Recent simulations`}</h2>
      </div>
      {simulations === null ? null : !latest ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border px-5 py-10 text-center text-sm text-muted-foreground">
          {history.error ? (
            <>
              {t`The simulations could not be loaded.`}
              <Button variant="outline" size="sm" onClick={history.retry}>
                {t`Retry`}
              </Button>
            </>
          ) : (
            t`No simulations yet. Run one to see what your integration receives.`
          )}
        </div>
      ) : (
        <>
          <div className="shrink-0">
            <LatestRun
              key={latest.id}
              teamId={teamId}
              simulation={latest}
              isOpen={panel.isOpen(latest.id)}
              onShowDetails={() => panel.toggle(latest.id)}
            />
          </div>
          {(earlier.length > 0 || history.hasMore) && (
            // Shrinks to the room left on wide screens and scrolls on its own there.
            <ul className={cn("divide-y rounded-xl border", layout.list)}>
              {earlier.map((simulation) => (
                <EarlierRun key={simulation.id} simulation={simulation} panel={panel} />
              ))}
              {(history.hasMore || history.error) && <LoadMoreRow history={history} loadedCount={simulations.length} />}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** Everything about one simulation: what it did, the events it published and what your rules did with them. */
function SimulationDetails({
  teamId,
  simulation,
  onClose,
}: {
  teamId: string;
  simulation: PlaygroundSimulation;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scenarios = useScenarios();
  const scenario = scenarios.find((candidate) => candidate.type === simulation.type)!;
  const { activity, error } = useSimulationActivity(teamId, simulation.id);
  const noRuleRan =
    activity !== null && activity.events.length > 0 && activity.events.every((event) => event.deliveries.length === 0);

  return (
    <SidePanel
      eyebrow={<SimulationOutcome simulation={simulation} />}
      title={scenario.title}
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <SimulationSubject simulation={simulation} />
          <span>
            · {t`Started`} <DateTime value={simulation.createdAt} format="eventTime" />
          </span>
        </span>
      }
      onClose={onClose}
      footer={
        (simulation.documentId || simulation.relatedDocumentId) && (
          <>
            {simulation.documentId && (
              <ButtonLink variant="outline" size="sm" render={<Link to={`/documents/${simulation.documentId}`} />}>
                {t`Open document`}
              </ButtonLink>
            )}
            {simulation.relatedDocumentId && (
              <ButtonLink
                variant="outline"
                size="sm"
                render={<Link to={`/documents/${simulation.relatedDocumentId}`} />}
              >
                {t`Open answered invoice`}
              </ButtonLink>
            )}
          </>
        )
      }
    >
      <Timeline simulation={simulation} activity={activity} error={error} detailed className="p-0" />
      {noRuleRan && (
        <div className="flex flex-col items-start gap-3 rounded-lg border px-4 py-3 text-sm text-muted-foreground">
          {t`None of your rules reacts to these events, so nothing was sent. Add a rule with a webhook to receive them.`}
          <ButtonLink variant="outline" size="sm" render={<Link to="/webhooks" />}>
            {t`Rules and webhooks`}
          </ButtonLink>
        </div>
      )}
    </SidePanel>
  );
}

/**
 * The row after the loaded simulations. It loads the next page once it scrolls
 * into view, and offers a retry when that failed.
 */
function LoadMoreRow({ history, loadedCount }: { history: SimulationHistory; loadedCount: number }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLLIElement>(null);
  const { loadMore, isLoadingMore, error } = history;

  // Observed again after every page, so a page that leaves the row in view loads the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: loadedCount restarts the observer after each page.
  useEffect(() => {
    const row = ref.current;
    if (!row || isLoadingMore || error || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [loadMore, isLoadingMore, error, loadedCount]);

  return (
    <li ref={ref} className="flex min-h-table-row items-center justify-center gap-3 px-5 py-2 text-sm text-muted-foreground">
      {error ? (
        <>
          {t`Could not load more simulations.`}
          <Button variant="outline" size="sm" onClick={history.retry}>
            {t`Retry`}
          </Button>
        </>
      ) : (
        t`Loading more...`
      )}
    </li>
  );
}

/** The last simulation, with what it did step by step. */
function LatestRun({
  teamId,
  simulation,
  isOpen,
  onShowDetails,
}: {
  teamId: string;
  simulation: PlaygroundSimulation;
  /** Whether its details are open in the side panel. */
  isOpen: boolean;
  onShowDetails: () => void;
}) {
  const { t } = useTranslation();
  const { activity, error } = useSimulationActivity(teamId, simulation.id);
  const scenarios = useScenarios();
  const scenario = scenarios.find((candidate) => candidate.type === simulation.type)!;

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b p-5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-base font-title">{scenario.title}</h3>
            <SimulationOutcome simulation={simulation} />
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <SimulationSubject simulation={simulation} />
          </div>
        </div>
        <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {t`Started`} <DateTime value={simulation.createdAt} format="eventTime" />
        </span>
      </div>
      <Timeline simulation={simulation} activity={activity} error={error} />
      <div className="flex flex-wrap items-center gap-2 pr-5 pb-5 pl-[41px]">
        <Button
          variant="outline"
          size="sm"
          onClick={onShowDetails}
          aria-expanded={isOpen}
          data-panel-row={`simulation:${simulation.id}`}
          className={cn(isOpen && "bg-active hover:bg-active")}
        >
          {t`View details`}
        </Button>
          {simulation.documentId && (
            <ButtonLink variant="outline" size="sm" render={<Link to={`/documents/${simulation.documentId}`} />}>
              {t`Open document`}
            </ButtonLink>
          )}
          {simulation.relatedDocumentId && (
            <ButtonLink variant="outline" size="sm" render={<Link to={`/documents/${simulation.relatedDocumentId}`} />}>
              {t`Open answered invoice`}
            </ButtonLink>
          )}
      </div>
    </Card>
  );
}

type Step = {
  title: ReactNode;
  description?: ReactNode;
  tone?: "normal" | "attention";
  /** `half` for a step under way, `outline` for one that has not happened yet, `unknown` for one that was skipped. */
  shape?: "filled" | "half" | "outline" | "unknown";
  /** The webhook names of the events the step publishes; each follows it as a step of its own. */
  publishes?: string[];
};

/** An event of a simulation by its webhook name, with what is known of it once the activity has loaded. */
type TimelineEvent = { key: string; name: string; event: SimulationEvent | null };

/**
 * A simulation's events: those its activity lists, then any it only names. Until
 * the activity has loaded, and for an event of an earlier simulation that no rule
 * acted on, the name is all there is.
 */
function timelineEvents(simulation: PlaygroundSimulation, activity: SimulationActivity | null): TimelineEvent[] {
  const events: TimelineEvent[] = (activity?.events ?? []).map((event) => ({
    key: event.eventId,
    name: event.webhookEventType ?? event.type,
    event,
  }));
  for (const name of simulation.webhookEvents) {
    if (!events.some((event) => event.name === name)) events.push({ key: name, name, event: null });
  }
  return events;
}

/**
 * What a simulation did, in order. Each step that published an event is followed
 * by that event, with what the team's rules did with it: one line for each rule,
 * or with `detailed` every delivery and the body a webhook receives. A simulation
 * run without the team's rules shows the events it left out in the same places.
 * `activity` is null while it loads.
 */
function Timeline({
  simulation,
  activity,
  error = null,
  detailed = false,
  className,
}: {
  simulation: PlaygroundSimulation;
  activity: SimulationActivity | null;
  error?: string | null;
  detailed?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const happened: Step[] = [];
  // What the simulation is still waiting for, after everything that happened.
  const waiting: Step[] = [];

  if (simulation.type === "incoming_document") {
    happened.push({
      title: t`Document received from the counterparty`,
      description: t`Stored as an incoming document of ${simulation.companyName}.`,
      publishes: ["document.received"],
    });
  } else if (simulation.type === "invoice_response") {
    happened.push({
      title: t`Invoice Response received from the customer`,
      description: t`Status ${simulation.outcome}, stored with the invoice it answers.`,
      tone: ATTENTION_OUTCOMES.includes(simulation.outcome) ? "attention" : "normal",
      publishes: ["document.received"],
    });
  } else if (simulation.outcome === "armed") {
    const documentNumber = detail(simulation, "documentNumber");
    waiting.push({
      title: documentNumber ? t`Waiting for the send of ${documentNumber}` : t`Waiting for your next send`,
      description: t`That send is accepted, and its delivery then fails.`,
      shape: "outline",
    });
  } else {
    happened.push({
      title: t`Document accepted and sent to the counterparty`,
      description: t`Stored as a sent document. It never leaves the playground.`,
      publishes: ["document.sent"],
    });
    const outcome = { publishes: ["document.delivery_status_changed"] };
    if (simulation.outcome === "delivered") {
      happened.push({ ...outcome, title: t`Delivered to the receiving access point` });
    } else if (simulation.outcome === "transport") {
      happened.push({
        ...outcome,
        title: t`Delivery failed`,
        description: t`The receiving access point could not be reached.`,
        tone: "attention",
      });
    } else if (simulation.outcome === "recipient_rejected") {
      happened.push({
        ...outcome,
        title: t`Delivery failed`,
        description: t`The receiving access point refused the document.`,
        tone: "attention",
      });
    } else {
      waiting.push({
        title: t`Waiting for a delivery confirmation`,
        description: t`No confirmation arrives in this simulation, so the delivery stays pending.`,
        shape: "outline",
      });
    }
  }

  const eventTitle = (name: string, note: ReactNode) => (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="font-normal text-muted-foreground">{t`Event`}</span>
      <span className="font-mono text-xs">{name}</span>
      {note && <span className="font-normal text-muted-foreground">· {note}</span>}
    </span>
  );
  // An event the step would have published, had the team's rules and webhooks run.
  const skippedEventStep = (name: string): Step => ({
    title: eventTitle(name, t`Rules and webhooks skipped`),
    shape: "unknown",
  });

  const isLoading = activity === null && !error;
  const eventStep = ({ name, event }: TimelineEvent): Step => {
    const rules = groupByRule(event?.deliveries ?? []);
    const counts = countDeliveries(event?.deliveries ?? []);
    const isKnown = !isLoading && !error;
    return {
      title: eventTitle(name, isKnown && describeRules(rules.length, t)),
      description: error ? (
        <span className="text-warning-foreground">{error}</span>
      ) : event && detailed ? (
        <EventDetails event={event} rules={rules} />
      ) : rules.length > 0 ? (
        <EventRulesSummary rules={rules} />
      ) : undefined,
      // Under way until every delivery has settled; skipped when no rule acted on it.
      shape: isLoading || counts.underWay > 0 ? "half" : rules.length === 0 ? "unknown" : "filled",
      tone: counts.failing > 0 ? "attention" : "normal",
    };
  };

  const events = timelineEvents(simulation, activity);
  const placed = new Set<string>();
  const steps: Step[] = [];
  for (const step of happened) {
    steps.push(step);
    for (const name of step.publishes ?? []) {
      const published = events.filter((event) => event.name === name && !placed.has(event.key));
      for (const event of published) {
        placed.add(event.key);
        steps.push(eventStep(event));
      }
      // Without the team's rules the event was not published; it keeps its place, marked as skipped.
      if (published.length === 0 && !simulation.runRules) steps.push(skippedEventStep(name));
    }
  }
  // An event no step is known to publish still shows, after the steps.
  steps.push(...events.filter((event) => !placed.has(event.key)).map(eventStep));
  steps.push(...waiting);

  return (
    <ol className={cn("flex flex-col px-5 pt-5 pb-1", className)}>
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the steps are a fixed list for one simulation.
        <li key={index} className="flex gap-3">
          <div className="flex w-[9px] shrink-0 flex-col items-center gap-1 pt-1.5">
            <StatusPixel shape={step.shape ?? "filled"} tone={step.tone ?? "normal"} />
            {index < steps.length - 1 && <div className="w-px grow bg-border" />}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 pb-4">
            <div className="text-sm font-medium">{step.title}</div>
            {step.description && <div className="text-sm text-muted-foreground">{step.description}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function EarlierRun({ simulation, panel }: { simulation: PlaygroundSimulation; panel: EntityPanelController }) {
  const { t } = useTranslation();
  const typeTitles: Record<PlaygroundSimulationType, string> = {
    incoming_document: t`Incoming document`,
    invoice_response: t`Invoice Response`,
    outgoing_document: t`Outgoing document`,
  };
  const rowProps = panel.rowProps(simulation.id);
  const failures: Record<string, string> = {
    transport: t`Access point unreachable`,
    recipient_rejected: t`Refused by the access point`,
    unknown_outcome: t`Never confirmed`,
  };

  let summary: string | null;
  if (simulation.type === "invoice_response") {
    summary = t`Status ${simulation.outcome}`;
  } else if (simulation.type === "incoming_document") {
    summary = detail(simulation, "senderId");
  } else {
    const documentNumber = detail(simulation, "documentNumber");
    summary =
      failures[detail(simulation, "failure") ?? simulation.outcome] ??
      (simulation.outcome === "armed" && documentNumber ? documentNumber : detail(simulation, "recipientId"));
  }

  return (
    // The whole row opens the details in the side panel; its document link opens the document.
    <li
      {...rowProps}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        panel.toggle(simulation.id);
      }}
      className={cn(
        "flex min-h-table-row items-center gap-x-4 px-5 py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        rowProps.className,
      )}
    >
      <SimulationOutcome simulation={simulation} className="w-28 shrink-0" />
      <span className="hidden w-36 shrink-0 truncate @lg:block">{typeTitles[simulation.type]}</span>
      <span className="min-w-24 flex-1 truncate">
        {simulation.documentId ? (
          <DocumentLink id={simulation.documentId} number={simulation.documentNumber} />
        ) : (
          <span className="font-mono text-xs text-muted-foreground">{t`next send`}</span>
        )}
      </span>
      {summary && (
        <span className="hidden min-w-0 truncate text-muted-foreground @2xl:block" title={summary}>
          {summary}
        </span>
      )}
      <DateTime
        value={simulation.createdAt}
        format="eventTime"
        className="min-w-16 shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums"
      />
    </li>
  );
}

/** The outcomes that ask for the user's attention: a refusal, a question or a failed delivery. */
const ATTENTION_OUTCOMES = ["RE", "UQ", "transport", "recipient_rejected"];

function SimulationOutcome({ simulation, className }: { simulation: PlaygroundSimulation; className?: string }) {
  const { t } = useTranslation();
  const labels: Record<string, string> = {
    received: t`Received`,
    delivered: t`Delivered`,
    AB: t`Acknowledged`,
    IP: t`In process`,
    UQ: t`Under query`,
    CA: t`Conditionally accepted`,
    RE: t`Rejected`,
    AP: t`Accepted`,
    PD: t`Paid`,
    armed: t`Armed`,
    transport: t`Failed`,
    recipient_rejected: t`Failed`,
    unknown_outcome: t`Pending`,
  };
  const attention = ATTENTION_OUTCOMES.includes(simulation.outcome);
  const waiting = ["armed", "unknown_outcome"].includes(simulation.outcome);
  const label = labels[simulation.outcome] ?? simulation.outcome;
  return (
    <StatusLabel
      tone={attention ? "attention" : "normal"}
      shape={waiting ? "half" : "filled"}
      className={cn("min-w-0", className)}
    >
      <span className="truncate" title={label}>
        {label}
      </span>
    </StatusLabel>
  );
}

/** What a simulation was about: its document, the sample, the counterparty and the document it answers. */
function SimulationSubject({ simulation }: { simulation: PlaygroundSimulation }) {
  const { t } = useTranslation();
  const sampleLabels = useSampleLabels();
  const sample = detail(simulation, "sample");
  const counterparty = detail(simulation, simulation.type === "incoming_document" ? "senderId" : "recipientId");
  return (
    <>
      {simulation.documentId && <DocumentLink id={simulation.documentId} number={simulation.documentNumber} />}
      {sample && sample in sampleLabels && <span>{sampleLabels[sample as SampleDocument]}</span>}
      {counterparty && (
        <>
          <span>{simulation.type === "incoming_document" ? t`from` : t`to`}</span>
          <span className="font-mono text-xs text-foreground">{counterparty}</span>
        </>
      )}
      {simulation.relatedDocumentId && (
        <>
          <span>{t`for`}</span>
          <DocumentLink id={simulation.relatedDocumentId} number={simulation.relatedDocumentNumber} />
        </>
      )}
    </>
  );
}

function DocumentLink({ id, number }: { id: string; number: string | null }) {
  return (
    <Link to={`/documents/${id}`} className="font-mono text-xs text-foreground underline-offset-4 hover:underline">
      {number ?? id}
    </Link>
  );
}

/** A text value the simulation recorded in its details, such as the counterparty. */
function detail(simulation: PlaygroundSimulation, key: string): string | null {
  const value = (simulation.details as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}
