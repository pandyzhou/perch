import { describe, expect, it } from 'vitest';
import {
  EXPAND_IDLE, apart, canExpand, chosenModel, cutWord, expandBegin, expandButtonText, expandDone, expandFail, expandForeign, expandKey, expandUndo,
  expandedNote, expandingNote, findWord, insertWord, isLead, joinLead, leadPattern, modelEntries, modelNames, modelTitle, onlyWord, savedModel,
  splitLead, toggleWord, triggerButtonText, triggerView, usableGroups, wordMatches, type TriggerGroup,
} from './promptExtras';

const A = '<|artist|>ciloranko<|/artist|>';
const B = '<|artist|>wlop<|/artist|>';
const TEXT = '雨夜的东京街头，少女回头看';
const LEAD = leadPattern('<\\|artist\\|>.*?<\\|/artist\\|>');

describe('the model choice', () => {
  it('the storage key is per plugin', () => {
    expect(expandKey('moss-image')).toBe('cg-expand-model:moss-image');
  });
  it('a stored choice counts only when it is one of the two names', () => {
    expect(savedModel('machine')).toBe('machine');
    expect(savedModel('external')).toBe('external');
    expect(savedModel('other')).toBeNull();
    expect(savedModel(null)).toBeNull();
    expect(savedModel(undefined)).toBeNull();
  });
  it('without a stored choice the outside model is the default where it is set up, else the machine\'s', () => {
    expect(chosenModel(null, { external: true, machine: true })).toBe('external');
    expect(chosenModel(null, { external: false, machine: true })).toBe('machine');
    expect(chosenModel(null, {})).toBe('machine');
    expect(chosenModel('junk', { external: true })).toBe('external');
  });
  it('a stored choice wins, also one that is not set up', () => {
    expect(chosenModel('machine', { external: true })).toBe('machine');
    expect(chosenModel('external', { external: false })).toBe('external');
  });
  it('each model by its name where it is known, else by what it is', () => {
    expect(modelNames({ machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' })).toEqual({ machine: 'Qwen3.5 Heretic', external: 'm-test-2' });
    expect(modelNames({})).toEqual({ machine: '机器上的模型', external: '外部模型' });
    expect(modelNames({ machineName: '', externalName: '' })).toEqual({ machine: '机器上的模型', external: '外部模型' });
  });
  it('the list: a known name has what it is under it', () => {
    expect(modelEntries({ external: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' })).toEqual([
      { value: 'machine', label: 'Qwen3.5 Heretic', desc: '机器上的模型' },
      { value: 'external', label: 'm-test-2', desc: '外部模型' },
    ]);
  });
  it('the list: the machine\'s name not known has nothing under it; the outside model not set up says where', () => {
    expect(modelEntries({ external: false, machine: true })).toEqual([
      { value: 'machine', label: '机器上的模型' },
      { value: 'external', label: '外部模型', desc: '还没有配置：到「设置」里填' },
    ]);
  });
  it('the list: a page that does not say (no `external`) has no hint', () => {
    expect(modelEntries({})).toEqual([{ value: 'machine', label: '机器上的模型' }, { value: 'external', label: '外部模型' }]);
    expect(modelEntries({ external: true })[1]).toEqual({ value: 'external', label: '外部模型' });
  });
  it('the tooltip names the model, and is empty while only what it is shows', () => {
    expect(modelTitle('external', { externalName: 'm-test' })).toBe('外部模型：m-test');
    expect(modelTitle('machine', { machineName: 'Qwen3.5 Heretic' })).toBe('机器上的模型：Qwen3.5 Heretic');
    expect(modelTitle('machine', {})).toBe('');
  });
  it('a name in Latin letters stands apart from the Chinese around it', () => {
    expect(apart('m-test-2', '已用', '扩写：看过、改好再生成')).toBe('已用 m-test-2 扩写：看过、改好再生成');
    expect(apart('外部模型', '已用', '扩写')).toBe('已用外部模型扩写');
    expect(apart('Qwen', '', '在扩写…')).toBe('Qwen 在扩写…');
    expect(apart('m-test', '', '')).toBe('m-test ');
  });
  it('the notes', () => {
    expect(expandingNote('外部模型', 'external')).toBe('外部模型在扩写…');
    expect(expandingNote('Qwen3.5 Heretic', 'machine')).toBe('Qwen3.5 Heretic 在扩写（第一次要先加载模型，会慢一些）…');
    expect(expandedNote('Qwen3.5 Heretic')).toBe('已用 Qwen3.5 Heretic 扩写：看过、改好再生成');
  });
});

describe('busy and 还原', () => {
  it('starts idle: 扩写, nothing to go back to', () => {
    expect(EXPAND_IDLE).toEqual({ busy: false, before: null, note: '' });
    expect(expandButtonText(EXPAND_IDLE)).toBe('扩写');
    expect(canExpand(EXPAND_IDLE)).toBe(true);
    expect(expandUndo(EXPAND_IDLE)).toBeNull();
  });
  it('working: the button says so and a second press does nothing', () => {
    const run = expandBegin(EXPAND_IDLE, 'm-test', 'external');
    expect(run.busy).toBe(true);
    expect(run.note).toBe('m-test 在扩写…');
    expect(expandButtonText(run)).toBe('扩写中…');
    expect(canExpand(run)).toBe(false);
  });
  it('a result: back to idle with the text before it and a note', () => {
    const run = expandDone('before', 'm-test');
    expect(run).toEqual({ busy: false, before: 'before', note: '已用 m-test 扩写：看过、改好再生成' });
  });
  it('还原 gives the text before and clears; again it has nothing', () => {
    const out = expandUndo(expandDone('before', 'x'));
    expect(out).not.toBeNull();
    expect(out!.text).toBe('before');
    expect(out!.run).toEqual(EXPAND_IDLE);
    expect(expandUndo(out!.run)).toBeNull();
  });
  it('还原 does nothing while it works', () => {
    expect(expandUndo({ busy: true, before: 'before', note: 'x' })).toBeNull();
  });
  it('a failure clears the note and keeps what 还原 could go back to', () => {
    const run = expandFail(expandBegin(expandDone('older', 'x'), 'x', 'machine'));
    expect(run).toEqual({ busy: false, before: 'older', note: '' });
    expect(expandFail(expandBegin(EXPAND_IDLE, 'x', 'machine'))).toEqual(EXPAND_IDLE);
  });
  it('a value from elsewhere leaves nothing to go back to', () => {
    expect(expandForeign(expandDone('before', 'x'))).toEqual(EXPAND_IDLE);
    expect(expandForeign(EXPAND_IDLE)).toBe(EXPAND_IDLE);
    expect(expandForeign({ busy: true, before: null, note: 'n' })).toEqual({ busy: true, before: null, note: '' });
  });
});

describe('the lead pattern', () => {
  it('compiles, or is null (nothing, or not a pattern)', () => {
    expect(leadPattern('')).toBeNull();
    expect(leadPattern(undefined)).toBeNull();
    expect(leadPattern('(')).toBeNull();
    expect(leadPattern('a+')).toBeInstanceOf(RegExp);
  });
  it('isLead takes the whole word', () => {
    expect(isLead(A, LEAD)).toBe(true);
    expect(isLead(`x${A}`, LEAD)).toBe(false);
    expect(isLead('deepseek-tan', LEAD)).toBe(false);
    expect(isLead(A, null)).toBe(false);
  });
});

describe('where a word is', () => {
  it('a lead word anywhere, a plain word only between separators', () => {
    expect(findWord(`${A}\n${TEXT}`, A, LEAD)).toBe(0);
    expect(findWord(`${TEXT}, deepseek-tan`, 'deepseek-tan', LEAD)).toBe(TEXT.length + 2);
    expect(findWord('deepseek-tank', 'deepseek-tan', LEAD)).toBe(-1);
    expect(findWord('xdeepseek-tan', 'deepseek-tan', LEAD)).toBe(-1);
    expect(findWord('a, deepseek-tan，b', 'deepseek-tan', null)).toBe(3);
    expect(findWord('a、deepseek-tan', 'deepseek-tan', null)).toBe(2);
    expect(findWord('', 'x', null)).toBe(-1);
  });
  it('a word with pattern characters is searched as it is', () => {
    expect(findWord('a, (masterpiece:1.2), b', '(masterpiece:1.2)', null)).toBe(3);
    expect(findWord('a b', 'a.b', null)).toBe(-1);
  });
});

describe('cutting a word', () => {
  it('takes the comma after it, else the one before', () => {
    expect(cutWord('a, b, c', 'b', 3)).toBe('a, c');
    expect(cutWord('a, b', 'b', 3)).toBe('a');
    expect(cutWord('b, c', 'b', 0)).toBe('c');
    expect(cutWord('b', 'b', 0)).toBe('');
    expect(cutWord(`${TEXT}, deepseek-tan`, 'deepseek-tan', TEXT.length + 2)).toBe(TEXT);
  });
  it('takes only one comma', () => {
    expect(cutWord('a,, b', 'b', 4)).toBe('a,');
    expect(cutWord('a，b，c', 'b', 2)).toBe('a，c');
  });
  it('does not leave two spaces', () => {
    expect(cutWord('a b c', 'b', 2)).toBe('a c');
  });
});

describe('lead words at the start', () => {
  it('splitLead: none, one, several with commas or spaces, the rest trimmed at its start', () => {
    expect(splitLead(TEXT, LEAD)).toEqual({ tags: [], rest: TEXT });
    expect(splitLead(`${A}\n${TEXT}`, LEAD)).toEqual({ tags: [A], rest: TEXT });
    expect(splitLead(`${A}, ${B}\n${TEXT}`, LEAD)).toEqual({ tags: [A, B], rest: TEXT });
    expect(splitLead(`${A} ${B} ${TEXT}`, LEAD)).toEqual({ tags: [A, B], rest: TEXT });
    expect(splitLead(`  ${A}，${B}`, LEAD)).toEqual({ tags: [A, B], rest: '' });
  });
  it('splitLead: no pattern, no lead words; text before a lead word keeps it in the rest', () => {
    expect(splitLead(`${A}\n${TEXT}`, null)).toEqual({ tags: [], rest: `${A}\n${TEXT}` });
    expect(splitLead(`${TEXT}, ${A}`, LEAD)).toEqual({ tags: [], rest: `${TEXT}, ${A}` });
  });
  it('joinLead: the tags on the first line, the rest below', () => {
    expect(joinLead([A, B], TEXT)).toBe(`${A}, ${B}\n${TEXT}`);
    expect(joinLead([A], '')).toBe(A);
    expect(joinLead([], TEXT)).toBe(TEXT);
    expect(joinLead([], '')).toBe('');
  });
  it('split then join gives the text back (with the break after the tags)', () => {
    const { tags, rest } = splitLead(`${A}, ${B}\n${TEXT}`, LEAD);
    expect(joinLead(tags, rest)).toBe(`${A}, ${B}\n${TEXT}`);
  });
});

describe('a click on a word', () => {
  const set = (v: string, w: string, lead = LEAD) => {
    const r = toggleWord(v, w, lead);
    return r.kind === 'set' ? r.value : 'INSERT';
  };
  it('a lead word goes in at the start of the first line, on a line of its own', () => {
    expect(set(TEXT, A)).toBe(`${A}\n${TEXT}`);
    expect(set('', A)).toBe(A);
  });
  it('a second lead word joins the first with a comma', () => {
    expect(set(`${A}\n${TEXT}`, B)).toBe(`${A}, ${B}\n${TEXT}`);
  });
  it('a lead word comes out again, the others stay', () => {
    expect(set(`${A}, ${B}\n${TEXT}`, A)).toBe(`${B}\n${TEXT}`);
    expect(set(`${B}\n${TEXT}`, B)).toBe(TEXT);
    expect(set(B, B)).toBe('');
  });
  it('a lead word written elsewhere in the text is cut where it is', () => {
    expect(set(`${TEXT}, ${A}`, A)).toBe(TEXT);
  });
  it('a lead word goes at the start also with text before and after in the way', () => {
    expect(set(`line one\nline two`, A)).toBe(`${A}\nline one\nline two`);
  });
  it('a plain word asks to be inserted, or comes out with its comma', () => {
    expect(toggleWord(TEXT, 'deepseek-tan', LEAD)).toEqual({ kind: 'insert' });
    expect(set(`${TEXT}, deepseek-tan`, 'deepseek-tan')).toBe(TEXT);
    expect(set(`${B}\n${TEXT}, deepseek-tan`, 'deepseek-tan')).toBe(`${B}\n${TEXT}`);
  });
  it('without a lead pattern every word is plain', () => {
    expect(toggleWord(TEXT, A, null)).toEqual({ kind: 'insert' });
  });
});

describe('a word at the caret', () => {
  it('no caret: at the end, with a comma after text', () => {
    expect(insertWord('deepseek-tan', TEXT, null)).toEqual({ value: `${TEXT}, deepseek-tan`, caret: [TEXT.length + 14, TEXT.length + 14] });
  });
  it('an empty prompt: just the word', () => {
    expect(insertWord('w', '', null)).toEqual({ value: 'w', caret: [1, 1] });
  });
  it('the start, the middle, the end of the text', () => {
    expect(insertWord('w', 'abc', [0, 0])).toEqual({ value: 'w, abc', caret: [1, 1] });
    expect(insertWord('w', 'abc def', [3, 3])).toEqual({ value: 'abc, w def', caret: [6, 6] });
    expect(insertWord('w', 'abc', [3, 3])).toEqual({ value: 'abc, w', caret: [6, 6] });
  });
  it('no comma where the neighbour is a space or a comma', () => {
    expect(insertWord('w', 'abc, ', [5, 5])).toEqual({ value: 'abc, w', caret: [6, 6] });
    expect(insertWord('w', 'abc,def', [4, 4])).toEqual({ value: 'abc,w, def', caret: [5, 5] });
    expect(insertWord('w', 'a，b', [2, 2])).toEqual({ value: 'a，w, b', caret: [3, 3] });
    expect(insertWord('w', 'a，，b', [2, 2])).toEqual({ value: 'a，w，b', caret: [3, 3] });
    expect(insertWord('w', 'a b', [2, 2])).toEqual({ value: 'a w, b', caret: [3, 3] });
  });
  it('a selection is replaced', () => {
    expect(insertWord('w', 'abc def ghi', [4, 7])).toEqual({ value: 'abc w ghi', caret: [5, 5] });
  });
  it('a caret past the end of the text (the text got shorter) is the end', () => {
    expect(insertWord('w', 'ab', [9, 9])).toEqual({ value: 'ab, w', caret: [5, 5] });
  });
  it('the next word lands after the one before', () => {
    const one = insertWord('a1', 'abc', [3, 3]);
    expect(insertWord('b1', one.value, one.caret)).toEqual({ value: 'abc, a1, b1', caret: [11, 11] });
  });
});

describe('the panel', () => {
  const GROUPS: TriggerGroup[] = [
    { name: 'MoeMoeMoss', words: [{ word: A, label: '画师 ciloranko' }, { word: B, label: '画师 wlop' }, { word: 'deepseek-tan', label: 'deepseek-tan' }] },
  ];
  const TWO: TriggerGroup[] = [GROUPS[0]!, { name: '另一个', words: [{ word: 'second', label: 'second' }] }];
  it('the button counts the words, or the words the text holds', () => {
    expect(triggerButtonText(0, 3)).toBe('触发词（3）');
    expect(triggerButtonText(2, 3)).toBe('触发词 2/3');
  });
  it('one LoRA: no heading; the words in the text are pressed', () => {
    const v = triggerView(GROUPS, `${A}\n${TEXT}, deepseek-tan`, LEAD, '');
    expect(v.total).toBe(3);
    expect(v.used).toBe(2);
    expect(v.button).toBe('触发词 2/3');
    expect(v.groups).toHaveLength(1);
    expect(v.groups[0]!.heading).toBe(false);
    expect(v.groups[0]!.words.map((w) => w.on)).toEqual([true, false, true]);
    expect(v.none).toBe(false);
  });
  it('several LoRAs: each with its heading', () => {
    const v = triggerView(TWO, '', LEAD, '');
    expect(v.groups.map((g) => [g.name, g.heading])).toEqual([['MoeMoeMoss', true], ['另一个', true]]);
    expect(v.total).toBe(4);
    expect(v.button).toBe('触发词（4）');
  });
  it('none: nothing to show, no "no match" line', () => {
    const v = triggerView([], TEXT, LEAD, 'x');
    expect(v).toEqual({ total: 0, used: 0, button: '触发词（0）', groups: [], none: false });
  });
  it('the search box matches the chip\'s words or the word, in any case, trimmed', () => {
    const word = { word: A, label: '画师 ciloranko' };
    expect(wordMatches(word, '')).toBe(true);
    expect(wordMatches(word, '  ')).toBe(true);
    expect(wordMatches(word, 'cilo')).toBe(true);
    expect(wordMatches(word, 'CILO ')).toBe(true);
    expect(wordMatches(word, '画师')).toBe(true);
    expect(wordMatches(word, 'artist')).toBe(true);
    expect(wordMatches(word, 'wlop')).toBe(false);
    expect(wordMatches({ word: 'w', label: '' }, 'w')).toBe(true);
  });
  it('search: only the matching chips; a group without a match is hidden', () => {
    const v = triggerView(TWO, '', LEAD, 'cilo');
    expect(v.groups[0]!.words.map((w) => w.shown)).toEqual([true, false, false]);
    expect(v.groups[0]!.shown).toBe(true);
    expect(v.groups[1]!.shown).toBe(false);
    expect(v.none).toBe(false);
    expect(onlyWord(v)).toBe(A);
  });
  it('search: no match says so', () => {
    const v = triggerView(GROUPS, '', LEAD, 'zzz');
    expect(v.none).toBe(true);
    expect(v.groups[0]!.shown).toBe(false);
    expect(onlyWord(v)).toBeNull();
  });
  it('Enter takes a word only when one is left', () => {
    expect(onlyWord(triggerView(GROUPS, '', LEAD, ''))).toBeNull();
    expect(onlyWord(triggerView(GROUPS, '', LEAD, 'deep'))).toBe('deepseek-tan');
  });
  it('the search does not change what is pressed', () => {
    const v = triggerView(GROUPS, TEXT + ', deepseek-tan', LEAD, 'cilo');
    expect(v.used).toBe(1);
    expect(v.button).toBe('触发词 1/3');
  });
  it('usableGroups keeps the groups with words', () => {
    expect(usableGroups([{ name: 'a', words: [] }, null, { name: 'b', words: [{ word: 'w', label: 'w' }] }, { name: 'c' }])).toEqual([{ name: 'b', words: [{ word: 'w', label: 'w' }] }]);
    expect(usableGroups('x')).toEqual([]);
    expect(usableGroups(undefined)).toEqual([]);
  });
});
