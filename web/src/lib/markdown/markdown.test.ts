// The parts of the Markdown renderer that need no DOM. The nodes themselves are checked in the browser
// against the old renderer: e2e/web/cdp_markdown.mjs.
import { describe, expect, it } from 'vitest';
import { expandTabs, fenceAt, mathOneLine, parseBlocks, splitRow, startsBlock, tableAt } from './blocks';
import { highlightPieces, languages, resolveLanguage } from './highlight';
import { decodeEntity, flanks, parseLink } from './inline';
import { safeUrl } from './util';

describe('safeUrl', () => {
  it('lets http, https and mailto through, normalised', () => {
    expect(safeUrl('https://x.com')).toBe('https://x.com/');
    expect(safeUrl(' http://x.com/a?b=1 ')).toBe('http://x.com/a?b=1');
    expect(safeUrl('mailto:a@b.co')).toBe('mailto:a@b.co');
  });
  it('refuses every other protocol, a relative address and an empty one', () => {
    for (const u of ['javascript:alert(1)', 'JaVaScRiPt:1', 'data:text/html,x', 'vbscript:x', 'file:///c', 'ftp://h/x', '/etc/passwd', '', 'java\tscript:1']) {
      expect(safeUrl(u)).toBeNull();
    }
  });
  it('refuses an address over 4000 characters', () => {
    expect(safeUrl('https://x.com/' + 'a'.repeat(4000))).toBeNull();
  });
});

describe('decodeEntity', () => {
  it('knows the named entities and numbers', () => {
    expect(decodeEntity('amp')).toBe('&');
    expect(decodeEntity('nbsp')).toBe(' ');
    expect(decodeEntity('#65')).toBe('A');
    expect(decodeEntity('#x41')).toBe('A');
    expect(decodeEntity('#X41')).toBe('A');
  });
  it('answers U+FFFD for zero, a surrogate and an out-of-range number', () => {
    expect(decodeEntity('#0')).toBe('�');
    expect(decodeEntity('#xD800')).toBe('�');
    expect(decodeEntity('#1114112')).toBe('�');
  });
});

describe('flanks', () => {
  it('opens before a word and closes after one', () => {
    expect(flanks('*', ' ', 'a')).toEqual({ open: true, close: false });
    expect(flanks('*', 'a', ' ')).toEqual({ open: false, close: true });
  });
  it('treats a CJK neighbour as a space or a punctuation mark', () => {
    expect(flanks('*', '中', '!')).toEqual({ open: true, close: true });
  });
  it('keeps an underscore inside a word from opening or closing', () => {
    expect(flanks('_', 'a', 'b')).toEqual({ open: false, close: false });
  });
});

describe('parseLink', () => {
  const ctx = (): { noLink: boolean; depth: number; b: { n: number } } => ({ noLink: false, depth: 0, b: { n: 1000 } });
  it('reads text, address and title', () => {
    expect(parseLink('[a](https://x.com "T") z', 0, ctx())).toEqual({ textEnd: 2, url: 'https://x.com', title: 'T', end: 22 });
  });
  it('keeps balanced parentheses in the address', () => {
    expect(parseLink('[w](https://x.com/a_(b))', 0, ctx())?.url).toBe('https://x.com/a_(b)');
  });
  it('is null for an incomplete link and when the work budget is gone', () => {
    expect(parseLink('[a](foo bar', 0, ctx())).toBeNull();
    expect(parseLink('[a] b', 0, ctx())).toBeNull();
    expect(parseLink('[a](x)', 0, { noLink: false, depth: 0, b: { n: 0 } })).toBeNull();
  });
});

describe('block helpers', () => {
  it('finds a fence and refuses a backtick fence with a backtick in its info', () => {
    expect(fenceAt('```python')?.[3]).toBe('python');
    expect(fenceAt('~~~js')?.[2]).toBe('~~~');
    expect(fenceAt('``` a`b')).toBeNull();
    expect(fenceAt('text')).toBeNull();
  });
  it('knows what may interrupt a paragraph', () => {
    expect(startsBlock('# h')).toBe(true);
    expect(startsBlock('> q')).toBe(true);
    expect(startsBlock('- a')).toBe(true);
    expect(startsBlock('1. a')).toBe(true);
    expect(startsBlock('2. a')).toBe(false);
    expect(startsBlock('plain')).toBe(false);
  });
  it('splits a table row, with an escaped pipe', () => {
    expect(splitRow('| a | b |')).toEqual(['a', 'b']);
    expect(splitRow('|x \\| y|')).toEqual(['x | y']);
    expect(splitRow('a|b')).toEqual(['a', 'b']);
  });
  it('reads the alignment of a table', () => {
    expect(tableAt(['| a | b | c | d |', '| :-- | --: | :-: | - |'], 0)?.align).toEqual(['l', 'r', 'c', '']);
    expect(tableAt(['| a | b |', '| - |'], 0)).toBeNull();
    expect(tableAt(['| a | b |'], 0)).toBeNull();
  });
  it('knows a one-line math block', () => {
    expect(mathOneLine('$$a+b$$')).toBe(true);
    expect(mathOneLine('$$')).toBe(false);
    expect(mathOneLine('\\[x\\]')).toBe(true);
  });
});

describe('parseBlocks', () => {
  const kinds = (text: string): string[] => parseBlocks(text.split('\n'), 0, true).map((b) => b.t);
  it('splits headings, paragraphs, rules and quotes', () => {
    expect(kinds('# Hi\n\na\nb\n\n---\n\n> q')).toEqual(['h', 'p', 'hr', 'quote']);
    expect(kinds('#tag')).toEqual(['p']);
  });
  it('keeps the source text of each top-level block', () => {
    const b = parseBlocks('# T\n\npara\nmore\n\n- a'.split('\n'), 0, true);
    expect(b.map((x) => x.src)).toEqual(['# T', 'para\nmore', '- a']);
    expect(parseBlocks(['x'], 0, false)[0]?.src).toBeUndefined();
  });
  it('reads a fenced block to its end, or to the end of the text', () => {
    expect(parseBlocks('```py\ndef f(\n```\nafter'.split('\n'), 0, true)).toMatchObject([
      { t: 'code', lang: 'py', code: 'def f(' },
      { t: 'p' },
    ]);
    expect(parseBlocks('```go\nfunc'.split('\n'), 0, true)[0]).toMatchObject({ t: 'code', lang: 'go', code: 'func' });
    expect(parseBlocks('````md\n```\nin\n```\n````'.split('\n'), 0, true)[0]).toMatchObject({ code: '```\nin\n```' });
  });
  it('reads lists: start number, task items, loose', () => {
    expect(parseBlocks(['3. a', '4. b'], 0, true)[0]).toMatchObject({ t: 'list', ordered: true, start: 3, loose: false });
    expect(parseBlocks(['- [ ] a', '- [x] b'], 0, true)[0]).toMatchObject({
      items: [
        { lines: ['a'], task: false },
        { lines: ['b'], task: true },
      ],
    });
    expect(parseBlocks(['- a', '', '- b'], 0, true)[0]).toMatchObject({ loose: true });
  });
  it('reads a table with short rows padded', () => {
    expect(parseBlocks(['a|b', ':-:|-', '1'], 0, true)[0]).toMatchObject({
      t: 'table',
      align: ['c', ''],
      rows: [['1', '']],
    });
  });
  it('shows lines deeper than 14 levels as plain text', () => {
    expect(parseBlocks(['a', 'b'], 14, false)).toEqual([{ t: 'raw', text: 'a\nb' }]);
  });
});

// A list line that starts with a tab made the old renderer throw (it asked whether the line is a list with its tabs
// expanded, then parsed the raw line). Now such a text comes out as the same text with its tabs expanded first.
describe('lines that start with a tab', () => {
  const split = (text: string): string[] => text.split('\n');
  const same = (text: string): void => {
    const got = parseBlocks(split(text), 0, true);
    expect(got).toEqual(parseBlocks(split(text).map(expandTabs), 0, true));
  };
  const texts = [
    '\t- a',
    '\t- a\n\t- b',
    '\t- a\n\n\t- b',
    '\t\t- a\n\t- b',
    '\t- a\n\t\t- b\n\t- c',
    '\t1. a\n\t2. b',
    '\t- [ ] a\n\t- [x] b',
    'x\n\t- a\n\n\t- b',
    '> x\n\n\t- a',
    '\t- a\n> q',
    '\t-',
    '\t- a\n\n\tb\n\t- c',
    '\t- a\n| a | b |\n|-|-|\n| 1 | 2 |',
    '```\n\t- a\n```\n\t- b',
    '\t- a\n```\n\tx\n```',
  ];

  it('does not throw, and gives what the text with its tabs expanded gives', () => {
    for (const t of texts) {
      expect(() => parseBlocks(split(t), 0, true), JSON.stringify(t)).not.toThrow();
      same(t);
    }
  });
  it('reads a first line that starts with a tab as a list', () => {
    expect(parseBlocks(['\t- a'], 0, true)).toEqual([
      { t: 'list', ordered: false, start: 0, loose: false, items: [{ lines: ['a'], task: null }], src: '    - a' },
    ]);
    expect(parseBlocks(['\t1. a', '\t2. b'], 0, true)[0]).toMatchObject({ t: 'list', ordered: true, start: 1 });
    expect(parseBlocks(['\t- [x] a'], 0, true)[0]).toMatchObject({ items: [{ lines: ['a'], task: true }] });
  });
  it('lets such a line start a list that interrupts a paragraph, as the expanded text does', () => {
    expect(parseBlocks(['x', '\t- a', '', '\t- b'], 0, true).map((b) => b.t)).toEqual(['p', 'list']);
  });
  it('keeps the tabs of a code block when the text has no list line that starts with a tab', () => {
    expect(parseBlocks(['```', '\tx', '```'], 0, true)[0]).toMatchObject({ t: 'code', code: '\tx' });
    expect(parseBlocks(['x', '\t- a'], 0, true)).toMatchObject([{ t: 'p', lines: ['x', '\t- a'] }]);
  });
  it('leaves a text alone whose tab-led lines the old renderer already read (nested items, table rows)', () => {
    expect(parseBlocks(['- a', '\t- b'], 0, true)).toMatchObject([{ t: 'list', items: [{ lines: ['a', '  - b'] }] }]);
    expect(parseBlocks(['| a | b |', '|-|-|', '\t- a'], 0, true)).toMatchObject([{ t: 'table', rows: [['- a', '']] }]);
  });
  it('expands the tabs of a code block when the text has such a line', () => {
    expect(parseBlocks(['\t- a', '```', '\tx', '```'], 0, true)[1]).toMatchObject({ t: 'code', code: '    x' });
  });
  it('does not throw for such a line inside a quote or deeper', () => {
    expect(() => parseBlocks(['> \t- a'], 0, true)).not.toThrow();
    const inner = parseBlocks(['> \t- a'], 0, true)[0];
    expect(inner).toMatchObject({ t: 'quote', lines: ['\t- a'] });
    expect(parseBlocks(['\t- a'], 1, false)[0]).toMatchObject({ t: 'list' });
  });
  it('does not throw for any prefix of a text, as a stream cuts it, and the whole text is the expanded one', () => {
    for (const t of ['x\n\t- a\n\n\t- b\n\t\t- c\n\n> \t- d\n\t1. e\n```\n\tcode\n```', '\t- [ ] a\n\tb\n\n\t- c']) {
      for (let i = 0; i <= t.length; i++) expect(() => parseBlocks(split(t.slice(0, i)), 0, true)).not.toThrow();
      same(t);
    }
  });
});

describe('highlighter', () => {
  const show = (code: string, lang: string): string | null => {
    const p = highlightPieces(code, lang);
    return p ? p.map(([c, s]) => (c ? c + ':' + s : s)).join('|') : null;
  };
  it('lists the languages as the old Md.languages did', () => {
    expect(languages.join()).toBe('js,ts,json,python,bash,rust,go,c,cpp,java,csharp,kotlin,swift,php,ruby,html,xml,css,sql,yaml,toml,ini,diff,markdown');
  });
  it('resolves aliases and case', () => {
    expect(resolveLanguage('JavaScript')).toBe('js');
    expect(resolveLanguage('tsx')).toBe('ts');
    expect(resolveLanguage('c++')).toBe('cpp');
    expect(resolveLanguage('')).toBe('');
    expect(resolveLanguage(undefined)).toBe('');
  });
  it('tokenizes like the old check expected', () => {
    expect(show('def f(x): # hi\n  return "s" + 4', 'python')).toBe('t-k:def| |t-f:f|(x): |t-c:# hi|\n  |t-k:return| |t-s:"s"| + |t-n:4');
    expect(show('return null', 'javascript')).toBe('t-k:return| |t-t:null');
    expect(show('{"a": [1, true], "b": "x"}', 'json')).toBe('{|t-a:"a"|: [|t-n:1|, |t-t:true|], |t-a:"b"|: |t-s:"x"|}');
    expect(show('<a href="x" b>t</a>', 'html')).toBe('<|t-k:a| |t-a:href|=|t-s:"x"| |t-a:b|>t</|t-k:a|>');
    expect(show('.a { color: #fff; margin: 4px; }', 'css')).toBe('.a { |t-a:color|: |t-n:#fff|; |t-a:margin|: |t-n:4px|; }');
    expect(show('+a\n-b\n@@ x', 'diff')).toBe('t-s:+a|\n|t-k:-b|\n|t-t:@@ x');
    expect(show('; c\nk=v', 'ini')).toBe('t-c:; c|\n|t-a:k|=v');
  });
  it('leaves an unknown language, an empty name and code over 200000 characters plain', () => {
    expect(highlightPieces('let x = 1', 'brainfuck')).toBeNull();
    expect(highlightPieces('let x', '')).toBeNull();
    expect(highlightPieces('x'.repeat(200001), 'js')).toBeNull();
    expect(highlightPieces('x'.repeat(200000), 'js')).not.toBeNull();
  });
  it('does not throw on unclosed strings and comments in any language', () => {
    for (const code of ['"abc', '/* x', '`t', '"""q', "'"]) {
      for (const l of languages) expect(highlightPieces(code, l)).not.toBeUndefined();
    }
  });
  it('gives no pieces for empty code of a known language', () => {
    expect(highlightPieces('', 'js')).toEqual([]);
  });
});
