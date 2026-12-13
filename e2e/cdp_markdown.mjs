// Case-list check for static/markdown.js (docs/chat-speech.md section 4.5), in headless Chrome.
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from './cdplib.mjs';

// usage: node cdp_markdown.mjs [out-dir]   (no mock: it serves its own page)
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', 'static');
const OUT = process.argv[2] || join(HERE, 'out', 'markdown');
mkdirSync(OUT, { recursive: true });
const HTTP_PORT = 18391;
const CDP_PORT = 19331;

const PAGE = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>
body{font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;margin:16px;max-width:760px;color:#222;background:#fff}
.md{margin:0 0 .7em} h1.md,h2.md,h3.md{margin:.8em 0 .4em}
blockquote{margin:0 0 .7em;padding:0 0 0 12px;border-left:3px solid #bbb;color:#555}
.md-tablewrap{overflow-x:auto} table{border-collapse:collapse} th,td{border:1px solid #ccc;padding:4px 8px}
.md-align-center{text-align:center}.md-align-right{text-align:right}
pre.md-pre{background:#f4f4f6;border-radius:6px;margin:0 0 .7em;overflow:hidden}
.md-pre-head{display:flex;justify-content:space-between;padding:2px 8px;background:#e8e8ee;font-size:12px}
code.md-code{display:block;overflow-x:auto;padding:8px 10px;white-space:pre;font:13px/1.5 Consolas,monospace}
p code,li code{background:#eee;padding:0 4px;border-radius:3px}
.t-k{color:#a626a4}.t-s{color:#50a14f}.t-c{color:#999;font-style:italic}.t-n{color:#986801}.t-f{color:#4078f2}.t-t{color:#c18401}.t-a{color:#e45649}
.md-math{color:#0a7}
</style><body><div id=out></div>
<script src="/markdown.js"></script>
<script>
window.__pwned = 0;
function ser(n){
  if(n.nodeType===3) return JSON.stringify(n.data);
  let s=n.tagName.toLowerCase();
  if(n.className) s+='.'+String(n.className).split(' ').join('.');
  if(n.getAttribute('href')) s+='<'+n.getAttribute('href')+'>';
  if(n.tagName==='INPUT') s+=(n.checked?'[x]':'[ ]')+(n.disabled?'d':'');
  if(n.tagName==='OL'&&n.getAttribute('start')) s+='@'+n.getAttribute('start');
  const k=[...n.childNodes].map(ser);
  return k.length? s+'('+k.join(',')+')' : s;
}
function R(t){ const f=Md.render(t); return [...f.childNodes].map(ser).join(' | '); }
function allEls(root){ return [...root.querySelectorAll('*')]; }
</script>`;

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE); }
  else if (req.url === '/markdown.js') { res.setHeader('content-type', 'text/javascript; charset=utf-8'); res.end(readFileSync(ROOT + '/markdown.js')); }
  else if (req.url === '/sample.md') { res.setHeader('content-type', 'text/plain; charset=utf-8'); res.end(SAMPLE); }
  else { res.statusCode = 404; res.end(); }
});
await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r));

const SAMPLE = `# 标题一\n\n## Heading 2\n\n这是一段**加粗**和*斜体*以及~~删除线~~，还有\`行内代码\`。\n第二行紧跟着，链接 [示例](https://example.com "标题") 和 https://example.org/path。\n\n> 引用一段话\n> > 嵌套引用\n\n- 项目一\n  - 子项 a\n  - 子项 b\n    1. 三层\n- [ ] 待办\n- [x] 已完成\n\n3. 从三开始\n4. 下一个\n\n| 名称 | 数量 | 说明 |\n| :--- | :---: | ---: |\n| 苹果 | 3 | 红色 |\n| 香蕉 | 12 | **黄色** |\n\n---\n\n\`\`\`python\n# comment\ndef hello(name: str) -> int:\n    """doc"""\n    print(f"hi {name}", 42)\n    return len(name)\n\`\`\`\n\n\`\`\`json\n{"a": [1, 2.5, true, null], "b": "text"}\n\`\`\`\n\n\`\`\`bash\n# install\nsudo apt install -y git && echo "$HOME"\n\`\`\`\n\n行内公式 $E=mc^2$ 与块公式：\n\n$$\\int_0^1 x\\,dx$$\n\n![一只猫](https://example.com/cat.png)\n\n\`\`\`rust\nfn main() { let x: u32 = 5; println!("{}", x); }\n\`\`\`\n\n\`\`\`css\n.a > b { color: #fff; margin: 4px; }\n\`\`\`\n\n\`\`\`html\n<div class="x" id=y>hi</div>\n\`\`\`\n\n\`\`\`diff\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n\`\`\`\n\n\`\`\`yaml\nname: demo\nlist:\n  - a: 1\n# c\n\`\`\`\n\n最后一段，结尾没有换行。`;

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra !== undefined ? extra : ''); } };

const b = await browser(CDP_PORT, { width: 1200, height: 900 });
try {
  await b.send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/` });
  await sleep(800);
  const R = (t) => b.ev(`R(${JSON.stringify(t)})`);
  const eq = async (name, text, want) => { const got = await R(text); ok(name, got === want, `\n  want ${want}\n  got  ${got}`); };
  const has = async (name, text, sub) => { const got = await R(text); ok(name, got.includes(sub), `\n  want to contain ${sub}\n  got  ${got}`); };

  ok('Md API', await b.ev(`typeof Md.render==='function'&&typeof Md.stream==='function'&&typeof Md.highlight==='function'&&Array.isArray(Md.languages)`));
  ok('languages', await b.ev(`Md.languages.join()`) === 'js,ts,json,python,bash,rust,go,c,cpp,java,csharp,kotlin,swift,php,ruby,html,xml,css,sql,yaml,toml,ini,diff,markdown');

  // ---- blocks
  await eq('h1', '# Hi', 'h1.md("Hi")');
  await eq('h6', '###### six', 'h6.md("six")');
  await eq('h closing hashes', '## Hi ##', 'h2.md("Hi")');
  await eq('no space no heading', '#tag', 'p.md("#tag")');
  await eq('paragraphs', 'a\n\nb', 'p.md("a") | p.md("b")');
  await eq('line break', 'a\nb', 'p.md("a",br,"b")');
  await eq('hr ---', '---', 'hr.md');
  await eq('hr ***', 'a\n\n***', 'p.md("a") | hr.md');
  await eq('em/strong/del', '*a* **b** ~~c~~ _d_ __e__', 'p.md(em("a")," ",strong("b")," ",del("c")," ",em("d")," ",strong("e"))');
  await eq('nested emphasis', '***x***', 'p.md(em(strong("x")))');
  await eq('cjk emphasis', '这是**重点：**文字', 'p.md("这是",strong("重点："),"文字")');
  await eq('snake_case', 'a_b_c', 'p.md("a_b_c")');
  await eq('unmatched', '**a', 'p.md("**a")');
  await eq('inline code', 'x `a*b*` y', 'p.md("x ",code("a*b*")," y")');
  await eq('double backtick code', '`` a`b ``', 'p.md(code("a`b"))');
  await eq('escape', '\\*a\\* \\# \\\\', 'p.md("*a* # \\\\")');
  await eq('entities', '&amp; &lt;b&gt; &quot; &#39; &nbsp;|&#x41;&#65;&#0;', 'p.md("& <b> \\" \' \u00a0|AA\ufffd")');
  await eq('unknown entity', '&foo; &', 'p.md("&foo; &")');
  await eq('raw html as text', '<div class="x">hi</div>', 'p.md("<div class=\\"x\\">hi</div>")');
  await eq('blockquote', '> a\n> b', 'blockquote.md(p("a",br,"b"))');
  await eq('nested quote', '> a\n> > b', 'blockquote.md(p("a"),blockquote(p("b")))');
  await eq('quote lazy', '> a\nb', 'blockquote.md(p("a",br,"b"))');
  await eq('ul', '- a\n- b', 'ul.md(li("a"),li("b"))');
  await eq('ul star plus', '* a\n+ b', 'ul.md(li("a"),li("b"))');
  await eq('ol', '1. a\n2. b', 'ol.md(li("a"),li("b"))');
  await eq('ol start', '3. a\n4. b', 'ol.md@3(li("a"),li("b"))');
  await eq('ol paren', '1) a\n2) b', 'ol.md(li("a"),li("b"))');
  await eq('nested ul', '- a\n  - b\n    - c\n- d', 'ul.md(li("a",ul(li("b",ul(li("c"))))),li("d"))');
  await eq('nested under ol (2 spaces)', '1. a\n  - b\n2. c', 'ol.md(li("a",ul(li("b"))),li("c"))');
  await eq('ul then ol', '- a\n\n1. b', 'ul.md(li("a")) | ol.md(li("b"))');
  await eq('loose list', '- a\n\n- b', 'ul.md(li(p("a")),li(p("b")))');
  await eq('tab nested', '- a\n\t- b', 'ul.md(li("a",ul(li("b"))))');
  await eq('task items', '- [ ] a\n- [x] b', 'ul.md(li.md-task(input[ ]d,"a"),li.md-task(input[x]d,"b"))');
  await eq('bold line not list', '**a** b', 'p.md(strong("a")," b")');
  await eq('list item code fence', '- a\n  ```js\n  x\n  ```\n- b', 'ul.md(li("a",pre.md-pre(div.md-pre-head(span.md-lang("js"),button.md-copy("复制")),code.md-code("x"))),li("b"))');
  await eq('table', '| a | b |\n| :-- | --: |\n| 1 | **2** |', 'div.md-tablewrap.md(table(thead(tr(th("a"),th.md-align-right("b"))),tbody(tr(td("1"),td.md-align-right(strong("2"))))))');
  await eq('table center', 'a|b\n:-:|-\n1|2', 'div.md-tablewrap.md(table(thead(tr(th.md-align-center("a"),th("b"))),tbody(tr(td.md-align-center("1"),td("2")))))');
  await eq('table escaped pipe', '|a|\n|-|\n|x \\| y|', 'div.md-tablewrap.md(table(thead(tr(th("a"))),tbody(tr(td("x | y")))))');
  await eq('half table is text', '| a | b |', 'p.md("| a | b |")');
  await eq('table header+delim only', '| a | b |\n| - | - |', 'div.md-tablewrap.md(table(thead(tr(th("a"),th("b"))),tbody))');
  await eq('math inline $', 'a $x^2$ b', 'p.md("a ",code.md-math("$x^2$")," b")');
  await eq('math price not math', 'cost $5 and $10', 'p.md("cost $5 and $10")');
  await eq('math $$', '$$a+b$$', 'p.md(code.md-math("$$a+b$$"))');
  await eq('math paren', '\\(a\\) and \\[b\\]', 'p.md(code.md-math("\\\\(a\\\\)")," and ",code.md-math("\\\\[b\\\\]"))');
  await eq('math block', '$$\nx\n$$', 'p.md(code.md-math("$$\\nx\\n$$"))');

  // ---- code blocks
  const codeCase = async (name, text, wantLang, wantCode) => {
    const r = await b.ev(`(()=>{const f=Md.render(${JSON.stringify(text)});const pre=f.firstChild;return {tag:pre.tagName,cls:pre.className,lang:pre.getAttribute('data-lang'),head:pre.firstChild.className,btn:pre.querySelector('button')&&pre.querySelector('button').textContent,code:pre.querySelector('code').textContent,n:f.childNodes.length}})()`);
    ok(name, r.tag === 'PRE' && r.cls === 'md-pre md' && r.lang === wantLang && r.code === wantCode && r.btn === '复制' && r.n === 1, JSON.stringify(r));
  };
  await codeCase('fence backticks', '```python\nprint(1)\n```', 'python', 'print(1)');
  await codeCase('fence tilde', '~~~js\nx\n~~~', 'js', 'x');
  await codeCase('fence no lang', '```\nraw <b>\n```', 'text', 'raw <b>');
  await codeCase('fence unclosed', '```go\nfunc main() {', 'go', 'func main() {');
  await codeCase('fence longer', '````md\n```\nin\n```\n````', 'md', '```\nin\n```');
  await codeCase('fence keeps markdown', '```\n# not heading\n- not list\n```', 'text', '# not heading\n- not list');
  // copy button writes the raw code
  ok('copy button', await b.ev(`(async()=>{let got=null;const fake={writeText:async(s)=>{got=s}};Object.defineProperty(navigator,'clipboard',{value:fake,configurable:true});const f=Md.render('\`\`\`js\\nlet a=1\\n\`\`\`');f.querySelector('button').click();await new Promise(r=>setTimeout(r,50));return got==='let a=1'&&f.querySelector('button').textContent==='已复制'})()`));

  // ---- highlighter
  const hl = (code, lang) => b.ev(`[...Md.highlight(${JSON.stringify(code)},${JSON.stringify(lang)}).childNodes].map(n=>n.nodeType===3?n.data:n.className+':'+n.textContent).join('|')`);
  const hcase = async (name, code, lang, want) => { const g = await hl(code, lang); ok(name, g === want, `\n  want ${want}\n  got  ${g}`); };
  await hcase('py', 'def f(x): # hi\n  return "s" + 4', 'python', 't-k:def| |t-f:f|(x): |t-c:# hi|\n  |t-k:return| |t-s:"s"| + |t-n:4');
  await hcase('py triple+fstr', 'x = f"a{b}" """q\nr"""', 'python', 'x = |t-s:f"a{b}"| |t-s:"""q\nr"""');
  await hcase('js', 'const a = `t${1}` // c\nlet b = 0x1F', 'js', 't-k:const| a = |t-s:`t${1}`| |t-c:// c|\n|t-k:let| b = |t-n:0x1F');
  await hcase('alias javascript', 'return null', 'javascript', 't-k:return| |t-t:null');
  await hcase('alias tsx', 'interface Abc {}', 'tsx', 't-k:interface| |t-t:Abc| {}');
  await hcase('json', '{"a": [1, true], "b": "x"}', 'json', '{|t-a:"a"|: [|t-n:1|, |t-t:true|], |t-a:"b"|: |t-s:"x"|}');
  await hcase('bash', 'echo "$HOME" # c', 'bash', 't-t:echo| |t-s:"$HOME"| |t-c:# c');
  await hcase('alias sh', 'if true', 'sh', 't-k:if| |t-t:true');
  await hcase('rust', "fn a<'a>() { println!(\"x\"); let c = 'c'; }", 'rust', "t-k:fn| a<|t-t:'a|>() { |t-f:println!|(|t-s:\"x\"|); |t-k:let| c = |t-s:'c'|; }");
  await hcase('go', 'func main() {} // x', 'go', 't-k:func| |t-f:main|() {} |t-c:// x');
  await hcase('c', '#include <stdio.h>\nint x = 1; /* c */', 'c', 't-a:#include| <stdio.h>\n|t-t:int| x = |t-n:1|; |t-c:/* c */');
  await hcase('cpp', 'class Abc { std::string s; };', 'cpp', 't-k:class| |t-t:Abc| { |t-t:std|::|t-t:string| s; };');
  await hcase('java', '@Override public int f() { return 1; }', 'java', 't-a:@Override| |t-k:public| |t-t:int| |t-f:f|() { |t-k:return| |t-n:1|; }');
  await hcase('csharp', 'public string Name { get; set; }', 'csharp', 't-k:public| |t-t:string| |t-t:Name| { |t-k:get|; |t-k:set|; }');
  await hcase('kotlin', 'fun f(): Int = 1', 'kotlin', 't-k:fun| |t-f:f|(): |t-t:Int| = |t-n:1');
  await hcase('swift', 'let x: Int? = nil', 'swift', 't-k:let| x: |t-t:Int|? = |t-t:nil');
  await hcase('php', '$a = "x"; // c', 'php', 't-a:$a| = |t-s:"x"|; |t-c:// c');
  await hcase('ruby', 'def a; @x = :y # c', 'ruby', 't-k:def| a; |t-a:@x| = :y |t-c:# c');
  await hcase('sql', "SELECT id FROM t WHERE a = 'x' -- c", 'sql', "t-k:SELECT| id |t-k:FROM| t |t-k:WHERE| a = |t-s:'x'| |t-c:-- c");
  await hcase('css', '.a { color: #fff; margin: 4px; }', 'css', '.a { |t-a:color|: |t-n:#fff|; |t-a:margin|: |t-n:4px|; }');
  await hcase('html', '<a href="x" b>t</a>', 'html', '<|t-k:a| |t-a:href|=|t-s:"x"| |t-a:b|>t</|t-k:a|>');
  await hcase('xml comment', '<!-- c --><x/>', 'xml', 't-c:<!-- c -->|<|t-k:x|/>');
  await hcase('yaml', 'a: 1 # c\n- b: "x"', 'yaml', 't-a:a|: |t-n:1| |t-c:# c|\n|-|t-a:b|: |t-s:"x"'.replace('|-|', '- |'));
  await hcase('toml', '[s]\nk = true', 'toml', 't-a:[s]|\n|t-a:k| = |t-t:true');
  await hcase('ini', '; c\nk=v', 'ini', 't-c:; c|\n|t-a:k|=v');
  await hcase('diff', '+a\n-b\n@@ x', 'diff', 't-s:+a|\n|t-k:-b|\n|t-t:@@ x');
  await hcase('markdown', '# T\n`c`', 'markdown', 't-k:# T|\n|t-s:`c`');
  await hcase('unknown lang stays plain', 'let x = 1', 'brainfuck', 'let x = 1');
  await hcase('empty lang plain', 'let x', '', 'let x');
  ok('hl unclosed string/comment no throw', await b.ev(`['"abc','/* x','\`t','"""q',"'"].every(c=>Md.languages.every(l=>{Md.highlight(c,l);return true}))`));
  ok('hl big code plain', await b.ev(`Md.highlight('x'.repeat(250000),'js').childNodes.length===1`));

  // ---- links and images
  await eq('link', '[a](https://x.com/p?q=1 "T")', 'p.md(a<https://x.com/p?q=1>("a"))');
  ok('link attrs', await b.ev(`(()=>{const a=Md.render('[a](https://x.com "T")').querySelector('a');return a.target==='_blank'&&a.rel==='noopener noreferrer nofollow'&&a.title==='T'&&a.href==='https://x.com/'})()`));
  await eq('mailto', '[m](mailto:a@b.co)', 'p.md(a<mailto:a@b.co>("m"))');
  await eq('autolink', '<https://x.com/a>', 'p.md(a<https://x.com/a>("https://x.com/a"))');
  await eq('autolink mail', '<a@b.co>', 'p.md(a<mailto:a@b.co>("a@b.co"))');
  await eq('bare url', 'see https://x.com/a, ok', 'p.md("see ",a<https://x.com/a>("https://x.com/a"),", ok")');
  await eq('bare url cjk', '看https://x.com/a。好', 'p.md("看",a<https://x.com/a>("https://x.com/a"),"。好")');
  await eq('bare url paren', '(https://x.com/a)', 'p.md("(",a<https://x.com/a>("https://x.com/a"),")")');
  await eq('link with emphasis text', '[**b**](https://x.com)', 'p.md(a<https://x.com/>(strong("b")))');
  await eq('link parens in url', '[w](https://x.com/a_(b))', 'p.md(a<https://x.com/a_(b)>("w"))');
  await eq('javascript link is text', '[x](javascript:alert(1))', 'p.md(span.md-nolink("x"))');
  await eq('JaVaScRiPt link', '[x](JaVaScRiPt:__pwned=1)', 'p.md(span.md-nolink("x"))');
  await eq('tab javascript', '[x](java\tscript:1)', 'p.md("[x](java\\tscript:1)")');
  await eq('data link', '[x](data:text/html,<script>1</script>)', 'p.md(span.md-nolink("x"))');
  await eq('vbscript/file/ftp', '[a](vbscript:x) [b](file:///c) [c](ftp://h/x)', 'p.md(span.md-nolink("a")," ",span.md-nolink("b")," ",span.md-nolink("c"))');
  await eq('relative link', '[x](/etc/passwd)', 'p.md(span.md-nolink("x"))');
  await eq('javascript autolink', '<javascript:alert(1)>', 'p.md("<javascript:alert(1)>")');
  await eq('bare javascript not linked', 'javascript:alert(1)', 'p.md("javascript:alert(1)")');
  await eq('image https', '![一只猫](https://x.com/c.png)', 'p.md(a<https://x.com/c.png>("「图片：一只猫」"))');
  await eq('image data', '![x](data:image/png;base64,AAAA)', 'p.md(span.md-img("「图片：x」"))');
  await eq('image javascript', '![x](javascript:1)', 'p.md(span.md-img("「图片：x」"))');
  await eq('image in link', '[![i](https://x.com/i.png)](https://x.com/l)', 'p.md(a<https://x.com/l>(span.md-img("「图片：i」")))');
  await eq('incomplete link', '[a](foo bar', 'p.md("[a](foo bar")');
  await eq('lone bracket', '[a] b [', 'p.md("[a] b [")');

  // ---- safety
  const unsafe = [
    '<script>window.__pwned=1</script>',
    '<img src=x onerror="window.__pwned=1">',
    '<a href="javascript:window.__pwned=1" onclick="window.__pwned=1">x</a>',
    '<iframe srcdoc="<script>parent.__pwned=1</script>"></iframe>',
    '<svg onload=window.__pwned=1>',
    '[x](javascript:window.__pwned=1)',
    '![x](https://evil.example/pixel.gif)',
    '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9d2luZG93Ll9fcHduZWQ9MS8+)',
    '```html\n<script>window.__pwned=1</script>\n```',
    '| <script>window.__pwned=1</script> | b |\n|-|-|\n| <img src=x onerror=window.__pwned=1> | y |',
    '# <img src=x onerror=window.__pwned=1>',
    '- <b onmouseover=window.__pwned=1>x</b>',
    '> <style>*{display:none}</style>',
    '&lt;script&gt;window.__pwned=1&lt;/script&gt; &#60;img src=x onerror=window.__pwned=1&#62;',
  ];
  const safe = await b.ev(`(async()=>{
    const ALLOWED=new Set(['div','p','span','strong','em','del','code','pre','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','hr','table','thead','tbody','tr','th','td','a','br','button','input']);
    const ATTRS={a:['href','title','target','rel','class'],ol:['start','class'],pre:['class','data-lang'],input:['type','disabled','class'],button:['class','type']};
    const bad=[];
    const host=document.getElementById('out');
    for(const t of ${JSON.stringify(unsafe)}){
      host.textContent='';
      host.appendChild(Md.render(t));
      const s=Md.stream(document.createElement('div')); s.update(t); s.done();
      for(const e of host.querySelectorAll('*')){
        const tag=e.tagName.toLowerCase();
        if(!ALLOWED.has(tag)) bad.push('tag '+tag+' in '+t);
        const okAttrs=ATTRS[tag]||['class','style'];
        for(const a of e.attributes) if(!okAttrs.includes(a.name)&&!(a.name==='style'&&tag!=='a')) bad.push('attr '+a.name+' on '+tag+' in '+t);
        if(tag==='a'&&!/^(https?:|mailto:)/.test(e.getAttribute('href'))) bad.push('href '+e.getAttribute('href'));
        if(tag==='input'&&(e.type!=='checkbox'||!e.disabled)) bad.push('input');
        if(tag==='img'||tag==='script'||tag==='iframe'||tag==='style'||tag==='svg') bad.push('forbidden '+tag);
      }
      for(const a of host.querySelectorAll('a')) if(a.target!=='_blank'||a.rel!=='noopener noreferrer nofollow') bad.push('a attrs');
      if(host.querySelector('[onerror],[onclick],[onload],[onmouseover],[srcdoc]')) bad.push('handler in '+t);
    }
    await new Promise(r=>setTimeout(r,300));
    return {bad, pwned:window.__pwned, imgs:document.images.length};
  })()`);
  ok('safety: only allowed tags/attrs', safe.bad.length === 0, safe.bad.join('\n'));
  ok('safety: __pwned unset', safe.pwned === 0);
  ok('safety: no images loaded', safe.imgs === 0);
  await eq('script tag as text', '<script>x</script>', 'p.md("<script>x</script>")');
  await eq('event handler as text', '<img src=x onerror=1>', 'p.md("<img src=x onerror=1>")');
  ok('source scan: no innerHTML etc', (() => {
    const src = readFileSync(ROOT + '/markdown.js', 'utf8').replace(/\/\/.*$/gm, '');
    return !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|srcdoc|eval\(|new Function/.test(src);
  })());

  // ---- limits
  const huge = await b.ev(`(()=>{const t='a'.repeat(400001);const f=Md.render(t);const n=f.firstChild;return {n:f.childNodes.length,cls:n.className,ws:n.style.whiteSpace,len:n.textContent.length}})()`);
  ok('huge text is plain', huge.n === 1 && huge.cls === 'md md-plain' && huge.ws === 'pre-wrap' && huge.len === 400001, JSON.stringify(huge));
  const justUnder = await b.ev(`Md.render('# x\\n'.repeat(50000)).childNodes.length`);
  ok('big but allowed text renders', justUnder === 50000, justUnder);
  const deepQuote = await b.ev(`(()=>{const t0=performance.now();const f=Md.render('>'.repeat(5000)+' x');let d=0,n=f.firstChild;while(n&&n.firstChild&&n.tagName==='BLOCKQUOTE'){n=n.firstChild;d++}return {d,ms:performance.now()-t0,text:f.textContent.length}})()`);
  ok('deep quote capped', deepQuote.d <= 20 && deepQuote.ms < 2000, JSON.stringify(deepQuote));
  const deepList = await b.ev(`(()=>{let t='';for(let i=0;i<300;i++)t+=' '.repeat(i*2)+'- x'+i+'\\n';const t0=performance.now();const f=Md.render(t);let d=0;let n=f.firstChild;while(n){const li=n.querySelector&&n.querySelector(':scope > li > ul');if(!li)break;n=li;d++}return {d,ms:performance.now()-t0,has:f.textContent.includes('x299')}})()`);
  ok('deep list capped, text kept', deepList.d <= 20 && deepList.ms < 2000 && deepList.has, JSON.stringify(deepList));
  const pathological = await b.ev(`(()=>{const t0=performance.now();for(const t of ['['.repeat(100000),'*a '.repeat(50000),'\`'.repeat(1)+'a\`\`'.repeat(30000),'*a* '.repeat(50000),'$a '.repeat(30000),'![ '.repeat(30000),'*'.repeat(100000),'_a_'.repeat(30000),'| a |\\n|-|\\n'+'| x |\\n'.repeat(20000),'- a\\n'.repeat(30000),'(*a '.repeat(20000)+'a*)'.repeat(20000)])Md.render(t);return performance.now()-t0})()`);
  ok('pathological inputs finish fast', pathological < 8000, pathological);
  const nestEm = await b.ev(`(()=>{const f=Md.render('*a '.repeat(20000)+'a'+'* '.repeat(20000));let d=0,n=f.firstChild;let e=n;while(e){const c=e.querySelector&&e.querySelector(':scope > em, :scope > strong');if(!c)break;e=c;d++}return d})()`);
  ok('emphasis nesting capped', nestEm <= 200, nestEm);

  // ---- streaming
  const stream = await b.ev(`(async()=>{
    const text=await (await fetch('/sample.md')).text();
    const errs=[];
    let n=0;
    for(let i=0;i<=text.length;i++){
      try{ const f=Md.render(text.slice(0,i)); n+=f.childNodes.length; }catch(e){ errs.push(i+':'+e.message); break; }
    }
    // stream prefix by prefix, synchronously through done()
    const c=document.createElement('div');
    const s=Md.stream(c);
    for(let i=0;i<=text.length;i+=1){
      try{ s.update(text.slice(0,i)); s.done(); }catch(e){ errs.push('stream '+i+':'+e.message); break; }
    }
    const full=document.createElement('div'); full.appendChild(Md.render(text));
    return {errs, same: c.innerText===full.innerText && c.childNodes.length===full.childNodes.length, len:text.length};
  })()`);
  ok('every prefix renders without throwing', stream.errs.length === 0, stream.errs.join());
  ok('streamed result equals one-shot render', stream.same);

  const keep = await b.ev(`(async()=>{
    const c=document.createElement('div'); document.body.appendChild(c);
    const s=Md.stream(c);
    s.update('# T\\n\\npara one\\n\\n- a\\n- b\\n\\nlast'); s.done();
    const first=[...c.childNodes];
    s.update('# T\\n\\npara one\\n\\n- a\\n- b\\n\\nlast part'); s.done();
    const second=[...c.childNodes];
    const keptPrefix=first.slice(0,3).every((n,i)=>n===second[i]);
    const tailNew=first[3]!==second[3];
    // frame-batched update: two updates in one frame run once
    let count=0; const o=new MutationObserver(m=>{count++}); o.observe(c,{childList:true});
    s.update('# T\\n\\npara one\\n\\n- a\\n- b\\n\\nlast part 2'); s.update('# T\\n\\npara one\\n\\n- a\\n- b\\n\\nlast part 3');
    const before=c.textContent;
    await new Promise(r=>setTimeout(r,300));
    o.disconnect();
    return {keptPrefix,tailNew,n1:first.length,n2:second.length,batched:before.includes('part')&&!before.includes('part 3')&&c.textContent.endsWith('part 3'),count};
  })()`);
  ok('stream keeps unchanged block nodes', keep.keptPrefix && keep.tailNew && keep.n1 === 4 && keep.n2 === 4, JSON.stringify(keep));
  ok('stream batches updates per frame', keep.batched , JSON.stringify(keep));
  const unclosed = await b.ev(`(()=>{const c=document.createElement('div');const s=Md.stream(c);s.update('hi\\n\`\`\`py\\ndef f(');s.done();const p=c.querySelector('pre');return p&&p.getAttribute('data-lang')==='py'&&p.querySelector('code').textContent==='def f('})()`);
  ok('stream unclosed fence', unclosed);
  const bigStream = await b.ev(`(()=>{const c=document.createElement('div');const s=Md.stream(c);s.update('x'.repeat(400001));s.done();const a=c.firstChild.className;s.update('# small');s.done();return a==='md md-plain'&&c.childNodes.length===1&&c.firstChild.tagName==='H1'})()`);
  ok('stream over limit then back', bigStream);

  // ---- screenshots
  const shotSample = async (w, file) => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 600 });
    await b.ev(`(async()=>{const t=await (await fetch('/sample.md')).text();const o=document.getElementById('out');o.textContent='';o.appendChild(Md.render(t))})()`);
    await sleep(300);
    await b.fullShot(file);
  };
  await shotSample(1200, join(OUT, 'md_1200.png'));
  await shotSample(390, join(OUT, 'md_390.png'));

  ok('no page errors', b.errors.length === 0, b.errors.join('\n'));
} finally {
  b.close();
  server.close();
}
console.log(fail ? `FAILED ${fail}, passed ${pass}` : `ALL PASS (${pass})`);
process.exit(fail ? 1 : 0);
