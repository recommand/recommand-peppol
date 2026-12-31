import { ButtonLink } from "@core/components/ui/button";
import { useTranslation } from "@core/hooks/use-translation";
import { Link } from "react-router-dom";

/** Next to a member's own notifications: where the other messages about documents are set up. */
export function NotificationPointers() {
  const { t } = useTranslation();
  const pointers = [
    {
      description: t`Emails about each incoming or outgoing document are set per company, and can go to any address.`,
      label: t`Open companies`,
      title: t`An email for every document`,
      to: "/companies",
    },
    {
      description: t`Create a rule with a webhook action to send events to another tool.`,
      label: t`Open rules and webhooks`,
      title: t`Slack, Teams or a ticketing tool`,
      to: "/webhooks",
    },
  ];

  return (
    <section className="flex flex-col divide-y rounded-lg bg-muted px-5">
      {pointers.map(({ description, label, title, to }) => (
        <div key={to} className="flex flex-col items-start gap-1 py-4">
          <h2 className="text-sm font-title">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
          <ButtonLink className="px-0" render={<Link to={to} />} size="sm" variant="link">
            {label}
          </ButtonLink>
        </div>
      ))}
    </section>
  );
}
