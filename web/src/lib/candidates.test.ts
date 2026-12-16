import { describe, expect, it } from 'vitest';
import type { Account, Candidate, TaskConfig } from '../api/types';
import {
  accountChoices, candLabel, candidatesFor, defaultAccountId, modelsFor, moveRow, newCandidate, ownerOf, removeRow,
  replaceRow, shapeOptions, shapeValue, withKind, withShape,
} from './candidates';

const acc = (id: string, is_default = false): Account => ({ id, name: id.toUpperCase(), auth_mode: 'oauth2', is_default });
const row = (o: Partial<Candidate> = {}): Candidate => ({ kind: 'gpu', model: 'L4', high_mem: false, enabled: true, ...o });
const cfg = (candidates: Candidate[]): TaskConfig => ({
  candidates, interval_secs: 120, jitter_secs: 30, max_rounds: 0, attempt_timeout_secs: 300, cli_assign_retries: 0,
  keepalive_enabled: true, keepalive_interval_secs: 300, regrab_on_lost: false, gpu_warm: true,
});
const meta = { gpu_models: ['T4', 'L4', 'A100'], tpu_models: ['v6e1'] };

describe('candLabel', () => {
  it('says the kind, the model and the high memory', () => {
    expect(candLabel(row({ model: 'A100', high_mem: true }))).toBe('GPU A100（高内存）');
    expect(candLabel(row({ kind: 'tpu', model: 'v6e1' }))).toBe('TPU v6e1');
    expect(candLabel(row({ kind: 'cpu', model: '' }))).toBe('CPU');
    expect(candLabel(row({ kind: 'cpu', model: '', high_mem: true }))).toBe('CPU（高内存）');
  });
});

describe('the default account', () => {
  it('is the one flagged, else the first, else "default"', () => {
    expect(defaultAccountId([acc('a'), acc('b', true)])).toBe('b');
    expect(defaultAccountId([acc('a'), acc('b')])).toBe('a');
    expect(defaultAccountId([])).toBe('default');
    expect(defaultAccountId(null)).toBe('default');
  });
  it('owns a row without an account', () => {
    expect(ownerOf({}, 'd')).toBe('d');
    expect(ownerOf({ account: 'w' }, 'd')).toBe('w');
  });
});

describe('candidatesFor', () => {
  const c = cfg([row({ model: 'A100' }), row({ account: 'w' }), row({ account: 'd', enabled: false }), row({ model: 'T4', account: 'w' })]);
  it('keeps the enabled rows of the account, in order, and gives a row without account to the default', () => {
    expect(candidatesFor(c, 'd', 'd').map((x) => x.model)).toEqual(['A100']);
    expect(candidatesFor(c, 'w', 'd').map((x) => x.model)).toEqual(['L4', 'T4']);
    expect(candidatesFor(c, 'nobody', 'd')).toEqual([]);
  });
  it('is empty before the settings are known', () => {
    expect(candidatesFor(null, 'd', 'd')).toEqual([]);
  });
});

describe('the shapes', () => {
  it('models: the lists of the panel, else the known ones, none for a CPU', () => {
    expect(modelsFor('gpu', meta)).toEqual(['T4', 'L4', 'A100']);
    expect(modelsFor('tpu', meta)).toEqual(['v6e1']);
    expect(modelsFor('cpu', meta)).toEqual([]);
    expect(modelsFor('gpu', null)).toContain('H100');
  });
  it('options: T4 and A100 have a high-memory entry, L4 not, a CPU has two', () => {
    expect(shapeOptions('gpu', meta)).toEqual([['T4|', 'T4'], ['T4|hm', 'T4 · 高内存'], ['L4|', 'L4'], ['A100|', 'A100'], ['A100|hm', 'A100 · 高内存']]);
    expect(shapeOptions('tpu', meta)).toEqual([['v6e1|', 'v6e1']]);
    expect(shapeOptions('cpu', meta)).toEqual([['|', '标准'], ['|hm', '高内存']]);
  });
  it('value: "model|hm"', () => {
    expect(shapeValue(row({ model: 'A100', high_mem: true }))).toBe('A100|hm');
    expect(shapeValue(row())).toBe('L4|');
    expect(shapeValue(row({ kind: 'cpu', model: 'x', high_mem: true }))).toBe('|hm');
  });
  it('a pick sets the model and the flag', () => {
    expect(withShape(row(), 'A100|hm')).toMatchObject({ model: 'A100', high_mem: true });
    expect(withShape(row({ high_mem: true }), 'T4|')).toMatchObject({ model: 'T4', high_mem: false });
  });
});

describe('changing the kind', () => {
  it('keeps the model when the new kind has it, else takes the first', () => {
    expect(withKind(row({ model: 'T4' }), 'gpu', meta).model).toBe('T4');
    expect(withKind(row({ model: 'T4' }), 'tpu', meta).model).toBe('v6e1');
    expect(withKind(row({ model: 'T4' }), 'cpu', meta).model).toBe('');
  });
  it('drops the high-memory flag when the shape does not exist, keeps it for a CPU', () => {
    expect(withKind(row({ model: 'A100', high_mem: true }), 'tpu', meta).high_mem).toBe(false);
    expect(withKind(row({ model: 'A100', high_mem: true }), 'cpu', meta).high_mem).toBe(true);
    expect(withKind(row({ model: 'L4', high_mem: true }), 'gpu', meta).high_mem).toBe(false);
    expect(withKind(row({ model: 'A100', high_mem: true }), 'gpu', meta).high_mem).toBe(true);
  });
  it('does not change the row it was given', () => {
    const r = row({ model: 'T4' });
    withKind(r, 'tpu', meta);
    expect(r.model).toBe('T4');
  });
});

describe('the account of a row', () => {
  it('offers the accounts, and a deleted one under its id as 已删除的账号', () => {
    expect(accountChoices([acc('a'), acc('b')], 'a')).toEqual([['a', 'A'], ['b', 'B']]);
    expect(accountChoices([acc('a')], 'gone')).toEqual([['a', 'A'], ['gone', '已删除的账号']]);
    expect(accountChoices(null, undefined)).toEqual([]);
  });
});

describe('a new row', () => {
  it('is a GPU of the first model, the account of the row above, else the default', () => {
    expect(newCandidate([row({ account: 'w' })], meta, 'd')).toEqual({ kind: 'gpu', model: 'T4', high_mem: false, enabled: true, account: 'w' });
    expect(newCandidate([row()], meta, 'd').account).toBe('d');
    expect(newCandidate([], meta, 'd').account).toBe('d');
  });
  it('uses T4 when no model is known', () => {
    expect(newCandidate([], { gpu_models: [], tpu_models: [] }, 'd').model).toBe('T4');
  });
});

describe('moving and removing rows', () => {
  it('swaps with the neighbour, and does nothing at the ends', () => {
    expect(moveRow([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
    expect(moveRow([1, 2, 3], 1, 1)).toEqual([1, 3, 2]);
    expect(moveRow([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveRow([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });
  it('removes and replaces one row without touching the list it was given', () => {
    const l = ['a', 'b', 'c'];
    expect(removeRow(l, 1)).toEqual(['a', 'c']);
    expect(replaceRow(l, 2, 'x')).toEqual(['a', 'b', 'x']);
    expect(l).toEqual(['a', 'b', 'c']);
  });
});
