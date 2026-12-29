import { useHasPermission } from "@core/hooks/user";
import { AsyncButton } from "@core/components/async-button";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { Companies } from "@peppol/api/companies";
import type { Company } from "@peppol/types/company";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";

const client = rc<Companies>("peppol");

export async function createVerificationSession(teamId: string, companyId: string) {
  const response = await client[":teamId"]["companies"][":companyId"]["verify"].$post({
    param: { teamId, companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error(stringifyActionFailure(json.errors));
  return { verificationUrl: json.verificationUrl, verificationLogId: json.verificationLogId };
}

/**
 * Asks for a company's verification: start it here, or copy the link for the
 * person who represents the company.
 */
export function VerificationCallout({
  teamId,
  company,
  enforced,
  className,
}: {
  teamId: string;
  company: Pick<Company, "id" | "name">;
  enforced: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const canVerify = useHasPermission("exchange.companies.write");

  const handleStart = async () => {
    try {
      const { verificationUrl } = await createVerificationSession(teamId, company.id);
      window.location.href = verificationUrl;
    } catch (error) {
      toast.error(t`Failed to create verification session: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleCopy = async () => {
    try {
      const { verificationLogId } = await createVerificationSession(teamId, company.id);
      await navigator.clipboard.writeText(`${window.location.origin}/company-verification/${verificationLogId}/verify`);
      toast.success(t`Verification link copied`);
    } catch (error) {
      toast.error(t`Failed to copy the verification link: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border bg-active p-4", className)}>
      <h3 className="text-sm font-semibold">{t`Verification needed`}</h3>
      <p className="text-sm text-foreground/80">
        {enforced
          ? t`Someone who represents ${company.name} has to confirm this registration before the company can send or receive documents on Peppol.`
          : t`Someone who represents ${company.name} has to confirm this registration. Without verification, the company will soon be deactivated.`}
      </p>
      {canVerify && (
        <div className="flex flex-wrap gap-2 pt-1">
          <AsyncButton size="sm" onClick={handleStart}>
            {t`Start verification`}
          </AsyncButton>
          <AsyncButton size="sm" variant="outline" onClick={handleCopy}>
            {t`Copy link`}
          </AsyncButton>
        </div>
      )}
    </div>
  );
}
