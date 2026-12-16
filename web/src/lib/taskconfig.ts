// The task settings as a form: which fields there are, what is typed in them, and what is sent
// (static/app.js: fillConfigForm, collectTask). The panel itself checks the ranges (30 s at least between rounds, ...)
// and says so when a save is refused; here only a text that is no number, or below 0, is turned away.
import type { Candidate, TaskConfig, TaskDraft, TaskFlagKey, TaskNumberKey } from '../api/types';
import { ownerOf } from './candidates';

export interface NumberField {
  key: TaskNumberKey;
  /** The `id` the old page gave the input. */
  id: string;
  /** The words of the label; they also name the field in 「…」不是有效数字. */
  label: string;
  min?: number;
  max?: number;
}

/** The number fields, by card. */
export const RETRY_FIELDS: readonly NumberField[] = [
  { key: 'interval_secs', id: 'cfg-interval', label: '每轮间隔（秒，≥30）', min: 30 },
  { key: 'jitter_secs', id: 'cfg-jitter', label: '随机抖动（秒，每次额外等待 0～N 秒）', min: 0 },
  { key: 'max_rounds', id: 'cfg-max-rounds', label: '最大轮数（0 = 不限）', min: 0 },
  { key: 'attempt_timeout_secs', id: 'cfg-timeout', label: '单次申请超时（秒）', min: 30, max: 1800 },
  { key: 'cli_assign_retries', id: 'cfg-retries', label: 'CLI 内部重试次数（COLAB_CLI_ASSIGN_RETRIES）', min: 0, max: 10 },
];
export const KEEPALIVE_FIELD: NumberField = { key: 'keepalive_interval_secs', id: 'cfg-keepalive-interval', label: '保活间隔（秒，≥60）', min: 60 };

const ALL_FIELDS: readonly NumberField[] = [...RETRY_FIELDS, KEEPALIVE_FIELD];

export const FLAG_IDS: Record<TaskFlagKey, string> = { keepalive_enabled: 'cfg-keepalive-enabled', regrab_on_lost: 'cfg-regrab', gpu_warm: 'cfg-gpu-warm' };

/** What the number inputs hold for these settings. */
export function draftOf(c: TaskConfig): TaskDraft {
  const d = {} as TaskDraft;
  for (const f of ALL_FIELDS) d[f.key] = String(c[f.key]);
  return d;
}

/** A typed number: whole, from 0 up; an empty field is 0 (as a number input reads it). Throws for the rest. */
export function readNumber(text: string, label: string): number {
  const v = Number(text);
  if (!Number.isFinite(v) || v < 0) throw new Error(`「${label}」不是有效数字`);
  return Math.floor(v);
}

/** What goes to PUT /api/config: the settings as they are, the typed numbers, and every row with its account. */
export function collectTask(config: TaskConfig, draft: TaskDraft, defaultId: string): TaskConfig {
  const out: TaskConfig = {
    ...config,
    candidates: config.candidates.map((c): Candidate => ({ ...c, account: ownerOf(c, defaultId) })),
  };
  for (const f of ALL_FIELDS) out[f.key] = readNumber(draft[f.key], f.label);
  return out;
}
