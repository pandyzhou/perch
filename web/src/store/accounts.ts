// What the pages do with accounts (static/app.js: accApi, accountName, selectAccount, manageAccount, addAccount).
// The 账号 tab shows the account `current` of the store; other pages send the user there with manageAccount().
import { api } from '../api/client';
import type { Account, AccountAdded } from '../api/types';
import { navigate } from '../router';
import { promptDialog } from './dialogs';
import { setAccounts, toast, usePanel } from './panel';

/** API path of an account, e.g. accApi(id, '/task/start'). */
export function accApi(id: string, sub: string): string {
  return `/api/accounts/${encodeURIComponent(id)}${sub}`;
}

/** The name of an account, or the words for one that is gone. */
export function accountName(accounts: readonly Account[] | null, id: string | null): string {
  return accounts?.find((a) => a.id === id)?.name ?? '已删除的账号';
}

/** The account the 账号 tab is about, null while the list is not known. */
export function currentAccount(accounts: readonly Account[] | null, current: string | null): Account | null {
  return accounts?.find((a) => a.id === current) ?? null;
}

/** Remember the account in this browser: the one shown at the next start. */
export function rememberAccount(id: string): void {
  try { localStorage.setItem('cg-account', id); } catch { /* no storage */ }
}

/** Show another account in the 账号 tab (the tab loads its login by itself when `current` changes). */
export function selectAccount(id: string | null): void {
  if (!id || id === usePanel.getState().current) return;
  usePanel.setState({ current: id });
  rememberAccount(id);
}

/** Open the 账号 tab on an account (from its row on the 状态 page, or after adding one). */
export function manageAccount(id: string): void {
  selectAccount(id);
  navigate('#credentials');
}

/** 「+ 添加账号」: ask for a name, make the account, and open the 账号 tab on it. */
export async function addAccount(): Promise<void> {
  const name = await promptDialog('添加账号', { placeholder: '账号名称' });
  if (!name) return;
  const r = await api<AccountAdded>('POST', '/api/accounts', { name });
  setAccounts(r.accounts);
  manageAccount(r.id);
  toast('账号已添加，请登录这个账号的 Google 账号', 'success');
}
