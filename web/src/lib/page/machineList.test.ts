import { describe, expect, it } from 'vitest';
import type { Account, PluginMachine } from '../../api/types';
import { machineList } from './machineList';

const machine = (o: Partial<PluginMachine> & Record<string, unknown> = {}): PluginMachine =>
  ({ account: 'a1', session: 's1', label: 'GPU', vram_gb: 16, vram_source: null, agent: { connected: true, installing: false, version: 'v', outdated: false }, instances: [], auto_variants: {}, ...o }) as PluginMachine;
const acc = (id: string, name: string): Account => ({ id, name, auth_mode: 'x', is_default: false });

describe('machineList', () => {
  it('is null while the machines are not known', () => {
    expect(machineList('p', null, [])).toBeNull();
    expect(machineList('p', undefined, [])).toBeNull();
    expect(machineList('p', [], [])).toEqual([]);
  });
  it('lists every machine, with this plugin instance or null', () => {
    const inst = (plugin: string, o: Record<string, unknown> = {}) => ({ plugin, phase: 'ready', connected: true, step: null, progress: null, error: null, url: null, variant: 'v', variant_name: 'V', ...o });
    const l = machineList(
      'p',
      [
        machine({ instances: [inst('q'), inst('p', { nonce: 'n1', started_at: 5, ready_at: 9, changed: 1, settings_changed: 0 })] as never }),
        machine({ session: 's2', agent: { connected: true, installing: true, version: null, outdated: false } }),
      ],
      [acc('a1', 'One')],
    );
    expect(l).toHaveLength(2);
    expect(l?.[0]).toMatchObject({ key: 'a1/s1', session: 's1', label: 'GPU', accountTag: '', installing: false });
    expect(l?.[0]?.instance).toMatchObject({ phase: 'ready', connected: true, variant: 'v', variant_name: 'V', changed: true, settings_changed: false, nonce: 'n1', started_at: 5, ready_at: 9, deploy: 'n1' });
    expect(l?.[1]).toMatchObject({ key: 'a1/s2', installing: true, instance: null });
  });
  it('the deployment id falls back to the times', () => {
    const m = machine({ instances: [{ plugin: 'p', phase: 'deploying', connected: false, step: 's', progress: 4, error: null, url: null, variant: '', variant_name: '', started_at: null, ready_at: 7 }] as never });
    const i = machineList('p', [m], null)?.[0]?.instance;
    expect(i).toMatchObject({ nonce: '', started_at: 0, ready_at: 7, deploy: '0:7', connected: false, progress: 4 });
  });
  it('names the account when there are several', () => {
    const l = machineList('p', [machine(), machine({ account: 'gone' })], [acc('a1', 'One'), acc('a2', 'Two')]);
    expect(l?.map((m) => m.accountTag)).toEqual(['One', '已删除的账号']);
  });
});
