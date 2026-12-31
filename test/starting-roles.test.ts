import { describe, expect, it } from 'bun:test';
import { parseCSV } from '@core/lib/translations-server';
import { getRolePermissions, getStartingRoles } from '@core/lib/permissions';
import '../lib/permissions';

const everything = () =>
  getRolePermissions()
    .map((permission) => permission.id)
    .filter((id) => !id.startsWith('admin.'))
    .toSorted();
const roles = () => getStartingRoles().filter((candidate) => candidate.id.startsWith('exchange.'));
const role = (id: string) => roles().find((candidate) => candidate.id === id)!;

describe('the roles a team starts with', () => {
  it('are named after what someone does', () => {
    expect(roles().map((candidate) => candidate.name).toSorted()).toEqual(['Administrator', 'Developer', 'Support agent']);
  });

  it('give Administrator everything a role can hold, and the creator that role', () => {
    expect(role('exchange.administrator').permissionIds).toEqual(expect.arrayContaining(everything()));
    expect(getStartingRoles().filter((candidate) => candidate.isGivenToCreator).map((candidate) => candidate.id)).toEqual(['exchange.administrator']);
  });

  it('give Developer everything an integration may need, as an API key holds no more than its creator', () => {
    expect(role('exchange.developer').permissionIds.toSorted()).toEqual(everything());
  });

  it('let Support agent change only labels and what is read, and see nothing that shows secrets', () => {
    const { permissionIds } = role('exchange.support_agent');

    expect(permissionIds.filter((id) => !id.endsWith('.read')).toSorted()).toEqual(['exchange.documents.mark_as_read', 'exchange.documents.write']);
    const withSecrets = ['core.api_keys.read', 'core.rules.read', 'exchange.integrations.read', 'exchange.webhooks.read'];
    expect(permissionIds.filter((id) => withSecrets.includes(id))).toEqual([]);
  });

  it('never hold the permission to manage the team', () => {
    expect(getStartingRoles().flatMap((candidate) => candidate.permissionIds)).not.toContain('core.team.manage');
  });

  it.each(['de', 'fr', 'nl'])('are translated to %s', async (language) => {
    const translations = parseCSV(await Bun.file(new URL(`../translations/${language}.csv`, import.meta.url)).text());

    const texts = roles().flatMap((candidate) => [candidate.name, candidate.description]);
    expect(texts.filter((text) => !translations.has(text))).toEqual([]);
  });
});
