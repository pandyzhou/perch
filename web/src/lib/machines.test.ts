import { expect, test } from 'vitest';
import type { Account, AccountStatus } from '../api/types';
import { accountTag, allMachines, machineKey } from './machines';

const acc = (id: string, name: string): Account => ({ id, name, auth_mode: 'oauth2', is_default: false });
const mach = (name: string, label = '') => ({ name, label, url: '', since: 0, keepalive_active: true });
const status = (...names: string[]): AccountStatus => ({ phase: 'holding', grabbing: 0, machines: names.map((n) => mach(n)) });

test('the machine key joins the account and the session', () => {
  expect(machineKey('a', 'grab-1')).toBe('a/grab-1');
});

test('every held machine of every account comes with its account, in the order of the accounts', () => {
  const list = allMachines([acc('a', 'A'), acc('b', 'B')], { b: status('m3'), a: status('m1', 'm2') });
  expect(list.map((m) => `${m.account}/${m.name}`)).toEqual(['a/m1', 'a/m2', 'b/m3']);
});

test('no accounts known, or an account without a status: no machines', () => {
  expect(allMachines(null, {})).toEqual([]);
  expect(allMachines([acc('a', 'A')], {})).toEqual([]);
});

test('the account tag is there from two accounts on, and says a gone account so', () => {
  expect(accountTag([acc('a', 'A')], 'a')).toBe('');
  expect(accountTag(null, 'a')).toBe('');
  expect(accountTag([acc('a', 'A'), acc('b', 'B')], 'b')).toBe('B');
  expect(accountTag([acc('a', 'A'), acc('b', 'B')], 'zz')).toBe('已删除的账号');
});
