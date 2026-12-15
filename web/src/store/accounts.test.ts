import { beforeEach, expect, test, vi } from 'vitest';
import type { Account } from '../api/types';
import { accApi, accountName, addAccount, currentAccount, manageAccount, selectAccount } from './accounts';
import { settleDialog, useDialogs } from './dialogs';
import { initialState, setAccounts, usePanel } from './panel';

const acc = (id: string, name = id, is_default = false): Account => ({ id, name, auth_mode: 'oauth2', is_default });

beforeEach(() => {
  usePanel.setState(initialState());
  useDialogs.setState({ list: [] });
  vi.unstubAllGlobals();
});

test('accApi quotes the id', () => {
  expect(accApi('a b', '/credentials')).toBe('/api/accounts/a%20b/credentials');
  expect(accApi('x', '')).toBe('/api/accounts/x');
});

test('accountName and currentAccount', () => {
  const list = [acc('a', '甲'), acc('b', '乙', true)];
  expect(accountName(list, 'b')).toBe('乙');
  expect(accountName(list, 'gone')).toBe('已删除的账号');
  expect(accountName(null, 'a')).toBe('已删除的账号');
  expect(currentAccount(list, 'a')?.name).toBe('甲');
  expect(currentAccount(list, 'x')).toBeNull();
  expect(currentAccount(null, 'a')).toBeNull();
});

test('selectAccount changes the current account and remembers it; the same one or none changes nothing', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
  setAccounts([acc('a'), acc('b')]);
  expect(usePanel.getState().current).toBe('a');
  selectAccount('a');
  expect(store.size).toBe(0);
  selectAccount(null);
  expect(usePanel.getState().current).toBe('a');
  selectAccount('b');
  expect(usePanel.getState().current).toBe('b');
  expect(store.get('cg-account')).toBe('b');
});

test('manageAccount selects the account and goes to the 账号 tab', () => {
  const replaceState = vi.fn();
  vi.stubGlobal('location', { hash: '#dashboard' });
  vi.stubGlobal('history', { replaceState });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  setAccounts([acc('a'), acc('b')]);
  manageAccount('b');
  expect(usePanel.getState().current).toBe('b');
  expect(replaceState).toHaveBeenCalledWith(null, '', '#credentials');
});

test('addAccount: no name, nothing is made; a name makes the account and selects it', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'n1', accounts: [acc('a'), acc('n1', '新号')] }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { hash: '' });
  vi.stubGlobal('history', { replaceState: vi.fn() });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  setAccounts([acc('a')]);

  const none = addAccount();
  expect(useDialogs.getState().list.at(-1)).toMatchObject({ kind: 'prompt', title: '添加账号', placeholder: '账号名称' });
  settleDialog(useDialogs.getState().list.at(-1)!.id, null);
  await none;
  expect(fetchMock).not.toHaveBeenCalled();

  const made = addAccount();
  settleDialog(useDialogs.getState().list.at(-1)!.id, '新号');
  await made;
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(usePanel.getState().accounts?.map((a) => a.id)).toEqual(['a', 'n1']);
  expect(usePanel.getState().current).toBe('n1');
  expect(usePanel.getState().toast).toMatchObject({ msg: '账号已添加，请登录这个账号的 Google 账号', type: 'success' });
});
