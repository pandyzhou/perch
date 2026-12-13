// Markdown renderer and code highlighter for the chat page (docs/chat-speech.md section 4.5).
// Model output is untrusted, so everything is built as DOM nodes: no innerHTML, no HTML strings, no eval.
(function () {
  'use strict';

  const MAX_TEXT = 400000;     // longer text is shown as plain text
  const MAX_HL = 200000;       // longer code is not highlighted
  const MAX_DEPTH = 14;        // nesting of quotes and lists; deeper lines show as text
  const OK_PROTOCOLS = { 'http:': 1, 'https:': 1, 'mailto:': 1 };

  function mk(tag, cls, text) {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text != null) x.textContent = text;
    return x;
  }
  const txt = (s) => document.createTextNode(s);

  // ---------------------------------------------------------------- links

  /** The href to use for a raw url, or null when it is not an allowed address. */
  function safeUrl(raw) {
    if (!raw || raw.length > 4000) return null;
    let u;
    try { u = new URL(raw.trim()); } catch (e) { return null; }
    return OK_PROTOCOLS[u.protocol] ? u.href : null;
  }

  function makeLink(href, title) {
    const a = mk('a');
    a.setAttribute('href', href);
    if (title) a.setAttribute('title', title);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer nofollow');
    return a;
  }

  // ---------------------------------------------------------------- inline

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const ENTITY_RE = /^&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|amp|lt|gt|quot|apos|nbsp);/;
  const SPECIAL_RE = /[\\`*_~\[!<&$\n]|h(?=ttps?:\/\/)/g;
  const URL_RE = /^https?:\/\/[^\s<>"'`　-〿一-鿿＀-￯]+/;
  const AUTO_RE = /^<([a-zA-Z][a-zA-Z0-9+.\-]{1,31}:[^\s<>]*)>/;
  const MAIL_RE = /^<([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>/;
  const CJK_RE = /[　-鿿＀-￯]/;

  function decodeEntity(name) {
    if (name[0] !== '#') return ENTITIES[name];
    const cp = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!cp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
    return String.fromCodePoint(cp);
  }

  const isSpace = (c) => c === '' || /\s/.test(c);
  const isPunct = (c) => c !== '' && /[!-\/:-@\[-`{-~¡-¿‐-‧、-〃〈-】！-／：-＠]/.test(c);

  /** Flanking rules for a delimiter run; a CJK neighbour counts like a space or a punctuation mark. */
  function flanks(ch, prev, next) {
    const prevLike = isSpace(prev) || isPunct(prev) || CJK_RE.test(prev);
    const nextLike = isSpace(next) || isPunct(next) || CJK_RE.test(next);
    const left = !isSpace(next) && (!isPunct(next) || prevLike);
    const right = !isSpace(prev) && (!isPunct(prev) || nextLike);
    if (ch === '_') return { open: left && (!right || isPunct(prev)), close: right && (!left || isPunct(next)) };
    return { open: left, close: right };
  }

  function tokToNode(t) {
    return t.x === 'n' ? t.n : txt(t.x === 'd' ? t.ch.repeat(t.len) : t.s);
  }

  /** Pair up emphasis delimiters (a trimmed version of the CommonMark algorithm). */
  function resolveEmphasis(toks) {
    const stack = [];
    let wraps = 0;
    for (let c = 0; c < toks.length; c++) {
      const t = toks[c];
      if (t.x !== 'd') continue;
      while (t.close && t.len > 0 && wraps < 150) {
        let found = -1;
        for (let k = stack.length - 1, seen = 0; k >= 0 && seen < 64; k--, seen++) {
          const o = toks[stack[k]];
          if (o.ch !== t.ch || o.len === 0) continue;
          if (t.ch === '~' && (o.len < 2 || t.len < 2)) continue;
          if (t.ch !== '~' && (o.close || t.open) && (o.orig + t.orig) % 3 === 0 && !(o.orig % 3 === 0 && t.orig % 3 === 0)) continue;
          found = k; break;
        }
        if (found < 0) break;
        const oi = stack[found];
        const o = toks[oi];
        const use = t.ch === '~' ? 2 : (o.len >= 2 && t.len >= 2 ? 2 : 1);
        const w = mk(t.ch === '~' ? 'del' : (use === 2 ? 'strong' : 'em'));
        for (let k = oi + 1; k < c; k++) w.appendChild(tokToNode(toks[k]));
        toks.splice(oi + 1, c - oi - 1, { x: 'n', n: w });
        c = oi + 2;
        o.len -= use; t.len -= use;
        stack.length = found + 1;
        if (o.len === 0) stack.pop();
        wraps++;
      }
      if (t.len > 0 && t.open) stack.push(c);
    }
  }

  /** Scan `text` into tokens. ctx: { noLink, depth, b: {n: work budget} }. */
  function inlineTokens(text, ctx) {
    const toks = [];
    let buf = '';
    let i = 0;
    const n = text.length;
    const flush = () => { if (buf) { toks.push({ x: 't', s: buf }); buf = ''; } };
    const node = (nd) => { flush(); toks.push({ x: 'n', n: nd }); };
    const noClose = {};   // backtick run lengths that have no closing run later

    while (i < n) {
      SPECIAL_RE.lastIndex = i;
      const m = SPECIAL_RE.exec(text);
      if (!m) { buf += text.slice(i); break; }
      if (m.index > i) buf += text.slice(i, m.index);
      i = m.index;
      const c = text[i];

      if (c === '\n') {
        buf = buf.replace(/[ \t]+$/, '');
        node(mk('br'));
        i++;
        while (text[i] === ' ' || text[i] === '\t') i++;
        continue;
      }

      if (c === 'h') {   // bare URL
        const prev = i ? text[i - 1] : '';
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
        buf += 'h'; i++;
        continue;
      }

      if (c === '\\') {
        const nx = text[i + 1];
        if (nx === '(' || nx === '[') {     // \( \) and \[ \] are math
          const end = text.indexOf(nx === '(' ? '\\)' : '\\]', i + 2);
          if (end > 0 && end - i < 5000) {
            node(mk('code', 'md-math', text.slice(i, end + 2)));
            i = end + 2;
            continue;
          }
        }
        if (nx !== undefined && /[!-\/:-@\[-`{-~]/.test(nx)) { buf += nx; i += 2; continue; }
        buf += '\\'; i++;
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
        } else if (i + 1 < n && !/[\s$]/.test(text[i + 1])) {
          let j = i + 1;
          const lim = Math.min(n, i + 300);
          let end = -1;
          for (; j < lim; j++) {
            const cj = text[j];
            if (cj === '\n') break;
            if (cj === '\\') { j++; continue; }
            if (cj === '$') {
              if (!/\s/.test(text[j - 1]) && !/[0-9]/.test(text[j + 1] || '')) end = j;
              break;
            }
          }
          if (end > 0) {
            node(mk('code', 'md-math', text.slice(i, end + 1)));
            i = end + 1;
            continue;
          }
        }
        buf += '$'; i++;
        continue;
      }

      if (c === '&') {
        const em = ENTITY_RE.exec(text.slice(i, i + 12));
        if (em) { buf += decodeEntity(em[1]); i += em[0].length; continue; }
        buf += '&'; i++;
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
            if (q - p === len) { close = p; break; }
            k = q;
          }
          if (close < 0) noClose[len] = true;
        }
        if (close < 0) { buf += text.slice(i, j); i = j; continue; }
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
        if (c === '~' && len !== 2) { buf += text.slice(i, j); i = j; continue; }
        const f = flanks(c, i ? text[i - 1] : '', text[j] || '');
        flush();
        toks.push({ x: 'd', ch: c, len, orig: len, open: f.open, close: f.close });
        i = j;
        continue;
      }

      if (c === '<') {
        const sl = text.slice(i, i + 2100);
        const am = AUTO_RE.exec(sl);
        if (am) {
          const href = ctx.noLink ? null : safeUrl(am[1]);
          if (href) { const a = makeLink(href); a.textContent = am[1]; node(a); }
          else buf += am[0];
          i += am[0].length;
          continue;
        }
        const mm = MAIL_RE.exec(sl);
        if (mm && !ctx.noLink) {
          const a = makeLink('mailto:' + mm[1]);
          a.textContent = mm[1];
          node(a);
          i += mm[0].length;
          continue;
        }
        buf += '<'; i++;      // raw HTML stays text
        continue;
      }

      // [ and ![ : links and images
      const isImg = c === '!';
      if (isImg && text[i + 1] !== '[') { buf += '!'; i++; continue; }
      const lb = isImg ? i + 1 : i;
      const lk = parseLink(text, lb, ctx);
      if (!lk) { buf += text.slice(i, lb + 1); i = lb + 1; continue; }
      const href = safeUrl(lk.url);
      if (isImg) {
        // never load the picture: show a link-like text instead
        const label = '「图片：' + text.slice(lb + 1, lk.textEnd).replace(/\s+/g, ' ').trim() + '」';
        if (href && !ctx.noLink) { const a = makeLink(href, lk.title); a.textContent = label; node(a); }
        else node(mk('span', 'md-img', label));
      } else if (href && !ctx.noLink) {
        const a = makeLink(href, lk.title);
        if (ctx.depth < 4) inlineInto(a, text.slice(lb + 1, lk.textEnd), { noLink: true, depth: ctx.depth + 1, b: ctx.b });
        else a.textContent = text.slice(lb + 1, lk.textEnd);
        node(a);
      } else {
        node(mk('span', 'md-nolink', null));
        const sp = toks[toks.length - 1].n;
        if (ctx.depth < 4) inlineInto(sp, text.slice(lb + 1, lk.textEnd), { noLink: ctx.noLink, depth: ctx.depth + 1, b: ctx.b });
        else sp.textContent = text.slice(lb + 1, lk.textEnd);
      }
      i = lk.end;
    }
    flush();
    resolveEmphasis(toks);
    return toks;
  }

  /** `[text](dest "title")` starting at the "[" at `lb`; null when it is not a complete link. */
  function parseLink(text, lb, ctx) {
    const n = text.length;
    let depth = 1;
    let j = lb + 1;
    const lim = Math.min(n, lb + 1500);
    while (j < lim && depth > 0) {
      if (--ctx.b.n < 0) return null;
      const ch = text[j];
      if (ch === '\\') j++;
      else if (ch === '[') { if (++depth > 24) return null; }
      else if (ch === ']') depth--;
      j++;
    }
    if (depth !== 0 || text[j] !== '(') return null;
    const textEnd = j - 1;
    j++;
    while (text[j] === ' ' || text[j] === '\t' || text[j] === '\n') j++;
    let url = '';
    if (text[j] === '<') {
      const e = text.indexOf('>', j);
      if (e < 0 || e - j > 2000 || text.slice(j, e).includes('\n')) return null;
      url = text.slice(j + 1, e);
      j = e + 1;
    } else {
      let par = 0;
      const s = j;
      while (j < n && j - s < 2000) {
        const ch = text[j];
        if (/\s/.test(ch)) break;
        if (ch === '\\') { j += 2; continue; }
        if (ch === '(') par++;
        else if (ch === ')') { if (par === 0) break; par--; }
        j++;
      }
      url = text.slice(s, j).replace(/\\([!-\/:-@\[-`{-~])/g, '$1');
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

  function inlineInto(parent, text, ctx) {
    const toks = inlineTokens(text, ctx || { noLink: false, depth: 0, b: { n: 3000000 } });
    let run = '';   // merge neighbouring text so unpaired delimiters do not split a word
    for (const t of toks) {
      if (t.x === 'n') {
        if (run) { parent.appendChild(txt(run)); run = ''; }
        parent.appendChild(t.n);
      } else run += t.x === 'd' ? t.ch.repeat(t.len) : t.s;
    }
    if (run) parent.appendChild(txt(run));
  }

  // ---------------------------------------------------------------- blocks

  const FENCE_RE = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;
  const HEAD_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
  const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const QUOTE_RE = /^ {0,3}>/;
  const LIST_RE = /^( *)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
  const DELIM_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  const isBlank = (l) => !/\S/.test(l);

  function fenceAt(line) {
    const m = FENCE_RE.exec(line);
    if (!m) return null;
    if (m[2][0] === '`' && m[3].includes('`')) return null;
    return m;
  }

  /** Does this line start a block that may interrupt a paragraph? */
  function startsBlock(line) {
    if (fenceAt(line) || HEAD_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) return true;
    const m = LIST_RE.exec(line);
    if (m && m[3] !== undefined && m[3].trim()) return /^[-+*]$/.test(m[2]) || /^1[.)]$/.test(m[2]);
    return false;
  }

  function splitRow(line) {
    let s = line.trim();
    if (s[0] === '|') s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
      else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  function tableAt(lines, i) {
    if (i + 1 >= lines.length || !lines[i].includes('|') || !DELIM_RE.test(lines[i + 1])) return null;
    const head = splitRow(lines[i]);
    const delim = splitRow(lines[i + 1]);
    if (head.length !== delim.length || head.length > 100) return null;
    if (!lines[i].includes('|') && !lines[i + 1].includes('|')) return null;
    return { head, align: delim.map((d) => (d[0] === ':' ? (d.endsWith(':') ? 'c' : 'l') : d.endsWith(':') ? 'r' : '')) };
  }

  const expandTabs = (l) => l.replace(/^\t+/, (t) => '    '.repeat(t.length));
  const indentOf = (l) => l.length - l.trimStart().length;

  function parseList(lines, start) {
    const n = lines.length;
    const m0 = LIST_RE.exec(lines[start]);
    const base = m0[1].length;
    const ordered = /\d/.test(m0[2][0]);
    const startNum = ordered ? parseInt(m0[2], 10) : 0;
    const items = [];
    let loose = false;
    let i = start;
    while (i < n) {
      const m = LIST_RE.exec(expandTabs(lines[i]));
      if (!m || m[1].length > base + 1 || m[1].length < base || /\d/.test(m[2][0]) !== ordered) break;
      if (HR_RE.test(lines[i])) break;
      const content = m[3] || '';
      const spaces = content.length ? Math.min(Math.max(expandTabs(lines[i]).slice(m[1].length + m[2].length).length - content.length, 1), 4) : 1;
      const ci = m[1].length + m[2].length + spaces;
      const body = [content];
      i++;
      while (i < n) {
        const l = expandTabs(lines[i]);
        if (isBlank(l)) {
          let j = i;
          while (j < n && isBlank(lines[j])) j++;
          if (j >= n) { i = j; break; }
          const nl = expandTabs(lines[j]);
          const nm = LIST_RE.exec(nl);
          if (indentOf(nl) >= ci) { for (; i < j; i++) body.push(''); loose = true; continue; }
          if (nm && nm[1].length <= base + 1 && nm[1].length >= base && /\d/.test(nm[2][0]) === ordered) { i = j; loose = true; }
          break;
        }
        const lead2 = indentOf(l);
        if (lead2 >= ci) { body.push(l.slice(ci)); i++; continue; }
        if (LIST_RE.test(l) && !HR_RE.test(l)) {
          if (lead2 <= base + 1) break;
          body.push(l.slice(lead2)); i++; continue;
        }
        if (!isBlank(body[body.length - 1]) && !startsBlock(l)) { body.push(l.trim()); i++; continue; }
        break;
      }
      let task = null;
      const tm = /^\[([ xX])\][ \t]+/.exec(body[0]);
      if (tm) { task = tm[1] !== ' '; body[0] = body[0].slice(tm[0].length); }
      items.push({ lines: body, task });
    }
    return { desc: { t: 'list', ordered, start: startNum, loose, items }, next: i };
  }

  /** Split lines into block descriptors. At the top level each carries `src`, the text it came from. */
  function parseBlocks(lines, depth, top) {
    const out = [];
    const n = lines.length;
    let i = 0;
    while (i < n) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }
      const s = i;
      let d = null;
      let m;
      if (depth >= MAX_DEPTH) {
        d = { t: 'raw', text: lines.slice(i).join('\n') };
        i = n;
      } else if ((m = fenceAt(line))) {
        const fc = m[2][0];
        const len = m[2].length;
        const indent = m[1].length;
        const body = [];
        i++;
        while (i < n) {
          const t = lines[i].trim();
          if (t.length >= len && t === fc.repeat(t.length) && indentOf(lines[i]) <= 3) { i++; break; }
          body.push(indent ? lines[i].replace(new RegExp('^ {0,' + indent + '}'), '') : lines[i]);
          i++;
        }
        d = { t: 'code', lang: m[3].split(/[\s{]/)[0], code: body.join('\n') };
      } else if ((m = HEAD_RE.exec(line))) {
        d = { t: 'h', level: m[1].length, text: (m[2] || '').replace(/(^|[ \t]+)#+$/, '') };
        i++;
      } else if (HR_RE.test(line)) {
        d = { t: 'hr' };
        i++;
      } else if (/^ {0,3}(\$\$|\\\[)/.test(line) && !mathOneLine(line)) {
        const close = line.trim().startsWith('$$') ? '$$' : '\\]';
        const body = [line];
        i++;
        while (i < n) {
          body.push(lines[i]);
          i++;
          if (body[body.length - 1].trim().endsWith(close)) break;
        }
        d = { t: 'math', text: body.join('\n').trim() };
      } else if (QUOTE_RE.test(line)) {
        const inner = [];
        while (i < n) {
          const l = lines[i];
          if (QUOTE_RE.test(l)) inner.push(l.replace(/^ {0,3}> ?/, ''));
          else if (!isBlank(l) && inner.length && !isBlank(inner[inner.length - 1]) && !startsBlock(l)) inner.push(l);
          else break;
          i++;
        }
        d = { t: 'quote', lines: inner };
      } else if ((m = LIST_RE.exec(expandTabs(line)))) {
        const r = parseList(lines, i);
        d = r.desc;
        i = r.next;
      } else if ((m = tableAt(lines, i))) {
        const rows = [];
        i += 2;
        while (i < n && !isBlank(lines[i]) && !fenceAt(lines[i]) && !HEAD_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])) {
          const cells = splitRow(lines[i]);
          while (cells.length < m.head.length) cells.push('');
          rows.push(cells.slice(0, m.head.length));
          i++;
        }
        d = { t: 'table', head: m.head, align: m.align, rows };
      } else {
        const body = [line];
        i++;
        while (i < n && !isBlank(lines[i]) && !startsBlock(lines[i]) && !tableAt(lines, i)) { body.push(lines[i]); i++; }
        d = { t: 'p', lines: body };
      }
      if (top) d.src = lines.slice(s, i).join('\n');
      out.push(d);
    }
    return out;
  }

  function mathOneLine(line) {
    const t = line.trim();
    const open = t.startsWith('$$') ? '$$' : '\\[';
    const close = open === '$$' ? '$$' : '\\]';
    return t.length >= open.length + close.length + 1 && t.endsWith(close);
  }

  // ---------------------------------------------------------------- building DOM

  function inlineLines(parent, lines, ctx) {
    inlineInto(parent, lines.map((l) => l.trim()).join('\n'), ctx);
  }

  function copyText(s, btn) {
    const done = () => {
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = '复制'; }, 1500);
    };
    const fallback = () => {
      const ta = mk('textarea');
      ta.value = s;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* no clipboard */ }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).then(done, fallback);
    else fallback();
  }

  function buildCode(d) {
    const lang = (d.lang || '').toLowerCase().replace(/[^\w+#.\-]/g, '').slice(0, 24);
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

  function buildList(d, depth) {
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
        else if (b.t === 'p' && !d.loose) { li.appendChild(mk('br')); inlineLines(li, b.lines, null); }
        else li.appendChild(buildBlock(b, depth + 1));
      });
      list.appendChild(li);
    }
    return list;
  }

  function buildTable(d) {
    const wrap = mk('div', 'md-tablewrap');
    const table = mk('table');
    const cell = (tag, raw, k) => {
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

  function buildBlock(d, depth) {
    switch (d.t) {
      case 'h': { const h = mk('h' + d.level); inlineInto(h, d.text); return h; }
      case 'hr': return mk('hr');
      case 'p': { const p = mk('p'); inlineLines(p, d.lines); return p; }
      case 'code': return buildCode(d);
      case 'math': { const p = mk('p'); p.appendChild(mk('code', 'md-math', d.text)); return p; }
      case 'quote': {
        const q = mk('blockquote');
        for (const b of parseBlocks(d.lines, depth + 1, false)) q.appendChild(buildBlock(b, depth + 1));
        return q;
      }
      case 'list': return buildList(d, depth);
      case 'table': return buildTable(d);
      default: { const p = mk('p', 'md-plain', d.text); p.style.whiteSpace = 'pre-wrap'; return p; }
    }
  }

  function buildTop(d) {
    const nd = buildBlock(d, 0);
    nd.className = nd.className ? nd.className + ' md' : 'md';
    return nd;
  }

  function plainNode(text) {
    const d = mk('div', 'md md-plain', text);
    d.style.whiteSpace = 'pre-wrap';
    return d;
  }

  const norm = (t) => String(t == null ? '' : t).replace(/\r\n?/g, '\n');

  function render(text) {
    const frag = document.createDocumentFragment();
    const t = norm(text);
    if (t.length > MAX_TEXT) { frag.appendChild(plainNode(t)); return frag; }
    for (const d of parseBlocks(t.split('\n'), 0, true)) frag.appendChild(buildTop(d));
    return frag;
  }

  /** Streaming: blocks whose source text is unchanged keep their nodes; only the changed tail is rebuilt. */
  function stream(container) {
    let blocks = [];       // { src, node }
    let plain = null;
    let latest = '';
    let dirty = false;
    let raf = 0;
    let tm = 0;

    function apply() {
      const t = norm(latest);
      if (t.length > MAX_TEXT) {
        for (const b of blocks) b.node.remove();
        blocks = [];
        if (!plain) { plain = plainNode(''); container.appendChild(plain); }
        plain.textContent = t;
        return;
      }
      if (plain) { plain.remove(); plain = null; }
      const descs = parseBlocks(t.split('\n'), 0, true);
      let k = 0;
      while (k < blocks.length && k < descs.length && blocks[k].src === descs[k].src) k++;
      for (let j = k; j < blocks.length; j++) blocks[j].node.remove();
      blocks.length = k;
      const frag = document.createDocumentFragment();
      for (let j = k; j < descs.length; j++) {
        const node = buildTop(descs[j]);
        blocks.push({ src: descs[j].src, node });
        frag.appendChild(node);
      }
      container.appendChild(frag);
    }

    function flush() {
      if (!dirty) return;
      dirty = false;
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(tm);
      raf = 0; tm = 0;
      apply();
    }

    return {
      update(text) {
        latest = text;
        if (dirty) return;
        dirty = true;
        raf = requestAnimationFrame(flush);
        tm = setTimeout(flush, 120);   // a hidden page does not run frames
      },
      done() { dirty = true; flush(); },
    };
  }

  // ---------------------------------------------------------------- highlighter

  const W = (s) => new Set(s.split(' '));
  const JS_KW = 'break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await get set as';
  const JS_TY = 'Array Object String Number Boolean Map Set Promise Date Math JSON Error Symbol RegExp BigInt console window document';
  const C_KW = 'auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while';
  const C_TY = 'void char short int long float double signed unsigned size_t bool FILE uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t';
  const SLASH = { c: ['//'], b: [['/*', '*/']], q: '"\'' };

  const LANG = {
    js: { ...SLASH, q: '"\'`', kw: W(JS_KW), ty: W(JS_TY), lit: W('true false null undefined NaN Infinity'), pascal: 1 },
    ts: { ...SLASH, q: '"\'`', kw: W(JS_KW + ' interface type enum implements namespace declare abstract readonly private public protected keyof is infer satisfies'), ty: W(JS_TY + ' string number boolean any unknown never object bigint symbol Record Partial Required Pick Omit'), lit: W('true false null undefined NaN Infinity'), pascal: 1 },
    python: { c: ['#'], q: '"\'', tq: 1, prefix: 1, at: 1, pascal: 1,
      kw: W('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'),
      ty: W('int str float bool list dict set tuple bytes bytearray object type complex frozenset'), lit: W('True False None self cls') },
    bash: { c: ['#'], q: '"\'`', dollar: 1,
      kw: W('if then else elif fi for while until do done case esac in function select time return exit break continue local export readonly declare unset source alias set shift trap eval exec'),
      ty: W('echo cd ls cat grep sed awk git docker npm pip python python3 node cargo curl wget sudo mkdir rm cp mv chmod chown tar ssh scp kill ps apt make'), lit: W('true false') },
    rust: { ...SLASH, lifetime: 1, macro: 1, pascal: 1,
      kw: W('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'),
      ty: W('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Rc Arc HashMap HashSet'), lit: W('true false None Some Ok Err') },
    go: { ...SLASH, q: '"\'`', pascal: 1,
      kw: W('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
      ty: W('int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 string bool byte rune error any'), lit: W('true false nil iota') },
    c: { ...SLASH, pp: 1, kw: W(C_KW), ty: W(C_TY), lit: W('NULL true false') },
    cpp: { ...SLASH, pp: 1, pascal: 1,
      kw: W(C_KW + ' class namespace template typename public private protected virtual override final new delete this using try catch throw operator constexpr nullptr noexcept explicit friend mutable static_cast dynamic_cast reinterpret_cast const_cast decltype'),
      ty: W(C_TY + ' string vector map set unordered_map unique_ptr shared_ptr std'), lit: W('NULL true false nullptr') },
    java: { ...SLASH, at: 1, pascal: 1,
      kw: W('abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record sealed permits yield'),
      ty: W('boolean byte char short int long float double void String Integer Long Double Boolean Object List Map Set'), lit: W('true false null') },
    csharp: { ...SLASH, at: 1, pascal: 1,
      kw: W('abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while var async await yield get set record init required partial'),
      ty: W('bool byte char decimal double float int long object sbyte short string uint ulong ushort void dynamic List Dictionary Task'), lit: W('true false null') },
    kotlin: { ...SLASH, at: 1, pascal: 1,
      kw: W('as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while by catch constructor delegate finally get import init set abstract annotation companion const data enum final inner internal lateinit open operator out override private protected public sealed suspend vararg'),
      ty: W('Int Long Short Byte Float Double Boolean Char String Unit Any Nothing List Map Set Array'), lit: W('true false null') },
    swift: { ...SLASH, at: 1, pascal: 1,
      kw: W('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is super self Self throw throws try async await actor some any'),
      ty: W('Int Double Float Bool String Character Array Dictionary Set Optional Void Any'), lit: W('true false nil') },
    php: { c: ['//', '#'], b: [['/*', '*/']], q: '"\'', dollar: 1, pascal: 1,
      kw: W('abstract and as break callable case catch class clone const continue declare default do echo else elseif empty extends final finally fn for foreach function global goto if implements include include_once instanceof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield'),
      ty: W('int float string bool array object mixed void callable iterable self parent'), lit: W('true false null TRUE FALSE NULL') },
    ruby: { c: ['#'], q: '"\'`', ivar: 1, pascal: 1,
      kw: W('alias and begin break case class def do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield'),
      ty: W('puts require require_relative attr_accessor attr_reader attr_writer'), lit: W('true false nil') },
    sql: { c: ['--'], b: [['/*', '*/']], q: '"\'`', ci: 1,
      kw: W('select from where insert into values update set delete create alter drop table index view database schema join inner left right full outer cross on as and or not in is like between exists group by order having limit offset union all distinct case when then else end primary key foreign references default constraint unique check with returning begin commit rollback truncate add column if using asc desc'),
      ty: W('int integer bigint smallint serial text varchar char boolean bool date time timestamp timestamptz numeric decimal float double real json jsonb uuid blob'), lit: W('true false null') },
    json: { q: '"', key: 1, lit: W('true false null') },
  };

  const ALIAS = {
    javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', typescript: 'ts', tsx: 'ts',
    sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', shellscript: 'bash',
    py: 'python', py3: 'python', python3: 'python', rs: 'rust', golang: 'go', h: 'c', 'c++': 'cpp', cc: 'cpp', hpp: 'cpp', cxx: 'cpp',
    cs: 'csharp', 'c#': 'csharp', kt: 'kotlin', rb: 'ruby', yml: 'yaml', htm: 'html', svg: 'xml', md: 'markdown',
    patch: 'diff', jsonc: 'json', json5: 'json', scss: 'css', less: 'css', mysql: 'sql', pgsql: 'sql', postgresql: 'sql', postgres: 'sql',
    conf: 'ini', cfg: 'ini', dotenv: 'ini',
  };
  const LANGUAGES = ['js', 'ts', 'json', 'python', 'bash', 'rust', 'go', 'c', 'cpp', 'java', 'csharp', 'kotlin', 'swift',
    'php', 'ruby', 'html', 'xml', 'css', 'sql', 'yaml', 'toml', 'ini', 'diff', 'markdown'];

  const NUM_RE = /0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[a-zA-Z]*/y;
  const IDENT_RE = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

  /** Pieces: [class, text] with adjacent plain pieces merged. */
  function Out() {
    const a = [];
    a.add = (cls, s) => {
      if (!s) return;
      const last = a[a.length - 1];
      if (last && last[0] === cls) last[1] += s; else a.push([cls, s]);
    };
    return a;
  }

  function tokenize(code, L, out) {
    const n = code.length;
    let i = 0;
    while (i < n) {
      const ch = code[i];
      let hit = false;
      if (L.b) {
        for (const [o, c] of L.b) {
          if (code.startsWith(o, i)) {
            const j = code.indexOf(c, i + o.length);
            const end = j < 0 ? n : j + c.length;
            out.add('t-c', code.slice(i, end)); i = end; hit = true; break;
          }
        }
        if (hit) continue;
      }
      if (L.c) {
        for (const p of L.c) {
          if (code.startsWith(p, i) && (p !== '#' || i === 0 || !/[\w$\{]/.test(code[i - 1]))) {
            const j = code.indexOf('\n', i);
            const end = j < 0 ? n : j;
            out.add('t-c', code.slice(i, end)); i = end; hit = true; break;
          }
        }
        if (hit) continue;
      }
      if (L.pp && ch === '#' && /^[ \t]*$/.test(code.slice(code.lastIndexOf('\n', i - 1) + 1, i))) {
        const m = /^#[ \t]*\w+/.exec(code.slice(i, i + 40));
        if (m) { out.add('t-a', m[0]); i += m[0].length; continue; }
      }
      if (L.tq && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
        const q = code.slice(i, i + 3);
        const j = code.indexOf(q, i + 3);
        const end = j < 0 ? n : j + 3;
        out.add('t-s', code.slice(i, end)); i = end; continue;
      }
      if (L.q && L.q.includes(ch)) {
        if (L.lifetime && ch === "'") {
          const m = /^'([A-Za-z_]\w*)('?)/.exec(code.slice(i, i + 40));
          if (m && !m[2]) { out.add('t-t', m[0]); i += m[0].length; continue; }
        }
        let j = i + 1;
        while (j < n) {
          if (code[j] === '\\') { j += 2; continue; }
          if (code[j] === ch) { j++; break; }
          if (code[j] === '\n' && ch !== '`') break;
          j++;
        }
        if (j > n) j = n;
        let cls = 't-s';
        if (L.key && /^\s*:/.test(code.slice(j, j + 40))) cls = 't-a';
        out.add(cls, code.slice(i, j)); i = j; continue;
      }
      if (ch >= '0' && ch <= '9' && (i === 0 || !/[\w$]/.test(code[i - 1]))) {
        NUM_RE.lastIndex = i;
        const m = NUM_RE.exec(code);
        if (m) { out.add('t-n', m[0]); i += m[0].length; continue; }
      }
      if (L.dollar && ch === '$') {
        const m = /^\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|[0-9@#?*!$-])/.exec(code.slice(i, i + 80));
        if (m) { out.add('t-a', m[0]); i += m[0].length; continue; }
      }
      if ((L.at && ch === '@') || (L.ivar && ch === '@')) {
        const m = /^@@?[A-Za-z_][\w.]*/.exec(code.slice(i, i + 80));
        if (m) { out.add('t-a', m[0]); i += m[0].length; continue; }
      }
      IDENT_RE.lastIndex = i;
      const im = /[\p{L}_$]/u.test(ch) ? IDENT_RE.exec(code) : null;
      if (im) {
        const w = im[0];
        const end = i + w.length;
        if (L.prefix && /^[rRbBfFuU]{1,2}$/.test(w) && (code[end] === '"' || code[end] === "'")) {
          // string prefix: let the string branch take it with the prefix attached
          const q = code[end];
          let j = end + 1;
          if (code.startsWith(q.repeat(3), end)) { const e = code.indexOf(q.repeat(3), end + 3); j = e < 0 ? n : e + 3; }
          else {
            while (j < n) {
              if (code[j] === '\\') { j += 2; continue; }
              if (code[j] === q) { j++; break; }
              if (code[j] === '\n') break;
              j++;
            }
          }
          if (j > n) j = n;
          out.add('t-s', code.slice(i, j)); i = j; continue;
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
      out.add('', ch); i++;
    }
  }

  function hlLines(code, out, fn) {
    const lines = code.split('\n');
    lines.forEach((l, k) => { fn(l); if (k < lines.length - 1) out.add('', '\n'); });
  }

  const VAL_SPEC = { c: ['#'], q: '"\'', lit: W('true false null yes no on off True False Null ~') };

  function hlConf(code, out, kind) {
    const ini = kind !== 'yaml';
    const sep = kind === 'yaml' ? /^(\s*(?:-\s+)*)("[^"]*"|'[^']*'|[^\s:#'"][^:#]*?)(\s*)(:)(?=\s|$)/
      : kind === 'toml' ? /^(\s*)("[^"]*"|'[^']*'|[^\s=#'"\[][^=#]*?)(\s*)(=)/
        : /^(\s*)([^\s=:#;\[][^=:#;]*?)(\s*)([=:])/;
    hlLines(code, out, (l) => {
      const t = l.trim();
      if (t[0] === '#' || (kind === 'ini' && t[0] === ';')) { out.add('', l.slice(0, l.length - l.trimStart().length)); out.add('t-c', t); return; }
      if (ini && t[0] === '[' && t.endsWith(']')) { out.add('', l.slice(0, indentOf(l))); out.add('t-a', t); return; }
      const m = sep.exec(l);
      if (m) {
        out.add('', m[1]); out.add('t-a', m[2]); out.add('', m[3] + m[4]);
        tokenize(l.slice(m[0].length), kind === 'ini' ? { ...VAL_SPEC, c: ['#', ';'] } : VAL_SPEC, out);
      } else tokenize(l, VAL_SPEC, out);
    });
  }

  function hlMarkup(code, out) {
    const n = code.length;
    let i = 0;
    while (i < n) {
      if (code.startsWith('<!--', i)) {
        const j = code.indexOf('-->', i + 4);
        const end = j < 0 ? n : j + 3;
        out.add('t-c', code.slice(i, end)); i = end; continue;
      }
      const m = code[i] === '<' ? /^<(\/?)(!?[A-Za-z][\w:.\-]*|\?[\w\-]+)/.exec(code.slice(i, i + 80)) : null;
      if (!m) { out.add('', code[i]); i++; continue; }
      out.add('', '<' + m[1]);
      out.add('t-k', m[2]);
      i += m[0].length;
      while (i < n && code[i] !== '>') {
        const c = code[i];
        if (/\s/.test(c) || c === '/' || c === '?' || c === '=') { out.add('', c); i++; continue; }
        if (c === '"' || c === "'") {
          let j = code.indexOf(c, i + 1);
          j = j < 0 ? n : j + 1;
          out.add('t-s', code.slice(i, j)); i = j; continue;
        }
        const am = /^[^\s=>\/"']+/.exec(code.slice(i, i + 200));
        const w = am ? am[0] : c;
        out.add(am ? 't-a' : '', w); i += w.length;
      }
      if (i < n) { out.add('', '>'); i++; }
    }
  }

  function hlCss(code, out) {
    const n = code.length;
    let i = 0;
    let depth = 0;
    while (i < n) {
      const ch = code[i];
      if (code.startsWith('/*', i)) {
        const j = code.indexOf('*/', i + 2);
        const end = j < 0 ? n : j + 2;
        out.add('t-c', code.slice(i, end)); i = end; continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < n && code[j] !== ch && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
        if (code[j] === ch) j++;
        if (j > n) j = n;
        out.add('t-s', code.slice(i, j)); i = j; continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}' && depth) depth--;
      let m;
      if (ch === '@' && (m = /^@[\w-]+/.exec(code.slice(i, i + 60)))) { out.add('t-k', m[0]); i += m[0].length; continue; }
      if (ch === '#' && depth && (m = /^#[0-9a-fA-F]{3,8}\b/.exec(code.slice(i, i + 12)))) { out.add('t-n', m[0]); i += m[0].length; continue; }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] || '') && depth)) {
        m = /^\.?\d+(?:\.\d+)?(?:[a-zA-Z%]+)?/.exec(code.slice(i, i + 30));
        if (m && (i === 0 || !/[\w-]/.test(code[i - 1]))) { out.add('t-n', m[0]); i += m[0].length; continue; }
      }
      if (/[A-Za-z_-]/.test(ch) && (i === 0 || !/[\w-]/.test(code[i - 1]))) {
        m = /^-?-?[A-Za-z_][\w-]*/.exec(code.slice(i, i + 80));
        if (m) {
          const w = m[0];
          const after = code.slice(i + w.length, i + w.length + 40);
          let cls = '';
          if (depth && /^\s*:(?!:)/.test(after) && !/^\s*:[^;{}]*\{/.test(after)) cls = 't-a';
          else if (code[i + w.length] === '(') cls = 't-f';
          else if (depth && /^(none|auto|inherit|initial|unset|block|flex|grid|inline|absolute|relative|fixed|sticky|solid|bold|normal|center|transparent)$/.test(w)) cls = 't-t';
          out.add(cls, w); i += w.length; continue;
        }
      }
      out.add('', ch); i++;
    }
  }

  function hlDiff(code, out) {
    hlLines(code, out, (l) => {
      let cls = '';
      if (/^(diff |index |--- |\+\+\+ )/.test(l)) cls = 't-c';
      else if (l.startsWith('@@')) cls = 't-t';
      else if (l[0] === '+') cls = 't-s';
      else if (l[0] === '-') cls = 't-k';
      out.add(cls, l);
    });
  }

  function hlMarkdown(code, out) {
    let inFence = false;
    hlLines(code, out, (l) => {
      if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; out.add('t-c', l); return; }
      if (inFence) { out.add('t-c', l); return; }
      if (/^\s{0,3}#{1,6}(\s|$)/.test(l)) { out.add('t-k', l); return; }
      if (/^\s*>/.test(l)) { out.add('t-c', l); return; }
      const parts = l.split(/(`[^`]*`)/);
      parts.forEach((p, k) => out.add(k % 2 ? 't-s' : '', p));
    });
  }

  /** Highlighted code as a fragment of text nodes and span.t-* nodes. */
  function highlight(code, lang) {
    const frag = document.createDocumentFragment();
    code = String(code == null ? '' : code);
    let key = String(lang || '').toLowerCase();
    key = ALIAS[key] || key;
    const known = LANGUAGES.includes(key);
    if (!known || code.length > MAX_HL) { frag.appendChild(txt(code)); return frag; }
    const out = Out();
    try {
      if (key === 'yaml' || key === 'toml' || key === 'ini') hlConf(code, out, key);
      else if (key === 'html' || key === 'xml') hlMarkup(code, out);
      else if (key === 'css') hlCss(code, out);
      else if (key === 'diff') hlDiff(code, out);
      else if (key === 'markdown') hlMarkdown(code, out);
      else tokenize(code, LANG[key], out);
    } catch (e) {
      frag.appendChild(txt(code));
      return frag;
    }
    for (const [cls, s] of out) frag.appendChild(cls ? mk('span', cls, s) : txt(s));
    return frag;
  }

  window.Md = { render, stream, highlight, languages: LANGUAGES.slice() };
})();
