// The page definition: normalizing what the panel sends, modes, the inputs of a mode, defaults.
// Ported from static/pagegen.js, "// ---------- the spec ----------" (normalizePage, modeOf, inMode, modeInputs,
// defaultIn, modeView) and from static/components.js (specFor). Behaviour is the old one, line by line.
import type { PageInput, PageMode, PageSpec, PageView, Rec, SpecLike } from './types';
import { asArray, clone, isObj } from './util';

/**
 * The page as GET /api/plugins gives it (every key, absent ones null) → absent keys left out, the defaults filled
 * in. Values written in plugin.yaml stay as written. (pagegen.js: normalizePage)
 */
export function normalizePage(raw: unknown): PageSpec {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (!isObj(v)) return v;
    const o: Rec = {};
    Object.keys(v).forEach((k) => {
      if (v[k] !== null && v[k] !== undefined) o[k] = strip(v[k]);
    });
    return o;
  };
  const p = strip(isObj(raw) ? clone(raw) : {}) as Rec;
  p.runner = p.runner || 'comfyui';
  // a chat page: layout chat, or no layout and the openai-chat runner (docs/architecture.md)
  const chat = p.layout === 'chat' || (!p.layout && p.runner === 'openai-chat');
  p.layout = p.layout || (chat ? 'chat' : 'studio');
  if (!chat) p.build = p.build || 'build.js'; // a chat page has a build file only when it names one
  p.deploy_hint = p.deploy_hint || '';
  p.web_ui_hint = p.web_ui_hint || '';
  p.lists = isObj(p.lists) ? p.lists : {};
  const modes = asArray(p.modes).filter((m): m is Rec => isObj(m) && !!m.id);
  p.modes = modes;
  if (chat && !modes.length) p.modes = [{ id: 'chat', label: '对话' }];
  // layout simple: one column; a page without modes gets one, so the form has somewhere to keep its values
  if (p.layout === 'simple' && !(p.modes as unknown[]).length) p.modes = [{ id: 'main', label: p.title || '' }];
  (p.modes as Rec[]).forEach((m) => {
    if (m.sub == null) m.sub = '';
    if (!m.color) m.color = 'honey';
    if (m.hint == null) m.hint = '';
    if (!isObj(m.defaults)) m.defaults = {};
    if (!isObj(m.override)) m.override = {};
  });
  const inputs = asArray(p.inputs).filter((i): i is Rec => isObj(i) && !!i.type);
  p.inputs = inputs;
  inputs.forEach((i) => {
    if (!i.section) i.section = 'basic';
  });
  p.groups = isObj(p.groups) ? p.groups : {};
  const outputs = chat ? [] : asArray(p.outputs).filter((o): o is Rec => isObj(o) && !!o.id);
  p.outputs = outputs;
  outputs.forEach((o) => {
    if (o.pending === undefined && o.type !== 'text') o.pending = true;
  });
  p.actions = asArray(p.actions).filter(isObj);
  p.progress = isObj(p.progress) ? p.progress : {};
  if (!isObj((p.progress as Rec).stages)) (p.progress as Rec).stages = {};
  p.submit = { label: '生成', many: '生成 {n} 张', ...(isObj(p.submit) ? p.submit : {}) };
  if (isObj(p.reset)) p.reset = { label: '这个方式恢复默认参数', keep: [], ...p.reset };
  p.advanced_label = p.advanced_label || '高级设置';
  return p as PageSpec;
}

/** A mode of the spec by id, or null. (pagegen.js: modeOf) */
export const modeOf = (spec: SpecLike | null | undefined, id: unknown): PageMode | null =>
  spec && Array.isArray(spec.modes) ? ((spec.modes as Rec[]).find((m) => m.id === id) as PageMode | undefined) || null : null;

/** Whether an input belongs to a mode: no `modes` (or an empty list) means every mode. (pagegen.js and components.js: inMode) */
export const inMode = (input: PageInput, modeId: unknown): boolean =>
  !Array.isArray(input.modes) || !input.modes.length || (input.modes as unknown[]).includes(modeId);

/** The spec of an input in a mode: its `override` fields applied (a field set to null or undefined is not applied). (components.js: specFor) */
export function specFor(page: PageView, input: PageInput, modeId: unknown): PageInput {
  const mode: Rec | null | undefined = ((page.modeById && page.modeById(modeId as string)) ||
    (((page.spec as SpecLike).modes || []) as Rec[]).find((m) => m.id === modeId)) as Rec | null | undefined;
  const ov = mode && mode.override && (mode.override as Rec)[input.id as string];
  if (!ov) return input;
  const out: PageInput = { ...input };
  Object.keys(ov as object).forEach((k) => {
    if ((ov as Rec)[k] != null) out[k] = (ov as Rec)[k];
  });
  return out;
}

/** The inputs of a mode that hold a value, in spec order, with the mode's override applied. (pagegen.js: modeInputs) */
export function modeInputs(spec: SpecLike, modeId: unknown): PageInput[] {
  return ((spec.inputs || []) as PageInput[])
    .filter((i) => i.type !== 'note' && i.id && inMode(i, modeId))
    .map((i) => specFor({ spec }, i, modeId));
}

/** The mode's default of an input, else the input's own; undefined when neither has one (the type's then). (pagegen.js: defaultIn) */
export function defaultIn(spec: SpecLike, modeId: unknown, id: unknown): unknown {
  const m = modeOf(spec, modeId);
  if (m && isObj(m.defaults) && m.defaults[id as string] != null) return clone(m.defaults[id as string]);
  const input = ((spec.inputs || []) as PageInput[]).find((i) => i.id === id);
  return input && input.default != null ? clone(input.default) : undefined;
}

/**
 * What the parts' clean / resolve read for a mode: the spec, that mode's defaults, and from `src` the machine
 * (machine().env, variant_name), its lists (list(name)) and the plugin's settings (setting(id)). `src` is the
 * prototype of the view, so its other members (and its own `machine`, `list`, `setting`) show through.
 * (pagegen.js: modeView)
 */
export function modeView(spec: SpecLike, modeId: unknown, src?: PageView | null): PageView {
  const base: PageView = src || {};
  // own properties: `src` may be a page whose spec is a getter
  const own = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true });
  const props: Record<string, PropertyDescriptor> = {
    spec: own(spec),
    mode: own(() => modeId),
    modeById: own((id: unknown) => modeOf(spec, id)),
    defaultOf: own((id: unknown) => defaultIn(spec, modeId, id)),
  };
  if (typeof base.machine !== 'function') props.machine = own(() => null);
  if (typeof base.list !== 'function') props.list = own(() => null);
  if (typeof base.setting !== 'function') props.setting = own(() => undefined);
  return Object.create(base, props) as PageView;
}
