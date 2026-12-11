import { useTranslation } from '@core/hooks/use-translation';
import { useMenuItemActions } from '@core/lib/menu-store';
import { CreatePlaygroundDialog } from '@peppol/components/onboarding/create-playground-dialog';
import { ToyBrick } from 'lucide-react';
import { useEffect, useState } from 'react';

/** "Add playground" in the team switcher, with the dialog it opens. */
export default function AddPlayground() {
  const { t } = useTranslation();
  const { registerMenuItem } = useMenuItemActions();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    registerMenuItem({
      id: 'team.add-playground',
      title: t`Add playground`,
      description: t`Test the API without billing`,
      icon: ToyBrick,
      onClick: () => {
        setIsOpen(true);
      },
    });
  }, [registerMenuItem, t]);

  return <CreatePlaygroundDialog open={isOpen} onOpenChange={setIsOpen} allowTestNetwork />;
}
