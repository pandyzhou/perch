// The logic of a plugin's settings dialog (the old psField and plugSettingsDialog of static/plugins.js): what a field starts with,
// what it sends (undefined = unchanged, null = back to the default), the words of every refusal, and when 恢复默认 is offered.
import type { SettingSchema } from '../api/types';

/** What a field sends in the request: a value, null (the plugin's default) or nothing (it was not changed). */
export type SettingValue = string | number | boolean | null;

/** A field the dialog refuses to send, in the panel's words. `inline`: the field shows the words under itself too (a text pattern). */
export class SettingError extends Error {
  readonly field: string;
  readonly inline: boolean;

  constructor(message: string, field: string, inline = false) {
    super(message);
    this.field = field;
    this.inline = inline;
  }
}

/** What a field holds while the dialog is open. */
export interface FieldState {
  /** text, textarea, number: the text of the field; select: the value shown; secret: what is typed. */
  value: string;
  /** bool. */
  checked: boolean;
  /** 恢复默认 was pressed and nothing was edited since: the field sends null. */
  reset: boolean;
  /** select: the user took an entry (without one, the first shown is not sent). */
  picked: boolean;
  /** secret: 清除 was pressed and nothing was typed since: the field sends "". */
  clear: boolean;
  /** secret: 清除 was pressed (the state word says 保存后清除 and the button goes; typing does not bring them back). */
  cleared: boolean;
  /** 恢复默认 is on show (once pressed it stays away, as in the old dialog). */
  resetShown: boolean;
}

/** A setting that takes effect at once (the models are live whatever they say). */
export const isLive = (s: Pick<SettingSchema, 'type' | 'applies'>): boolean => s.type === 'models' || s.applies === 'live';

export const appliesText = (s: Pick<SettingSchema, 'type' | 'applies'>): string => (isLive(s) ? '立即生效' : '下次部署生效');

/** Whether a secret setting has a value (the panel never sends the text, only `{ set }`). */
export const secretIsSet = (current: unknown): boolean => !!(current && (current as { set?: unknown }).set);

/** The text a field starts with: a missing value is empty. */
export const initialText = (current: unknown): string => (current == null ? '' : String(current));

/** The entries of a select setting as the dropdown takes them: the value as text, its label else the value. */
export function selectOptions(s: Pick<SettingSchema, 'options'>): Array<{ value: string; label: string }> {
  return (s.options ?? []).map((o) => ({ value: String(o.value), label: o.label || String(o.value) }));
}

/** The value a select shows: the current one when it is an entry, else the first entry (as a native select does), else none. */
export function selectShown(s: Pick<SettingSchema, 'options'>, current: unknown): string {
  const options = selectOptions(s);
  const wanted = initialText(current);
  return options.find((o) => o.value === wanted)?.value ?? options[0]?.value ?? '';
}

/** Whether 恢复默认 is offered at the start: the setting has a default and its value is not it. */
export function showReset(s: SettingSchema, current: unknown): boolean {
  if (s.default == null) return false;
  switch (s.type) {
    case 'text':
    case 'textarea':
    case 'number':
    case 'bool':
      return current !== s.default;
    case 'select':
      return current != null && String(current) !== String(s.default);
    default:
      return false;
  }
}

/** The words of the 恢复默认 button (only for a setting with a default). */
export function resetLabel(s: Pick<SettingSchema, 'type' | 'default'>): string {
  return `恢复默认（${s.type === 'bool' ? (s.default ? '开' : '关') : String(s.default) || '空'}）`;
}

/** What a field holds when the dialog opens. */
export function initialState(s: SettingSchema, current: unknown): FieldState {
  return {
    value: s.type === 'select' ? selectShown(s, current) : s.type === 'secret' ? '' : initialText(current),
    checked: !!current,
    reset: false,
    picked: false,
    clear: false,
    cleared: false,
    resetShown: showReset(s, current),
  };
}

/** The user edited the field: it no longer says "back to the default". `patch` is what changed. */
export function edited(st: FieldState, patch: Partial<FieldState>): FieldState {
  return { ...st, ...patch, reset: false };
}

/** The user typed in a secret: a typed text cancels 清除 (the state word does not come back). */
export function typedSecret(st: FieldState, value: string): FieldState {
  return { ...st, value, clear: value ? false : st.clear };
}

/** 恢复默认 pressed: the field shows the default and will send null; the button goes. */
export function resetField(s: SettingSchema, st: FieldState): FieldState {
  const next = { ...st, reset: true, resetShown: false };
  if (s.type === 'bool') next.checked = !!s.default;
  else next.value = String(s.default);
  return next;
}

/** 清除 pressed on a secret: the field is emptied and will send "". */
export function clearSecret(st: FieldState): FieldState {
  return { ...st, clear: true, cleared: true, value: '' };
}

/**
 * What one field sends: undefined = unchanged, null = back to the default. Throws a SettingError for a value the panel would refuse
 * (a number out of its range, a text that does not match its pattern).
 */
export function readField(s: SettingSchema, current: unknown, st: FieldState): SettingValue | undefined {
  switch (s.type) {
    case 'text':
    case 'textarea': {
      if (st.reset) return null;
      if (st.value === initialText(current)) return undefined;
      // a text setting's pattern, checked before saving (the panel checks it too)
      if (s.type === 'text' && s.pattern && st.value) {
        let re: RegExp | null = null;
        try { re = new RegExp(s.pattern); } catch { /* a pattern the browser cannot read: the panel decides */ }
        if (re && !re.test(st.value)) {
          throw new SettingError((s.pattern_message ?? '').trim() || `「${s.label}」的格式不对`, s.id, true);
        }
      }
      return st.value;
    }
    case 'number': {
      if (st.reset) return null;
      if (st.value === initialText(current)) return undefined;
      if (st.value.trim() === '') return null;
      const n = Number(st.value);
      if (!Number.isFinite(n)) throw new SettingError(`「${s.label}」要填数字`, s.id);
      if ((s.min != null && n < s.min) || (s.max != null && n > s.max)) {
        throw new SettingError(`「${s.label}」要在 ${s.min != null ? s.min : '-∞'} 到 ${s.max != null ? s.max : '∞'} 之间`, s.id);
      }
      return n;
    }
    case 'bool':
      return st.reset ? null : st.checked !== !!current ? st.checked : undefined;
    case 'select':
      return st.reset ? null : st.picked && st.value !== initialText(current) ? st.value : undefined;
    case 'secret': {
      const typed = st.value.trim();
      return typed ? typed : st.clear ? '' : undefined;
    }
    default:
      return undefined;
  }
}

/** What the dialog sends: the fields that changed, by setting id (empty: nothing to save). Throws the first field's SettingError. */
export function readAll(schema: readonly SettingSchema[], settings: Record<string, unknown>, states: Readonly<Record<string, FieldState>>): Record<string, SettingValue> {
  const values: Record<string, SettingValue> = {};
  for (const s of schema) {
    const st = states[s.id];
    if (!st) continue;
    const v = readField(s, settings[s.id], st);
    if (v !== undefined) values[s.id] = v;
  }
  return values;
}

/** Whether the dialog has anything to save: a setting of any type but models (those are not moved over yet, and they were live and saved on their own). */
export const hasEditable = (schema: readonly SettingSchema[]): boolean => schema.some((s) => s.type !== 'models');
