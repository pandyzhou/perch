// The logic of the editor of a plugin's files (the old `ED` helpers of static/plugins.js): where a line starts as JavaScript counts
// lines, the line ends the editor does not show, the place a "line:column" is in the text, the check of a JavaScript file before it
// is saved, and the words the editor says.
import type { Plugin, PluginProblem } from '../api/types';
import type { CheckResult } from './buildbox';

/** U+2028 and U+2029 (LINE and PARAGRAPH SEPARATOR): JavaScript ends a line at them, a textarea does not show one. */
export const ED_HIDDEN = String.fromCharCode(0x2028, 0x2029);
/** Every character JavaScript ends a line at; with \r\n as one line end. */
export const ED_BREAKS = `\n\r${ED_HIDDEN}`;

/** Where each line starts, counted as JavaScript counts lines: \n, \r\n, \r, U+2028 and U+2029 end one. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  const re = new RegExp(`\r\n|[${ED_BREAKS}]`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) starts.push(m.index + m[0].length);
  return starts;
}

/** The first U+2028 or U+2029: JavaScript ends a line there, the editor does not show one. Its place (lines as the editor shows them), or null. */
export function hiddenBreak(text: string): { line: number; column: number } | null {
  const i = text.search(new RegExp(`[${ED_HIDDEN}]`));
  if (i < 0) return null;
  const before = text.slice(0, i).split('\n');
  return { line: before.length, column: (before[before.length - 1] ?? '').length + 1 };
}

/** The file a plugin's page runs as build.js (`page.build`), or null without a generated page. */
export function buildFile(p: Pick<Plugin, 'page'> | null | undefined): string | null {
  if (!p?.page || p.page.legacy) return null;
  const b = p.page['build'];
  return typeof b === 'string' && b ? b : 'build.js';
}

/** Where 「说明」 opens the authoring guide for the file shown: the part about build.js, the page description, a plugin.yaml, a script. */
export function guideAnchor(path: string | null, build: string | null): string {
  if (path === build) return 'build';
  if (path === 'plugin.yaml') return build ? 'page' : 'yaml';
  return /\.(py|sh)$/i.test(path ?? '') ? 'scripts' : '';
}

export const guideHref = (path: string | null, build: string | null): string => {
  const a = guideAnchor(path, build);
  return `/guide.html${a ? `#${a}` : ''}`;
};

/** Whether 「试运行」 is offered: for the page's build.js only. */
export const testRunShown = (path: string | null, build: string | null): boolean => !!path && path === build;

/** Whether the text differs from what was saved or loaded (no file open: nothing to lose). */
export const isDirty = (path: string | null, value: string, saved: string): boolean => path != null && value !== saved;

/** The size of a file as the list says it (the old `fmtBytes`). */
export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

/** Where a place "line:column" (from 1, lines as JavaScript counts them) is in the text: the selection that marks the rest of its line, and the line the editor shows it on. */
export function jumpTarget(text: string, line: number, column: number): { start: number; end: number; shown: number } {
  const starts = lineStarts(text);
  const n = Math.min(Math.max(1, line || 1), starts.length);
  const pos = starts[n - 1] ?? 0;
  const rest = text.slice(pos).search(new RegExp(`[${ED_BREAKS}]`));
  const len = rest < 0 ? text.length - pos : rest;
  const col = Math.min(Math.max(0, (column || 1) - 1), len);
  // the editor breaks lines at \n only
  const shown = text.slice(0, pos).split('\n').length;
  return { start: pos + col, end: pos + len, shown };
}

/** What a Tab key puts in: two spaces over the selection; the text and where the caret goes. */
export function insertTab(text: string, start: number, end: number): { text: string; caret: number } {
  return { text: `${text.slice(0, start)}  ${text.slice(end)}`, caret: start + 2 };
}

/** The `error` of a refusal (the panel answers JSON with it), or '' when there is none. */
export function refusalError(data: unknown): string {
  if (data && typeof data === 'object' && 'error' in data) {
    const e = (data as { error: unknown }).error;
    if (typeof e === 'string') return e;
  }
  return '';
}

/** A file that could not be read: the panel's sentence, else the status. */
export const readFailText = (data: unknown, status: number): string => refusalError(data) || `HTTP ${status}`;
/** A file that could not be saved: the panel's sentence, else the status. */
export const saveFailText = (data: unknown, status: number): string => refusalError(data) || `保存失败（HTTP ${status}）`;

/** The problems a refusal lists (none when it has none). */
export function refusalProblems(data: unknown): PluginProblem[] {
  if (data && typeof data === 'object' && 'problems' in data) {
    const p = (data as { problems: unknown }).problems;
    if (Array.isArray(p)) return p as PluginProblem[];
  }
  return [];
}

/** The line over a list of problems; `title` is what the caller says, else the count. */
export const problemsTitle = (n: number, title?: string): string => title || `${n} 处问题：点一下跳到那一行`;

/** The title over the problems a refused save lists. */
export const refusedTitle = (n: number): string => `没有保存：${n} 处问题，点一下跳到那一行`;
/** The title over the problem a check before saving found. */
export const checkedTitle = '保存前的检查发现：';
/** The title over the problem of a text that must not be saved. */
export const notSavedTitle = '没有保存：';
/** The title over what is still wrong with the plugin's files after a save (empty: the default one). */
export const stillWrongTitle = (n: number): string => (n ? `插件文件还有 ${n} 处问题：` : '');
/** The title over the problems the plugin had when the editor opened (empty: the default one). */
export const openingTitle = (n: number): string => (n ? `插件文件现在有 ${n} 处问题：点一下跳到那一行` : '');

/** The problem of a U+2028 or U+2029 in a script: its reported lines would be off by one after it. */
export function hiddenBreakProblem(file: string, at: { line: number; column: number }): PluginProblem {
  return { file, line: at.line, column: at.column, path: '', message: '这里有一个看不见的换行字符（U+2028 或 U+2029），JavaScript 会把它算作换行，行号就对不上了：删掉它再保存' };
}

/** What the toast says of a refused U+2028 / U+2029. */
export const hiddenBreakToast = (file: string, line: number): string => `${file} 第 ${line} 行有一个看不见的换行字符，删掉它再保存`;

/** The question when the check before saving found a problem. */
export const stillSaveAsk = (file: string, pr: Pick<PluginProblem, 'line' | 'column' | 'message'>): string =>
  `${file} 第 ${pr.line} 行第 ${pr.column} 列：${pr.message}。仍然保存吗？`;

/** The question when a change would be let go. */
export const letGoAsk = (path: string | null): string => `「${path}」有没保存的修改，放弃这些修改吗？`;

/** A file the panel cannot edit. */
export const notEditableText = (path: string): string => `${path} 不能在面板里编辑`;
/** The hover text of a file's button. */
export const fileTitle = (f: { path: string; text: boolean }): string => (f.text ? f.path : `${f.path}：不是文本文件，或大于 2 MB，不能在面板里编辑`);

/** A relative path of a new file: none that starts at the root, has a backslash, an empty part or a . or .. part; the sentence when it is not one. */
export function newFileError(path: string): string {
  if (path.startsWith('/') || path.includes('\\') || path.split('/').some((x) => !x || x === '.' || x === '..')) return '只能用相对路径，不能有 .. 和空的部分';
  return '';
}

/**
 * A syntax error in JavaScript text, found by compiling it in the page without running it (wrapped in a function that is never called:
 * `new Function` only parses). A problem, or null. Only for a browser that cannot run the build box.
 */
export function checkJs(text: string, file: string): PluginProblem | null {
  const parse = (src: string): unknown => {
    try {
      new Function(src); // compiled, never called: only its syntax is checked
      return null;
    } catch (e) {
      return e;
    }
  };
  const err = parse(text);
  // an EvalError: the page may not compile code (its CSP), so there is nothing to check with
  if (!(err instanceof SyntaxError)) return null;
  const lines = text.split('\n');
  let lo = 1;
  let hi = lines.length;
  if (/end of input/i.test(err.message)) {
    lo = hi;
    while (lo > 1 && !(lines[lo - 1] ?? '').trim()) lo -= 1;
  } else {
    // the message does not say where: the first line whose text up to it fails the same way
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const e2 = parse(lines.slice(0, mid).join('\n'));
      if (e2 instanceof Error && e2.message === err.message) hi = mid;
      else lo = mid + 1;
    }
  }
  return { file, line: lo, column: 1, path: '', message: `语法错误：${err.message}` };
}

/** What the build box says of a script turned into a problem of the file (the old end of `edCheckScript`). */
export function problemOfCheck(r: Exclude<CheckResult, null>, text: string, file: string, whole: boolean): PluginProblem {
  const pre = PRELUDE.length;
  const lines = lineStarts(text).length;
  const line = Math.min(Math.max(1, r.line || 1), lines);
  let column = Math.max(1, r.column || 1);
  if (!whole && line === 1) column = Math.max(1, column - pre);
  const msg = String(r.message || '');
  const syntax = /^SyntaxError:\s*/.test(msg);
  return { file, line, column, path: '', message: syntax ? `语法错误：${msg.replace(/^SyntaxError:\s*/, '')}` : `加载时出错：${msg}` };
}

const PRELUDE = 'void function () {';

/**
 * A JavaScript file's error before it is saved: a problem, or null. In the build box (`check`: exact line and column, nothing runs in the
 * panel): the page's build.js is loaded the way the page loads it (`whole`: its top level runs, in the sandbox); another script is only
 * compiled (wrapped in a function that is never called). A box that cannot say (it fails, or this browser cannot start it) leaves it to the
 * page's own compile check.
 */
export async function checkScript(text: string, file: string, whole: boolean, check: (source: string) => Promise<CheckResult>): Promise<PluginProblem | null> {
  let r: CheckResult;
  try {
    r = await check(whole ? text : `${PRELUDE}${text}\n};`);
  } catch {
    r = { line: 0, column: 0, message: '', unsupported: true };
  }
  if (!r) return null;
  if (!r.unsupported) return problemOfCheck(r, text, file, whole);
  return checkJs(text, file);
}
