import { describe, expect, it } from 'bun:test';
import { getRolePermissions, getStartingRoles } from '@core/lib/permissions';
import '../lib/permissions';

// What neither Reader nor Operator gets, so only Administrator holds it among the roles a team
// starts with. A permission registered later belongs in the Operator role or in this list: the
// test below fails until it is in one of them, so what a new team's roles allow is always chosen.
const ADMINISTRATOR_ONLY = [
  'core.api_keys.delete',
  'core.api_keys.write',
  'core.rules.delete',
  'exchange.companies.delete',
  'exchange.customers.delete',
  'exchange.document_types.delete',
  'exchange.documents.delete',
  'exchange.identifiers.delete',
  'exchange.identifiers.migrate',
  'exchange.integrations.delete',
  'exchange.integrations.write',
  'exchange.labels.delete',
  'exchange.notification_email_addresses.delete',
  'exchange.reporting.submit',
  'exchange.suppliers.delete',
  'exchange.webhooks.delete',
];

const everything = () => getRolePermissions().map((permission) => permission.id).toSorted();
const role = (id: string) => getStartingRoles().find((candidate) => candidate.id === id)!;

describe('the roles a team starts with', () => {
  it('are Reader, Operator and Administrator', () => {
    expect(getStartingRoles().map((candidate) => candidate.name).toSorted()).toEqual(['Administrator', 'Operator', 'Reader']);
  });

  it('place every permission a role can hold in Operator or leave it to Administrator', () => {
    expect([...role('exchange.operator').permissionIds, ...ADMINISTRATOR_ONLY].toSorted()).toEqual(everything());
  });

  it('give Reader every permission that only reads, and Operator all of Reader', () => {
    expect(role('exchange.reader').permissionIds.toSorted()).toEqual(everything().filter((id) => id.endsWith('.read')));
    expect(role('exchange.operator').permissionIds).toEqual(expect.arrayContaining(role('exchange.reader').permissionIds));
  });

  it('give Administrator everything a role can hold, and the creator that role', () => {
    expect(role('exchange.administrator').permissionIds.toSorted()).toEqual(everything());
    expect(getStartingRoles().filter((candidate) => candidate.isGivenToCreator).map((candidate) => candidate.id)).toEqual(['exchange.administrator']);
  });

  it('never hold the permission to manage the team', () => {
    expect(getStartingRoles().flatMap((candidate) => candidate.permissionIds)).not.toContain('core.team.manage');
  });

  it('let Operator delete nothing', () => {
    expect(role('exchange.operator').permissionIds.filter((id) => id.endsWith('.delete'))).toEqual([]);
  });
});
