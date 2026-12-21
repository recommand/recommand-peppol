import { PageTemplate } from "@core/components/page-template";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { Switch } from "@core/components/ui/switch";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { Companies } from "@peppol/api/companies";
import { getPlayground, type PlaygroundType } from "@peppol/lib/client/playgrounds";
import {
  simulationsClient,
  type PlaygroundSimulation,
  type PlaygroundSimulationType,
  type SampleDocument,
  type SimulatedDeliveryOutcome,
  type SimulatedInvoiceResponseStatus,
} from "@peppol/lib/client/playground-simulations";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Download, FileCheck2, Upload, type LucideIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";

const companiesClient = rc<Companies>("v1");

type Company = { id: string; name: string };

/** A Belgian enterprise number with a valid check digit, so the sample passes validation. */
const DEFAULT_COUNTERPARTY = "0208:0750000040";

type Settings = {
  companyId: string;
  counterparty: string;
  runRules: boolean;
};

type Option = { value: string; label: string };

/** A choice only one simulation makes, such as its sample document. */
type Choice = { key: string; label: string; options: Option[]; className?: string };

type ApiResult = { success: true; simulation: PlaygroundSimulation } | { success: false; errors: Record<string, string[] | undefined> };

type SimulationDefinition = {
  type: PlaygroundSimulationType;
  icon: LucideIcon;
  title: string;
  description: string;
  choices: Choice[];
  run: (teamId: string, settings: Settings, choices: Record<string, string>) => Promise<ApiResult>;
};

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

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Playground` }]}
      title={t`Playground`}
      description={t`Simulate what the network does to your integration, without the network`}
    >
      {playground.useTestNetwork ? (
        <div className="rounded-lg bg-muted px-5 py-4 text-sm text-muted-foreground">
          {t`This playground is connected to the Peppol test network, where documents and responses come from real test access points. Simulations are only available in a playground that is not connected to the test network.`}
        </div>
      ) : (
        <Simulations teamId={activeTeam.id} />
      )}
    </PageTemplate>
  );
}

function Simulations({ teamId }: { teamId: string }) {
  const { t } = useTranslation();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [simulations, setSimulations] = useState<PlaygroundSimulation[]>([]);
  const [settings, setSettings] = useState<Settings>({
    companyId: "",
    counterparty: DEFAULT_COUNTERPARTY,
    runRules: true,
  });

  const loadSimulations = useCallback(async () => {
    const response = await simulationsClient[":teamId"].playground.simulations.$get({ param: { teamId }, query: {} });
    const json = await response.json();
    if (json.success) setSimulations(json.simulations);
  }, [teamId]);

  useEffect(() => {
    let isCurrent = true;
    (async () => {
      const response = await companiesClient[":teamId"].companies.$get({ param: { teamId }, query: {} });
      const json = await response.json();
      if (!isCurrent || !json.success) return;
      const list: Company[] = json.companies.map((company) => ({ id: company.id, name: company.name }));
      setCompanies(list);
      setSettings((current) => (current.companyId || !list[0] ? current : { ...current, companyId: list[0].id }));
    })();
    loadSimulations();
    return () => {
      isCurrent = false;
    };
  }, [teamId, loadSimulations]);

  const sampleChoice: Choice = {
    key: "sample",
    label: t`Sample document`,
    className: "w-full sm:w-48",
    options: [
      { value: "invoice", label: t`Invoice · 3 lines` },
      { value: "creditNote", label: t`Credit note · 1 line` },
    ],
  };

  const definitions: SimulationDefinition[] = [
    {
      type: "incoming_document",
      icon: Download,
      title: t`Incoming document`,
      description: t`The counterparty sends an invoice or credit note to your playground company. It arrives like one from the network and fires document.received.`,
      choices: [sampleChoice],
      run: async (teamId, settings, choices) => {
        const response = await simulationsClient[":teamId"].playground.simulations["incoming-document"].$post({
          param: { teamId },
          json: {
            companyId: settings.companyId,
            senderId: settings.counterparty.trim(),
            sample: choices.sample as SampleDocument,
            runRules: settings.runRules,
          },
        });
        return (await response.json()) as ApiResult;
      },
    },
    {
      type: "outgoing_document",
      icon: Upload,
      title: t`Outgoing document`,
      description: t`Your playground company sends a document to the counterparty, and its delivery ends the way you pick. A delivered or failed delivery fires document.delivery_status_changed.`,
      choices: [
        sampleChoice,
        {
          key: "outcome",
          label: t`Delivery outcome`,
          className: "w-full sm:w-60",
          options: [
            { value: "delivered", label: t`Delivered` },
            { value: "transport", label: t`Access point unreachable` },
            { value: "recipient_rejected", label: t`Refused by the access point` },
            { value: "unknown_outcome", label: t`Never confirmed` },
          ],
        },
      ],
      run: async (teamId, settings, choices) => {
        const response = await simulationsClient[":teamId"].playground.simulations["outgoing-document"].$post({
          param: { teamId },
          json: {
            companyId: settings.companyId,
            recipientId: settings.counterparty.trim(),
            sample: choices.sample as SampleDocument,
            outcome: choices.outcome as SimulatedDeliveryOutcome,
            runRules: settings.runRules,
          },
        });
        return (await response.json()) as ApiResult;
      },
    },
    {
      type: "invoice_response",
      icon: FileCheck2,
      title: t`Invoice Response`,
      description: t`Your customer answers your company's last delivered invoice with an Invoice Response in the status you pick.`,
      choices: [
        {
          key: "status",
          label: t`Status`,
          className: "w-full sm:w-48",
          options: [
            { value: "acknowledged", label: t`Acknowledged` },
            { value: "in_process", label: t`In process` },
            { value: "under_query", label: t`Under query` },
            { value: "conditionally_accepted", label: t`Conditionally accepted` },
            { value: "rejected", label: t`Rejected` },
            { value: "accepted", label: t`Accepted` },
            { value: "paid", label: t`Paid` },
          ],
        },
      ],
      run: async (teamId, settings, choices) => {
        const response = await simulationsClient[":teamId"].playground.simulations["invoice-response"].$post({
          param: { teamId },
          json: {
            companyId: settings.companyId,
            status: choices.status as SimulatedInvoiceResponseStatus,
            runRules: settings.runRules,
          },
        });
        return (await response.json()) as ApiResult;
      },
    },
  ];

  const companyLabels = Object.fromEntries(companies.map((company) => [company.id, company.name]));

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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-muted px-5 py-4">
        <Field label={t`Playground company`} className="min-w-56 flex-1">
          <Select
            value={settings.companyId}
            onValueChange={(companyId) => setSettings({ ...settings, companyId: companyId as string })}
            items={companyLabels}
          >
            <SelectTrigger className="w-full bg-background" aria-label={t`Playground company`}>
              <SelectValue />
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
        <Field label={t`Counterparty`} className="min-w-48">
          <Input
            className="bg-background font-mono"
            value={settings.counterparty}
            onChange={(event) => setSettings({ ...settings, counterparty: event.target.value })}
            aria-label={t`Counterparty`}
          />
        </Field>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Switch
            checked={settings.runRules}
            onCheckedChange={(runRules) => setSettings({ ...settings, runRules })}
          />
          {t`Run my rules and webhooks`}
        </label>
      </div>

      <div className="@container flex flex-col gap-3">
        {definitions.map((definition) => (
          <SimulationRow
            key={definition.type}
            definition={definition}
            teamId={teamId}
            settings={settings}
            onDone={loadSimulations}
          />
        ))}
      </div>

      <RecentSimulations simulations={simulations} />
    </div>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</span>
      {children}
    </div>
  );
}

function SimulationRow({
  definition,
  teamId,
  settings,
  onDone,
}: {
  definition: SimulationDefinition;
  teamId: string;
  settings: Settings;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(definition.choices.map((choice) => [choice.key, choice.options[0]!.value])),
  );
  const [isRunning, setIsRunning] = useState(false);
  const Icon = definition.icon;

  const run = async () => {
    setIsRunning(true);
    try {
      const result = await definition.run(teamId, settings, choices);
      if (!result.success) {
        toast.error(stringifyActionFailure(result.errors));
        return;
      }
      toast.success(t`Simulation ran: ${definition.title}`);
      await onDone();
    } catch (error) {
      console.error(error);
      toast.error(t`The simulation failed.`);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-6 @5xl:flex-row @5xl:items-end @5xl:justify-between @5xl:gap-12">
      <div className="flex min-w-0 flex-col gap-1.5 @5xl:flex-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {definition.title}
        </h2>
        <p className="max-w-xl text-sm text-muted-foreground">{definition.description}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3 @5xl:shrink-0 @5xl:flex-nowrap">
        {definition.choices.map((choice) => (
          <Field key={choice.key} label={choice.label} className={choice.className}>
            <Select
              value={choices[choice.key]}
              onValueChange={(value) => setChoices({ ...choices, [choice.key]: value as string })}
              items={Object.fromEntries(choice.options.map((option) => [option.value, option.label]))}
            >
              <SelectTrigger className="w-full" aria-label={choice.label}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choice.options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ))}
        <Button variant="outline" onClick={run} disabled={isRunning || !settings.companyId}>
          {isRunning ? t`Running…` : t`Run simulation`}
        </Button>
      </div>
    </section>
  );
}

function RecentSimulations({ simulations }: { simulations: PlaygroundSimulation[] }) {
  const { t, language } = useTranslation();
  const typeTitles: Record<PlaygroundSimulationType, string> = {
    incoming_document: t`Incoming document`,
    invoice_response: t`Invoice Response`,
    outgoing_document: t`Outgoing document`,
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t`Recent simulations`}</h2>
        <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t`Playground data never reaches the Peppol network`}
        </span>
      </div>
      {simulations.length === 0 ? (
        <div className="rounded-lg border px-5 py-6 text-center text-sm text-muted-foreground">
          {t`No simulations yet. Run one above to see what your integration receives.`}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {simulations.map((simulation) => (
            <li
              key={simulation.id}
              className="grid grid-cols-[7rem_11rem_1fr] items-center gap-x-4 gap-y-1 px-5 py-3 text-sm lg:grid-cols-[7rem_11rem_1fr_1fr_auto]"
            >
              <SimulationOutcome simulation={simulation} />
              <span>{typeTitles[simulation.type]}</span>
              <span className="truncate font-mono text-xs text-muted-foreground">
                <SimulationSubject simulation={simulation} />
              </span>
              <span className="col-span-3 truncate font-mono text-xs text-muted-foreground lg:col-span-1">
                {simulation.webhookEvents.length > 0
                  ? simulation.webhookEvents.join(", ")
                  : simulation.runRules
                    ? t`no events`
                    : t`rules and webhooks skipped`}
              </span>
              <time className="hidden text-xs tabular-nums text-muted-foreground lg:block" dateTime={simulation.createdAt}>
                {new Date(simulation.createdAt).toLocaleTimeString(language)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SimulationOutcome({ simulation }: { simulation: PlaygroundSimulation }) {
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
  const attention = ["RE", "UQ", "transport", "recipient_rejected"].includes(simulation.outcome);
  const waiting = ["armed", "unknown_outcome"].includes(simulation.outcome);
  return (
    <StatusLabel tone={attention ? "attention" : "normal"} shape={waiting ? "half" : "filled"}>
      {labels[simulation.outcome] ?? simulation.outcome}
    </StatusLabel>
  );
}

function SimulationSubject({ simulation }: { simulation: PlaygroundSimulation }) {
  const { t } = useTranslation();
  const details = simulation.details as Record<string, unknown>;
  const failures: Record<string, string> = {
    transport: t`access point unreachable`,
    recipient_rejected: t`refused by the access point`,
    unknown_outcome: t`never confirmed`,
  };
  const failure = typeof details.failure === "string" ? details.failure : simulation.outcome;
  const summary =
    simulation.type === "outgoing_document"
      ? [
          typeof details.recipientId === "string" ? details.recipientId : null,
          failures[failure] ?? null,
          simulation.outcome === "armed"
            ? typeof details.documentNumber === "string"
              ? t`for ${details.documentNumber}`
              : t`next send`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : typeof details.summary === "string"
        ? details.summary
        : simulation.companyName;
  const parts: ReactNode[] = [];
  if (simulation.documentId) {
    parts.push(
      <Link
        key="document"
        to={`/documents/${simulation.documentId}`}
        className="text-foreground underline-offset-4 hover:underline"
      >
        {simulation.documentNumber ?? simulation.documentId}
      </Link>,
    );
  }
  parts.push(summary);
  if (simulation.relatedDocumentId) {
    parts.push(
      <span key="related">
        {t`for`}{" "}
        <Link to={`/documents/${simulation.relatedDocumentId}`} className="text-foreground underline-offset-4 hover:underline">
          {simulation.relatedDocumentNumber ?? simulation.relatedDocumentId}
        </Link>
      </span>,
    );
  }
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && " · "}
          {part}
        </Fragment>
      ))}
    </>
  );
}
