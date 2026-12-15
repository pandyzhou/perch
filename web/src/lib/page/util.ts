// The small helpers the old files define at the top (static/pagegen.js: isObj, clone; static/components.js: nz, isObj,
// clampNum, clone).
import type { Rec } from './types';

/** A plain object: not null, not an array. */
export const isObj = (v: unknown): v is Rec => v != null && typeof v === 'object' && !Array.isArray(v);

/** `d` for null and undefined, else `v`. */
export const nz = (v: unknown, d: unknown): unknown => (v == null ? d : v);

/** A deep copy through JSON (so NaN becomes null and a function or undefined member is dropped, as before). */
export const clone = <T>(v: T): T => (v == null || typeof v !== 'object' ? v : (JSON.parse(JSON.stringify(v)) as T));

/**
 * `v` (a number, else what parseFloat reads of it) held between lo and hi; `d` when it is no finite number.
 * lo and hi come from the plugin's yaml and may be anything: Math.min / Math.max coerce them as they did.
 */
export const clampNum = (v: unknown, lo: unknown, hi: unknown, d: unknown): unknown => {
  const n = typeof v === 'number' ? v : parseFloat(v as string);
  return Number.isFinite(n) ? Math.min(hi as number, Math.max(lo as number, n)) : d;
};

/** `v` as an array: itself when it is one, else an empty one. */
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
