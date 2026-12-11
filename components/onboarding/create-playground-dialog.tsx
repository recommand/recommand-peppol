import { FormDialog } from '@core/components/form-dialog';
import { FormField } from '@core/components/form-section';
import { Checkbox } from '@core/components/ui/checkbox';
import { Input } from '@core/components/ui/input';
import { Label } from '@core/components/ui/label';
import { toast } from '@core/components/ui/sonner';
import { useTranslation } from '@core/hooks/use-translation';
import { useUserStore } from '@core/lib/user-store';
import { createPlayground } from '@peppol/lib/client/playgrounds';
import { stringifyActionFailure } from '@recommand/lib/utils';
import { type ReactElement, useState } from 'react';

/**
 * Creates a playground team and switches to it. `allowTestNetwork` offers the
 * choice to connect it to the Peppol test network, which cannot be changed
 * afterwards.
 */
export function CreatePlaygroundDialog({
  trigger,
  open,
  onOpenChange,
  allowTestNetwork = false,
}: {
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  allowTestNetwork?: boolean;
}) {
  const { t } = useTranslation();
  const fetchUser = useUserStore((x) => x.fetchUser);
  const setActiveTeam = useUserStore((x) => x.setActiveTeam);
  const [name, setName] = useState('');
  const [useTestNetwork, setUseTestNetwork] = useState(false);

  const handleSubmit = async () => {
    const response = await createPlayground(name.trim(), allowTestNetwork && useTestNetwork);
    if (!response.success) throw new Error(stringifyActionFailure(response.errors));
    // The new team, and the onboarding steps it skips, come with the user.
    await fetchUser();
    setActiveTeam(response.playground.id);
    toast.success(t`Playground created successfully`);
  };

  return (
    <FormDialog
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onClosed={() => {
        setName('');
        setUseTestNetwork(false);
      }}
      size="sm"
      title={t`Add playground`}
      description={t`Create a new playground to test your Peppol API integrations.`}
      submitLabel={t`Create playground`}
      canSubmit={name.trim() !== ''}
      onSubmit={handleSubmit}
    >
      <FormField label={t`Playground name`} htmlFor="playground-name">
        {/* No autoFocus: the dialog focuses its first field itself once it is open. An input
            that takes the focus while it mounts makes the dialog skip that, and the team
            panel the dialog is opened from then hands the focus back to its own button. */}
        <Input
          id="playground-name"
          required
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      {allowTestNetwork && (
        <div className="flex items-start gap-3">
          <Checkbox
            id="playground-test-network"
            checked={useTestNetwork}
            onCheckedChange={(checked) => setUseTestNetwork(checked === true)}
            aria-describedby="playground-test-network-help"
          />
          <div className="flex flex-col gap-1">
            <Label htmlFor="playground-test-network" className="cursor-pointer">
              {t`Use Peppol test network`}
            </Label>
            <p id="playground-test-network-help" className="text-xs text-muted-foreground">
              {t`When checked, you are able to send and receive documents over the Peppol Test Network, allowing communication with external Peppol participants. Do not enable this setting if you are not sure what you are doing. This setting cannot be changed after playground creation.`}
            </p>
          </div>
        </div>
      )}
    </FormDialog>
  );
}
