import { useState, type ReactNode } from "react";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam } from "@core/hooks/user";
import { useUserStore } from "@core/lib/user-store";
import { createPlayground } from "@peppol/lib/client/playgrounds";
import { useTranslation } from "@core/hooks/use-translation";

interface PlaygroundOptionProps {
  /**
   * Renders the control that proceeds with a playground. Receives the function
   * that does it, and whether it is under way.
   */
  trigger: (proceed: () => Promise<void>, isProceeding: boolean) => ReactNode;
}

/**
 * Lets someone who is not ready to pay go on with a playground instead. The
 * team being set up is left as it is, so its plan and billing details can be
 * entered later; a new playground with the same name is created and becomes
 * the active team. A playground skips the plan and billing steps, so the
 * onboarding goes on with the steps that remain for it.
 */
export default function PlaygroundOption({ trigger }: PlaygroundOptionProps) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const fetchUser = useUserStore((x) => x.fetchUser);
  const setActiveTeam = useUserStore((x) => x.setActiveTeam);
  const [isProceeding, setIsProceeding] = useState(false);

  const proceed = async () => {
    if (isProceeding || !activeTeam) return;

    setIsProceeding(true);
    try {
      const response = await createPlayground(activeTeam.name, false);
      if (!response.success) {
        toast.error(stringifyActionFailure(response.errors));
        return;
      }

      // Refresh the user so the playground and its completed steps are known
      // before it becomes the active team.
      await fetchUser();
      setActiveTeam(response.playground.id);
    } catch (error) {
      toast.error(t`Failed to create playground`);
      console.error(error);
    } finally {
      setIsProceeding(false);
    }
  };

  return <>{trigger(proceed, isProceeding)}</>;
}
