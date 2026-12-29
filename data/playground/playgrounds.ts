import { emitBackendEvent } from '@core/lib/backend-events';
import { getCreatorLanguage } from '@core/data/teams';
import { completedOnboardingSteps, teams } from '@core/db/schema';
import { teamExtensions } from '@peppol/db/schema';
import { db } from '@recommand/db';
import { and, eq } from 'drizzle-orm';
import type { ExtendedTeam } from '../teams';
import { createPlaygroundTeam } from './create-playground-team';
import { PEPPOL_BACKEND_EVENTS, type PlaygroundCreatedEvent } from '@peppol/lib/backend-events';
import { CORE_ONBOARDING_STEPS } from '@core/lib/onboarding-steps';

export async function getPlayground(teamId: string): Promise<ExtendedTeam | null> {
  const playgrounds = await db
    .select()
    .from(teams)
    .innerJoin(teamExtensions, eq(teams.id, teamExtensions.id))
    .where(and(eq(teamExtensions.isPlayground, true), eq(teams.id, teamId)));
  if (playgrounds.length === 0) {
    return null;
  }
  return {
    ...playgrounds[0].teams,
    ...playgrounds[0].peppol_team_extensions,
  };
}

export async function createPlayground(
  userId: string,
  teamName: string,
  teamDescription: string = 'Playground',
  useTestNetwork: boolean = false,
): Promise<ExtendedTeam> {
  const language = await getCreatorLanguage(userId);
  const res = await db.transaction(async (tx) => {
    const playground = await createPlaygroundTeam(tx, userId, teamName, teamDescription, useTestNetwork, language);
    // A playground is named when it is created. Completing the step in the same
    // transaction means a playground never exists that still asks for a name.
    await tx.insert(completedOnboardingSteps).values({
      userId,
      teamId: playground.id,
      stepId: CORE_ONBOARDING_STEPS.TEAM_NAME,
    });
    return playground;
  });

  // Lets other packages settle what a playground does not need, such as
  // onboarding steps that only apply to production teams.
  await emitBackendEvent<PlaygroundCreatedEvent>(PEPPOL_BACKEND_EVENTS.PLAYGROUND_CREATED, {
    teamId: res.id,
    userId,
  });

  return res;
}
