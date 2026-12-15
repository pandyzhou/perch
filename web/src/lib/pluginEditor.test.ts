import { describe, expect, it } from 'vitest';
import {
  ED_HIDDEN, buildFile, checkJs, checkScript, fileTitle, fmtBytes, guideHref, hiddenBreak, hiddenBreakProblem, insertTab, isDirty, jumpTarget,
  letGoAsk, lineStarts, newFileError, problemOfCheck, problemsTitle, readFailText, refusalError, refusalProblems, refusedTitle, saveFailText,
  stillSaveAsk, stillWrongTitle, openingTitle, testRunShown,
} from './pluginEditor';

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

describe('lineStarts', () => {
  it('counts lines as JavaScript does', () => {
    expect(lineStarts('')).toEqual([0]);
    expect(lineStarts('a\nb')).toEqual([0, 2]);
    expect(lineStarts('a\r\nb')).toEqual([0, 3]);
    expect(lineStarts('a\rb')).toEqual([0, 2]);
    expect(lineStarts(`a${LS}b${PS}c`)).toEqual([0, 2, 4]);
    expect(lineStarts('a\n\nb')).toEqual([0, 2, 3]);
  });
});

describe('hiddenBreak', () => {
  it('finds the first U+2028 or U+2029 by the lines the editor shows', () => {
    expect(hiddenBreak('a\nb')).toBeNull();
    expect(hiddenBreak(`ab${LS}c`)).toEqual({ line: 1, column: 3 });
    expect(hiddenBreak(`x\nyy${PS}`)).toEqual({ line: 2, column: 3 });
    expect(hiddenBreak(`${LS}${PS}`)).toEqual({ line: 1, column: 1 });
    expect(ED_HIDDEN).toBe(`${LS}${PS}`);
  });
});

describe('jumpTarget', () => {
  const text = 'one\ntwo words\nthree';
  it('selects from the column to the end of the line', () => {
    expect(jumpTarget(text, 2, 5)).toEqual({ start: 8, end: 13, shown: 2 });
    expect(jumpTarget(text, 1, 1)).toEqual({ start: 0, end: 3, shown: 1 });
    expect(jumpTarget(text, 3, 1)).toEqual({ start: 14, end: 19, shown: 3 });
  });
  it('keeps the line and the column in range', () => {
    expect(jumpTarget(text, 99, 1).shown).toBe(3);
    expect(jumpTarget(text, 0, 0)).toEqual({ start: 0, end: 3, shown: 1 });
    expect(jumpTarget(text, 1, 99)).toEqual({ start: 3, end: 3, shown: 1 });
  });
  it('counts a hidden line end as JavaScript does and shows the line the editor shows', () => {
    const t = `a${LS}bc\nd`;
    // JavaScript's line 2 is "bc", which the editor shows on its line 1
    expect(jumpTarget(t, 2, 1)).toEqual({ start: 2, end: 4, shown: 1 });
    expect(jumpTarget(t, 3, 1)).toEqual({ start: 5, end: 6, shown: 2 });
  });
});

describe('insertTab', () => {
  it('puts two spaces over the selection', () => {
    expect(insertTab('abc', 1, 1)).toEqual({ text: 'a  bc', caret: 3 });
    expect(insertTab('abc', 0, 3)).toEqual({ text: '  ', caret: 2 });
    expect(insertTab('', 0, 0)).toEqual({ text: '  ', caret: 2 });
  });
});

describe('isDirty', () => {
  it('is about the open file only', () => {
    expect(isDirty(null, 'x', '')).toBe(false);
    expect(isDirty('a.js', 'x', 'x')).toBe(false);
    expect(isDirty('a.js', 'x', '')).toBe(true);
  });
});

describe('the build file and the guide', () => {
  it('knows the file the page runs as build.js', () => {
    expect(buildFile(null)).toBeNull();
    expect(buildFile({ page: null })).toBeNull();
    expect(buildFile({ page: { legacy: {} } })).toBeNull();
    expect(buildFile({ page: {} })).toBe('build.js');
    expect(buildFile({ page: { build: 'gen/b.js' } })).toBe('gen/b.js');
    expect(buildFile({ page: { build: '' } })).toBe('build.js');
  });
  it('opens the guide at the part about the file shown', () => {
    expect(guideHref('build.js', 'build.js')).toBe('/guide.html#build');
    expect(guideHref('plugin.yaml', 'build.js')).toBe('/guide.html#page');
    expect(guideHref('plugin.yaml', null)).toBe('/guide.html#yaml');
    expect(guideHref('scripts/run.sh', null)).toBe('/guide.html#scripts');
    expect(guideHref('agent.PY', 'build.js')).toBe('/guide.html#scripts');
    expect(guideHref('README.md', 'build.js')).toBe('/guide.html');
    // no file open and no page: the old rule says build
    expect(guideHref(null, null)).toBe('/guide.html#build');
  });
  it('offers 试运行 for the build file only', () => {
    expect(testRunShown('build.js', 'build.js')).toBe(true);
    expect(testRunShown('plugin.yaml', 'build.js')).toBe(false);
    expect(testRunShown(null, null)).toBe(false);
    expect(testRunShown('build.js', null)).toBe(false);
  });
});

describe('the words', () => {
  it('sizes', () => {
    expect(fmtBytes(0)).toBe('0 B');
    expect(fmtBytes(1023)).toBe('1023 B');
    expect(fmtBytes(2048)).toBe('2 KB');
    expect(fmtBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(fmtBytes(2 * 1024 ** 3)).toBe('2.00 GB');
  });
  it('a file that cannot be edited says why on hover', () => {
    expect(fileTitle({ path: 'a.py', text: true })).toBe('a.py');
    expect(fileTitle({ path: 'i.png', text: false })).toBe('i.png：不是文本文件，或大于 2 MB，不能在面板里编辑');
  });
  it('answers to sentences', () => {
    expect(refusalError({ error: '不行' })).toBe('不行');
    expect(refusalError({ error: 5 })).toBe('');
    expect(refusalError('text')).toBe('');
    expect(refusalError(null)).toBe('');
    expect(readFailText({ error: '没有' }, 400)).toBe('没有');
    expect(readFailText('x', 502)).toBe('HTTP 502');
    expect(saveFailText({ error: '写不进去' }, 400)).toBe('写不进去');
    expect(saveFailText(null, 500)).toBe('保存失败（HTTP 500）');
  });
  it('the problems of a refusal', () => {
    const pr = { file: 'plugin.yaml', line: 1, column: 2, message: 'm' };
    expect(refusalProblems({ error: 'e', problems: [pr] })).toEqual([pr]);
    expect(refusalProblems({ error: 'e' })).toEqual([]);
    expect(refusalProblems({ problems: 'x' })).toEqual([]);
    expect(refusalProblems(null)).toEqual([]);
  });
  it('the titles over the problems', () => {
    expect(problemsTitle(3)).toBe('3 处问题：点一下跳到那一行');
    expect(problemsTitle(3, '没有保存：')).toBe('没有保存：');
    expect(refusedTitle(2)).toBe('没有保存：2 处问题，点一下跳到那一行');
    expect(stillWrongTitle(2)).toBe('插件文件还有 2 处问题：');
    expect(stillWrongTitle(0)).toBe('');
    expect(openingTitle(1)).toBe('插件文件现在有 1 处问题：点一下跳到那一行');
    expect(openingTitle(0)).toBe('');
  });
  it('the questions', () => {
    expect(letGoAsk('plugin.yaml')).toBe('「plugin.yaml」有没保存的修改，放弃这些修改吗？');
    expect(stillSaveAsk('build.js', { line: 3, column: 7, message: '语法错误：x' })).toBe('build.js 第 3 行第 7 列：语法错误：x。仍然保存吗？');
  });
  it('a character the editor does not show', () => {
    const pr = hiddenBreakProblem('build.js', { line: 5, column: 4 });
    expect(pr).toMatchObject({ file: 'build.js', line: 5, column: 4, path: '' });
    expect(pr.message).toContain('U+2028');
  });
});

describe('newFileError', () => {
  it('takes relative paths with folders', () => {
    expect(newFileError('scripts/run.sh')).toBe('');
    expect(newFileError('a.txt')).toBe('');
  });
  it('refuses the rest', () => {
    for (const p of ['/etc/x', 'a\\b', 'a//b', 'a/', '../x', 'a/./b', 'a/../b', '.']) expect(newFileError(p), p).toBe('只能用相对路径，不能有 .. 和空的部分');
  });
});

describe('checkJs', () => {
  it('a text that compiles has no problem', () => {
    expect(checkJs('const a = 1;\nreturn a;', 'a.js')).toBeNull();
  });
  it('finds the line of an error, by the first line whose text up to it fails the same way', () => {
    const pr = checkJs('const a = 1;\nconst b = ;\nconst c = 3;', 'a.js');
    expect(pr).toMatchObject({ file: 'a.js', line: 2, column: 1, path: '' });
    expect(pr?.message.startsWith('语法错误：')).toBe(true);
  });
  it('a block that is never closed is a problem too (the line is the first one whose text up to it fails the same way)', () => {
    const pr = checkJs('function f() {\n  return 1;\n\n\n', 'a.js');
    expect(pr).not.toBeNull();
    expect(pr?.line).toBeGreaterThanOrEqual(1);
  });
});

describe('checkScript', () => {
  const ok = () => Promise.resolve(null);
  it('is quiet when the build box finds nothing', async () => {
    expect(await checkScript('x', 'a.js', true, ok)).toBeNull();
  });
  it('takes the line and column of the build box, a script wrapped for it minus the wrapper on its first line', async () => {
    let sent = '';
    const check = (s: string) => { sent = s; return Promise.resolve({ line: 1, column: 25, message: 'SyntaxError: Unexpected token' }); };
    const pr = await checkScript('const a = ;', 'run.js', false, check);
    expect(sent).toBe('void function () {const a = ;\n};');
    expect(pr).toEqual({ file: 'run.js', line: 1, column: 25 - 'void function () {'.length, path: '', message: '语法错误：Unexpected token' });
    // the page's own build.js goes in whole, with no wrapper to take off
    let whole = '';
    const pr2 = await checkScript('const a = ;', 'build.js', true, (s) => { whole = s; return Promise.resolve({ line: 1, column: 11, message: 'SyntaxError: x' }); });
    expect(whole).toBe('const a = ;');
    expect(pr2?.column).toBe(11);
  });
  it('an error of loading is told as that, and a line past the end is the last line', async () => {
    const pr = await checkScript('a\nb', 'build.js', true, () => Promise.resolve({ line: 40, column: 0, message: 'ReferenceError: q is not defined' }));
    expect(pr).toMatchObject({ line: 2, column: 1, message: '加载时出错：ReferenceError: q is not defined' });
  });
  it('a box that cannot say leaves it to the compile check, and one that fails too', async () => {
    const bad = 'const a = ;';
    const unsupported = await checkScript(bad, 'a.js', false, () => Promise.resolve({ line: 0, column: 0, message: '', unsupported: true }));
    expect(unsupported?.message.startsWith('语法错误：')).toBe(true);
    const rejected = await checkScript(bad, 'a.js', false, () => Promise.reject(new Error('gone')));
    expect(rejected?.line).toBe(1);
    expect(await checkScript('const a = 1;', 'a.js', false, () => Promise.reject(new Error('gone')))).toBeNull();
  });
});

describe('problemOfCheck', () => {
  it('words a syntax error and any other error differently', () => {
    expect(problemOfCheck({ line: 2, column: 3, message: 'SyntaxError:   bad' }, 'a\nb', 'x.js', true).message).toBe('语法错误：bad');
    expect(problemOfCheck({ line: 2, column: 3, message: 'Error: boom' }, 'a\nb', 'x.js', true).message).toBe('加载时出错：Error: boom');
  });
});
