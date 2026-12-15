// The held machines of all accounts, as the pages that pick a machine list them (static/app.js: allMachines,
// machineKey, accountTag).
import type { Account, AccountStatus, HeldMachine } from '../api/types';

/** A held machine with the account that holds it. */
export interface Held extends HeldMachine {
  account: string;
}

/** "account/session": what names a machine across accounts. */
export const machineKey = (account: string, name: string): string => `${account}/${name}`;

/** Every held machine of every account, in the order of the accounts and of the grabs. */
export function allMachines(
  accounts: readonly Account[] | null,
  statuses: Readonly<Record<string, AccountStatus>>,
): Held[] {
  return (accounts ?? []).flatMap((a) => (statuses[a.id]?.machines ?? []).map((m) => ({ ...m, account: a.id })));
}

/** The account's name next to a machine, when there is more than one account to tell apart (else ''). */
export function accountTag(accounts: readonly Account[] | null, id: string): string {
  if (!accounts || accounts.length < 2) return '';
  return accounts.find((a) => a.id === id)?.name ?? '已删除的账号';
}
