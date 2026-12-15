import { describe, expect, it } from 'vitest';
import type { SettingSchema } from '../api/types';
import {
  SettingError, appliesText, checkModelLink, clearSecret, edited, folderOptions, hasEditable, modelAddBody, modelAddedText, modelDeleteAsk, modelDeleteSub,
  modelHref, modelMeta, modelName, modelsOf, triggerWord, initialState, isLive, readAll, readField, resetField, resetLabel,
  secretIsSet, selectOptions, selectShown, showReset, typedSecret,
} from './pluginSettings';

const s = (o: Partial<SettingSchema> & { type: string }): SettingSchema => ({ id: 'x', label: '设置', ...o });

describe('the words on a field', () => {
  it('says when a setting takes effect (models always at once)', () => {
    expect(appliesText(s({ type: 'text', applies: 'live' }))).toBe('立即生效');
    expect(appliesText(s({ type: 'text', applies: 'deploy' }))).toBe('下次部署生效');
    expect(appliesText(s({ type: 'text' }))).toBe('下次部署生效');
    expect(appliesText(s({ type: 'models', applies: 'deploy' }))).toBe('立即生效');
    expect(isLive(s({ type: 'models' }))).toBe(true);
  });

  it('names the default on the reset button', () => {
    expect(resetLabel(s({ type: 'text', default: 'abc' }))).toBe('恢复默认（abc）');
    expect(resetLabel(s({ type: 'number', default: 1.5 }))).toBe('恢复默认（1.5）');
    expect(resetLabel(s({ type: 'number', default: 0 }))).toBe('恢复默认（0）');
    expect(resetLabel(s({ type: 'text', default: '' }))).toBe('恢复默认（空）');
    expect(resetLabel(s({ type: 'bool', default: true }))).toBe('恢复默认（开）');
    expect(resetLabel(s({ type: 'bool', default: false }))).toBe('恢复默认（关）');
    expect(resetLabel(s({ type: 'select', default: 'alloy' }))).toBe('恢复默认（alloy）');
  });
});

describe('when 恢复默认 is offered', () => {
  it('never without a default', () => {
    expect(showReset(s({ type: 'text' }), 'a')).toBe(false);
    expect(showReset(s({ type: 'text', default: null }), 'a')).toBe(false);
    expect(showReset(s({ type: 'bool', default: null }), true)).toBe(false);
  });
  it('for text, number and bool when the value is not the default (strictly)', () => {
    expect(showReset(s({ type: 'text', default: 'a' }), 'b')).toBe(true);
    expect(showReset(s({ type: 'text', default: 'a' }), 'a')).toBe(false);
    expect(showReset(s({ type: 'textarea', default: 'a' }), null)).toBe(true);
    expect(showReset(s({ type: 'number', default: 1 }), 1)).toBe(false);
    expect(showReset(s({ type: 'number', default: 1 }), 2)).toBe(true);
    expect(showReset(s({ type: 'number', default: 1 }), '1')).toBe(true);
    expect(showReset(s({ type: 'bool', default: true }), false)).toBe(true);
    expect(showReset(s({ type: 'bool', default: true }), true)).toBe(false);
  });
  it('for a select only when it has a value that differs as text', () => {
    expect(showReset(s({ type: 'select', default: 'alloy' }), null)).toBe(false);
    expect(showReset(s({ type: 'select', default: 'alloy' }), 'nova')).toBe(true);
    expect(showReset(s({ type: 'select', default: 'alloy' }), 'alloy')).toBe(false);
    expect(showReset(s({ type: 'select', default: 1 }), '1')).toBe(false);
  });
  it('not for a secret or a models setting', () => {
    expect(showReset(s({ type: 'secret', default: 'a' }), { set: true })).toBe(false);
    expect(showReset(s({ type: 'models', default: 'a' }), [])).toBe(false);
  });
});

describe('what a field starts with', () => {
  it('a missing value is empty, a value is its text', () => {
    expect(initialState(s({ type: 'text' }), null).value).toBe('');
    expect(initialState(s({ type: 'text' }), undefined).value).toBe('');
    expect(initialState(s({ type: 'number' }), 0).value).toBe('0');
    expect(initialState(s({ type: 'number' }), 1.3).value).toBe('1.3');
    expect(initialState(s({ type: 'textarea' }), 'a\nb').value).toBe('a\nb');
  });
  it('a bool is its truth', () => {
    expect(initialState(s({ type: 'bool' }), true).checked).toBe(true);
    expect(initialState(s({ type: 'bool' }), null).checked).toBe(false);
  });
  it('a secret field starts empty whatever is set', () => {
    expect(initialState(s({ type: 'secret' }), { set: true }).value).toBe('');
    expect(secretIsSet({ set: true })).toBe(true);
    expect(secretIsSet({ set: false })).toBe(false);
    expect(secretIsSet(null)).toBe(false);
  });
  it('a select shows its value when it is an entry, else the first entry', () => {
    const sel = s({ type: 'select', options: [{ value: 'alloy', label: '清亮' }, { value: 'echo' }, { value: 3 }] });
    expect(selectOptions(sel)).toEqual([{ value: 'alloy', label: '清亮' }, { value: 'echo', label: 'echo' }, { value: '3', label: '3' }]);
    expect(selectShown(sel, 'echo')).toBe('echo');
    expect(selectShown(sel, 3)).toBe('3');
    expect(selectShown(sel, null)).toBe('alloy');
    expect(selectShown(sel, 'gone')).toBe('alloy');
    expect(selectShown(s({ type: 'select' }), 'a')).toBe('');
    expect(selectShown(s({ type: 'select', options: null }), null)).toBe('');
  });
  it('knows whether 恢复默认 is on show', () => {
    expect(initialState(s({ type: 'text', default: 'a' }), 'b').resetShown).toBe(true);
    expect(initialState(s({ type: 'text', default: 'a' }), 'a').resetShown).toBe(false);
  });
});

describe('reading a text', () => {
  const t = s({ type: 'text', label: '模型链接', pattern: '^https://', pattern_message: ' 只能是 https 链接 ' });
  it('sends nothing when it is as it was', () => {
    expect(readField(t, 'https://a', initialState(t, 'https://a'))).toBeUndefined();
    expect(readField(t, null, initialState(t, null))).toBeUndefined();
  });
  it('sends the new text, also an emptied one', () => {
    expect(readField(t, 'https://a', { ...initialState(t, 'https://a'), value: 'https://b' })).toBe('https://b');
    expect(readField(t, 'https://a', { ...initialState(t, 'https://a'), value: '' })).toBe('');
  });
  it('refuses a text that does not match the pattern, with the pattern\'s words trimmed, and says it is the field\'s own', () => {
    let err: unknown;
    try { readField(t, null, { ...initialState(t, null), value: 'ftp://x' }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(SettingError);
    expect((err as SettingError).message).toBe('只能是 https 链接');
    expect((err as SettingError).field).toBe('x');
    expect((err as SettingError).inline).toBe(true);
  });
  it('words the refusal on its own without a message', () => {
    const u = s({ type: 'text', label: '名字', pattern: '^a' });
    expect(() => readField(u, null, { ...initialState(u, null), value: 'b' })).toThrow('「名字」的格式不对');
    const v = s({ type: 'text', label: '名字', pattern: '^a', pattern_message: '   ' });
    expect(() => readField(v, null, { ...initialState(v, null), value: 'b' })).toThrow('「名字」的格式不对');
  });
  it('lets an empty text pass the pattern, and a pattern that does not compile', () => {
    expect(readField(t, 'https://a', { ...initialState(t, 'https://a'), value: '' })).toBe('');
    const bad = s({ type: 'text', pattern: '(' });
    expect(readField(bad, null, { ...initialState(bad, null), value: 'anything' })).toBe('anything');
  });
  it('checks no pattern on a textarea', () => {
    const a = s({ type: 'textarea', pattern: '^a' });
    expect(readField(a, null, { ...initialState(a, null), value: 'b' })).toBe('b');
  });
  it('sends null after 恢复默认, whatever the text says', () => {
    const d = s({ type: 'text', default: 'z' });
    const st = resetField(d, initialState(d, 'a'));
    expect(st.value).toBe('z');
    expect(st.resetShown).toBe(false);
    expect(readField(d, 'a', st)).toBeNull();
    expect(readField(d, 'z', st)).toBeNull();
  });
  it('an edit after 恢复默认 takes it back (the button stays away)', () => {
    const d = s({ type: 'text', default: 'z' });
    const st = edited(resetField(d, initialState(d, 'a')), { value: 'zz' });
    expect(st.reset).toBe(false);
    expect(st.resetShown).toBe(false);
    expect(readField(d, 'a', st)).toBe('zz');
    // typing the old text back sends nothing
    expect(readField(d, 'a', edited(st, { value: 'a' }))).toBeUndefined();
  });
});

describe('reading a number', () => {
  const n = s({ type: 'number', label: '语速', min: 0.5, max: 2, step: 0.1, default: 1 });
  const at = (current: unknown, value: string) => readField(n, current, { ...initialState(n, current), value });
  it('sends nothing when it is as it was', () => {
    expect(at(1, '1')).toBeUndefined();
    expect(at(null, '')).toBeUndefined();
  });
  it('sends a number, not its text', () => {
    expect(at(1, '1.3')).toBe(1.3);
    expect(at(null, '2')).toBe(2);
    expect(at(1, '0.5')).toBe(0.5);
  });
  it('an emptied field goes back to the default (null)', () => {
    expect(at(1, '')).toBeNull();
    expect(at(1, '  ')).toBeNull();
  });
  it('refuses a number out of its range with the range in the words', () => {
    expect(() => at(1, '5')).toThrow('「语速」要在 0.5 到 2 之间');
    expect(() => at(1, '0.1')).toThrow('「语速」要在 0.5 到 2 之间');
  });
  it('writes an open end as infinity', () => {
    const lo = s({ type: 'number', label: '数', min: 3 });
    expect(() => readField(lo, 5, { ...initialState(lo, 5), value: '1' })).toThrow('「数」要在 3 到 ∞ 之间');
    const hi = s({ type: 'number', label: '数', max: 3 });
    expect(() => readField(hi, 1, { ...initialState(hi, 1), value: '9' })).toThrow('「数」要在 -∞ 到 3 之间');
    const none = s({ type: 'number', label: '数' });
    expect(readField(none, 1, { ...initialState(none, 1), value: '-1e9' })).toBe(-1e9);
  });
  it('a zero minimum is a minimum (not an open end)', () => {
    const z = s({ type: 'number', label: '数', min: 0 });
    expect(() => readField(z, 1, { ...initialState(z, 1), value: '-1' })).toThrow('「数」要在 0 到 ∞ 之间');
  });
  it('refuses what is not a number', () => {
    expect(() => at(1, 'abc')).toThrow('「语速」要填数字');
    expect(() => at(1, 'Infinity')).toThrow('「语速」要填数字');
    let err: unknown;
    try { at(1, 'abc'); } catch (e) { err = e; }
    expect((err as SettingError).inline).toBe(false);
  });
  it('sends null after 恢复默认', () => {
    const st = resetField(n, initialState(n, 1.5));
    expect(st.value).toBe('1');
    expect(readField(n, 1.5, st)).toBeNull();
  });
});

describe('reading a bool', () => {
  const b = s({ type: 'bool', default: true });
  it('sends the new state only when it changed', () => {
    expect(readField(b, true, initialState(b, true))).toBeUndefined();
    expect(readField(b, true, { ...initialState(b, true), checked: false })).toBe(false);
    expect(readField(b, null, { ...initialState(b, null), checked: true })).toBe(true);
    expect(readField(b, null, initialState(b, null))).toBeUndefined();
  });
  it('sends null after 恢复默认 (the box shows the default)', () => {
    const off = resetField(b, initialState(b, false));
    expect(off.checked).toBe(true);
    expect(readField(b, false, off)).toBeNull();
    // ticking after it takes the reset back
    expect(readField(b, false, edited(off, { checked: false }))).toBeUndefined();
    expect(readField(b, true, edited(off, { checked: false }))).toBe(false);
  });
});

describe('reading a select', () => {
  const sel = s({ type: 'select', default: 'alloy', options: [{ value: 'alloy', label: '清亮' }, { value: 'echo', label: '低沉' }, { value: 'nova', label: '温柔' }] });
  it('sends nothing until an entry is taken', () => {
    expect(readField(sel, null, initialState(sel, null))).toBeUndefined();
    expect(readField(sel, 'echo', initialState(sel, 'echo'))).toBeUndefined();
  });
  it('sends the entry taken when it is not the value it began with', () => {
    expect(readField(sel, 'alloy', edited(initialState(sel, 'alloy'), { value: 'nova', picked: true }))).toBe('nova');
    expect(readField(sel, 'alloy', edited(initialState(sel, 'alloy'), { value: 'alloy', picked: true }))).toBeUndefined();
  });
  it('sends the first entry once another was taken and the first again, for a setting without a value (as the old dialog did)', () => {
    expect(readField(sel, null, edited(initialState(sel, null), { value: 'alloy', picked: true }))).toBe('alloy');
  });
  it('sends null after 恢复默认, and the field shows the default', () => {
    const st = resetField(sel, initialState(sel, 'nova'));
    expect(st.value).toBe('alloy');
    expect(readField(sel, 'nova', st)).toBeNull();
  });
});

describe('reading a secret', () => {
  const k = s({ type: 'secret' });
  it('sends nothing while empty', () => {
    expect(readField(k, { set: true }, initialState(k, { set: true }))).toBeUndefined();
    expect(readField(k, { set: true }, { ...initialState(k, { set: true }), value: '   ' })).toBeUndefined();
  });
  it('sends what is typed, trimmed', () => {
    expect(readField(k, null, { ...initialState(k, null), value: '  fake-key ' })).toBe('fake-key');
  });
  it('sends "" after 清除, and the typed text wins when there is one', () => {
    const cleared = clearSecret(initialState(k, { set: true }));
    expect(cleared.cleared).toBe(true);
    expect(readField(k, { set: true }, cleared)).toBe('');
    const typed = typedSecret(cleared, 'new');
    expect(typed.clear).toBe(false);
    expect(typed.cleared).toBe(true);
    expect(readField(k, { set: true }, typed)).toBe('new');
    // emptying the field again keeps the 清除 (it was not cancelled by anything typed)
    expect(readField(k, { set: true }, typedSecret(cleared, ''))).toBe('');
    // typed, then emptied: nothing
    expect(readField(k, { set: true }, typedSecret(typed, ''))).toBeUndefined();
  });
});

describe('a type the panel does not know', () => {
  it('sends nothing', () => {
    expect(readField(s({ type: 'colour' }), 'red', initialState(s({ type: 'colour' }), 'red'))).toBeUndefined();
    expect(readField(s({ type: 'models' }), [], initialState(s({ type: 'models' }), []))).toBeUndefined();
  });
});

describe('the whole dialog', () => {
  const schema: SettingSchema[] = [
    s({ id: 'model_url', type: 'text', label: '模型链接' }),
    s({ id: 'speed', type: 'number', label: '语速', min: 0.5, max: 2, default: 1 }),
    s({ id: 'fp16', type: 'bool', default: true }),
    s({ id: 'api_key', type: 'secret' }),
    s({ id: 'voices', type: 'models' }),
  ];
  const settings = { model_url: null, speed: 1, fp16: true, api_key: { set: true }, voices: [] };
  const open = () => Object.fromEntries(schema.map((f) => [f.id, initialState(f, settings[f.id as keyof typeof settings])]));

  it('sends nothing when nothing changed', () => {
    expect(readAll(schema, settings, open())).toEqual({});
  });
  it('sends only the fields that changed, in the order of the schema', () => {
    const st = open();
    st.api_key = clearSecret(st.api_key!);
    st.speed = edited(st.speed!, { value: '1.3' });
    st.model_url = edited(st.model_url!, { value: 'https://x/voice.bin' });
    st.fp16 = edited(st.fp16!, { checked: false });
    const values = readAll(schema, settings, st);
    expect(values).toEqual({ model_url: 'https://x/voice.bin', speed: 1.3, fp16: false, api_key: '' });
    expect(Object.keys(values)).toEqual(['model_url', 'speed', 'fp16', 'api_key']);
  });
  it('stops at the first refusal and names its field', () => {
    const st = open();
    st.speed = edited(st.speed!, { value: '5' });
    st.fp16 = edited(st.fp16!, { checked: false });
    let err: unknown;
    try { readAll(schema, settings, st); } catch (e) { err = e; }
    expect((err as SettingError).field).toBe('speed');
    expect((err as SettingError).message).toBe('「语速」要在 0.5 到 2 之间');
  });
  it('a dialog of models only has nothing to save', () => {
    expect(hasEditable(schema)).toBe(true);
    expect(hasEditable([s({ type: 'models' })])).toBe(false);
    expect(hasEditable([])).toBe(false);
  });
});

describe('a models setting', () => {
  const m = { id: 'a1', url: 'https://x/dl', folder: 'loras', filename: 'a.safetensors', name: 'Mock', size: 228000000, base_model: 'MOSS Image', page: 'https://x/page' };

  it('takes a value that is no list for an empty list', () => {
    expect(modelsOf(null)).toEqual([]);
    expect(modelsOf({})).toEqual([]);
    expect(modelsOf([m])).toEqual([m]);
  });

  it('names a model, links it, and says where it goes', () => {
    expect(modelName(m)).toBe('Mock');
    expect(modelName({ filename: 'a.safetensors' })).toBe('a.safetensors');
    expect(modelHref(m)).toBe('https://x/page');
    expect(modelHref({ url: 'https://x/dl' })).toBe('https://x/dl');
    expect(modelMeta(m)).toBe('放到 loras · a.safetensors · 约 217.4 MB · 基础模型 MOSS Image');
    expect(modelMeta({ id: 'b', url: 'u', folder: 'voices', filename: 'b.bin' })).toBe('放到 voices · b.bin');
  });

  it('writes the trigger words in plain words', () => {
    expect(triggerWord('<|artist|>wlop<|/artist|>')).toBe('画师 wlop');
    expect(triggerWord('deepseek-tan')).toBe('deepseek-tan');
  });

  it('asks before a removal and addresses the request', () => {
    expect(modelDeleteAsk(m)).toBe('删除「Mock」？已经下载到机器上的文件不会删，只是以后部署不再下载它。');
    expect(modelDeleteSub('a/b', 'extra models')).toBe('/models/a%2Fb?setting=extra%20models');
  });

  it('offers 自动 and the folders of the setting', () => {
    expect(folderOptions({})).toEqual([{ value: '', label: '自动' }]);
    expect(folderOptions({ folders: [{ id: 'voices' }, { id: 'checkpoints', path: 'p' }] }).map((o) => o.value)).toEqual(['', 'voices', 'checkpoints']);
  });

  it('refuses an empty link and sends the trimmed one', () => {
    expect(() => checkModelLink('')).toThrow('先粘贴模型链接');
    expect(() => checkModelLink('   ')).toThrow('先粘贴模型链接');
    expect(checkModelLink('  https://civitai.com/models/2 ')).toBe('https://civitai.com/models/2');
    expect(modelAddBody('voices', 'https://x', '')).toEqual({ setting: 'voices', url: 'https://x', folder: '' });
    expect(modelAddedText(m)).toBe('已添加：Mock');
  });
});
