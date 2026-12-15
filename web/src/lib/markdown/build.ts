// Block descriptors to DOM nodes, and `render` (static/markdown.js, section "building DOM" and `render`).
// Ported without changing any node: tags, classes, attributes, text and order are those of the old renderer.
import { MAX_TEXT, mk } from './util';
import { type Block, type BlockBody, parseBlocks } from './blocks';
import { highlight } from './highlight';
import { inlineInto } from './inline';
import type { InlineCtx } from './inline';

type ListDesc = Extract<BlockBody, { t: 'list' }>;
type TableBlock = Extract<BlockBody, { t: 'table' }>;
type CodeDesc = Extract<BlockBody, { t: 'code' }>;

function inlineLines(parent: Node, lines: string[], ctx?: InlineCtx | null): void {
  inlineInto(parent, lines.map((l) => l.trim()).join('\n'), ctx);
}

/** The copy button of a code block: the clipboard API, else a hidden textarea and execCommand. */
function copyText(s: string, btn: HTMLElement): void {
  const done = (): void => {
    btn.textContent = '已复制';
    setTimeout(() => {
      btn.textContent = '复制';
    }, 1500);
  };
  const fallback = (): void => {
    const ta = mk('textarea');
    ta.value = s;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      /* no clipboard */
    }
    ta.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).then(done, fallback);
  else fallback();
}

function buildCode(d: CodeDesc): HTMLElement {
  const lang = (d.lang || '').toLowerCase().replace(/[^\w+#.-]/g, '').slice(0, 24);
  const pre = mk('pre', 'md-pre');
  pre.setAttribute('data-lang', lang || 'text');
  const head = mk('div', 'md-pre-head');
  head.appendChild(mk('span', 'md-lang', lang || 'text'));
  const btn = mk('button', 'md-copy', '复制');
  btn.setAttribute('type', 'button');
  btn.addEventListener('click', () => copyText(d.code, btn));
  head.appendChild(btn);
  pre.appendChild(head);
  const code = mk('code', 'md-code');
  code.appendChild(highlight(d.code, lang));
  pre.appendChild(code);
  return pre;
}

function buildList(d: ListDesc, depth: number): HTMLElement {
  const list = mk(d.ordered ? 'ol' : 'ul');
  if (d.ordered && d.start !== 1) list.setAttribute('start', String(d.start));
  for (const it of d.items) {
    const li = mk('li');
    if (it.task !== null) {
      li.className = 'md-task';
      const cb = mk('input');
      cb.setAttribute('type', 'checkbox');
      cb.disabled = true;
      cb.checked = it.task;
      li.appendChild(cb);
    }
    const blocks = parseBlocks(it.lines, depth + 1, false);
    blocks.forEach((b, k) => {
      if (b.t === 'p' && !d.loose && k === 0) inlineLines(li, b.lines, null);
      else if (b.t === 'p' && !d.loose) {
        li.appendChild(mk('br'));
        inlineLines(li, b.lines, null);
      } else li.appendChild(buildBlock(b, depth + 1));
    });
    list.appendChild(li);
  }
  return list;
}

function buildTable(d: TableBlock): HTMLElement {
  const wrap = mk('div', 'md-tablewrap');
  const table = mk('table');
  const cell = (tag: 'th' | 'td', raw: string, k: number): HTMLElement => {
    const c = mk(tag);
    if (d.align[k] === 'c') c.className = 'md-align-center';
    else if (d.align[k] === 'r') c.className = 'md-align-right';
    inlineInto(c, raw);
    return c;
  };
  const thead = mk('thead');
  const hr = mk('tr');
  d.head.forEach((h, k) => hr.appendChild(cell('th', h, k)));
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = mk('tbody');
  for (const r of d.rows) {
    const tr = mk('tr');
    r.forEach((c, k) => tr.appendChild(cell('td', c, k)));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

function buildBlock(d: BlockBody, depth: number): HTMLElement {
  switch (d.t) {
    case 'h': {
      const h = mk(('h' + d.level) as HeadingTag);
      inlineInto(h, d.text);
      return h;
    }
    case 'hr':
      return mk('hr');
    case 'p': {
      const p = mk('p');
      inlineLines(p, d.lines);
      return p;
    }
    case 'code':
      return buildCode(d);
    case 'math': {
      const p = mk('p');
      p.appendChild(mk('code', 'md-math', d.text));
      return p;
    }
    case 'quote': {
      const q = mk('blockquote');
      for (const b of parseBlocks(d.lines, depth + 1, false)) q.appendChild(buildBlock(b, depth + 1));
      return q;
    }
    case 'list':
      return buildList(d, depth);
    case 'table':
      return buildTable(d);
    case 'raw': {
      const p = mk('p', 'md-plain', d.text);
      p.style.whiteSpace = 'pre-wrap';
      return p;
    }
  }
}

/** A top-level block with the class `md` added. */
export function buildTop(d: Block): HTMLElement {
  const nd = buildBlock(d, 0);
  nd.className = nd.className ? nd.className + ' md' : 'md';
  return nd;
}

/** The whole text as one plain block (over MAX_TEXT). */
export function plainNode(text: string): HTMLElement {
  const d = mk('div', 'md md-plain', text);
  d.style.whiteSpace = 'pre-wrap';
  return d;
}

/** Text as the renderer takes it: a string with \n line ends (anything else becomes one). */
export const norm = (t: unknown): string => String(t == null ? '' : t).replace(/\r\n?/g, '\n');

/** Markdown text to a fragment of top-level blocks. */
export function render(text: unknown): DocumentFragment {
  const frag = document.createDocumentFragment();
  const t = norm(text);
  if (t.length > MAX_TEXT) {
    frag.appendChild(plainNode(t));
    return frag;
  }
  for (const d of parseBlocks(t.split('\n'), 0, true)) frag.appendChild(buildTop(d));
  return frag;
}
