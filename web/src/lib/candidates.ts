// The candidate rows of the task settings (static/app.js: candLabel, candidatesFor, defaultAccountId, shapeOptions,
// accountChoices and the edits renderCandidates did). Pure: the 抢机 tab and, later, other pages that say what an
// account grabs use these.
import type { Account, Candidate, Meta, TaskConfig } from '../api/types';

/** Machine shapes that offer a high-RAM variant (L4, G4, H100 and TPUs are single-shape). */
export const HIGH_MEM_GPUS: readonly string[] = ['T4', 'A100'];

/** The models known before the panel has answered /api/meta (as the old page started with). */
export const DEFAULT_MODELS = { gpu: ['T4', 'L4', 'G4', 'H100', 'A100'], tpu: ['v5e1', 'v6e1'] };

export type ModelLists = Pick<Meta, 'gpu_models' | 'tpu_models'>;

/** A dropdown entry: its value and the words. */
export type Choice = readonly [value: string, label: string];

export const KIND_CHOICES: readonly Choice[] = [['gpu', 'GPU'], ['tpu', 'TPU'], ['cpu', 'CPU']];

/** The models of /api/meta, else the ones the page knows. */
export function modelLists(meta: ModelLists | null | undefined): ModelLists {
  return { gpu_models: meta?.gpu_models ?? DEFAULT_MODELS.gpu, tpu_models: meta?.tpu_models ?? DEFAULT_MODELS.tpu };
}

/** A candidate row in words: "GPU A100（高内存）", "TPU v6e1", "CPU". */
export function candLabel(c: Pick<Candidate, 'kind' | 'model' | 'high_mem'>): string {
  const base = c.kind === 'gpu' ? `GPU ${c.model}` : c.kind === 'tpu' ? `TPU ${c.model}` : 'CPU';
  return c.high_mem ? `${base}（高内存）` : base;
}

/** The default account's id: an old row without an account is its (as on the panel). */
export function defaultAccountId(accounts: readonly Account[] | null | undefined): string {
  return (accounts?.find((a) => a.is_default) ?? accounts?.[0])?.id ?? 'default';
}

/** Whose a row is: its account, else the default account's. */
export function ownerOf(c: Pick<Candidate, 'account'>, defaultId: string): string {
  return c.account || defaultId;
}

/** The enabled rows an account grabs with, in their order. */
export function candidatesFor(config: TaskConfig | null | undefined, id: string, defaultId: string): Candidate[] {
  return (config?.candidates ?? []).filter((c) => c.enabled && ownerOf(c, defaultId) === id);
}

/** The models of a kind ([] for a CPU). */
export function modelsFor(kind: string, meta: ModelLists | null | undefined): string[] {
  const m = modelLists(meta);
  return kind === 'gpu' ? m.gpu_models : kind === 'tpu' ? m.tpu_models : [];
}

/** Options for the 型号 dropdown: high-RAM variants are separate entries ("model|hm"). */
export function shapeOptions(kind: string, meta: ModelLists | null | undefined): Choice[] {
  if (kind === 'cpu') return [['|', '标准'], ['|hm', '高内存']];
  const out: Choice[] = [];
  for (const m of modelsFor(kind, meta)) {
    out.push([`${m}|`, m]);
    if (kind === 'gpu' && HIGH_MEM_GPUS.includes(m)) out.push([`${m}|hm`, `${m} · 高内存`]);
  }
  return out;
}

/** The dropdown value of a row's shape: "A100|hm", "L4|", "|hm". */
export function shapeValue(c: Pick<Candidate, 'kind' | 'model' | 'high_mem'>): string {
  return `${c.kind === 'cpu' ? '' : c.model}|${c.high_mem ? 'hm' : ''}`;
}

/** Whose a row can be: every account, and the one that was deleted since (nobody grabs with it). */
export function accountChoices(accounts: readonly Account[] | null | undefined, current: string | undefined): Choice[] {
  const out: Choice[] = (accounts ?? []).map((a) => [a.id, a.name]);
  if (current && !(accounts ?? []).some((a) => a.id === current)) out.push([current, '已删除的账号']);
  return out;
}

/** The row 「+ 添加」 makes: a GPU, the account of the row above it, else the default account's. */
export function newCandidate(list: readonly Candidate[], meta: ModelLists | null | undefined, defaultId: string): Candidate {
  const last = list[list.length - 1];
  return {
    kind: 'gpu',
    model: modelLists(meta).gpu_models[0] || 'T4',
    high_mem: false,
    enabled: true,
    account: last?.account || defaultId,
  };
}

/** A row whose kind was changed: the model stays when the new kind has it, else the first; the high-RAM flag stays when the shape exists. */
export function withKind(c: Candidate, kind: string, meta: ModelLists | null | undefined): Candidate {
  const models = modelsFor(kind, meta);
  const next: Candidate = { ...c, kind, model: models.length ? (models.includes(c.model) ? c.model : (models[0] ?? '')) : '' };
  if (!shapeOptions(kind, meta).some(([val]) => val === shapeValue(next))) next.high_mem = false;
  return next;
}

/** A row whose shape was picked from the 型号 dropdown ("A100|hm"). */
export function withShape(c: Candidate, value: string): Candidate {
  const [model = '', hm] = value.split('|');
  return { ...c, model, high_mem: hm === 'hm' };
}

/** The list with the row at `i` moved by `by` places (-1 up, 1 down); the same list when it cannot move. */
export function moveRow<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  const a = list[i];
  const b = list[j];
  if (a === undefined || b === undefined) return [...list];
  const out = [...list];
  out[i] = b;
  out[j] = a;
  return out;
}

/** The list without the row at `i`. */
export function removeRow<T>(list: readonly T[], i: number): T[] {
  return list.filter((_, k) => k !== i);
}

/** The list with the row at `i` replaced. */
export function replaceRow<T>(list: readonly T[], i: number, row: T): T[] {
  return list.map((x, k) => (k === i ? row : x));
}
