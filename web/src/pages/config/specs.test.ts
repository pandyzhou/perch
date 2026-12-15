import { describe, expect, it } from 'vitest';
import { specFacts, specFor, specNote } from './specs';

const c = (kind: string, model: string, high_mem = false) => ({ kind, model, high_mem });

describe('specFor', () => {
  it('finds a GPU by model and by high memory', () => {
    expect(specFor(c('gpu', 'A100', true))?.vram).toBe('40 / 80 GB（以实际分配为准）');
    expect(specFor(c('gpu', 'A100'))?.vram).toBe('40 GB');
    expect(specFor(c('gpu', 'L4'))?.measured).toBe(true);
  });
  it('finds a TPU and a CPU (a CPU has no model)', () => {
    expect(specFor(c('tpu', 'v6e1'))?.name).toBe('Google TPU v6e (Trillium) × 1');
    expect(specFor(c('cpu', ''))?.name).toBe('仅 CPU');
    expect(specFor(c('cpu', 'stale', true))?.ram).toBe('约 51 GB');
  });
  it('has nothing for a shape it does not know', () => {
    expect(specFor(c('gpu', 'B200'))).toBeUndefined();
    expect(specFor(c('gpu', 'L4', true))).toBeUndefined();
  });
});

describe('specFacts and specNote', () => {
  it('lists only the facts a spec has, in the old order', () => {
    expect(specFacts({ name: 'x', vram: '1', tier: 't', ram: 'r' })).toEqual([['显存', '1'], ['系统内存', 'r'], ['账号要求', 't']]);
    expect(specFacts({ name: 'x' })).toEqual([]);
  });
  it('says what measured it', () => {
    expect(specNote({ name: 'x', measured: true })).toContain('监控探针');
    expect(specNote({ name: 'x' })).toContain('社区实测');
    expect(specNote(undefined)).toContain('社区实测');
  });
});
