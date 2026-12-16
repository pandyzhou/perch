// Browser check of the Markdown renderer of the React front end (web/src/lib/markdown), in headless Chrome. It needs
// no mock panel: it serves its own page with the module (web/vite.md.config.ts -> e2e/out/md-dist/markdown.js) as
// window.MdNew.
//
//   cd web && npx vite build --config vite.md.config.ts
//   cd e2e && node web/cdp_markdown.mjs [out-dir]
//
// The reference of what is right is a recording of the old renderer (golden/markdown.json, see below); the old
// front end (static/markdown.js) is gone.
// 1. Every assertion of the old check (e2e/cdp_markdown.mjs) runs for the module; the number that pass is the number
//    that passed for the old renderer.
// 2. The same texts, a pile of extra ones and seeded random ones are rendered and the DOM trees compared node by node
//    (tags, all attributes, text, order) with what the recording holds for the old renderer. The one deliberate
//    difference: the old renderer threw a TypeError for a list line that starts with a tab ("\t- a"); the new one
//    must not throw and must give what the OLD renderer gave for the same text with the leading tabs of every line
//    expanded to four spaces (the recording holds that). Where the old one still threw on that expanded text (a list
//    line with a tab inside a quote), the new one only has to not throw; those texts are listed. The number of texts
//    the old one threw on is printed, and 0 of them is a failure (the check would no longer look at that case).
// 3. stream(): the module is fed each text in many cuts and compared after every piece with the recorded old stream
//    (the same rule for a piece the old stream threw on); the end is compared with render().
// 4. highlight(): every snippet in every language and alias, compared node by node with the recording.
// 5. Hostile input: nothing runs, no on* attributes, no other protocols.
//
// To renew the recording after a wanted change of the renderer (a fixed bug, a new language):
//   RECORD=1 node web/cdp_markdown.mjs out/web-markdown          (from e2e/)
// then read `git diff` of golden/markdown.json before committing it. RECORD=1 writes what the module gives, in the
// same form, and ends without the comparisons; the fields only the old front end could give stay as the file has them
// (see its _about).
//
// The recording holds short strings whole and long ones as a hash and a length (the generated bulk only as hashes),
// and for a stream one 8 hex digit hash per piece; a difference against a hash shows the new side only.
import http from 'node:http';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const GOLDEN = resolve(HERE, 'golden', 'markdown.json');
const NEW_JS = resolve(E2E, 'out', 'md-dist', 'markdown.js');
const SRC_DIR = resolve(E2E, '..', 'web', 'src', 'lib', 'markdown');
const OUT = process.argv[2] || join(E2E, 'out', 'md-check');
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.md.config.ts');
  process.exit(2);
}
// Recorded from the old front end at commit 4493bd1, just before it was deleted: what the old renderer gave for every
// text and snippet below, and its stream after every piece. A wanted change of behaviour is made by
// renewing the recording with RECORD=1 (and reading its diff).
const REC = JSON.parse(readFileSync(GOLDEN, 'utf8'));
const HTTP_PORT = 18392;
const CDP_PORT = 19332;

const NBSP = String.fromCharCode(0xa0);
const FFFD = String.fromCharCode(0xfffd);
const U = (...cps) => String.fromCodePoint(...cps);

// the page the checks run in: a copy of the old check's page, with its helpers made to take the module's name
const PAGE_SCRIPT = String.raw`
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
function R(api,t){ const f=window[api].render(t); return [...f.childNodes].map(ser).join(' | '); }
function allEls(root){ return [...root.querySelectorAll('*')]; }

// ---- the strict serialisation: tag, every attribute in order, the properties that are no attributes, text, children
const NEW = window.MdNew;
function fullSer(n){
  if(n.nodeType===3) return JSON.stringify(n.data);
  if(n.nodeType!==1) return '#'+n.nodeType;
  let s='<'+n.tagName;
  for(const a of n.attributes) s+=' '+a.name+'='+JSON.stringify(a.value);
  if(n.tagName==='INPUT') s+=' {checked='+n.checked+',disabled='+n.disabled+',type='+n.type+'}';
  return s+'>'+[...n.childNodes].map(fullSer).join('')+'</'+n.tagName+'>';
}
function kids(c){ return [...c.childNodes].map(fullSer).join('\n'); }
function safe(fn){ try{ return fn(); }catch(e){ return 'THROW '+(e&&e.name); } }
const isThrow=s=>typeof s==='string'&&s.startsWith('THROW');
window.__oldThrows=0; window.__refThrows=[];
function firstDiff(a,b){
  let i=0; while(i<a.length&&a[i]===b[i]) i++;
  return {at:i, rec:a.slice(Math.max(0,i-60),i+100), neu:b.slice(Math.max(0,i-60),i+100)};
}
// ---- the recording: a string is held whole (x) or as a hash and a length (xSha, xLen)
function hsh(s){ let h1=0xdeadbeef, h2=0x41c6ce57; for(let i=0;i<s.length;i++){ const c=s.charCodeAt(i); h1=Math.imul(h1^c,2654435761); h2=Math.imul(h2^c,1597334677); } h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909); h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909); return (h1>>>0).toString(16).padStart(8,'0')+(h2>>>0).toString(16).padStart(8,'0'); }
function tok(s){ return hsh(s).slice(0,8); }
function sameStr(rc,name,s){ return rc[name]!==undefined ? rc[name]===s : (rc[name+'Len']===s.length&&rc[name+'Sha']===hsh(s)); }
// firstDiff against the recorded string; against a hash only the new side can be shown
function diffOf(rc,name,s){
  if(rc[name]!==undefined) return firstDiff(rc[name],s);
  return {at:-1, rec:'hash '+rc[name+'Sha']+', length '+rc[name+'Len'], neu:s.slice(0,300)+' (hash '+hsh(s)+', length '+s.length+')'};
}
function inSame(rc,t){ return typeof t==='string'&&sameStr(rc,'in',t); }
const WRONG_TEXT={at:-1, rec:'(the recording is for another text)', neu:''};
function rng(seed){
  return function(){ seed|=0; seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; };
}

// ---- render: the module against the recording (rc: what the old renderer gave, see golden/markdown.json)
function diffRender(list,recs){
  const bad=[]; let nbad=0, oldThrows=0; const refThrows=[];
  for(let i=0;i<list.length;i++){
    const t=list[i], rc=recs[i];
    const b=safe(()=>kids(NEW.render(t)));
    if(!rc||!inSame(rc,t)){ nbad++; if(bad.length<4) bad.push({i,text:JSON.stringify(t).slice(0,160),diff:WRONG_TEXT}); continue; }
    if(rc.threw){ oldThrows++; if(rc.ref) refThrows.push({text:JSON.stringify(t).slice(0,160),neu:b.slice(0,300)}); }
    const same = rc.ref ? !isThrow(b) : sameStr(rc,'out',b);
    if(!same){ nbad++; if(bad.length<4) bad.push({i,text:JSON.stringify(t).slice(0,160),diff:rc.ref?firstDiff('(no throw)',b):diffOf(rc,'out',b)}); }
  }
  return {n:list.length,nbad,bad,oldThrows,refThrows};
}
function diffNonString(recs){
  const vals=[null,undefined,0,123,true,NaN,['a','b'],{toString(){return '# x';}},{a:1}];
  const bad=[];
  vals.forEach((v,i)=>{
    const b=safe(()=>kids(NEW.render(v)));
    if(!recs[i]||!sameStr(recs[i],'out',b)) bad.push({v:String(v),diff:recs[i]?diffOf(recs[i],'out',b):WRONG_TEXT});
  });
  return {n:vals.length,nbad:bad.length,bad};
}
const BT=String.fromCharCode(96), ZW=String.fromCharCode(0x200b);
const ALPHA=['*','**','_','~~','~',BT,BT+BT,'[',']','(',')','![','<','>','&','&amp;','&#65;','$','$$','\\','\\(','\\)','#','## ','- ','+ ','* ','1. ','2) ','- [ ] ','- [x] ','|',' | ','---','|-|-|',':--:','\n','\n','\n\n',' ','  ','    ','\t','a','b','cd','word ','https://x.com/a','http://','<https://x.com>','<a@b.co>','[a](https://x.com)','[a](javascript:1)','(x)',BT+'code'+BT,'**b**','> ','>> ','~~~',BT+BT+BT,BT+BT+BT+'js\n','你','。','好 ','1','.','!','?',':',';','"',"'",'{','}','@','=','\r\n',ZW];
function fuzz(count,seed,minLen,maxLen){
  const r=rng(seed), out=[];
  for(let i=0;i<count;i++){
    const n=minLen+Math.floor(r()*(maxLen-minLen+1)); let s='';
    for(let k=0;k<n;k++) s+=ALPHA[Math.floor(r()*ALPHA.length)];
    out.push(s);
  }
  return out;
}

// ---- stream
function chunkEnds(text,mode){
  const n=text.length, ends=[];
  if(mode==='char'){ for(let i=1;i<=n;i++) ends.push(i); }
  else if(mode==='k7'){ for(let i=7;i<n;i+=7) ends.push(i); }
  else if(mode==='nl'){ for(let i=0;i<n;i++) if(text[i]==='\n') ends.push(i+1); }
  else { const r=rng(Number(mode.slice(4))); let i=0; while(i<n){ i+=1+Math.floor(r()*40); ends.push(Math.min(i,n)); } }
  if(!ends.length||ends[ends.length-1]!==n) ends.push(n);
  return ends;
}
// One new stream fed the same texts as the old one was; t is what the recording holds for the old stream at this
// piece: the hash of its output, or '!x' / '~x' when it threw at this piece / before (the old stream that threw is
// left half built, so from then on the new one is compared with the rendering the old render() gave for the text, or
// for its expanded text when that threw; x is the hash of that rendering, R when even that threw: same rule as render).
function newStream(){
  const cb=document.createElement('div');
  return {cb,sb:NEW.stream(cb)};
}
function pairStep(S,p,t){
  const b=safe(()=>{S.sb.update(p);S.sb.done();return kids(S.cb);});
  if(t===undefined) return {at:-1,rec:'(the recording has no piece here)',neu:b.slice(0,300)};
  const c=t[0];
  if(c==='!') window.__oldThrows++;
  const x=(c==='!'||c==='~')?t.slice(1):t;
  if(x==='R'){ if(!S.noted){ S.noted=1; window.__refThrows.push({text:JSON.stringify(p).slice(0,160),neu:b.slice(0,300)}); } return isThrow(b)?firstDiff('(no throw)',b):null; }
  return tok(b)===x ? null : {at:-1,rec:'hash '+x,neu:b.slice(0,300)+' (hash '+tok(b)+')'};
}
function streamRun(text,mode,rec){
  const S=newStream(); const cb=S.cb;
  let steps=0, bad=null;
  if(!rec||!inSame(rec,text)) bad={mode,e:0,diff:WRONG_TEXT};
  else {
    const toks=rec.steps.split(' '); let k=0;
    for(const e of chunkEnds(text,mode)){
      const p=text.slice(0,e);
      const d=pairStep(S,p,toks[k++]);
      steps++;
      if(d){ bad={mode,e,diff:d}; break; }
    }
  }
  const fb=document.createElement('div');
  const rb=safe(()=>{fb.appendChild(NEW.render(text));return kids(fb);});
  const newEq=kids(cb)===rb;
  // an old stream that threw is left half built: its end is not compared (the new one is, with render() of the new)
  return {steps,bad,oldEq:(rec&&typeof rec.oldEq==='boolean')?rec.oldEq:newEq,newEq};
}
function streamAll(jobs){
  const r={n:0,steps:0,nbad:0,bad:[],endMismatch:0,oldEq:0,newEq:0};
  for(const j of jobs){
    const x=streamRun(j.t,j.m,j.rec);
    r.n++; r.steps+=x.steps;
    if(x.bad){ r.nbad++; if(r.bad.length<4) r.bad.push({text:JSON.stringify(j.t).slice(0,120),bad:x.bad}); }
    if(x.oldEq!==x.newEq) r.endMismatch++;
    if(x.oldEq) r.oldEq++;
    if(x.newEq) r.newEq++;
  }
  return r;
}
// one stream fed a sequence of different texts (the text is not always an extension of the last one)
function streamSeq(list,seed,count,recSteps){
  const r=rng(seed);
  const S=newStream(); const toks=recSteps.split(' ');
  let steps=0, bad=null;
  if(toks.length!==count) bad={i:-1,text:'',diff:{at:-1,rec:'the recording has '+toks.length+' pieces',neu:String(count)}};
  for(let i=0;i<count&&!bad;i++){
    const t=list[Math.floor(r()*list.length)];
    const d=pairStep(S,t,toks[i]);
    steps++;
    if(d) bad={i,text:JSON.stringify(t).slice(0,120),diff:d};
  }
  return {steps,nbad:bad?1:0,bad:bad?[bad]:[]};
}
function streamFixed(list,recSteps){
  const S=newStream(); const toks=recSteps.split(' ');
  let steps=0, bad=null;
  if(toks.length!==list.length) bad={text:'',diff:{at:-1,rec:'the recording has '+toks.length+' pieces',neu:String(list.length)}};
  for(let i=0;i<list.length;i++){
    const t=list[i];
    const d=pairStep(S,t,toks[i]);
    steps++;
    if(d&&!bad) bad={text:JSON.stringify(t).slice(0,40),diff:d};
  }
  return {steps,nbad:bad?1:0,bad:bad?[bad]:[]};
}
async function asyncStream(rc){
  const cb=document.createElement('div');
  const sb=NEW.stream(cb);
  for(const s of ['# T\n\npara','# T\n\npara one\n\n- a','# T\n\npara one\n\n- a\n- b\n\nlast']) sb.update(s);
  const empty=[rc.empty,cb.childNodes.length];
  await new Promise(r=>setTimeout(r,300));
  return {empty,same:sameStr(rc,'out',kids(cb)),n:[rc.n,cb.childNodes.length]};
}

// ---- highlight
function diffHl(snips,langs,recs){
  const bad=[]; let nbad=0, n=0;
  snips.forEach((code,j)=>{
    const rc=recs[j];
    const idx=rc?rc.idx.split(' ').map(Number):[];
    if(!rc||!inSame(rc,code)||idx.length!==langs.length){ n+=langs.length; nbad++; if(bad.length<4) bad.push({lang:'',code:JSON.stringify(code).slice(0,100),diff:WRONG_TEXT}); return; }
    langs.forEach((lang,k)=>{
      n++;
      const pk=rc.outs[idx[k]], b=safe(()=>kids(NEW.highlight(code,lang)));
      if(!sameStr(pk,'out',b)){ nbad++; if(bad.length<4) bad.push({lang,code:JSON.stringify(code).slice(0,100),diff:diffOf(pk,'out',b)}); }
    });
  });
  return {n,nbad,bad};
}
function diffHlOdd(recs){
  const vals=[[null,'js'],[undefined,'js'],[123,'js'],['x',undefined],['x',null],['let x',123],['a',['js']],['',''],['','js']];
  const bad=[];
  vals.forEach(([c,l],i)=>{
    const b=safe(()=>kids(NEW.highlight(c,l)));
    if(!recs[i]||!sameStr(recs[i],'out',b)) bad.push({c:String(c),l:String(l),diff:recs[i]?diffOf(recs[i],'out',b):WRONG_TEXT});
  });
  return {n:vals.length,nbad:bad.length,bad};
}
// ---- RECORD=1: what the module gives, in the shape the recording keeps (ex: the recorded steps of that run, whose
// markers '!' and '~' of an old stream that threw are kept; the hash after a marker is the module's)
function recRender(list){ return list.map(t=>safe(()=>kids(NEW.render(t)))); }
function recNonString(){
  const vals=[null,undefined,0,123,true,NaN,['a','b'],{toString(){return '# x';}},{a:1}];
  return vals.map(v=>({v:String(v),out:safe(()=>kids(NEW.render(v)))}));
}
function recPieces(pieces,ex){
  const S=newStream(); const old=ex?ex.split(' '):[]; const toks=[]; let k=0;
  for(const p of pieces){
    const b=safe(()=>{S.sb.update(p);S.sb.done();return kids(S.cb);});
    const e=old[k++]; const m=(e&&(e[0]==='!'||e[0]==='~'))?e[0]:'';
    toks.push(m+((m&&e.slice(1)==='R')?'R':tok(b)));
  }
  return {toks:toks.join(' '),cb:S.cb};
}
function recAll(jobs){
  return jobs.map(j=>{
    const x=recPieces(chunkEnds(j.t,j.m).map(e=>j.t.slice(0,e)),j.ex);
    const fb=document.createElement('div');
    const rb=safe(()=>{fb.appendChild(NEW.render(j.t));return kids(fb);});
    return {steps:x.toks,newEq:kids(x.cb)===rb};
  });
}
function recSeq(list,seed,count,ex){
  const r=rng(seed), pieces=[];
  for(let i=0;i<count;i++) pieces.push(list[Math.floor(r()*list.length)]);
  return recPieces(pieces,ex).toks;
}
function recFixed(list,ex){ return recPieces(list,ex).toks; }
async function recAsync(){
  const cb=document.createElement('div'); const sb=NEW.stream(cb);
  for(const s of ['# T\n\npara','# T\n\npara one\n\n- a','# T\n\npara one\n\n- a\n- b\n\nlast']) sb.update(s);
  const empty=cb.childNodes.length;
  await new Promise(r=>setTimeout(r,300));
  return {empty,out:kids(cb),n:cb.childNodes.length};
}
function recHl(snips,names){
  return snips.map(code=>{
    const map=new Map(), outs=[], idx=[];
    for(const lang of names){
      const s=safe(()=>kids(NEW.highlight(code,lang)));
      if(!map.has(s)){ map.set(s,outs.length); outs.push(s); }
      idx.push(map.get(s));
    }
    return {outs,idx:idx.join(' ')};
  });
}
function recHlOdd(){
  const vals=[[null,'js'],[undefined,'js'],[123,'js'],['x',undefined],['x',null],['let x',123],['a',['js']],['',''],['','js']];
  return vals.map(([c,l])=>({c:String(c),l:String(l),out:safe(()=>kids(NEW.highlight(c,l)))}));
}
function spans(api,code,lang){ return window[api].highlight(code,lang).querySelectorAll('span').length; }

// ---- hostile input: what the old check looked at, plus every on* attribute and every link
async function safetyScan(api,texts){
  const ALLOWED=new Set(['div','p','span','strong','em','del','code','pre','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','hr','table','thead','tbody','tr','th','td','a','br','button','input']);
  const ATTRS={a:['href','title','target','rel','class'],ol:['start','class'],pre:['class','data-lang'],input:['type','disabled','class'],button:['class','type']};
  const bad=[]; let nodes=0, threw=0;
  const host=document.getElementById('out');
  for(const t of texts){
    host.textContent='';
    // the renderer must not throw for any text (the old one did for a list line that starts with a tab)
    try{
      host.appendChild(window[api].render(t));
      const s=window[api].stream(document.createElement('div')); s.update(t); s.done();
    }catch(e){ threw++; bad.push('threw on '+JSON.stringify(t).slice(0,80)); continue; }
    for(const e of host.querySelectorAll('*')){
      nodes++;
      const tag=e.tagName.toLowerCase();
      if(!ALLOWED.has(tag)) bad.push('tag '+tag+' in '+t);
      const okAttrs=ATTRS[tag]||['class','style'];
      for(const a of e.attributes){
        if(!okAttrs.includes(a.name)&&!(a.name==='style'&&tag!=='a')) bad.push('attr '+a.name+' on '+tag+' in '+t);
        if(/^on/i.test(a.name)) bad.push('on* attribute '+a.name+' in '+t);
      }
      if(tag==='a'&&!/^(https?:|mailto:)/.test(e.getAttribute('href'))) bad.push('href '+e.getAttribute('href'));
      if(tag==='a'&&(e.target!=='_blank'||e.rel!=='noopener noreferrer nofollow')) bad.push('a attrs in '+t);
      if(tag==='input'&&(e.type!=='checkbox'||!e.disabled)) bad.push('input');
      if(tag==='img'||tag==='script'||tag==='iframe'||tag==='style'||tag==='svg') bad.push('forbidden '+tag);
    }
    if(host.querySelector('[onerror],[onclick],[onload],[onmouseover],[srcdoc]')) bad.push('handler in '+t);
  }
  await new Promise(r=>setTimeout(r,200));
  host.textContent='';
  return {bad,nodes,threw,pwned:window.__pwned,imgs:document.images.length};
}
`;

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
<script src="/md-new.js"></script>
<script>${PAGE_SCRIPT}</script>`;

let CASES = [];
const SAMPLE = `# 标题一\n\n## Heading 2\n\n这是一段**加粗**和*斜体*以及~~删除线~~，还有\`行内代码\`。\n第二行紧跟着，链接 [示例](https://example.com "标题") 和 https://example.org/path。\n\n> 引用一段话\n> > 嵌套引用\n\n- 项目一\n  - 子项 a\n  - 子项 b\n    1. 三层\n- [ ] 待办\n- [x] 已完成\n\n3. 从三开始\n4. 下一个\n\n| 名称 | 数量 | 说明 |\n| :--- | :---: | ---: |\n| 苹果 | 3 | 红色 |\n| 香蕉 | 12 | **黄色** |\n\n---\n\n\`\`\`python\n# comment\ndef hello(name: str) -> int:\n    """doc"""\n    print(f"hi {name}", 42)\n    return len(name)\n\`\`\`\n\n\`\`\`json\n{"a": [1, 2.5, true, null], "b": "text"}\n\`\`\`\n\n\`\`\`bash\n# install\nsudo apt install -y git && echo "$HOME"\n\`\`\`\n\n行内公式 $E=mc^2$ 与块公式：\n\n$$\\int_0^1 x\\,dx$$\n\n![一只猫](https://example.com/cat.png)\n\n\`\`\`rust\nfn main() { let x: u32 = 5; println!("{}", x); }\n\`\`\`\n\n\`\`\`css\n.a > b { color: #fff; margin: 4px; }\n\`\`\`\n\n\`\`\`html\n<div class="x" id=y>hi</div>\n\`\`\`\n\n\`\`\`diff\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n\`\`\`\n\n\`\`\`yaml\nname: demo\nlist:\n  - a: 1\n# c\n\`\`\`\n\n最后一段，结尾没有换行。`;

const server = http.createServer((req, res) => {
  const send = (type, body) => { res.setHeader('content-type', type); res.end(body); };
  if (req.url === '/' || req.url.startsWith('/?')) send('text/html; charset=utf-8', PAGE);
  else if (req.url === '/md-new.js') send('text/javascript; charset=utf-8', readFileSync(NEW_JS));
  else if (req.url === '/sample.md') send('text/plain; charset=utf-8', SAMPLE);
  else if (req.url === '/cases.json') send('application/json', JSON.stringify(CASES));
  else { res.statusCode = 404; res.end(); }
});
await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r));

// the sources scanned for what must never be in them: the new files without their comments
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const sourceOf = () => readdirSync(SRC_DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => stripComments(readFileSync(join(SRC_DIR, f), 'utf8'))).join('\n');

let pass = 0, fail = 0, PFX = '';
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', PFX + name, extra !== undefined ? extra : ''); } };
const USED = new Set();   // every text the old check's assertions render: the comparisons with the recording re-use them

const b = await browser(CDP_PORT, { width: 1200, height: 900 });

// the assertions of the old check (e2e/cdp_markdown.mjs, from its helpers to the last streaming one), for the module A
async function suite(A) {
  const R = (t) => { USED.add(t); return b.ev(`R(${JSON.stringify(A)},${JSON.stringify(t)})`); };
  const eq = async (name, text, want) => { const got = await R(text); ok(name, got === want, `\n  want ${want}\n  got  ${got}`); };
  const has = async (name, text, sub) => { const got = await R(text); ok(name, got.includes(sub), `\n  want to contain ${sub}\n  got  ${got}`); };

  ok('the interface', await b.ev(`typeof ${A}.render==='function'&&typeof ${A}.stream==='function'&&typeof ${A}.highlight==='function'&&Array.isArray(${A}.languages)`));
  ok('languages', await b.ev(`${A}.languages.join()`) === 'js,ts,json,python,bash,rust,go,c,cpp,java,csharp,kotlin,swift,php,ruby,html,xml,css,sql,yaml,toml,ini,diff,markdown');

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
    USED.add(text);
    const r = await b.ev(`(()=>{const f=${A}.render(${JSON.stringify(text)});const pre=f.firstChild;return {tag:pre.tagName,cls:pre.className,lang:pre.getAttribute('data-lang'),head:pre.firstChild.className,btn:pre.querySelector('button')&&pre.querySelector('button').textContent,code:pre.querySelector('code').textContent,n:f.childNodes.length}})()`);
    ok(name, r.tag === 'PRE' && r.cls === 'md-pre md' && r.lang === wantLang && r.code === wantCode && r.btn === '复制' && r.n === 1, JSON.stringify(r));
  };
  await codeCase('fence backticks', '```python\nprint(1)\n```', 'python', 'print(1)');
  await codeCase('fence tilde', '~~~js\nx\n~~~', 'js', 'x');
  await codeCase('fence no lang', '```\nraw <b>\n```', 'text', 'raw <b>');
  await codeCase('fence unclosed', '```go\nfunc main() {', 'go', 'func main() {');
  await codeCase('fence longer', '````md\n```\nin\n```\n````', 'md', '```\nin\n```');
  await codeCase('fence keeps markdown', '```\n# not heading\n- not list\n```', 'text', '# not heading\n- not list');
  // copy button writes the raw code
  ok('copy button', await b.ev(`(async()=>{let got=null;const fake={writeText:async(s)=>{got=s}};Object.defineProperty(navigator,'clipboard',{value:fake,configurable:true});const f=${A}.render('\`\`\`js\\nlet a=1\\n\`\`\`');f.querySelector('button').click();await new Promise(r=>setTimeout(r,50));return got==='let a=1'&&f.querySelector('button').textContent==='已复制'})()`));

  // ---- highlighter
  const hl = (code, lang) => b.ev(`[...${A}.highlight(${JSON.stringify(code)},${JSON.stringify(lang)}).childNodes].map(n=>n.nodeType===3?n.data:n.className+':'+n.textContent).join('|')`);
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
  ok('hl unclosed string/comment no throw', await b.ev(`['"abc','/* x','\`t','"""q',"'"].every(c=>${A}.languages.every(l=>{${A}.highlight(c,l);return true}))`));
  ok('hl big code plain', await b.ev(`${A}.highlight('x'.repeat(250000),'js').childNodes.length===1`));

  // ---- links and images
  await eq('link', '[a](https://x.com/p?q=1 "T")', 'p.md(a<https://x.com/p?q=1>("a"))');
  ok('link attrs', await b.ev(`(()=>{const a=${A}.render('[a](https://x.com "T")').querySelector('a');return a.target==='_blank'&&a.rel==='noopener noreferrer nofollow'&&a.title==='T'&&a.href==='https://x.com/'})()`));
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
      host.appendChild(${A}.render(t));
      const s=${A}.stream(document.createElement('div')); s.update(t); s.done();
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
    const src = sourceOf();
    return !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|srcdoc|eval\(|new Function/.test(src);
  })());

  // ---- limits
  const huge = await b.ev(`(()=>{const t='a'.repeat(400001);const f=${A}.render(t);const n=f.firstChild;return {n:f.childNodes.length,cls:n.className,ws:n.style.whiteSpace,len:n.textContent.length}})()`);
  ok('huge text is plain', huge.n === 1 && huge.cls === 'md md-plain' && huge.ws === 'pre-wrap' && huge.len === 400001, JSON.stringify(huge));
  const justUnder = await b.ev(`${A}.render('# x\\n'.repeat(50000)).childNodes.length`);
  ok('big but allowed text renders', justUnder === 50000, justUnder);
  const deepQuote = await b.ev(`(()=>{const t0=performance.now();const f=${A}.render('>'.repeat(5000)+' x');let d=0,n=f.firstChild;while(n&&n.firstChild&&n.tagName==='BLOCKQUOTE'){n=n.firstChild;d++}return {d,ms:performance.now()-t0,text:f.textContent.length}})()`);
  ok('deep quote capped', deepQuote.d <= 20 && deepQuote.ms < 2000, JSON.stringify(deepQuote));
  const deepList = await b.ev(`(()=>{let t='';for(let i=0;i<300;i++)t+=' '.repeat(i*2)+'- x'+i+'\\n';const t0=performance.now();const f=${A}.render(t);let d=0;let n=f.firstChild;while(n){const li=n.querySelector&&n.querySelector(':scope > li > ul');if(!li)break;n=li;d++}return {d,ms:performance.now()-t0,has:f.textContent.includes('x299')}})()`);
  ok('deep list capped, text kept', deepList.d <= 20 && deepList.ms < 2000 && deepList.has, JSON.stringify(deepList));
  const pathological = await b.ev(`(()=>{const t0=performance.now();for(const t of ['['.repeat(100000),'*a '.repeat(50000),'\`'.repeat(1)+'a\`\`'.repeat(30000),'*a* '.repeat(50000),'$a '.repeat(30000),'![ '.repeat(30000),'*'.repeat(100000),'_a_'.repeat(30000),'| a |\\n|-|\\n'+'| x |\\n'.repeat(20000),'- a\\n'.repeat(30000),'(*a '.repeat(20000)+'a*)'.repeat(20000)])${A}.render(t);return performance.now()-t0})()`);
  ok('pathological inputs finish fast', pathological < 8000, pathological);
  const nestEm = await b.ev(`(()=>{const f=${A}.render('*a '.repeat(20000)+'a'+'* '.repeat(20000));let d=0,n=f.firstChild;let e=n;while(e){const c=e.querySelector&&e.querySelector(':scope > em, :scope > strong');if(!c)break;e=c;d++}return d})()`);
  ok('emphasis nesting capped', nestEm <= 200, nestEm);

  // ---- streaming
  const stream = await b.ev(`(async()=>{
    const text=await (await fetch('/sample.md')).text();
    const errs=[];
    let n=0;
    for(let i=0;i<=text.length;i++){
      try{ const f=${A}.render(text.slice(0,i)); n+=f.childNodes.length; }catch(e){ errs.push(i+':'+e.message); break; }
    }
    // stream prefix by prefix, synchronously through done()
    const c=document.createElement('div');
    const s=${A}.stream(c);
    for(let i=0;i<=text.length;i+=1){
      try{ s.update(text.slice(0,i)); s.done(); }catch(e){ errs.push('stream '+i+':'+e.message); break; }
    }
    const full=document.createElement('div'); full.appendChild(${A}.render(text));
    return {errs, same: c.innerText===full.innerText && c.childNodes.length===full.childNodes.length, len:text.length};
  })()`);
  ok('every prefix renders without throwing', stream.errs.length === 0, stream.errs.join());
  ok('streamed result equals one-shot render', stream.same);

  const keep = await b.ev(`(async()=>{
    const c=document.createElement('div'); document.body.appendChild(c);
    const s=${A}.stream(c);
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
  const unclosed = await b.ev(`(()=>{const c=document.createElement('div');const s=${A}.stream(c);s.update('hi\\n\`\`\`py\\ndef f(');s.done();const p=c.querySelector('pre');return p&&p.getAttribute('data-lang')==='py'&&p.querySelector('code').textContent==='def f('})()`);
  ok('stream unclosed fence', unclosed);
  const bigStream = await b.ev(`(()=>{const c=document.createElement('div');const s=${A}.stream(c);s.update('x'.repeat(400001));s.done();const a=c.firstChild.className;s.update('# small');s.done();return a==='md md-plain'&&c.childNodes.length===1&&c.firstChild.tagName==='H1'})()`);
  ok('stream over limit then back', bigStream);
}

// ---------------------------------------------------------------- texts for the differential runs

const rep = (s, n) => s.repeat(n);
const BT = '`';
const FENCE = BT + BT + BT;
const EXTRA = [
  // empty, blank, line ends, odd characters
  '', ' ', '   ', '\n', '\n\n\n', '\t', 'a\r\nb\r\n\r\nc', 'a\rb', 'a\r\n\r\nb\rc\n',
  U(0x200b), 'a' + U(0x200b) + 'b', U(0x200d) + '**x**' + U(0xfeff), U(0xfeff) + '# bom',
  NBSP + '# nbsp', NBSP + NBSP + '- a', '- a\n' + NBSP + NBSP + '- b', U(0x2028) + 'a' + U(0x2029) + 'b',
  'a\0b', '\0', U(0xd800) + 'x', 'x' + U(0xdc00), U(0x1f600) + ' **' + U(0x1f600) + '**', '\u202eRTL**x**',
  '你好 **世界** 。 *强调* ~~删除~~', '**你好**，世界', '“**引号**”', '（*括号*）', '*你好*世界', '世界*你好*', '全角＊星号＊',
  // emphasis and strikethrough
  '*a **b** c*', '**a *b* c**', '***a** b*', '***a* b**', '*a**b**c*', '_a_b_', '__a__b', '_a__b__', 'a_b_c_d', 'snake_case_word',
  '~~a~~', '~a~', '~~~a~~~', 'a ~~b', '~~a ~~b~~ c~~', '**', '****', '* * *', 'a * b * c', '2 * 3 * 4', '**a**b**c**', '** a **',
  '*a\nb*', '**a\n\nb**', '*(a)*', '*"a"*', '__a_ b_', '*a* *b* *c*', '_a_ _b_', '**a**__b__', '*' + rep('a *', 30), rep('*', 5) + 'x' + rep('*', 5),
  rep('*a ', 200) + 'a' + rep('* ', 200), rep('**a ', 100) + rep('** ', 100), rep('_a ', 100) + rep('_ ', 100), rep('~~a ', 100) + rep('~~ ', 100),
  // code spans
  '`a`', '``a`b``', '` a `', '`  `', '` `', '``', '`a\nb`', FENCE + 'a' + FENCE, '`unclosed', 'a ` b ` c', '`a``b`', '```a`', '`' + rep('x', 5000) + '`',
  rep('`a', 100), rep('``a', 50) + rep('`', 2), '`*a*` **`b`**', '`a\\`b`', '\\`a`',
  // escapes and entities
  '\\*a\\*', '\\\\', '\\a', '\\', 'x\\', '\\!\\"\\#\\$\\%\\&\\\'\\(\\)\\*\\+\\,\\-\\.\\/\\:\\;\\<\\=\\>\\?\\@\\[\\\\\\]\\^\\_\\`\\{\\|\\}\\~',
  '&#x1F600;', '&#128512;', '&#xD800;', '&#1114112;', '&#99999999;', '&#xZZ;', '&AMP;', '&amp;amp;', '&amp', '&;', '&#;', '&#x;', '&nbsp;&nbsp;x', '&lt;script&gt;',
  // raw html and dangerous text
  '<b>x</b>', '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<!-- c -->', '< a >', 'a<b>c', '<3 and 3>',
  '<https://x.com>', '<mailto:a@b.co>', '<a@b.co>', '<foo:bar>', '<javascript:alert(1)>', '<data:text/html,x>', '<https://x.com/a b>', '<' + rep('a', 3000) + ':b>',
  // links, images, bare urls
  '[a](https://x.com)', '[a](https://x.com "t")', "[a](https://x.com 't')", '[a](https://x.com (t))', '[a]( https://x.com )', '[a](\n https://x.com\n)', '[a](<https://x.com/a b>)',
  '[[a]](https://x.com)', '[a[b]c](https://x.com)', '[a](https://x.com/\\))', '[a](https://x.com/a\\_b)', '[a](https://x.com/a(b)c)', '[a](https://x.com/a(b)',
  '[a](https://x.com "unclosed', '[a](https://x.com "t" x)', '[a]()', '[a](', '[a]', '[]()', '[](https://x.com)', '[ ](https://x.com)', '[*a*](https://x.com)', '[`a`](https://x.com)',
  '[a](https://x.com) [b](https://y.com)', '[a](https://x.com)(b)', '[a] (https://x.com)', '[a]\n(https://x.com)', '[a](mailto:x@y.z)', '[a](MAILTO:x@y.z)', '[a](HTTPS://X.COM)',
  '[a](http://x.com:80/p?q=1#h)', '[a](https://user:pw@x.com)', '[a](https://x.com/' + rep('a', 4000) + ')', '[a](' + rep('(', 100) + ')',
  '[[[[[[[x]](a)](b)](c)](d)](e)](f)', rep('[', 30) + 'x' + rep(']', 30) + '(https://x.com)', '[a [b [c [d [e [f](u)](u)](u)](u)](u)](u)',
  '[a](javascript:alert(1))', '[a](  javascript:alert(1))', '[a](<javascript:alert(1)>)', '[a](java&#x09;script:alert(1))', '[a](&#106;avascript:1)', '[a](data:text/html;base64,AAAA)',
  '[a](//x.com)', '[a](x.com)', '[a](#frag)', '[a](?q=1)', '[a](ftp://x)', '[a](file:///etc/passwd)', '[a](tel:123)', '[a](blob:https://x.com/1)',
  '![a](https://x.com/i.png)', '![a](https://x.com/i.png "t")', '![](https://x.com/i.png)', '![a](javascript:1)', '![a b\n c](https://x.com)', '![a]', '!', '![', '! [a](https://x.com)',
  '![[a](https://x.com)](https://y.com)', '[![a](https://x.com/i.png)](https://y.com)', '![a](data:image/png;base64,AAAA)',
  'https://x.com', 'see https://x.com/a, ok', 'https://x.com/a.', 'https://x.com/a?', 'https://x.com/a!', '(https://x.com/a)', '(https://x.com/a(b))', 'https://x.com/a)', 'https://x.com/[a]', 'https://x.com/a]',
  'https://x.com/**bold**', 'https://x.com/a_b_c', 'https://x.com/a*', 'xhttps://x.com', '_https://x.com_', 'a_https://x.com', 'https://', 'http://', 'https://x', 'http://a b', 'ftp://x.com',
  '看https://x.com/a。好', 'https://x.com/路径', 'https://x.com/a' + rep('b', 3000), rep('https://x.com ', 100), '[https://x.com](https://y.com)', '[a](https://x.com) https://z.com',
  'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'java\tscript:alert(1)', 'http\x3a//x.com',
  // math
  '$a$', '$a b$', '$ a$', '$a $', '$5 $6', 'cost $5 and $10', '$a\\$b$', '$$', '$$a', '$$a$$', '$$a$$ and $$b$$', '$a\nb$', '\\(x\\)', '\\(x', '\\)', '\\[x\\]', '\\[x', '$' + rep('a', 400) + '$',
  '$$\nline1\nline2\n$$', '\\[\nx\n\\]', '$$\nunclosed', '  $$\n  x\n  $$', 'a $$ b\nc $$', '$$a$$\nnext', '$$\nx $$ y', '$x$$y$', '$1$2$', '$a$1',
  // headings, rules
  '#', '# ', '#  a  ', '###### six', '####### seven', '   # indent3', '    # indent4', '# a #', '# a # #', '# a #b', '# a \\#', '#\ta', '# *a* [b](https://x.com) `c`', '# a\nb', 'a\n# b\nc',
  '---', '***', '___', '- - -', '* * *', '_ _ _', '--', '----------', ' ---', '    ---', 'a\n---', 'a\n\n---\nb', '- - - -', '***\n---\n___', '-*-', '--- a',
  // quotes
  '>a', '> a', '>', '>\n> a', '> a\n\n> b', '> a\n>\n> b', '> a\nlazy', '> a\n# h', '> a\n- l', '> a\n> > b\n> c', '> > > deep', '> # h\n> - l\n> ' + FENCE + '\n> code\n> ' + FENCE,
  '> - a\n> - b', '> 1. a\n> 2. b', '> | a | b |\n> |-|-|\n> | 1 | 2 |', '   > indented', '    > code-ish', '>' + rep('>', 20) + ' x', rep('> ', 30) + 'x', rep('>', 5000) + ' x',
  // lists
  '- a', '- a\n- b', '* a\n+ b', '- a\n* b', '1. a\n2. b', '1) a\n2) b', '1. a\n1) b', '3. a\n4. b', '0. a', '1234567890. a', '123456789. a', '10. a\n11. b', '1.a', '-a', '- ', '-', '-\n- a',
  '- a\n  - b\n    - c\n- d', '- a\n - b\n  - c\n   - d', '1. a\n  - b\n2. c', '1. a\n   - b\n2. c', '- a\n\n  b', '- a\n\n- b', '- a\n\n\n- b', '- a\n\n  - b', '- a\n\nb', '- a\nb', '- a\n  b', '- a\n    b',
  '- a\n\n1. b', '1. a\n\n   b\n2. c', '- a\n- b\n\nafter', '- a\n- b\n\n\n', '\n\n- a', '- [ ] a', '- [x] b', '- [X] c', '- [ ]', '- [x]', '- [ ] a\n  b', '- [y] a', '- [ ]a', '1. [ ] a', '- [ ] a\n- [x] b\n- c',
  // list lines that start with a tab, where the old renderer throws (or, in a paragraph, takes them for its text)
  '\t- a\n\t- b', '\t- a\n\n\t- b', '\t1. a\n\t2. b', '\t- [ ] a\n\t- [x] b', '\t\t- a', '\t- a\n\t\t- b', '\t- a\n\t\t- b\n\t- c', 'x\n\t- a', 'x\n\t- a\n\n\t- b', 'x\n\n\t- a\ny',
  '\t- a\n- b', '- a\n\n\t- b\n\t- c', '\t- a\n  - b', '\t-', '\t*\n\t*', '\t+ a', '\t10. a', '> \t- a\n> \t- b', '> x\n> \t- a', '- a\n  > \t- b', '\t- a\n> q', '> q\n\t- a', '\t- a\n---', '\t---', '\t- - -', '\t- a\n| a | b |\n|-|-|\n| 1 | 2 |',
  '| a | b |\n|-|-|\n\t- a', '\t| a | b |\n\t|-|-|', '\t- a\n' + FENCE + '\n\tx\n' + FENCE, FENCE + '\n\t- a\n' + FENCE + '\n\t- b', FENCE + '\n\tx\n' + FENCE + '\n\t- b', '\t- ' + FENCE + 'js\n\t  x\n\t  ' + FENCE, '\t- a\n\n\tb\n\t- c', '\t- a\n\tb', '\t- a\n    b', '\t- a\n \t- b',
  '- a\n\tb', '- a\n\t- b', '\t- a', '- a\n\t- b\n\t\t- c', '\t\t- a', '1.\ta', '-\ta', '- a\n\n\t- b', '>\t- a', '> \t- a', '- ' + FENCE + 'js\n  x\n  ' + FENCE + '\n- b', '- a\n  ' + FENCE + '\n  x\n  ' + FENCE,
  '- | a | b |\n  |-|-|\n  | 1 | 2 |', '- > q\n  > r', '- # h', '- ---', '- a\n---', '* * *\n* a', '- a\n- - b', '- - a', '1. 2. a', '- 1. a', '-   a', '-    a', '-     a', '-      a',
  rep('- a\n', 50), rep('1. a\n', 50), rep('  ', 0) + (() => { let t = ''; for (let i = 0; i < 30; i++) t += rep('  ', i) + '- x' + i + '\n'; return t; })(),
  (() => { let t = ''; for (let i = 0; i < 20; i++) t += rep('> ', i) + '- x' + i + '\n'; return t; })(),
  (() => { let t = ''; for (let i = 0; i < 20; i++) t += rep('  ', i) + (i % 2 ? '> ' : '- ') + 'x' + i + '\n'; return t; })(),
  rep('> - ', 10) + 'x', rep('- > ', 10) + 'x', rep('- ', 30) + 'x',
  // tables
  '| a | b |\n|-|-|\n| 1 | 2 |', '| a | b |\n| :-- | --: |\n| 1 | **2** |', 'a|b\n:-:|-\n1|2', '|a|\n|-|\n|x \\| y|', '| a | b |', '| a | b |\n| - | - |', '| a | b |\n| - |', '| a |\n|-|\n| 1 | 2 | 3 |', '| a | b | c |\n|-|-|-|\n| 1 |',
  '| a | b |\n|-|-|\n\n| c |', '| a | b |\n|-|-|\n# h', '| a | b |\n|-|-|\n> q', '| a | b |\n|-|-|\n' + FENCE, '| a | b |\n|-|-|\n- l', 'x\n| a | b |\n|-|-|', 'x\n\n| a | b |\n|-|-|', '|a|b|\n|-|-|\n|`x|y`|z|', '|a|b|\n|-|-|\n|`x\\|y`|z|',
  '| a |\n|---|\n| [l](https://x.com) |', '| a |\n|---|\n| ![i](https://x.com/i.png) |', '| a |\n|---|\n| <b>x</b> |', '|a|b|\n|:-:|:-:|\n|1|2|', '|a|b|\n|--:|:--|\n|1|2|', '|a|b|\n|::|--|', '|a|b|\n|:|--|', '|a|b|\n|---:|---:|',
  '||\n|-|', '|\n|-|', '| |\n|-|\n| |', rep('a|', 101) + '\n' + rep('-|', 101), rep('a|', 100) + 'a\n' + rep('-|', 100) + '-', '| a | b |\n|-|-|\n' + rep('| x | y |\n', 200), '   | a |\n   |-|', '    | a |\n    |-|',
  '| a | b |\n|-|-|\n| 1 | 2 |\ntext after', '| a |\n|-|\n| 1 |\n\npara', 'a | b\n--|--\n1 | 2', 'a | b\n-- | --\n1 | 2\n3 | 4 | 5', '`a|b`\n-|-\n1|2',
  // code fences
  FENCE + 'js\nx\n' + FENCE, '~~~js\nx\n~~~', FENCE, FENCE + '\n', FENCE + '\nx', '  ' + FENCE + 'js\n  a\n  b\n  ' + FENCE, '   ' + FENCE + '\n a\n' + FENCE, '    ' + FENCE + '\nx', FENCE + 'js\nx\n~~~\ny\n' + FENCE, '~~~\n' + FENCE + '\n~~~',
  BT + BT + BT + BT + 'md\n' + FENCE + '\nin\n' + FENCE + '\n' + BT + BT + BT + BT, FENCE + '\nx\n' + BT + BT, FENCE + 'js {1,2}\nx\n' + FENCE, FENCE + 'c++\nx\n' + FENCE, FENCE + 'C#\nx\n' + FENCE, FENCE + ' js\nx\n' + FENCE, FENCE + U(0x1f600) + '\nx\n' + FENCE,
  FENCE + 'a.b-c_d+e#f\nx\n' + FENCE, FENCE + rep('a', 100) + '\nx\n' + FENCE, FENCE + 'js x`y\nz\n' + FENCE, FENCE + 'JavaScript\nlet a\n' + FENCE, FENCE + 'JS\nlet a\n' + FENCE, FENCE + '<script>x</script>\nx\n' + FENCE, FENCE + 'x" onclick="y\nx\n' + FENCE,
  FENCE + 'py\ndef f():\n\treturn 1\n' + FENCE, FENCE + '\n\n\n' + FENCE, FENCE + '\n  \n' + FENCE, 'a\n' + FENCE + '\nb\n' + FENCE + '\nc', 'a' + FENCE + 'b', FENCE + 'js\n' + rep('x\n', 1000) + FENCE, FENCE + 'js\n' + rep('a', 10000) + '\n' + FENCE,
  FENCE + 'js\n' + FENCE + '\n' + FENCE + 'py\nx', FENCE + '\n<b>x</b>\n&amp;\n' + FENCE, FENCE + 'diff\n-a\n+b\n' + FENCE, FENCE + 'markdown\n# T\n' + FENCE + '\n' + FENCE,
  // paragraphs
  'a', 'a\nb', 'a  \nb', 'a\t\nb', 'a\n  b', 'a\n\tb', 'a\n\nb', 'a\n\n\n\nb', '  a', '    a', 'a\n    b', ' a \n b ',
  // sizes, nesting, depth
  rep('a', 399999), rep('a', 400000), rep('a', 400001), rep('# x\n', 20000), rep('x\n\n', 5000), rep('a ', 100000), rep('[', 5000), rep('[a](https://x.com) ', 2000), rep('$a ', 3000), rep('![ ', 3000), rep('_a_', 3000),
  '| a |\n|-|\n' + rep('| x |\n', 3000), rep('- a\n', 3000), rep('(*a ', 2000) + rep('a*)', 2000), rep('*', 10000), rep('~~', 5000), rep('`', 5000), rep('\\', 5001), rep('&', 2000), rep('<', 2000), rep('\n', 5000),
  rep('>', 14) + ' x', rep('>', 15) + ' x', rep('> ', 14) + 'x\n' + rep('> ', 13) + 'y',
];

// seeded random texts made mostly of lines that start with tabs (list marks, quotes, code fences, table rows, plain words)
const TABLINES = ['\t- a', '\t\t- b', '- c', '  - d', '\t1. e', '\t- [x] f', '> \t- g', '>\t- h', '\tword', '\t\tword', 'word', '', '', '\t', '```', '\tx = 1', '| a | b |', '|-|-|', '\t| a | b |', '> q', '# h', '---', '\t---', '1. i', '  - [ ] j', '\t* k', '\t+ l', '\t-'];
const tabFuzz = (count, seed) => {
  let x = seed;
  const r = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
  const out = [];
  for (let i = 0; i < count; i++) {
    const n = 1 + Math.floor(r() * 7); const lines = [];
    for (let k = 0; k < n; k++) lines.push(TABLINES[Math.floor(r() * TABLINES.length)]);
    out.push(lines.join('\n'));
  }
  return out;
};

// a longer text for each block and inline construct, for the stream
const STREAM_TEXTS = [
  SAMPLE,
  '# T\n\npara one\n\n- a\n- b\n\nlast',
  'hi\n' + FENCE + 'py\ndef f(\n',
  '> a\n> b\n\n1. x\n2. y\n   - z\n\n| a | b |\n|-|-|\n| 1 | 2 |\n\n$$\nx\n$$\n\ndone',
  '- [ ] a\n- [x] b\n\n  c\n\n* d\n\n\t- e',
  '**bold *and italic* text** and ~~gone~~, `code`, [link](https://x.com "t"), ![img](https://x.com/i.png), <https://x.com>, https://y.com/a.',
  '\t- tab first line\n\nafter',
  '# a\n\n> q\n> > r\n\n---\n\n' + FENCE + 'js\nlet x = `t`;\n' + FENCE + '\n\n\\(x\\) and $y$ and \\[z\\]',
  rep('para line\n\n', 30),
  rep('- item\n', 40),
];

// one snippet or more for every language; the cross product then runs every snippet through every name
const SNIPS = {
  js: ['const a = `t${1}` // c\nlet b = 0x1F, c = 1_000.5e-3n, d = 0b101; /* x */\nfunction f(x) { return x?.y ?? "s\\"q" }\nclass Foo extends Bar { static #p = /re/g }\nawait fetch(\'u\').then(r => r.json())', 'if (a) { return null } else if (!b) throw new Error(`x`)'],
  ts: ['interface Abc<T> { a: string; readonly b?: number }\ntype X = Record<string, any>; enum E { A = 1 }\nexport const f = <T,>(x: T): T => x as unknown as T'],
  json: ['{"a": [1, 2.5e3, true, null], "b": {"c": "d\\"e"}, "k" :1, "e": "x" \n:2}', '[1,\n2]'],
  python: ['# c\nimport os\n@dec(1)\nclass A(B):\n    """doc\n    string"""\n    def f(self, x: int = 0x1F) -> str:\n        return f"a{x}" + rb\'\\d\' + u"x" + \'q\' + "r" # tail\nprint(None, True, self.x, 1_000, 2.5e3)'],
  bash: ['#!/bin/sh\n# install\nsudo apt install -y git && echo "$HOME ${A:-b} $1 $? $@" # c\nfor f in *.txt; do cat "$f" | grep -n \'x\' > out; done\nif [ -f x ]; then exit 1; fi\nx=`date`'],
  rust: ["// c\nuse std::fmt;\n#[derive(Debug)]\nstruct A<'a> { x: &'a str }\nfn f<'a>(x: &'a str) -> Option<u8> { println!(\"{}\", x); let c = 'c'; let n = 0xFFu8; Some(1) }\nimpl A<'_> { pub fn g(&self) -> i32 { 1 != 2; vec![1] } }"],
  go: ['package main\n\n// c\nfunc main() {\n\tx := `raw\nstring`\n\tvar y int = 0x1F\n\tfmt.Println("hi", x, y, nil)\n\tgo func() {}()\n}'],
  c: ['#include <stdio.h>\n  #define X(a) ((a)+1)\n/* c */ int main(void) { char *s = "a\\n"; unsigned long n = 10UL; return 0; } // t\nvoid *p = NULL; # not pp'],
  cpp: ['#include <vector>\nclass Abc : public Base { std::string s; template<typename T> T f(T x) override { return x; } };\nauto p = std::make_unique<Abc>(); nullptr; // c\n/* x */ namespace n { using x = int; }'],
  java: ['@Override\npublic class A extends B implements C { private final int x = 1; public static void main(String[] a) { System.out.println("x"); List<String> l = new ArrayList<>(); return; } } // c'],
  csharp: ['[Attr]\npublic class A { public string Name { get; set; } async Task<int> F() { var x = await G(); return 0xFF; } } // c\n/* x */ using System;'],
  kotlin: ['@JvmStatic fun f(x: Int): Unit { val a = "s"; var b = 1; when (a) { else -> null }; data class D(val x: Int) } // c'],
  swift: ['@objc func f(_ x: Int?) -> String { guard let y = x else { return nil }; let s = "a\\(y)"; return s } // c\nactor A {}'],
  php: ['<?php\n// c\n# c2\n$a = "x"; $b = array(1, 2); function f($x) { return $x ?? null; } /* x */\nclass A extends B { public function g() { echo $this->x; } }'],
  ruby: ['# c\nclass A < B\n  def f(x)\n    @x = :y; @@z = "s#{x}"; puts x\n  end\nend\nrequire \'x\'; nil'],
  sql: ["-- c\nSELECT id, name FROM t WHERE a = 'x''y' AND b IS NOT NULL ORDER BY id DESC LIMIT 10; /* x */\nselect count(*) from `t` where \"c\" = 1 -- tail\nINSERT INTO t (a) VALUES (1.5);"],
  html: ['<!DOCTYPE html>\n<!-- c -->\n<div class="x" id=y data-a=\'b\' hidden>hi &amp; <b>bold</b><br/><input type="text" disabled></div>\n<?xml version="1.0"?><script src=x></script>'],
  xml: ['<?xml version="1.0"?>\n<a:b x:y="1"><c/><!-- c --><![CDATA[ x ]]></a:b>'],
  css: ['@import url("x.css");\n/* c */\n.a > b:hover::before, #id[x="y"] { color: #fff; margin: -4px 0 .5em; content: "x"; display: none; background: url(a.png) no-repeat; --var: 1px; }\n@media (max-width: 600px) { a { b: c } }\n@font-face{font-family:"X";src:local(x)}'],
  yaml: ['# c\nname: demo\nlist:\n  - a: 1\n  - "b": \'x\' # tail\n  - plain text\nkey with spaces: true\nurl: http://x.com\nempty:\n- - nested\n? complex'],
  toml: ['# c\n[section]\nk = true\n"quoted key" = \'v\'\nn = 1_000\narr = [1, 2]\n[[table]]\nx.y = "z" # tail'],
  ini: ['; c\n# c2\n[section]\nk=v\nkey : value ; tail\n  indented = 1\nnoequals\n[bad'],
  diff: ['diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@ ctx\n-old\n+new\n same\n\\ No newline'],
  markdown: ['# Title\n\nSome `code` and **bold**.\n> quote\n' + FENCE + 'js\n# not heading\n' + FENCE + '\n   ## Sub\n####### no\n~~~\nx\n~~~'],
};
// shapes that stress the tokenizers whatever the language
const NASTY = [
  '', ' ', '\n', 'x', '"unclosed', "'", '`', '"""', "'''", '/*', '/* c */ x', '//', '#', '--', '# c\n#include <a.h>\n  #define X 1\n a # b', '<!--', '<a', '<a b="', '<a b=', '<a/>', '</a>', '<?xml version="1.0"?>', '<!DOCTYPE html>', '<', '>',
  '@', '@@', '@@a', '$', '${', '${a', '$HOME ${A} $1 $? $$ $@', '0x', '0b2', '1e', '1.2.3', '1_000', '0xFFg', '5px', '.5em', '-1', 'a1 _b $c é',
  'let ñandú = 1; const 变量 = 2; \u00e9t\u00e9', U(0x1f600) + ' "' + U(0x1f600) + '"', 'a\r\nb\r\n// c\r\n', '\ta\tb\t', '    ', 'f(x) // c\nf(\nf!(x) g!= h! (', 'a::b->c.d?.e', 'a = b;', '{}', '[]', '()', '{"a"', '{"a":', '{"a": "b",', '"a" : 1', '"a"\n:\n1',
  '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y\n diff', '[s]\nk = v\n[[t]]\n"q" = \'v\'', 'a: 1\n- b\n  c: "d" # e\n? x\n', ';x\n[sec]\nk:v', '# T\n' + FENCE + 'js\nx\n' + FENCE + '\n> q\n`c` text',
  '.a:hover::before { content: "x"; margin: -4px 0 .5em; } @media (x) { a { b: c } } #id { c: #abc } --var: 1; a { b: url(x) } } }', 'a { b: c', 'a{b:c;d:e}', '/* unclosed', '"str\nx', "x = b\"bytes\" + rb'\\d' + u\"x\" + f\"\"\"y\nz\"\"\"", 'r"a', 'rb', 'f"{a}', 'br"x"',
  "fn f<'a>(x: &'a str) { 'c'; '\\n'; 'ab'; '' }", 'SELECT * FROM t WHERE a=1 -- c\nselect 1 from `x`', 'SeLeCt From WhErE', 'class Foo {}; Foo(); foo(); Foo.bar(); NULL; True; None',
  'a'.repeat(5000), ('word ' + '"s" ').repeat(1000), '(' .repeat(3000), '"'.repeat(3001), '\\'.repeat(2001), '\n'.repeat(3000), '#'.repeat(2000), '/*'.repeat(500), '<a '.repeat(500),
  'x'.repeat(200000), 'x'.repeat(200001),
];
const EXTRA_LANG_NAMES = ['JS', 'Py', 'PYTHON', 'Javascript', '', 'nope', 'text', 'plain', 'constructor', '__proto__', 'toString', 'hasOwnProperty', ' js', 'js ', 'c#', 'c++', 'C++', 'CSS', 'Json', 'GO', 'objective-c', 'js,ts'];

// ---------------------------------------------------------------- the run

const report = {};
const note = (what, n, bad) => { report[what] = (report[what] || 0) + n; return bad; };
const showBad = (x) => JSON.stringify(x.bad, null, 1).slice(0, 1800);
const chunked = (list, size) => { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };
const REF_THROWS = new Map();   // texts the old renderer throws on even once their tabs are expanded: text -> what the new one gives
const noteRef = (list) => { for (const x of list) REF_THROWS.set(x.text, x.neu); };
const diffRenderList = async (name, list, recs, size = 60) => {
  let n = 0, nbad = 0, oldThrows = 0; const bad = []; const refThrows = [];
  if (recs.length !== list.length) { nbad++; bad.push({ diff: `the recording holds ${recs.length} texts, the check has ${list.length}` }); }
  for (let i = 0; i < list.length; i += size) {
    const r = await b.ev(`diffRender(${JSON.stringify(list.slice(i, i + size))},${JSON.stringify(recs.slice(i, i + size))})`);
    n += r.n; nbad += r.nbad; bad.push(...r.bad.slice(0, 3));
    oldThrows += r.oldThrows; refThrows.push(...r.refThrows);
  }
  note('render', n); note('oldThrows(render)', oldThrows); noteRef(refThrows);
  ok(`render diff: ${name} (${n} texts)`, nbad === 0, `${nbad} differ\n${showBad({ bad })}`);
};
// the recorded entries of the old stream, by the key the recording uses: position in the list and the cut
const keyOf = (i, t) => String(i).padStart(4, '0') + ': ' + JSON.stringify(t).slice(0, 50);
const diffStream = async (name, list, modes, size = 4) => {
  let n = 0, steps = 0, nbad = 0, mism = 0, oldEq = 0, newEq = 0; const bad = [];
  const group = REC.stream[name];
  for (let off = 0; off < list.length; off += size) {
    const jobs = [];
    list.slice(off, off + size).forEach((t, i) => modes.forEach((m) => {
      if (m === 'char' && t.length > 1500) return;
      jobs.push({ t, m, rec: group[keyOf(off + i, t) + ' / ' + m] });
    }));
    const r = await b.ev(`streamAll(${JSON.stringify(jobs)})`);
    n += r.n; steps += r.steps; nbad += r.nbad; mism += r.endMismatch; oldEq += r.oldEq; newEq += r.newEq; bad.push(...r.bad);
  }
  note('streamRuns', n); note('streamSteps', steps); note('streamEndEqualsRender(old)', oldEq); note('streamEndEqualsRender(new)', newEq);
  ok(`stream diff: ${name} (${n} runs, ${steps} pieces)`, nbad === 0, `${nbad} differ\n${showBad({ bad })}`);
  ok(`stream end like render(): ${name} (old ${oldEq}/${n}, new ${newEq}/${n})`, mism === 0, `${mism} runs end differently from the old ones`);
};

try {
  await b.send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/` });
  await sleep(800);
  ok('page has the module', await b.ev(`typeof window.MdNew==='object'`));

  // 1. the old check's assertions, for the module
  PFX = '[new] ';
  const p1 = pass;
  await suite('MdNew');
  const newCount = pass - p1;
  PFX = '';
  ok('the new module passed as many assertions as the old one', newCount === REC.suiteAssertions && newCount > 100, `${newCount} vs ${REC.suiteAssertions} (recorded)`);
  note('oldCheckAssertions(new module)', newCount);
  ok('the interface: render, stream, highlight, languages', await b.ev(`['render','stream','highlight'].every(k=>typeof MdNew[k]==='function')&&Array.isArray(MdNew.languages)&&JSON.stringify(MdNew.languages)===${JSON.stringify(JSON.stringify(REC.languages))}`));

  // RECORD=1: renew the recording with what the module gives (see the header); no comparisons
  if (process.env.RECORD) {
    const H = (s) => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'); };
    const pk = (name, s, lim) => (s.length <= lim ? { [name]: s } : { [name + 'Sha']: H(s), [name + 'Len']: s.length });
    const recList = async (texts) => { const out = []; for (const part of chunked(texts, 60)) out.push(...await b.ev(`recRender(${JSON.stringify(part)})`)); return out; };
    // the flags of the old renderer (threw, ref) stay as recorded, by position
    const renderEntries = (texts, outs, old, outLim) => {
      const o = {};
      texts.forEach((t, i) => {
        const e = { ...pk('in', t, 300) };
        const x = old[i] || {};
        if (x.threw) e.threw = true;
        if (x.ref) e.ref = true; else Object.assign(e, pk('out', outs[i], outLim));
        o[keyOf(i, t)] = e;
      });
      return o;
    };
    const G = { _about: REC._about, suiteAssertions: REC.suiteAssertions };
    G.languages = await b.ev('MdNew.languages.slice()');
    G.aliases = REC.aliases;
    G.aliasOut = await b.ev(`Object.fromEntries(${JSON.stringify(REC.aliases)}.map(a=>[a,kids(MdNew.highlight('let x = 1 // c\\n"s" 5',a))]))`);
    const fx = [...USED, SAMPLE, ...EXTRA];
    const tt = tabFuzz(4000, 20261215);
    G.render = {};
    G.render.fixed = renderEntries(fx, await recList(fx), Object.values(REC.render.fixed), 20000);
    const nsr = await b.ev('recNonString()');
    G.render.nonString = Object.fromEntries(nsr.map((r, i) => [String(i).padStart(4, '0') + ': ' + r.v.slice(0, 50), pk('out', r.out, 20000)]));
    G.render.tabFuzz = renderEntries(tt, await recList(tt), Object.values(REC.render.tabFuzz), 0);
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const ft = await b.ev(`fuzz(${seed < 4 ? 700 : 400},${seed * 7919},${seed < 4 ? 3 : 30},${seed < 4 ? 40 : 160})`);
      G.render['fuzz seed ' + seed * 7919] = renderEntries(ft, await recList(ft), Object.values(REC.render['fuzz seed ' + seed * 7919]), 0);
    }
    const prefixes = Array.from({ length: SAMPLE.length + 1 }, (_, i) => SAMPLE.slice(0, i));
    G.render.samplePrefixes = renderEntries(prefixes, await recList(prefixes), Object.values(REC.render.samplePrefixes), 0);
    // highlight
    const rNames = [...G.languages, ...REC.aliases, ...REC.aliases.map((a) => a.toUpperCase()), ...EXTRA_LANG_NAMES];
    const rSnips = [...Object.values(SNIPS).flat(), ...NASTY];
    G.highlight = { names: rNames.length, snippets: {} };
    let hi = 0;
    for (const part of chunked(rSnips, 6)) {
      const rs = await b.ev(`recHl(${JSON.stringify(part)},${JSON.stringify(rNames)})`);
      rs.forEach((r, k) => { G.highlight.snippets[keyOf(hi, part[k])] = { ...pk('in', part[k], 300), outs: r.outs.map((s) => pk('out', s, 4000)), idx: r.idx }; hi++; });
    }
    const ho = await b.ev('recHlOdd()');
    G.highlight.odd = Object.fromEntries(ho.map((r, i) => [String(i).padStart(2, '0') + ': ' + r.c + ' / ' + r.l, pk('out', r.out, 4000)]));
    // stream: the markers of an old stream that threw (and its end, null) stay as recorded
    G.stream = {};
    let nRuns = 0;
    const recGroup = async (name, list, modes, size) => {
      const o = {}; const old = REC.stream[name];
      for (let off = 0; off < list.length; off += size) {
        const jobs = [];
        list.slice(off, off + size).forEach((t, i) => modes.forEach((m) => {
          if (m === 'char' && t.length > 1500) return;
          const key = keyOf(off + i, t) + ' / ' + m;
          jobs.push({ t, m, key, ex: old[key] ? old[key].steps : null });
        }));
        const rs = await b.ev(`recAll(${JSON.stringify(jobs.map((j) => ({ t: j.t, m: j.m, ex: j.ex })))})`);
        jobs.forEach((j, k) => { nRuns++; o[j.key] = { ...pk('in', j.t, 300), steps: rs[k].steps, oldEq: old[j.key] && old[j.key].oldEq === null ? null : rs[k].newEq }; });
      }
      G.stream[name] = o;
    };
    const rShort = EXTRA.filter((t) => t.length > 0 && t.length < 400);
    await recGroup('the sample and block mixes, every cut', STREAM_TEXTS, ['char', 'k7', 'nl', 'rnd:1', 'rnd:2', 'rnd:3'], 2);
    await recGroup('the extra texts, cut by 7, at each line end, at random', rShort, ['k7', 'nl', 'rnd:4', 'rnd:5'], 25);
    await recGroup('the extra texts, one piece at a time', rShort.filter((t) => t.length < 120), ['char'], 25);
    await recGroup('random texts, every cut', await b.ev('fuzz(300, 424242, 10, 120)'), ['char', 'rnd:6', 'nl'], 25);
    for (const seed of [11, 12, 13]) {
      const nm = 'one stream fed unrelated texts, seed ' + seed;
      G.stream[nm] = { steps: await b.ev(`recSeq(${JSON.stringify([...STREAM_TEXTS, ...rShort.slice(0, 120), '', 'x'])},${seed},400,${JSON.stringify(REC.stream[nm].steps)})`) };
    }
    G.stream['over the 400000 limit and back'] = { steps: await b.ev(`recFixed(${JSON.stringify([rep('x', 400001), '# small', rep('y\n', 200001), '', rep('z', 400000), '- a'])},${JSON.stringify(REC.stream['over the 400000 limit and back'].steps)})`) };
    const ra = await b.ev('recAsync()');
    G.stream['two updates in a frame'] = { empty: ra.empty, n: ra.n, ...pk('out', ra.out, 20000) };
    writeFileSync(GOLDEN, JSON.stringify(G, null, 2) + '\n', 'utf8');
    console.log(`recorded ${Object.values(G.render).reduce((n, g) => n + Object.keys(g).length, 0)} render cases, ${rSnips.length} highlight snippets x ${rNames.length} names, ${nRuns} stream runs to web/golden/markdown.json`);
    b.close(); server.close();
    process.exit(0);
  }

  // 2. render, node by node
  const aliases = REC.aliases;
  ok('the alias list was read from the recording', aliases.length > 30 && aliases.includes('javascript') && aliases.includes('c#'), aliases.join());
  const fixedTexts = [...USED, SAMPLE, ...EXTRA];
  CASES = fixedTexts;
  const fixedRecs = Object.values(REC.render.fixed);
  const smallIdx = fixedTexts.map((t, i) => i).filter((i) => fixedTexts[i].length < 100000);
  const bigIdx = fixedTexts.map((t, i) => i).filter((i) => fixedTexts[i].length >= 100000);
  await diffRenderList('the old check\'s texts, sample and extras', smallIdx.map((i) => fixedTexts[i]), smallIdx.map((i) => fixedRecs[i]));
  for (const i of bigIdx) await diffRenderList(`one text of ${fixedTexts[i].length} characters`, [fixedTexts[i]], [fixedRecs[i]], 1);
  const ns = await b.ev(`diffNonString(${JSON.stringify(Object.values(REC.render.nonString))})`);
  note('render', ns.n);
  ok(`render diff: non-string input (${ns.n} values)`, ns.nbad === 0, showBad(ns));
  const tabTexts = tabFuzz(4000, 20261215);
  await diffRenderList(`random texts of lines that start with tabs (${tabTexts.length})`, tabTexts, Object.values(REC.render.tabFuzz), 200);
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const r = await b.ev(`diffRender(fuzz(${seed < 4 ? 700 : 400},${seed * 7919},${seed < 4 ? 3 : 30},${seed < 4 ? 40 : 160}),${JSON.stringify(Object.values(REC.render['fuzz seed ' + seed * 7919]))})`);
    note('render', r.n); note('renderFuzz', r.n); note('oldThrows(render)', r.oldThrows); noteRef(r.refThrows);
    ok(`render diff: seeded random texts, seed ${seed * 7919} (${r.n} texts)`, r.nbad === 0, `${r.nbad} differ\n${showBad(r)}`);
  }
  // text of every prefix of the sample (what the old stream check rendered), as a list
  await diffRenderList('every prefix of the sample', Array.from({ length: SAMPLE.length + 1 }, (_, i) => SAMPLE.slice(0, i)), Object.values(REC.render.samplePrefixes), 150);

  // 3. stream
  await diffStream('the sample and block mixes, every cut', STREAM_TEXTS, ['char', 'k7', 'nl', 'rnd:1', 'rnd:2', 'rnd:3'], 2);
  const shortExtras = EXTRA.filter((t) => t.length > 0 && t.length < 400);
  await diffStream('the extra texts, cut by 7, at each line end, at random', shortExtras, ['k7', 'nl', 'rnd:4', 'rnd:5'], 25);
  await diffStream('the extra texts, one piece at a time', shortExtras.filter((t) => t.length < 120), ['char'], 25);
  const fz = await b.ev('fuzz(300, 424242, 10, 120)');
  await diffStream('random texts, every cut', fz, ['char', 'rnd:6', 'nl'], 25);
  for (const seed of [11, 12, 13]) {
    const r = await b.ev(`streamSeq(${JSON.stringify([...STREAM_TEXTS, ...shortExtras.slice(0, 120), '', 'x'])},${seed},400,${JSON.stringify(REC.stream['one stream fed unrelated texts, seed ' + seed].steps)})`);
    note('streamSteps', r.steps);
    ok(`stream diff: one stream fed unrelated texts, seed ${seed} (${r.steps} texts)`, r.nbad === 0, showBad(r));
  }
  const big = await b.ev(`streamFixed(${JSON.stringify([rep('x', 400001), '# small', rep('y\n', 200001), '', rep('z', 400000), '- a'])},${JSON.stringify(REC.stream['over the 400000 limit and back'].steps)})`);
  note('streamSteps', big.steps);
  ok(`stream diff: over the 400000 limit and back (${big.steps} texts)`, big.nbad === 0, showBad(big));
  const as = await b.ev(`asyncStream(${JSON.stringify(REC.stream['two updates in a frame'])})`);
  ok('stream: two updates in a frame show nothing until the frame, then the same', as.empty[0] === 0 && as.empty[1] === 0 && as.same && as.n[0] === as.n[1] && as.n[0] > 0, JSON.stringify(as));
  note('streamSteps', 1);

  // the texts the old renderer throws on: counted, and the ones it still throws on once their tabs are expanded listed
  const sThrows = await b.ev('window.__oldThrows');
  const sRef = await b.ev('window.__refThrows');
  noteRef(sRef);
  note('oldThrows(stream runs)', sThrows);
  const nOldThrows = report['oldThrows(render)'] || 0;
  console.log(`  the old renderer threw on ${nOldThrows} of the texts rendered, and in ${sThrows} stream runs; the new one gives what the old one gave for the tab-expanded text`);
  console.log(`  the old renderer still threw on the tab-expanded text for ${REF_THROWS.size} of them (the new one only has to not throw):`);
  for (const [t, got] of [...REF_THROWS].slice(0, 12)) console.log(`    ${t}  ->  new: ${got.replace(/\n/g, ' ').slice(0, 160)}`);
  ok('the check saw texts the old renderer throws on (render)', nOldThrows > 0, `${nOldThrows}: the generated texts no longer hold a list line that starts with a tab`);
  ok('the check saw stream runs the old renderer throws on', sThrows > 0, String(sThrows));

  // 4. highlight
  const langs = REC.languages;
  ok('languages are the same in both', JSON.stringify(langs) === JSON.stringify(await b.ev('MdNew.languages.slice()')) && langs.length === 24);
  const allNames = [...langs, ...aliases, ...aliases.map((a) => a.toUpperCase()), ...EXTRA_LANG_NAMES];
  const snippets = [...Object.values(SNIPS).flat(), ...NASTY];
  const hlRecs = Object.values(REC.highlight.snippets);
  let hn = 0, hbad = 0; const hbads = [];
  if (hlRecs.length !== snippets.length || REC.highlight.names !== allNames.length) { hbad++; hbads.push({ diff: `the recording holds ${hlRecs.length} snippets x ${REC.highlight.names} names, the check has ${snippets.length} x ${allNames.length}` }); }
  for (let i = 0; i < snippets.length; i += 6) {
    const r = await b.ev(`diffHl(${JSON.stringify(snippets.slice(i, i + 6))},${JSON.stringify(allNames)},${JSON.stringify(hlRecs.slice(i, i + 6))})`);
    hn += r.n; hbad += r.nbad; hbads.push(...r.bad);
  }
  note('highlight', hn);
  ok(`highlight diff: ${snippets.length} snippets x ${allNames.length} names (${hn} comparisons)`, hbad === 0, `${hbad} differ\n${showBad({ bad: hbads })}`);
  const odd = await b.ev(`diffHlOdd(${JSON.stringify(Object.values(REC.highlight.odd))})`);
  note('highlight', odd.n);
  ok(`highlight diff: odd arguments (${odd.n})`, odd.nbad === 0, showBad(odd));
  // each language's own snippet colours something, and each alias gives what its language gives
  for (const [lang, list] of Object.entries(SNIPS)) {
    const s = await b.ev(`spans('MdNew',${JSON.stringify(list[0])},${JSON.stringify(lang)})`);
    ok(`highlight: ${lang} snippet has coloured spans`, s > 0, s);
  }
  note('highlight', Object.keys(SNIPS).length);
  const aliasTarget = JSON.parse(await b.ev(`JSON.stringify(Object.fromEntries(${JSON.stringify(aliases)}.map(a=>[a,kids(MdNew.highlight('let x = 1 // c\\n"s" 5',a))])))`));
  const direct = REC.aliasOut;
  ok(`highlight: all ${aliases.length} aliases give what the old one gave`, JSON.stringify(aliasTarget) === JSON.stringify(direct));
  note('highlight', aliases.length);

  // 5. hostile input
  const hostile = [
    '<script>window.__pwned=1</script>', '<img src=x onerror="window.__pwned=1">', '<a href="javascript:window.__pwned=1" onclick="window.__pwned=1">x</a>',
    '[x](javascript:window.__pwned=1)', '[x](  JaVaScRiPt:window.__pwned=1)', '[x](<javascript:window.__pwned=1>)', '[x](java&#x09;script:window.__pwned=1)', '[x](&#106;avascript:window.__pwned=1)',
    '<javascript:window.__pwned=1>', '![x](javascript:window.__pwned=1)', '![x](https://evil.example/p.gif)', '![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)', '[x](data:text/html;base64,PHNjcmlwdD4=)',
    '[x](vbscript:msgbox(1))', '[x](file:///etc/passwd)', '[x](//evil.example)', '[x](blob:https://x.com/1)', '[x](https://x.com" onclick="window.__pwned=1)', '[x](https://x.com "t\\" onmouseover=\\"window.__pwned=1")',
    '[x](https://x.com\'onmouseover=\'window.__pwned=1)', 'https://x.com/"onmouseover="window.__pwned=1', '<https://x.com/"onmouseover="window.__pwned=1>',
    FENCE + '"><img src=x onerror=window.__pwned=1>\nx\n' + FENCE, FENCE + 'html\n<script>window.__pwned=1</script>\n' + FENCE, FENCE + 'x onclick=window.__pwned=1\ny\n' + FENCE,
    '| <svg onload=window.__pwned=1> |\n|-|\n| x |', '# <iframe srcdoc="<script>parent.__pwned=1</script>"></iframe>', '- <b onmouseover=window.__pwned=1>x</b>', '> <style>*{display:none}</style>',
    '&lt;script&gt;window.__pwned=1&lt;/script&gt;', '&#60;img src=x onerror=window.__pwned=1&#62;', '&#x3C;script&#x3E;window.__pwned=1&#x3C;/script&#x3E;', '&amp;lt;script&amp;gt;',
    '$<img src=x onerror=window.__pwned=1>$', '$$<img src=x onerror=window.__pwned=1>$$', '\\(<img src=x onerror=window.__pwned=1>\\)', '<math><mi xlink:href="javascript:window.__pwned=1">x</mi></math>',
    '<form action="javascript:window.__pwned=1"><input type=submit></form>', '<button onclick="window.__pwned=1">x</button>', '<details open ontoggle=window.__pwned=1>', '<a href="x" target="_self">x</a>', '<a href=# rel=opener>x</a>',
    U(0x200b) + '<script>window.__pwned=1</script>', '<scr' + U(0x200b) + 'ipt>window.__pwned=1</scr' + U(0x200b) + 'ipt>', '<\0script>window.__pwned=1</script>', '[x](jav\0ascript:window.__pwned=1)',
    ...fixedTexts.filter((t) => t.length < 3000),
  ];
  const sc = await b.ev(`safetyScan('MdNew',${JSON.stringify(hostile)})`);
  note('safetyTexts', hostile.length); note('safetyTextsThatThrow', sc.threw); note('safetyNodes', sc.nodes);
  ok(`safety: ${hostile.length} hostile and ordinary texts give only allowed tags, attributes and links (${sc.nodes} nodes)`, sc.bad.length === 0, sc.bad.slice(0, 8).join('\n'));
  ok('safety: nothing ran (__pwned unset)', sc.pwned === 0);
  ok('safety: no picture was loaded', sc.imgs === 0);
  const links = await b.ev(`(()=>{const out=[];for(const t of ${JSON.stringify(hostile)}){let f;try{f=MdNew.render(t)}catch(e){continue}for(const a of f.querySelectorAll('a'))out.push(a.getAttribute('href'))}return out})()`);
  ok(`safety: every one of ${links.length} links is http, https or mailto`, links.every((h) => /^(https?:|mailto:)/.test(h)), links.filter((h) => !/^(https?:|mailto:)/.test(h)).join());
  note('safetyLinks', links.length);
  const withBtn = await b.ev(`(()=>{let n=0,bad=0;for(const t of ${JSON.stringify(hostile)}){let f;try{f=MdNew.render(t)}catch(e){continue}for(const el of f.querySelectorAll('*')){n++;if([...el.attributes].some(a=>/^on/i.test(a.name)))bad++}}return {n,bad}})()`);
  ok(`safety: no on* attribute in ${withBtn.n} elements`, withBtn.bad === 0);
  const hl = await b.ev(`(()=>{let bad=0;for(const l of ${JSON.stringify(langs)})for(const t of ${JSON.stringify(hostile.slice(0, 40))}){const f=MdNew.highlight(t,l);for(const el of f.querySelectorAll('*'))if(el.tagName!=='SPAN'||el.attributes.length!==1||el.className.indexOf('t-')!==0)bad++}return bad})()`);
  ok('safety: the highlighter makes only span.t-* nodes', hl === 0, hl);
  const src = sourceOf();
  ok('source scan: no innerHTML, eval or the like in web/src/lib/markdown', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|srcdoc|eval\(|new Function|dangerouslySetInnerHTML/.test(src));
  ok('source scan of the build: the same', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|srcdoc|eval\(|new Function|dangerouslySetInnerHTML/.test(stripComments(readFileSync(NEW_JS, 'utf8'))));

  // screenshots of the new renderer, as the old check took them
  const shotSample = async (w, file) => {
    await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 600 });
    await b.ev(`(async()=>{const t=await (await fetch('/sample.md')).text();const o=document.getElementById('out');o.textContent='';o.appendChild(MdNew.render(t))})()`);
    await sleep(300);
    await b.fullShot(file);
  };
  await shotSample(1200, join(OUT, 'md_new_1200.png'));
  await shotSample(390, join(OUT, 'md_new_390.png'));

  ok('no page errors', b.errors.length === 0, b.errors.join('\n'));
} finally {
  b.close();
  server.close();
}
for (const [k, v] of Object.entries(report)) console.log(`  ${k}: ${v}`);
console.log(fail ? `FAILED ${fail}, passed ${pass}` : `ALL PASS (${pass}/${pass + fail})`);
process.exit(fail ? 1 : 0);
