// Reference specs shown in the 「i」 popover beside a model (static/app.js: SPECS, specFor). Google does not publish
// full Colab machine specs: VRAM is the GPU's own spec; RAM / vCPU / compute-unit rates are community measurements
// (2026) and may change. Unknown fields are left out.
import type { Candidate } from '../../api/types';

export interface Spec {
  name: string;
  vram?: string;
  ram?: string;
  cpu?: string;
  disk?: string;
  /** Compute units per hour. */
  cu?: string;
  /** What the account needs. */
  tier?: string;
  /** Measured on real runtimes by the monitoring probe. */
  measured?: boolean;
}

const SPECS: Record<string, Spec> = {
  'gpu:T4': { name: 'NVIDIA T4', vram: '16 GB', ram: '约 12.7 GB', cpu: '2 vCPU', cu: '约 1.1–1.8', tier: '免费版可用' },
  'gpu:T4:hm': { name: 'NVIDIA T4', vram: '16 GB', ram: '约 51 GB', cu: '约 1.2–2', tier: '需要 Pro / Pro+' },
  // L4 and G4: RAM / CPU / disk / usable VRAM measured on real runtimes by the monitoring probe; compute
  // units per hour from the account's usage rate (G4 alone 12.35/h, G4 + L4 15.08/h), 2026-12
  'gpu:L4': {
    name: 'NVIDIA L4', vram: '22.5 GB 可用（标称 24 GB）', ram: '53.0 GB', cpu: '12 vCPU',
    disk: '235.7 GB', cu: '约 2.7', tier: '需要计算单元', measured: true,
  },
  'gpu:G4': {
    name: 'NVIDIA RTX PRO 6000 Blackwell', vram: '95.6 GB 可用（标称 96 GB）', ram: '176.9 GB', cpu: '48 vCPU',
    disk: '235.7 GB', cu: '约 12.4', tier: '需要计算单元', measured: true,
  },
  'gpu:H100': { name: 'NVIDIA H100', vram: '80 GB', cu: '约 18', tier: '需要计算单元，供应很少' },
  'gpu:A100': { name: 'NVIDIA A100', vram: '40 GB', ram: '约 83 GB', cpu: '约 12 vCPU', cu: '约 5.3–11.8', tier: '需要计算单元' },
  'gpu:A100:hm': { name: 'NVIDIA A100', vram: '40 / 80 GB（以实际分配为准）', ram: '约 167 GB', cu: '约 7–15', tier: '需要 Pro / Pro+' },
  'tpu:v5e1': { name: 'Google TPU v5e × 1', vram: '16 GB HBM' },
  'tpu:v6e1': { name: 'Google TPU v6e (Trillium) × 1', vram: '32 GB HBM' },
  'cpu:': { name: '仅 CPU', ram: '约 12.7 GB', cpu: '2 vCPU', tier: '免费版可用' },
  'cpu::hm': { name: '仅 CPU', ram: '约 51 GB', tier: '需要 Pro / Pro+' },
};

/** The spec of a row's shape, undefined when there is none. */
export function specFor(c: Pick<Candidate, 'kind' | 'model' | 'high_mem'>): Spec | undefined {
  return SPECS[`${c.kind}:${c.kind === 'cpu' ? '' : c.model}${c.high_mem ? ':hm' : ''}`];
}

/** The facts of a spec that it has, as [label, value]. */
export function specFacts(spec: Spec): Array<[string, string]> {
  const all: Array<[string, string | undefined]> = [
    ['显存', spec.vram], ['系统内存', spec.ram], ['CPU', spec.cpu], ['磁盘', spec.disk], ['计算单元/小时', spec.cu], ['账号要求', spec.tier],
  ];
  return all.filter((x): x is [string, string] => !!x[1]);
}

/** The small print under the facts. */
export function specNote(spec: Spec | undefined): string {
  return spec?.measured
    ? '显存、内存、CPU、磁盘由监控探针在真实机器上实测，计算单元由账号的实际用量推算（2026-12），以实际分配到的机器为准。'
    : 'Google 未公开完整配置，以上为社区实测参考值，以实际分配到的机器为准。';
}
