// Inline Markdown: entities, emphasis, code spans, math, links, images (static/markdown.js, sections "inline").
// Ported without changing any rule; only the types and the handling of out-of-range indexes are new.
import { makeLink, mk, safeUrl, txt } from './util';

const ENTITIES: Record<string, string | undefined> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};
const ENTITY_RE = /^&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|amp|lt|gt|quot|apos|nbsp);/;
const SPECIAL_RE = /[\\`*_~[!<&$\n]|h(?=ttps?:\/\/)/g;
const URL_RE = /^https?:\/\/[^\s<>"'`\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/;
const AUTO_RE = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/;
const MAIL_RE = /^<([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>/;
const CJK_RE = /[\u3000-\u9fff\uff00-\uffef]/;

/** Text for the name an entity matched (`amp`, `#65`, `#x41`); a bad code point is U+FFFD. */
export function decodeEntity(name: string): string | undefined {
  if (name[0] !== '#') return ENTITIES[name];
  const cp = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(cp);
}

const isSpace = (c: string): boolean => c === '' || /\s/.test(c);
const isPunct = (c: string): boolean =>
  c !== '' && /[!-/:-@[-`{-~\u00a1-\u00bf\u2010-\u2027\u3001-\u3003\u3008-\u3011\uff01-\uff0f\uff1a-\uff20]/.test(c);

/** Flanking rules for a delimiter run; a CJK neighbour counts like a space or a punctuation mark. */
export function flanks(ch: string, prev: string, next: string): { open: boolean; close: boolean } {
  const prevLike = isSpace(prev) || isPunct(prev) || CJK_RE.test(prev);
  const nextLike = isSpace(next) || isPunct(next) || CJK_RE.test(next);
  const left = !isSpace(next) && (!isPunct(next) || prevLike);
  const right = !isSpace(prev) && (!isPunct(prev) || nextLike);
  if (ch === '_') return { open: left && (!right || isPunct(prev)), close: right && (!left || isPunct(next)) };
  return { open: left, close: right };
}

interface TextTok {
  x: 't';
  s: string;
}
interface NodeTok {
  x: 'n';
  n: Node;
}
interface DelimTok {
  x: 'd';
  ch: string;
  len: number;
  orig: number;
  open: boolean;
  close: boolean;
}
type Tok = TextTok | NodeTok | DelimTok;

/** ctx of the scanner: no links inside a link, the nesting depth, and a shared work budget. */
export interface InlineCtx {
  noLink: boolean;
  depth: number;
  b: { n: number };
}

function tokToNode(t: Tok): Node {
  return t.x === 'n' ? t.n : txt(t.x === 'd' ? t.ch.repeat(t.len) : t.s);
}

/** Pair up emphasis delimiters (a trimmed version of the CommonMark algorithm). */
function resolveEmphasis(toks: Tok[]): void {
  const stack: number[] = [];
  let wraps = 0;
  for (let c = 0; c < toks.length; c++) {
    const t = toks[c];
    if (!t || t.x !== 'd') continue;
    while (t.close && t.len > 0 && wraps < 150) {
      let found = -1;
      for (let k = stack.length - 1, seen = 0; k >= 0 && seen < 64; k--, seen++) {
        const oIdx = stack[k];
        const o = oIdx === undefined ? undefined : toks[oIdx];
        if (!o || o.x !== 'd' || o.ch !== t.ch || o.len === 0) continue;
        if (t.ch === '~' && (o.len < 2 || t.len < 2)) continue;
        if (t.ch !== '~' && (o.close || t.open) && (o.orig + t.orig) % 3 === 0 && !(o.orig % 3 === 0 && t.orig % 3 === 0)) continue;
        found = k;
        break;
      }
      if (found < 0) break;
      const oi = stack[found];
      const o = oi === undefined ? undefined : toks[oi];
      if (oi === undefined || !o || o.x !== 'd') break; // not reachable: the stack holds delimiter indexes
      const use = t.ch === '~' ? 2 : o.len >= 2 && t.len >= 2 ? 2 : 1;
      const w = mk(t.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em');
      for (let k = oi + 1; k < c; k++) {
        const tk = toks[k];
        if (tk) w.appendChild(tokToNode(tk));
      }
      toks.splice(oi + 1, c - oi - 1, { x: 'n', n: w });
      c = oi + 2;
      o.len -= use;
      t.len -= use;
      stack.length = found + 1;
      if (o.len === 0) stack.pop();
      wraps++;
    }
    if (t.len > 0 && t.open) stack.push(c);
  }
}

/** Scan `text` into tokens. */
function inlineTokens(text: string, ctx: InlineCtx): Tok[] {
  const toks: Tok[] = [];
  let buf = '';
  let i = 0;
  const n = text.length;
  const flush = (): void => {
    if (buf) {
      toks.push({ x: 't', s: buf });
      buf = '';
    }
  };
  const node = (nd: Node): void => {
    flush();
    toks.push({ x: 'n', n: nd });
  };
  const noClose: Record<number, boolean | undefined> = {}; // backtick run lengths that have no closing run later

  while (i < n) {
    SPECIAL_RE.lastIndex = i;
    const m = SPECIAL_RE.exec(text);
    if (!m) {
      buf += text.slice(i);
      break;
    }
    if (m.index > i) buf += text.slice(i, m.index);
    i = m.index;
    const c = text.charAt(i);

    if (c === '\n') {
      buf = buf.replace(/[ \t]+$/, '');
      node(mk('br'));
      i++;
      while (text[i] === ' ' || text[i] === '\t') i++;
      continue;
    }

    if (c === 'h') {
      // bare URL
      const prev = i ? (text[i - 1] ?? '') : '';
      const um = /[A-Za-z0-9_]/.test(prev) ? null : URL_RE.exec(text.slice(i, i + 2100));
      if (um && !ctx.noLink) {
        let u = um[0];
        for (;;) {
          const before = u;
          u = u.replace(/[.,;:!?*_~]+$/, '');
          if (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) u = u.slice(0, -1);
          if (u.endsWith(']') && (u.match(/\[/g) || []).length < (u.match(/\]/g) || []).length) u = u.slice(0, -1);
          if (u === before) break;
        }
        const href = safeUrl(u);
        if (href) {
          const a = makeLink(href);
          a.textContent = u;
          node(a);
          i += u.length;
          continue;
        }
      }
      buf += 'h';
      i++;
      continue;
    }

    if (c === '\\') {
      const nx = text[i + 1];
      if (nx === '(' || nx === '[') {
        // \( \) and \[ \] are math
        const end = text.indexOf(nx === '(' ? '\\)' : '\\]', i + 2);
        if (end > 0 && end - i < 5000) {
          node(mk('code', 'md-math', text.slice(i, end + 2)));
          i = end + 2;
          continue;
        }
      }
      if (nx !== undefined && /[!-/:-@[-`{-~]/.test(nx)) {
        buf += nx;
        i += 2;
        continue;
      }
      buf += '\\';
      i++;
      continue;
    }

    if (c === '$') {
      if (text[i + 1] === '$') {
        const end = text.indexOf('$$', i + 2);
        if (end > i + 2 && end - i < 5000) {
          node(mk('code', 'md-math', text.slice(i, end + 2)));
          i = end + 2;
          continue;
        }
      } else if (i + 1 < n && !/[\s$]/.test(text[i + 1] ?? '')) {
        let j = i + 1;
        const lim = Math.min(n, i + 300);
        let end = -1;
        for (; j < lim; j++) {
          const cj = text[j];
          if (cj === '\n') break;
          if (cj === '\\') {
            j++;
            continue;
          }
          if (cj === '$') {
            if (!/\s/.test(text[j - 1] ?? '') && !/[0-9]/.test(text[j + 1] || '')) end = j;
            break;
          }
        }
        if (end > 0) {
          node(mk('code', 'md-math', text.slice(i, end + 1)));
          i = end + 1;
          continue;
        }
      }
      buf += '$';
      i++;
      continue;
    }

    if (c === '&') {
      const em = ENTITY_RE.exec(text.slice(i, i + 12));
      if (em) {
        buf += decodeEntity(em[1] ?? '');
        i += em[0].length;
        continue;
      }
      buf += '&';
      i++;
      continue;
    }

    if (c === '`') {
      let j = i;
      while (text[j] === '`') j++;
      const len = j - i;
      let close = -1;
      if (!noClose[len]) {
        let k = j;
        while (k < n) {
          const p = text.indexOf('`', k);
          if (p < 0) break;
          let q = p;
          while (text[q] === '`') q++;
          if (q - p === len) {
            close = p;
            break;
          }
          k = q;
        }
        if (close < 0) noClose[len] = true;
      }
      if (close < 0) {
        buf += text.slice(i, j);
        i = j;
        continue;
      }
      let code = text.slice(j, close).replace(/\n/g, ' ');
      if (code.length > 2 && code[0] === ' ' && code[code.length - 1] === ' ' && code.trim()) code = code.slice(1, -1);
      node(mk('code', null, code));
      i = close + len;
      continue;
    }

    if (c === '*' || c === '_' || c === '~') {
      let j = i;
      while (text[j] === c) j++;
      const len = j - i;
      if (c === '~' && len !== 2) {
        buf += text.slice(i, j);
        i = j;
        continue;
      }
      const f = flanks(c, i ? (text[i - 1] ?? '') : '', text[j] || '');
      flush();
      toks.push({ x: 'd', ch: c, len, orig: len, open: f.open, close: f.close });
      i = j;
      continue;
    }

    if (c === '<') {
      const sl = text.slice(i, i + 2100);
      const am = AUTO_RE.exec(sl);
      if (am) {
        const au = am[1] ?? '';
        const href = ctx.noLink ? null : safeUrl(au);
        if (href) {
          const a = makeLink(href);
          a.textContent = au;
          node(a);
        } else buf += am[0];
        i += am[0].length;
        continue;
      }
      const mm = MAIL_RE.exec(sl);
      if (mm && !ctx.noLink) {
        const addr = mm[1] ?? '';
        const a = makeLink('mailto:' + addr);
        a.textContent = addr;
        node(a);
        i += mm[0].length;
        continue;
      }
      buf += '<'; // raw HTML stays text
      i++;
      continue;
    }

    // [ and ![ : links and images
    const isImg = c === '!';
    if (isImg && text[i + 1] !== '[') {
      buf += '!';
      i++;
      continue;
    }
    const lb = isImg ? i + 1 : i;
    const lk = parseLink(text, lb, ctx);
    if (!lk) {
      buf += text.slice(i, lb + 1);
      i = lb + 1;
      continue;
    }
    const href = safeUrl(lk.url);
    if (isImg) {
      // never load the picture: show a link-like text instead
      const label = '「图片：' + text.slice(lb + 1, lk.textEnd).replace(/\s+/g, ' ').trim() + '」';
      if (href && !ctx.noLink) {
        const a = makeLink(href, lk.title);
        a.textContent = label;
        node(a);
      } else node(mk('span', 'md-img', label));
    } else if (href && !ctx.noLink) {
      const a = makeLink(href, lk.title);
      if (ctx.depth < 4) inlineInto(a, text.slice(lb + 1, lk.textEnd), { noLink: true, depth: ctx.depth + 1, b: ctx.b });
      else a.textContent = text.slice(lb + 1, lk.textEnd);
      node(a);
    } else {
      const sp = mk('span', 'md-nolink', null);
      node(sp);
      if (ctx.depth < 4) inlineInto(sp, text.slice(lb + 1, lk.textEnd), { noLink: ctx.noLink, depth: ctx.depth + 1, b: ctx.b });
      else sp.textContent = text.slice(lb + 1, lk.textEnd);
    }
    i = lk.end;
  }
  flush();
  resolveEmphasis(toks);
  return toks;
}

export interface ParsedLink {
  textEnd: number;
  url: string;
  title: string;
  end: number;
}

/** `[text](dest "title")` starting at the "[" at `lb`; null when it is not a complete link. */
export function parseLink(text: string, lb: number, ctx: InlineCtx): ParsedLink | null {
  const n = text.length;
  let depth = 1;
  let j = lb + 1;
  const lim = Math.min(n, lb + 1500);
  while (j < lim && depth > 0) {
    if (--ctx.b.n < 0) return null;
    const ch = text[j];
    if (ch === '\\') j++;
    else if (ch === '[') {
      if (++depth > 24) return null;
    } else if (ch === ']') depth--;
    j++;
  }
  if (depth !== 0 || text[j] !== '(') return null;
  const textEnd = j - 1;
  j++;
  while (text[j] === ' ' || text[j] === '\t' || text[j] === '\n') j++;
  let url: string;
  if (text[j] === '<') {
    const e = text.indexOf('>', j);
    if (e < 0 || e - j > 2000 || text.slice(j, e).includes('\n')) return null;
    url = text.slice(j + 1, e);
    j = e + 1;
  } else {
    let par = 0;
    const s = j;
    while (j < n && j - s < 2000) {
      const ch = text[j] ?? '';
      if (/\s/.test(ch)) break;
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '(') par++;
      else if (ch === ')') {
        if (par === 0) break;
        par--;
      }
      j++;
    }
    url = text.slice(s, j).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  }
  while (text[j] === ' ' || text[j] === '\t' || text[j] === '\n') j++;
  let title = '';
  const q = text[j];
  if (q === '"' || q === "'" || q === '(') {
    const close = q === '(' ? ')' : q;
    const e = text.indexOf(close, j + 1);
    if (e < 0 || e - j > 500) return null;
    title = text.slice(j + 1, e);
    j = e + 1;
    while (text[j] === ' ' || text[j] === '\t' || text[j] === '\n') j++;
  }
  if (text[j] !== ')') return null;
  return { textEnd, url, title, end: j + 1 };
}

/** Append the inline content of `text` to `parent`. `ctx` is only given by the recursion. */
export function inlineInto(parent: Node, text: string, ctx?: InlineCtx | null): void {
  const toks = inlineTokens(text, ctx || { noLink: false, depth: 0, b: { n: 3000000 } });
  let run = ''; // merge neighbouring text so unpaired delimiters do not split a word
  for (const t of toks) {
    if (t.x === 'n') {
      if (run) {
        parent.appendChild(txt(run));
        run = '';
      }
      parent.appendChild(t.n);
    } else run += t.x === 'd' ? t.ch.repeat(t.len) : t.s;
  }
  if (run) parent.appendChild(txt(run));
}
