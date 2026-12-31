import { addCreatorAccess } from '@core/data/starting-roles';
import { teamMembers, teams } from '@core/db/schema';
import { createServerT } from '@core/lib/translations-server';
import { teamExtensions } from '@peppol/db/schema';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import type { ExtendedTeam } from '../teams';

type Transaction = PgTransaction<
  NodePgQueryResultHKT,
  Record<string, never>,
  ExtractTablesWithRelations<Record<string, never>>
>;

export async function createPlaygroundTeam(
  tx: Transaction,
  userId: string,
  teamName: string,
  teamDescription: string = 'Playground',
  useTestNetwork: boolean = false,
  language: string = 'en',
): Promise<ExtendedTeam> {
  const [newTeam] = await tx
    .insert(teams)
    .values({
      language,
      name: teamName,
      teamDescription,
    })
    .returning();

  await tx.insert(teamMembers).values({
    userId,
    teamId: newTeam.id,
  });

  await addCreatorAccess(tx, newTeam.id, userId, await createServerT(language));

  const [newExtension] = await tx
    .insert(teamExtensions)
    .values({
      id: newTeam.id,
      isPlayground: true,
      useTestNetwork,
      verificationRequirements: 'strict',
    })
    .returning();

  return {
    ...newTeam,
    ...newExtension,
  };
}
