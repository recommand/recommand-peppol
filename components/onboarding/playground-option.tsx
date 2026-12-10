import { Button } from '@core/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@core/components/ui/dropdown-menu';
import { toast } from '@core/components/ui/sonner';
import type { Team } from '@core/data/teams';
import { useTranslation } from '@core/hooks/use-translation';
import { useUserStore } from '@core/lib/user-store';
import { ChevronDown, ToyBrick } from 'lucide-react';
import { CreatePlaygroundDialog } from './create-playground-dialog';

// Admins also see teams they are not a member of.
type ListedTeam = Team & { isMember?: boolean };

/**
 * A way out of a setup step: add a playground, which needs no billing, or
 * switch to another team.
 */
export default function PlaygroundOption({ description }: { description?: string }) {
  const { t } = useTranslation();
  const teams = useUserStore((x) => x.teams);
  const activeTeam = useUserStore((x) => x.activeTeam);
  const setActiveTeam = useUserStore((x) => x.setActiveTeam);

  const otherTeams = teams.filter(
    (team: ListedTeam) => team.id !== activeTeam?.id && team.isMember !== false,
  );

  return (
    <div className="pt-8">
      <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/50 p-4 text-center">
        <div className="flex size-8 items-center justify-center rounded-full bg-muted">
          <ToyBrick className="size-4 text-muted-foreground" />
        </div>
        <div className="flex flex-col gap-1">
          <h4 className="text-sm font-medium">{t`Skip setup with a playground`}</h4>
          <p className="max-w-md text-sm text-balance text-muted-foreground">
            {description ??
              t`Create a playground to test integrations without billing requirements, or switch to an existing team.`}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <CreatePlaygroundDialog
            trigger={
              <Button variant="outline" size="sm">
                <ToyBrick />
                {t`Add playground`}
              </Button>
            }
          />
          {otherTeams.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                {t`Switch team`}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="max-h-72 min-w-56 overflow-y-auto">
                {otherTeams.map((team) => (
                  <DropdownMenuItem
                    key={team.id}
                    onClick={() => {
                      setActiveTeam(team.id);
                      toast.success(t`Switched team successfully`);
                    }}
                  >
                    <span className="truncate">{team.name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </div>
  );
}
