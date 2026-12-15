// Block structure of Markdown: lines in, block descriptors out. No DOM here (static/markdown.js, section "blocks").
// Ported without changing any rule; only the types and the handling of out-of-range indexes are new.
import { MAX_DEPTH, indentOf } from './util';

export const FENCE_RE = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;
export const HEAD_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
export const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
export const QUOTE_RE = /^ {0,3}>/;
export const LIST_RE = /^( *)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
export const DELIM_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
export const isBlank = (l: string): boolean => !/\S/.test(l);

/** A group of a match that always takes part in it. */
const grp = (m: RegExpExecArray, k: number): string => m[k] ?? '';
const lineAt = (lines: string[], i: number): string => lines[i] ?? '';

export interface ListItem {
  lines: string[];
  task: boolean | null;
}

export interface TableDesc {
  head: string[];
  align: string[];
}

export type BlockBody =
  | { t: 'raw'; text: string }
  | { t: 'code'; lang: string; code: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'hr' }
  | { t: 'math'; text: string }
  | { t: 'quote'; lines: string[] }
  | { t: 'list'; ordered: boolean; start: number; loose: boolean; items: ListItem[] }
  | { t: 'table'; head: string[]; align: string[]; rows: string[][] }
  | { t: 'p'; lines: string[] };

/** At the top level each block carries `src`, the text it came from. */
export type Block = BlockBody & { src?: string };

/** The fence match of a line (indent, fence, info string), or null. */
export function fenceAt(line: string): RegExpExecArray | null {
  const m = FENCE_RE.exec(line);
  if (!m) return null;
  if (grp(m, 2)[0] === '`' && grp(m, 3).includes('`')) return null;
  return m;
}

/** Does this line start a block that may interrupt a paragraph? */
export function startsBlock(line: string): boolean {
  if (fenceAt(line) || HEAD_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) return true;
  const m = LIST_RE.exec(line);
  if (m && m[3] !== undefined && m[3].trim()) return /^[-+*]$/.test(grp(m, 2)) || /^1[.)]$/.test(grp(m, 2));
  return false;
}

/** The cells of a table row; `\|` is a pipe in a cell. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s[0] === '|') s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += s.charAt(i);
  }
  cells.push(cur.trim());
  return cells;
}

/** A table starts at line `i` when it holds a header row and a delimiter row of the same width. */
export function tableAt(lines: string[], i: number): TableDesc | null {
  if (i + 1 >= lines.length || !lineAt(lines, i).includes('|') || !DELIM_RE.test(lineAt(lines, i + 1))) return null;
  const head = splitRow(lineAt(lines, i));
  const delim = splitRow(lineAt(lines, i + 1));
  if (head.length !== delim.length || head.length > 100) return null;
  if (!lineAt(lines, i).includes('|') && !lineAt(lines, i + 1).includes('|')) return null;
  return { head, align: delim.map((d) => (d[0] === ':' ? (d.endsWith(':') ? 'c' : 'l') : d.endsWith(':') ? 'r' : '')) };
}

export const expandTabs = (l: string): string => l.replace(/^\t+/, (t) => '    '.repeat(t.length));

/** `m0` is the match of the list's first line, taken on the line with its tabs expanded, as the rest is. */
function parseList(lines: string[], start: number, m0: RegExpExecArray): { desc: BlockBody; next: number } {
  const n = lines.length;
  const base = grp(m0, 1).length;
  const ordered = /\d/.test(grp(m0, 2)[0] ?? '');
  const startNum = ordered ? parseInt(grp(m0, 2), 10) : 0;
  const items: ListItem[] = [];
  let loose = false;
  let i = start;
  while (i < n) {
    const m = LIST_RE.exec(expandTabs(lineAt(lines, i)));
    if (!m || grp(m, 1).length > base + 1 || grp(m, 1).length < base || /\d/.test(grp(m, 2)[0] ?? '') !== ordered) break;
    if (HR_RE.test(lineAt(lines, i))) break;
    const content = m[3] || '';
    const spaces = content.length
      ? Math.min(Math.max(expandTabs(lineAt(lines, i)).slice(grp(m, 1).length + grp(m, 2).length).length - content.length, 1), 4)
      : 1;
    const ci = grp(m, 1).length + grp(m, 2).length + spaces;
    const body: string[] = [content];
    i++;
    while (i < n) {
      const l = expandTabs(lineAt(lines, i));
      if (isBlank(l)) {
        let j = i;
        while (j < n && isBlank(lineAt(lines, j))) j++;
        if (j >= n) {
          i = j;
          break;
        }
        const nl = expandTabs(lineAt(lines, j));
        const nm = LIST_RE.exec(nl);
        if (indentOf(nl) >= ci) {
          for (; i < j; i++) body.push('');
          loose = true;
          continue;
        }
        if (nm && grp(nm, 1).length <= base + 1 && grp(nm, 1).length >= base && /\d/.test(grp(nm, 2)[0] ?? '') === ordered) {
          i = j;
          loose = true;
        }
        break;
      }
      const lead2 = indentOf(l);
      if (lead2 >= ci) {
        body.push(l.slice(ci));
        i++;
        continue;
      }
      if (LIST_RE.test(l) && !HR_RE.test(l)) {
        if (lead2 <= base + 1) break;
        body.push(l.slice(lead2));
        i++;
        continue;
      }
      if (!isBlank(body[body.length - 1] ?? '') && !startsBlock(l)) {
        body.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    let task: boolean | null = null;
    const first = body[0] ?? '';
    const tm = /^\[([ xX])\][ \t]+/.exec(first);
    if (tm) {
      task = tm[1] !== ' ';
      body[0] = first.slice(tm[0].length);
    }
    items.push({ lines: body, task });
  }
  return { desc: { t: 'list', ordered, start: startNum, loose, items }, next: i };
}

/** One-line math: `$$ x $$` or `\[ x \]` with the closing mark on the same line. */
export function mathOneLine(line: string): boolean {
  const t = line.trim();
  const open = t.startsWith('$$') ? '$$' : '\\[';
  const close = open === '$$' ? '$$' : '\\]';
  return t.length >= open.length + close.length + 1 && t.endsWith(close);
}

/** Thrown by the top-level parse when a list line that starts with a tab shows up (see `parseBlocks`). */
class TabListLine extends Error {}

/**
 * Split lines into block descriptors. At the top level each carries `src`, the text it came from.
 *
 * The old renderer threw a TypeError for a list line that starts with a tab ("\t- a"): it asked whether the line
 * is a list with its tabs expanded, then parsed the raw line. Here the text is rendered as if its tabs were
 * expanded first: when the top-level parse meets such a line, it starts again on the lines with their leading tabs
 * expanded (`expandTabs`). A text without such a line is parsed as it always was.
 */
export function parseBlocks(lines: string[], depth: number, top: boolean): Block[] {
  if (!top) return parseLevel(lines, depth, false, false);
  try {
    return parseLevel(lines, depth, true, true);
  } catch (e) {
    if (!(e instanceof TabListLine)) throw e;
    return parseLevel(lines.map(expandTabs), depth, true, false);
  }
}

function parseLevel(lines: string[], depth: number, top: boolean, strict: boolean): Block[] {
  const out: Block[] = [];
  const n = lines.length;
  let i = 0;
  while (i < n) {
    const line = lineAt(lines, i);
    if (isBlank(line)) {
      i++;
      continue;
    }
    const s = i;
    let d: Block;
    let fm: RegExpExecArray | null;
    let hm: RegExpExecArray | null;
    let lm: RegExpExecArray | null;
    let tm: TableDesc | null;
    if (depth >= MAX_DEPTH) {
      d = { t: 'raw', text: lines.slice(i).join('\n') };
      i = n;
    } else if ((fm = fenceAt(line))) {
      const fence = grp(fm, 2);
      const fc = fence.charAt(0);
      const len = fence.length;
      const indent = grp(fm, 1).length;
      const body: string[] = [];
      i++;
      while (i < n) {
        const t = lineAt(lines, i).trim();
        if (t.length >= len && t === fc.repeat(t.length) && indentOf(lineAt(lines, i)) <= 3) {
          i++;
          break;
        }
        body.push(indent ? lineAt(lines, i).replace(new RegExp('^ {0,' + indent + '}'), '') : lineAt(lines, i));
        i++;
      }
      d = { t: 'code', lang: grp(fm, 3).split(/[\s{]/)[0] ?? '', code: body.join('\n') };
    } else if ((hm = HEAD_RE.exec(line))) {
      d = { t: 'h', level: grp(hm, 1).length, text: (hm[2] || '').replace(/(^|[ \t]+)#+$/, '') };
      i++;
    } else if (HR_RE.test(line)) {
      d = { t: 'hr' };
      i++;
    } else if (/^ {0,3}(\$\$|\\\[)/.test(line) && !mathOneLine(line)) {
      const close = line.trim().startsWith('$$') ? '$$' : '\\]';
      const body = [line];
      i++;
      while (i < n) {
        body.push(lineAt(lines, i));
        i++;
        if ((body[body.length - 1] ?? '').trim().endsWith(close)) break;
      }
      d = { t: 'math', text: body.join('\n').trim() };
    } else if (QUOTE_RE.test(line)) {
      const inner: string[] = [];
      while (i < n) {
        const l = lineAt(lines, i);
        if (QUOTE_RE.test(l)) inner.push(l.replace(/^ {0,3}> ?/, ''));
        else if (!isBlank(l) && inner.length && !isBlank(inner[inner.length - 1] ?? '') && !startsBlock(l)) inner.push(l);
        else break;
        i++;
      }
      d = { t: 'quote', lines: inner };
    } else if ((lm = LIST_RE.exec(expandTabs(line)))) {
      // The old code parsed the raw line here, which does not match when it starts with a tab: a TypeError.
      if (strict && !LIST_RE.test(line)) throw new TabListLine();
      const r = parseList(lines, i, lm);
      d = r.desc;
      i = r.next;
    } else if ((tm = tableAt(lines, i))) {
      const rows: string[][] = [];
      i += 2;
      while (i < n && !isBlank(lineAt(lines, i)) && !fenceAt(lineAt(lines, i)) && !HEAD_RE.test(lineAt(lines, i)) && !QUOTE_RE.test(lineAt(lines, i))) {
        const cells = splitRow(lineAt(lines, i));
        while (cells.length < tm.head.length) cells.push('');
        rows.push(cells.slice(0, tm.head.length));
        i++;
      }
      d = { t: 'table', head: tm.head, align: tm.align, rows };
    } else {
      const body = [line];
      i++;
      while (i < n && !isBlank(lineAt(lines, i)) && !startsBlock(lineAt(lines, i)) && !tableAt(lines, i)) {
        body.push(lineAt(lines, i));
        i++;
      }
      d = { t: 'p', lines: body };
    }
    if (top) d.src = lines.slice(s, i).join('\n');
    out.push(d);
  }
  return out;
}
