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
  type SimulatedDeliveryFailure,
  type SimulatedInvoiceResponseStatus,
} from "@peppol/lib/client/playground-simulations";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Download, FileCheck2, MessageSquareReply, Unplug, type LucideIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";

const companiesClient = rc<Companies>("v1");

type Company = { id: string; name: string };

/** A Belgian enterprise number with a valid check digit, so the sample passes validation. */
const DEFAULT_COUNTERPARTY = "0208:0750000040";

type Settings = {
  companyId: string;
  senderId: string;
  sample: SampleDocument;
  runRules: boolean;
};

type ApiResult = { success: true; simulation: PlaygroundSimulation } | { success: false; errors: Record<string, string[] | undefined> };

type SimulationDefinition = {
  type: PlaygroundSimulationType;
  icon: LucideIcon;
  title: string;
  description: string;
  options?: { value: string; label: string }[];
  successMessage?: string;
  run: (teamId: string, settings: Settings, option: string | null) => Promise<ApiResult>;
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
    senderId: DEFAULT_COUNTERPARTY,
    sample: "invoice",
    runRules: true,
  });

  const loadSimulations = useCallback(async () => {
    const response = await simulationsClient[":teamId"].playground.simulations.$get({ param: { teamId } });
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

  const definitions: SimulationDefinition[] = [
    {
      type: "incoming_document",
      icon: Download,
      title: t`Incoming document`,
      description: t`A supplier sends a document to your playground company. It arrives like one from the network and fires document.received.`,
      run: async (teamId, settings) => {
        const response = await simulationsClient[":teamId"].playground.simulations["incoming-document"].$post({
          param: { teamId },
          json: {
            companyId: settings.companyId,
            senderId: settings.senderId.trim(),
            sample: settings.sample,
            runRules: settings.runRules,
          },
        });
        return (await response.json()) as ApiResult;
      },
    },
    {
      type: "message_level_response",
      icon: MessageSquareReply,
      title: t`Message Level Response`,
      description: t`The receiving access point answers the company's last sent document with an MLR: accepted, or rejected with rule codes.`,
      options: [
        { value: "AP", label: t`Accepted` },
        { value: "RE", label: t`Rejected · BR-CO-15` },
      ],
      run: async (teamId, settings, option) => {
        const response = await simulationsClient[":teamId"].playground.simulations["message-level-response"].$post({
          param: { teamId },
          json: { companyId: settings.companyId, responseCode: option as "AP" | "RE", runRules: settings.runRules },
        });
        return (await response.json()) as ApiResult;
      },
    },
    {
      type: "invoice_response",
      icon: FileCheck2,
      title: t`Invoice Response`,
      description: t`Your customer answers the company's last sent invoice with an Invoice Response in the status you pick.`,
      options: [
        { value: "acknowledged", label: t`Acknowledged` },
        { value: "in_process", label: t`In process` },
        { value: "under_query", label: t`Under query` },
        { value: "conditionally_accepted", label: t`Conditionally accepted` },
        { value: "rejected", label: t`Rejected` },
        { value: "accepted", label: t`Accepted` },
        { value: "paid", label: t`Paid` },
      ],
      run: async (teamId, settings, option) => {
        const response = await simulationsClient[":teamId"].playground.simulations["invoice-response"].$post({
          param: { teamId },
          json: {
            companyId: settings.companyId,
            status: option as SimulatedInvoiceResponseStatus,
            runRules: settings.runRules,
          },
        });
        return (await response.json()) as ApiResult;
      },
    },
    {
      type: "delivery_failure",
      icon: Unplug,
      title: t`Delivery failure`,
      description: t`The company's next send fails at the receiving access point, so you can test alerts and retries end to end.`,
      options: [
        { value: "transport", label: t`Access point unreachable` },
        { value: "recipient_rejected", label: t`Refused by the recipient` },
        { value: "unknown_outcome", label: t`Outcome never confirmed` },
      ],
      successMessage: t`The company's next send will fail.`,
      run: async (teamId, settings, option) => {
        const response = await simulationsClient[":teamId"].playground.simulations["delivery-failure"].$post({
          param: { teamId },
          json: { companyId: settings.companyId, failure: option as SimulatedDeliveryFailure },
        });
        return (await response.json()) as ApiResult;
      },
    },
  ];

  const sampleLabels: Record<SampleDocument, string> = {
    invoice: t`Invoice · 3 lines`,
    creditNote: t`Credit note · 1 line`,
  };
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
            value={settings.senderId}
            onChange={(event) => setSettings({ ...settings, senderId: event.target.value })}
            aria-label={t`Counterparty`}
          />
        </Field>
        <Field label={t`Sample document`} className="min-w-56">
          <Select
            value={settings.sample}
            onValueChange={(sample) => setSettings({ ...settings, sample: sample as SampleDocument })}
            items={sampleLabels}
          >
            <SelectTrigger className="w-full bg-background" aria-label={t`Sample document`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(sampleLabels) as SampleDocument[]).map((sample) => (
                <SelectItem key={sample} value={sample}>
                  {sampleLabels[sample]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Switch
            checked={settings.runRules}
            onCheckedChange={(runRules) => setSettings({ ...settings, runRules })}
          />
          {t`Run my rules and webhooks`}
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {definitions.map((definition) => (
          <SimulationCard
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

function SimulationCard({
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
  const [option, setOption] = useState<string | null>(definition.options?.[0]?.value ?? null);
  const [isRunning, setIsRunning] = useState(false);
  const Icon = definition.icon;
  const optionLabels = Object.fromEntries((definition.options ?? []).map((item) => [item.value, item.label]));

  const run = async () => {
    setIsRunning(true);
    try {
      const result = await definition.run(teamId, settings, option);
      if (!result.success) {
        toast.error(stringifyActionFailure(result.errors));
        return;
      }
      toast.success(definition.successMessage ?? t`Simulation ran: ${definition.title}`);
      await onDone();
    } catch (error) {
      console.error(error);
      toast.error(t`The simulation failed.`);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card px-5 py-4">
      <div className="flex items-center gap-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="flex-1 text-base font-semibold">{definition.title}</h2>
        {definition.options && (
          <Select value={option} onValueChange={(next) => setOption(next as string)} items={optionLabels}>
            <SelectTrigger size="sm" aria-label={t`Outcome`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {definition.options.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button size="sm" variant="outline" onClick={run} disabled={isRunning || !settings.companyId}>
          {isRunning ? t`Running…` : t`Run simulation`}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{definition.description}</p>
    </section>
  );
}

function RecentSimulations({ simulations }: { simulations: PlaygroundSimulation[] }) {
  const { t, language } = useTranslation();
  const typeTitles: Record<PlaygroundSimulationType, string> = {
    incoming_document: t`Incoming document`,
    message_level_response: t`Message Level Response`,
    invoice_response: t`Invoice Response`,
    delivery_failure: t`Delivery failure`,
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
    accepted: t`Accepted`,
    rejected: t`Rejected`,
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
  const attention = ["rejected", "RE", "UQ", "transport", "recipient_rejected"].includes(simulation.outcome);
  const waiting = ["armed", "unknown_outcome"].includes(simulation.outcome);
  return (
    <StatusLabel tone={attention ? "attention" : "normal"} shape={waiting ? "half" : "filled"}>
      {labels[simulation.outcome] ?? simulation.outcome}
    </StatusLabel>
  );
}

function SimulationSubject({ simulation }: { simulation: PlaygroundSimulation }) {
  const { t } = useTranslation();
  const summary =
    typeof simulation.details.summary === "string" ? simulation.details.summary : simulation.companyName;
  const parts: ReactNode[] = [];
  if (simulation.documentId) {
    parts.push(
      <Link
        key="document"
        to={`/documents/${simulation.documentId}`}
        className="text-foreground underline-offset-4 hover:underline"
      >
        {simulation.documentNumber ?? (simulation.type === "message_level_response" ? t`MLR` : simulation.documentId)}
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
