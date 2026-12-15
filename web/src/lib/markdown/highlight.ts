// The code highlighter (static/markdown.js, section "highlighter"). The tokenizers produce pieces
// [class, text]; `highlight` turns them into text nodes and span.t-* nodes. Ported without changing a rule.
import { MAX_HL, indentOf, mk, txt } from './util';

const W = (s: string): Set<string> => new Set(s.split(' '));
const JS_KW =
  'break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await get set as';
const JS_TY = 'Array Object String Number Boolean Map Set Promise Date Math JSON Error Symbol RegExp BigInt console window document';
const C_KW =
  'auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while';
const C_TY = 'void char short int long float double signed unsigned size_t bool FILE uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t';

/** The description of a language for `tokenize`: comment, quote and word rules. */
interface Lang {
  c?: string[]; // line comment starts
  b?: [string, string][]; // block comments: open, close
  q?: string; // quote characters
  tq?: number; // triple-quoted strings
  prefix?: number; // string prefixes (r"", f"", ...)
  at?: number; // @annotations
  ivar?: number; // @ivars
  pascal?: number; // Pascal-case words are types
  dollar?: number; // $variables
  lifetime?: number; // 'a lifetimes
  macro?: number; // name! macros
  pp?: number; // #preprocessor lines
  ci?: number; // keywords are case-insensitive
  key?: number; // "key": in JSON
  kw?: Set<string>;
  ty?: Set<string>;
  lit?: Set<string>;
}

const SLASH: Lang = { c: ['//'], b: [['/*', '*/']], q: '"\'' };

const LANG: Record<string, Lang | undefined> = {
  js: { ...SLASH, q: '"\'`', kw: W(JS_KW), ty: W(JS_TY), lit: W('true false null undefined NaN Infinity'), pascal: 1 },
  ts: {
    ...SLASH,
    q: '"\'`',
    kw: W(JS_KW + ' interface type enum implements namespace declare abstract readonly private public protected keyof is infer satisfies'),
    ty: W(JS_TY + ' string number boolean any unknown never object bigint symbol Record Partial Required Pick Omit'),
    lit: W('true false null undefined NaN Infinity'),
    pascal: 1,
  },
  python: {
    c: ['#'],
    q: '"\'',
    tq: 1,
    prefix: 1,
    at: 1,
    pascal: 1,
    kw: W('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'),
    ty: W('int str float bool list dict set tuple bytes bytearray object type complex frozenset'),
    lit: W('True False None self cls'),
  },
  bash: {
    c: ['#'],
    q: '"\'`',
    dollar: 1,
    kw: W('if then else elif fi for while until do done case esac in function select time return exit break continue local export readonly declare unset source alias set shift trap eval exec'),
    ty: W('echo cd ls cat grep sed awk git docker npm pip python python3 node cargo curl wget sudo mkdir rm cp mv chmod chown tar ssh scp kill ps apt make'),
    lit: W('true false'),
  },
  rust: {
    ...SLASH,
    lifetime: 1,
    macro: 1,
    pascal: 1,
    kw: W('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'),
    ty: W('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Rc Arc HashMap HashSet'),
    lit: W('true false None Some Ok Err'),
  },
  go: {
    ...SLASH,
    q: '"\'`',
    pascal: 1,
    kw: W('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
    ty: W('int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 string bool byte rune error any'),
    lit: W('true false nil iota'),
  },
  c: { ...SLASH, pp: 1, kw: W(C_KW), ty: W(C_TY), lit: W('NULL true false') },
  cpp: {
    ...SLASH,
    pp: 1,
    pascal: 1,
    kw: W(C_KW + ' class namespace template typename public private protected virtual override final new delete this using try catch throw operator constexpr nullptr noexcept explicit friend mutable static_cast dynamic_cast reinterpret_cast const_cast decltype'),
    ty: W(C_TY + ' string vector map set unordered_map unique_ptr shared_ptr std'),
    lit: W('NULL true false nullptr'),
  },
  java: {
    ...SLASH,
    at: 1,
    pascal: 1,
    kw: W('abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record sealed permits yield'),
    ty: W('boolean byte char short int long float double void String Integer Long Double Boolean Object List Map Set'),
    lit: W('true false null'),
  },
  csharp: {
    ...SLASH,
    at: 1,
    pascal: 1,
    kw: W('abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while var async await yield get set record init required partial'),
    ty: W('bool byte char decimal double float int long object sbyte short string uint ulong ushort void dynamic List Dictionary Task'),
    lit: W('true false null'),
  },
  kotlin: {
    ...SLASH,
    at: 1,
    pascal: 1,
    kw: W('as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while by catch constructor delegate finally get import init set abstract annotation companion const data enum final inner internal lateinit open operator out override private protected public sealed suspend vararg'),
    ty: W('Int Long Short Byte Float Double Boolean Char String Unit Any Nothing List Map Set Array'),
    lit: W('true false null'),
  },
  swift: {
    ...SLASH,
    at: 1,
    pascal: 1,
    kw: W('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is super self Self throw throws try async await actor some any'),
    ty: W('Int Double Float Bool String Character Array Dictionary Set Optional Void Any'),
    lit: W('true false nil'),
  },
  php: {
    c: ['//', '#'],
    b: [['/*', '*/']],
    q: '"\'',
    dollar: 1,
    pascal: 1,
    kw: W('abstract and as break callable case catch class clone const continue declare default do echo else elseif empty extends final finally fn for foreach function global goto if implements include include_once instanceof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield'),
    ty: W('int float string bool array object mixed void callable iterable self parent'),
    lit: W('true false null TRUE FALSE NULL'),
  },
  ruby: {
    c: ['#'],
    q: '"\'`',
    ivar: 1,
    pascal: 1,
    kw: W('alias and begin break case class def do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield'),
    ty: W('puts require require_relative attr_accessor attr_reader attr_writer'),
    lit: W('true false nil'),
  },
  sql: {
    c: ['--'],
    b: [['/*', '*/']],
    q: '"\'`',
    ci: 1,
    kw: W('select from where insert into values update set delete create alter drop table index view database schema join inner left right full outer cross on as and or not in is like between exists group by order having limit offset union all distinct case when then else end primary key foreign references default constraint unique check with returning begin commit rollback truncate add column if using asc desc'),
    ty: W('int integer bigint smallint serial text varchar char boolean bool date time timestamp timestamptz numeric decimal float double real json jsonb uuid blob'),
    lit: W('true false null'),
  },
  json: { q: '"', key: 1, lit: W('true false null') },
};

const ALIAS: Record<string, string | undefined> = {
  javascript: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  typescript: 'ts',
  tsx: 'ts',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  shellscript: 'bash',
  py: 'python',
  py3: 'python',
  python3: 'python',
  rs: 'rust',
  golang: 'go',
  h: 'c',
  'c++': 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  'c#': 'csharp',
  kt: 'kotlin',
  rb: 'ruby',
  yml: 'yaml',
  htm: 'html',
  svg: 'xml',
  md: 'markdown',
  patch: 'diff',
  jsonc: 'json',
  json5: 'json',
  scss: 'css',
  less: 'css',
  mysql: 'sql',
  pgsql: 'sql',
  postgresql: 'sql',
  postgres: 'sql',
  conf: 'ini',
  cfg: 'ini',
  dotenv: 'ini',
};

const LANGUAGES = [
  'js', 'ts', 'json', 'python', 'bash', 'rust', 'go', 'c', 'cpp', 'java', 'csharp', 'kotlin', 'swift',
  'php', 'ruby', 'html', 'xml', 'css', 'sql', 'yaml', 'toml', 'ini', 'diff', 'markdown',
];

/** The names `highlight` knows (a copy, as `Md.languages` was). */
export const languages: string[] = LANGUAGES.slice();

/** The language a name or alias stands for (lower-cased); not necessarily a known one. */
export function resolveLanguage(lang: unknown): string {
  const key = String(lang || '').toLowerCase();
  return ALIAS[key] || key;
}

const NUM_RE = /0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[a-zA-Z]*/y;
const IDENT_RE = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

/** Pieces [class, text] with adjacent pieces of one class merged (the old `Out`). */
export type Piece = [string, string];

class Out {
  readonly pieces: Piece[] = [];

  add(cls: string, s: string): void {
    if (!s) return;
    const last = this.pieces[this.pieces.length - 1];
    if (last && last[0] === cls) last[1] += s;
    else this.pieces.push([cls, s]);
  }
}

function tokenize(code: string, L: Lang, out: Out): void {
  const n = code.length;
  let i = 0;
  while (i < n) {
    const ch = code.charAt(i);
    let hit = false;
    if (L.b) {
      for (const [o, c] of L.b) {
        if (code.startsWith(o, i)) {
          const j = code.indexOf(c, i + o.length);
          const end = j < 0 ? n : j + c.length;
          out.add('t-c', code.slice(i, end));
          i = end;
          hit = true;
          break;
        }
      }
      if (hit) continue;
    }
    if (L.c) {
      for (const p of L.c) {
        if (code.startsWith(p, i) && (p !== '#' || i === 0 || !/[\w${]/.test(code[i - 1] ?? ''))) {
          const j = code.indexOf('\n', i);
          const end = j < 0 ? n : j;
          out.add('t-c', code.slice(i, end));
          i = end;
          hit = true;
          break;
        }
      }
      if (hit) continue;
    }
    if (L.pp && ch === '#' && /^[ \t]*$/.test(code.slice(code.lastIndexOf('\n', i - 1) + 1, i))) {
      const m = /^#[ \t]*\w+/.exec(code.slice(i, i + 40));
      if (m) {
        out.add('t-a', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (L.tq && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const q = code.slice(i, i + 3);
      const j = code.indexOf(q, i + 3);
      const end = j < 0 ? n : j + 3;
      out.add('t-s', code.slice(i, end));
      i = end;
      continue;
    }
    if (L.q && L.q.includes(ch)) {
      if (L.lifetime && ch === "'") {
        const m = /^'([A-Za-z_]\w*)('?)/.exec(code.slice(i, i + 40));
        if (m && !m[2]) {
          out.add('t-t', m[0]);
          i += m[0].length;
          continue;
        }
      }
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === ch) {
          j++;
          break;
        }
        if (code[j] === '\n' && ch !== '`') break;
        j++;
      }
      if (j > n) j = n;
      let cls = 't-s';
      if (L.key && /^\s*:/.test(code.slice(j, j + 40))) cls = 't-a';
      out.add(cls, code.slice(i, j));
      i = j;
      continue;
    }
    if (ch >= '0' && ch <= '9' && (i === 0 || !/[\w$]/.test(code[i - 1] ?? ''))) {
      NUM_RE.lastIndex = i;
      const m = NUM_RE.exec(code);
      if (m) {
        out.add('t-n', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (L.dollar && ch === '$') {
      const m = /^\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|[0-9@#?*!$-])/.exec(code.slice(i, i + 80));
      if (m) {
        out.add('t-a', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if ((L.at && ch === '@') || (L.ivar && ch === '@')) {
      const m = /^@@?[A-Za-z_][\w.]*/.exec(code.slice(i, i + 80));
      if (m) {
        out.add('t-a', m[0]);
        i += m[0].length;
        continue;
      }
    }
    IDENT_RE.lastIndex = i;
    const im = /[\p{L}_$]/u.test(ch) ? IDENT_RE.exec(code) : null;
    if (im) {
      const w = im[0];
      const end = i + w.length;
      if (L.prefix && /^[rRbBfFuU]{1,2}$/.test(w) && (code[end] === '"' || code[end] === "'")) {
        // string prefix: let the string branch take it with the prefix attached
        const q = code.charAt(end);
        let j = end + 1;
        if (code.startsWith(q.repeat(3), end)) {
          const e = code.indexOf(q.repeat(3), end + 3);
          j = e < 0 ? n : e + 3;
        } else {
          while (j < n) {
            if (code[j] === '\\') {
              j += 2;
              continue;
            }
            if (code[j] === q) {
              j++;
              break;
            }
            if (code[j] === '\n') break;
            j++;
          }
        }
        if (j > n) j = n;
        out.add('t-s', code.slice(i, j));
        i = j;
        continue;
      }
      const key = L.ci ? w.toLowerCase() : w;
      let cls = '';
      if (L.kw && L.kw.has(key)) cls = 't-k';
      else if ((L.ty && L.ty.has(key)) || (L.lit && L.lit.has(key))) cls = 't-t';
      else if (code[end] === '(' || (L.macro && code[end] === '!' && code[end + 1] !== '=')) cls = 't-f';
      else if (L.pascal && /^[A-Z][a-z]/.test(w)) cls = 't-t';
      out.add(cls, w + (cls === 't-f' && code[end] === '!' ? '!' : ''));
      i = end + (cls === 't-f' && code[end] === '!' ? 1 : 0);
      continue;
    }
    out.add('', ch);
    i++;
  }
}

function hlLines(code: string, out: Out, fn: (l: string) => void): void {
  const lines = code.split('\n');
  lines.forEach((l, k) => {
    fn(l);
    if (k < lines.length - 1) out.add('', '\n');
  });
}

const VAL_SPEC: Lang = { c: ['#'], q: '"\'', lit: W('true false null yes no on off True False Null ~') };

function hlConf(code: string, out: Out, kind: string): void {
  const ini = kind !== 'yaml';
  const sep =
    kind === 'yaml'
      ? /^(\s*(?:-\s+)*)("[^"]*"|'[^']*'|[^\s:#'"][^:#]*?)(\s*)(:)(?=\s|$)/
      : kind === 'toml'
        ? /^(\s*)("[^"]*"|'[^']*'|[^\s=#'"[][^=#]*?)(\s*)(=)/
        : /^(\s*)([^\s=:#;[][^=:#;]*?)(\s*)([=:])/;
  hlLines(code, out, (l) => {
    const t = l.trim();
    if (t[0] === '#' || (kind === 'ini' && t[0] === ';')) {
      out.add('', l.slice(0, l.length - l.trimStart().length));
      out.add('t-c', t);
      return;
    }
    if (ini && t[0] === '[' && t.endsWith(']')) {
      out.add('', l.slice(0, indentOf(l)));
      out.add('t-a', t);
      return;
    }
    const m = sep.exec(l);
    if (m) {
      out.add('', m[1] ?? '');
      out.add('t-a', m[2] ?? '');
      out.add('', (m[3] ?? '') + (m[4] ?? ''));
      tokenize(l.slice(m[0].length), kind === 'ini' ? { ...VAL_SPEC, c: ['#', ';'] } : VAL_SPEC, out);
    } else tokenize(l, VAL_SPEC, out);
  });
}

function hlMarkup(code: string, out: Out): void {
  const n = code.length;
  let i = 0;
  while (i < n) {
    if (code.startsWith('<!--', i)) {
      const j = code.indexOf('-->', i + 4);
      const end = j < 0 ? n : j + 3;
      out.add('t-c', code.slice(i, end));
      i = end;
      continue;
    }
    const m = code[i] === '<' ? /^<(\/?)(!?[A-Za-z][\w:.-]*|\?[\w-]+)/.exec(code.slice(i, i + 80)) : null;
    if (!m) {
      out.add('', code.charAt(i));
      i++;
      continue;
    }
    out.add('', '<' + (m[1] ?? ''));
    out.add('t-k', m[2] ?? '');
    i += m[0].length;
    while (i < n && code[i] !== '>') {
      const c = code.charAt(i);
      if (/\s/.test(c) || c === '/' || c === '?' || c === '=') {
        out.add('', c);
        i++;
        continue;
      }
      if (c === '"' || c === "'") {
        let j = code.indexOf(c, i + 1);
        j = j < 0 ? n : j + 1;
        out.add('t-s', code.slice(i, j));
        i = j;
        continue;
      }
      const am = /^[^\s=>/"']+/.exec(code.slice(i, i + 200));
      const w = am ? am[0] : c;
      out.add(am ? 't-a' : '', w);
      i += w.length;
    }
    if (i < n) {
      out.add('', '>');
      i++;
    }
  }
}

function hlCss(code: string, out: Out): void {
  const n = code.length;
  let i = 0;
  let depth = 0;
  while (i < n) {
    const ch = code.charAt(i);
    if (code.startsWith('/*', i)) {
      const j = code.indexOf('*/', i + 2);
      const end = j < 0 ? n : j + 2;
      out.add('t-c', code.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && code[j] !== ch && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
      if (code[j] === ch) j++;
      if (j > n) j = n;
      out.add('t-s', code.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}' && depth) depth--;
    let m: RegExpExecArray | null;
    if (ch === '@' && (m = /^@[\w-]+/.exec(code.slice(i, i + 60)))) {
      out.add('t-k', m[0]);
      i += m[0].length;
      continue;
    }
    if (ch === '#' && depth && (m = /^#[0-9a-fA-F]{3,8}\b/.exec(code.slice(i, i + 12)))) {
      out.add('t-n', m[0]);
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] || '') && depth)) {
      m = /^\.?\d+(?:\.\d+)?(?:[a-zA-Z%]+)?/.exec(code.slice(i, i + 30));
      if (m && (i === 0 || !/[\w-]/.test(code[i - 1] ?? ''))) {
        out.add('t-n', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (/[A-Za-z_-]/.test(ch) && (i === 0 || !/[\w-]/.test(code[i - 1] ?? ''))) {
      m = /^-?-?[A-Za-z_][\w-]*/.exec(code.slice(i, i + 80));
      if (m) {
        const w = m[0];
        const after = code.slice(i + w.length, i + w.length + 40);
        let cls = '';
        if (depth && /^\s*:(?!:)/.test(after) && !/^\s*:[^;{}]*\{/.test(after)) cls = 't-a';
        else if (code[i + w.length] === '(') cls = 't-f';
        else if (depth && /^(none|auto|inherit|initial|unset|block|flex|grid|inline|absolute|relative|fixed|sticky|solid|bold|normal|center|transparent)$/.test(w)) cls = 't-t';
        out.add(cls, w);
        i += w.length;
        continue;
      }
    }
    out.add('', ch);
    i++;
  }
}

function hlDiff(code: string, out: Out): void {
  hlLines(code, out, (l) => {
    let cls = '';
    if (/^(diff |index |--- |\+\+\+ )/.test(l)) cls = 't-c';
    else if (l.startsWith('@@')) cls = 't-t';
    else if (l[0] === '+') cls = 't-s';
    else if (l[0] === '-') cls = 't-k';
    out.add(cls, l);
  });
}

function hlMarkdown(code: string, out: Out): void {
  let inFence = false;
  hlLines(code, out, (l) => {
    if (/^\s*(```|~~~)/.test(l)) {
      inFence = !inFence;
      out.add('t-c', l);
      return;
    }
    if (inFence) {
      out.add('t-c', l);
      return;
    }
    if (/^\s{0,3}#{1,6}(\s|$)/.test(l)) {
      out.add('t-k', l);
      return;
    }
    if (/^\s*>/.test(l)) {
      out.add('t-c', l);
      return;
    }
    const parts = l.split(/(`[^`]*`)/);
    parts.forEach((p, k) => out.add(k % 2 ? 't-s' : '', p));
  });
}

/**
 * The pieces [class, text] of highlighted code; a class of '' is plain text. null when the code stays
 * plain text: an unknown language, code over MAX_HL, or a tokenizer that threw.
 */
export function highlightPieces(code: string, lang: unknown): Piece[] | null {
  const key = resolveLanguage(lang);
  const known = LANGUAGES.includes(key);
  if (!known || code.length > MAX_HL) return null;
  const out = new Out();
  try {
    if (key === 'yaml' || key === 'toml' || key === 'ini') hlConf(code, out, key);
    else if (key === 'html' || key === 'xml') hlMarkup(code, out);
    else if (key === 'css') hlCss(code, out);
    else if (key === 'diff') hlDiff(code, out);
    else if (key === 'markdown') hlMarkdown(code, out);
    else {
      const L = LANG[key];
      if (!L) throw new TypeError('no such language');
      tokenize(code, L, out);
    }
  } catch {
    return null;
  }
  return out.pieces;
}

/** Highlighted code as a fragment of text nodes and span.t-* nodes. */
export function highlight(code: unknown, lang?: unknown): DocumentFragment {
  const frag = document.createDocumentFragment();
  const text = String(code == null ? '' : code);
  const pieces = highlightPieces(text, lang);
  if (!pieces) {
    frag.appendChild(txt(text));
    return frag;
  }
  for (const [cls, s] of pieces) frag.appendChild(cls ? mk('span', cls, s) : txt(s));
  return frag;
}
