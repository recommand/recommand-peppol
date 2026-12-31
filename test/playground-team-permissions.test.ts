import { describe, expect, it } from 'bun:test';
import { teamMemberRoles, teamMembers, teamRoles, teams, userPermissions } from '@core/db/schema';
import { teamExtensions } from '@peppol/db/schema';
import { createPlaygroundTeam } from '../data/playground/create-playground-team';
// Registers the starting roles, so the team gets them also when this file runs on its own
import '../lib/permissions';

type Insert = {
  table: unknown;
  values: unknown;
};

const inserts: Insert[] = [];

const transaction = {
  // The team is new, so it has no roles yet
  select() {
    return { from: () => ({ where: async () => [] }) };
  },
  insert(table: unknown) {
    return {
      values(values: unknown) {
        inserts.push({ table, values });

        if (table === teams) {
          return {
            returning: async () => [
              {
                id: 'team_playground',
                name: 'Playground',
                teamDescription: 'Playground',
              },
            ],
          };
        }

        if (table === teamExtensions) {
          return {
            returning: async () => [
              {
                id: 'team_playground',
                isPlayground: true,
                useTestNetwork: false,
                verificationRequirements: 'strict',
              },
            ],
          };
        }

        if (table === teamRoles) {
          return { returning: async () => [{ id: `role_${(values as { name: string }).name}` }] };
        }

        return Object.assign(Promise.resolve(), { onConflictDoNothing: async () => undefined });
      },
    };
  },
};

describe('playground team creation', () => {
  it('writes the roles in the language it is given', async () => {
    inserts.length = 0;

    await createPlaygroundTeam(transaction as never, 'user_creator', 'Playground', 'Playground', false, 'nl');

    expect(inserts.find((insert) => insert.table === teams)?.values).toMatchObject({ language: 'nl' });
    const names = inserts.filter((insert) => insert.table === teamRoles).map((insert) => (insert.values as { name: string }).name);
    expect(names).toContain('Ontwikkelaar');
  });

  it('gives the creator the Administrator role and permission to manage the new team', async () => {
    inserts.length = 0;

    await createPlaygroundTeam(transaction as never, 'user_creator', 'Playground');

    expect(inserts).toContainEqual({
      table: teamMembers,
      values: {
        userId: 'user_creator',
        teamId: 'team_playground',
      },
    });
    expect(inserts).toContainEqual({
      table: teamMemberRoles,
      values: [{ assignedByUserId: null, roleId: 'role_Administrator', teamId: 'team_playground', userId: 'user_creator' }],
    });
    const permissionInsert = inserts.find((insert) => insert.table === userPermissions);
    expect(permissionInsert?.values).toEqual(
      expect.arrayContaining([
        {
          userId: 'user_creator',
          teamId: 'team_playground',
          permissionId: 'core.team.manage',
          grantedByUserId: null,
        },
      ]),
    );
  });
});
