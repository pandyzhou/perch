// Two deployments, one workspace, one real mock queue. Use same-origin frames as the windows
// returned to the panel so CDP can inspect their canvases. The injected module is src/comfy_tabs.js.
import { BASE, browser } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const { check, summary } = checks();
const b = await browser(0);
const { send, ev } = b;
const until = untilFn(ev);
const A = 'grab-1765341021', B = 'grab-1765344444';
const moss = 'moss-image', hello = 'hello-comfy';
const path = (session) => `/p/default/${session}/_comfy/`;
const api = async (route, body) => {
  const response = await fetch(BASE + route, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!response.ok) throw new Error(`${route}: ${response.status}`);
  return response.json();
};
const deploy = (session, plugin) => api('/api/plugins/deploy', { account: 'default', session, plugin });
const phase = (session, plugin, value) => api(`/mock/instance?account=default&session=${session}&plugin=${plugin}&phase=${value}`);
const button = (session, plugin) => `document.querySelector('[data-part=pm-machine][data-key="default/${session}"] [data-part=pm-inst][data-plugin="${plugin}"] [data-part=pm-open]')`;
const open = async (session, plugin) => {
  if (!await until(`${button(session, plugin)}?.hidden === false`)) throw new Error(`no 打开 for ${plugin}`);
  await ev(`${button(session, plugin)}.click()`);
};

try {
  await phase(A, hello, 'deploying');
  await api('/mock/comfy?cache=0&slow=100');
  await pageSetup(b, false);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.pathname.includes('/_comfy/')) {
      const draft = { path: 'Unsaved Workflow', nodes: ['my edits'] };
      const w = window.w = {
        draft, activeWorkflow: draft, tabsRestored: false, paths: [draft.path], opened: [], warnings: [], syncs: 0,
        async syncWorkflows() { ++this.syncs; if (this.fail) throw Error('offline'); },
        getWorkflowByPath(path) { return this.syncs && path !== this.missing ? { path } : null; },
        isOpen(file) { return this.paths.includes(file.path); },
        openWorkflowsInBackground({ right }) { this.opened.push(...right); this.paths.push(...right); },
      };
      const api = new EventTarget();
      window.app = { api, registerExtension(x) { w.registered = x.name; x.setup(); },
        extensionManager: { workflow: w, toast: { add: (m) => w.warnings.push(m.summary) } } };
      if (location.search === '?old') delete w.openWorkflowsInBackground;
      if (location.search === '?missing') w.missing = 'workflows/Hello.json';
      if (location.search === '?offline') w.fail = true;
      window.focus = () => { w.focused = true; };
      const E = window.EventSource;
      window.EventSource = class extends E { constructor(...a) { super(...a); window.events = this; } };
    } else if (window === top) {
      window.panels = [];
      window.open = (url) => {
        const frame = document.createElement('iframe');
        frame.src = url;
        document.body.append(frame);
        panels.push(frame);
        return frame.contentWindow;
      };
    } else if (location.pathname === '/') {
      // Reload this panel independently of the workspace. Only an empty URL can look up
      // a named window without discarding its draft; a broadcast focus is not a click.
      window.lookups = [];
      window.room = new BroadcastChannel('cg-comfy');
      room.onmessage = ({ data }) => { if (data.type === 'present') window.present = data.name; };
      window.open = (url, name) => {
        lookups.push([url, name]);
        return url === '' ? top.panels.find(f => f.contentWindow.name === name)?.contentWindow : null;
      };
    }` });
  await send('Page.navigate', { url: `${BASE}/#plugins` });
  const cw = 'panels[0].contentWindow';
  const w = `${cw}.w`;
  check('部署中 does not open a workspace or offer 打开', await until(`${button(A, hello)}?.hidden && panels.length === 0`));
  await open(A, moss);
  check('one workspace waits for native tab restoration after extension setup', await until(`${w}?.registered && ${w}.syncs === 0 && ${cw}.location.pathname === '${path(A)}'`));
  await ev(`${w}.tabsRestored = true`);
  check('the first snapshot opens only the ready deployment', await until(`${w}.opened.join() === 'workflows/MOSS-Image_T2I.json'`));
  await ev(`${cw}.events.close()`); // the panel's same-origin notification alone is sufficient
  await phase(A, hello, 'ready');
  check('the next ready event adds one native tab to the right without activating it', await until(`${w}.paths.join() === 'Unsaved Workflow,workflows/MOSS-Image_T2I.json,workflows/Hello.json' && ${w}.activeWorkflow === ${w}.draft && ${w}.draft.nodes[0] === 'my edits' && !${w}.focused && panels.length === 1`));
  await open(A, hello);
  check('打开 from another plugin focuses the same workspace', await until(`${w}.focused && panels.length === 1`));

  // The live ComfyUI window survives a reload of its panel and keeps its own socket name.
  await ev(`${cw}.name = 'socket-A'; window.originalDraft = ${w}.draft;
    window.panel = document.createElement('iframe'); panel.src = '/#dashboard'; document.body.append(panel)`);
  const dash = 'panel.contentWindow';
  const held = `${dash}.document.querySelector('[data-part=held-item][data-key="default/${A}"] [data-part=held-inst][data-plugin="${moss}"] button')`;
  const ready = `${dash}.present === 'socket-A' && !!${held}`;
  if (!await until(ready)) throw new Error('the second panel must discover the named workspace');
  await ev(`${held}.click(); window.oldPanel = ${dash}.document; ${w}.focused = false; ${dash}.location.reload()`);
  if (!await until(`${dash}.document !== oldPanel && ${ready}`)) throw new Error('no rediscovery after panel reload');
  check('after panel reload, 状态 → 打开界面 looks up the named tab synchronously, preserving the draft', await ev(`(() => {
    ${held}.click();
    return ${w}.focused && JSON.stringify(${dash}.lookups) === JSON.stringify([['', 'socket-A']]) &&
      ${cw}.name === 'socket-A' && ${w}.activeWorkflow === originalDraft && panels.length === 1;
  })()`));
  await ev(`panel.remove(); delete window.oldPanel`);
  await ev(`${w}.paths.pop(); window.before = ${cw}.__reqs.length`);
  await phase(A, hello, 'ready');
  await ev(`${cw}.events.dispatchEvent(new Event('hello'))`);
  check('repeated readiness and reconnects do not reopen a manually closed tab', await until(`${cw}.__reqs.length > before && ${w}.paths.length === 2 && ${w}.opened.length === 2`));
  await deploy(B, hello);
  await phase(B, hello, 'ready');
  await open(B, hello);
  const other = 'panels[1].contentWindow.w';
  await until(`${other}?.registered`);
  await ev(`${other}.tabsRestored = true`);
  check('another machine gets its own workspace and no MOSS tab; A stays unchanged', await until(`${other}.opened.join() === 'workflows/Hello.json' && panels.length === 2 && ${w}.opened.length === 2`));
  await deploy(A, hello);
  await phase(A, hello, 'ready');
  check('a new deployment can reopen the file once', await until(`${w}.opened.length === 3 && ${w}.paths.length === 3 && ${other}.opened.length === 1`));
  await ev(`${w}.paths.pop(); ${cw}.location.reload()`);
  await until(`${w}?.registered && !${w}.tabsRestored`);
  await ev(`${w}.tabsRestored = true`);
  check('reload reads a snapshot but does not replay a consumed deployment', await until(`${cw}.__reqs.some(r => r[0] === '/api/plugins/machines') && ${w}.opened.length === 0`));

  // Fresh deployments for the error cases. Each failing workspace must preserve the draft and
  // offer manual recovery. A failed sync must not consume the deployment on reconnect.
  for (const [query, warning] of [['old', '不支持'], ['missing', '找不到'], ['offline', '同步工作流失败']]) {
    await ev(`sessionStorage.removeItem('cg-comfy:${path(A)}'); panels[0].src = '${path(A)}?${query}'`);
    await until(`${cw}.location.search === '?${query}' && ${w}?.registered`);
    await ev(`${w}.tabsRestored = true`);
    check(`${query}: actionable notice with no change to the draft`, await until(`${w}.warnings.some(t => t.includes('${warning}') && t.includes('手动打开')) && ${w}.activeWorkflow === ${w}.draft && !${w}.opened.includes('workflows/Hello.json')`));
  }
  await ev(`${w}.fail = false; ${cw}.app.api.dispatchEvent(new Event('reconnected'))`);
  check('a reconnect retries a failed sync and restores both pending files', await until(`${w}.opened.length === 2 && new Set(${w}.opened).size === 2`));

  await ev(`panels.forEach(frame => { frame.contentWindow.events?.close(); frame.remove(); })`);

  // Both real runners connect to one mock ComfyUI. Its WS map has a single slot per client id.
  await ev(`location.hash = 'create/moss-image'`);
  if (!await until(`['moss-image','hello-comfy'].every(id => {
    const page = window.__cg.pages.get(id)?.page;
    return page?.ready() && page.machineKey() === 'default/${A}' && page.sharedComfy();
  })`)) throw new Error('both shared runners must be ready on the first machine');
  await ev(`window.M = __cg.pages.get('moss-image'); window.H = __cg.pages.get('hello-comfy');
    M.runner.connect(); H.runner.connect();
    window.run = async (ctl, mode, steps) => {
      const prefix = ctl.runner.jobCtx(mode).prefix;
      const prompt = { '3': { class_type: 'KSampler', inputs: { steps } }, '9': { class_type: 'SaveImage', inputs: { filename_prefix: prefix, images: ['3', 0] } } };
      return (await ctl.runner.submit({ prompt, outputs: { image: '9' } }, { mode, values: {} })).job;
    }; true`);
  check('both sockets are connected to the same queue', await until(`fetch('/mock/comfy').then(r => r.json()).then(r => r.instances.some(i => i.key === 'default/${A}/_comfy' && i.sockets === 2))`));
  await ev(`(async () => { window.m = await run(M, 't2i', 100); window.h = await run(H, 'draw', 10); })()`);
  check('shared queue: only the owner receives sampler progress and preview', await until(`m.value > 0 && M.page.preview()?.job === m.id && h.status === 'queued' && !H.page.preview()`));
  const submitted = await ev(`__reqs.filter(r => r[0].endsWith('/api/prompt')).map(([url,,text]) => { const p = JSON.parse(text); return [url, p.client_id, p.prompt['9'].inputs.filename_prefix]; })`);
  const log = (await api('/mock/comfy')).log;
  check('each plugin uses its own HTTP path and the same id on its own socket; file ownership stays in the filename', submitted.length === 2 && submitted[0][1] !== submitted[1][1] && [moss, hello].every((plugin, i) => {
    const [url, client, prefix] = submitted[i];
    return url === `/p/default/${A}/${plugin}/api/prompt` && log.some((line) => line.endsWith(` ${client}`)) && prefix.startsWith(`gen/new/cg_${plugin}_`);
  }), JSON.stringify(submitted));
  await ev(`H.runner.cancel(h)`);
  check('queued delete names only the second prompt', await ev(`m.status === 'running' && h.status === 'cancelled' && __reqs.some(([u,v,t]) => u.endsWith('/hello-comfy/api/queue') && v === 'POST' && JSON.stringify(JSON.parse(t).delete) === JSON.stringify([h.id]))`));
  await api('/mock/settings?auto_keep=1');
  check('auto-keep retains the same plugin prefix outside new/', await until(`H.runner.jobCtx('draw').prefix.startsWith('gen/cg_hello-comfy_draw_')`));
  await ev(`run(H, 'draw', 15).then(job => { window.h2 = job; })`);
  await ev(`M.runner.cancel(m)`);
  check('interrupt targets only the first prompt and the second receives its own progress', await until(`m.status === 'cancelled' && !M.page.preview() && h2.value > 0 && H.page.preview()?.job === h2.id && __reqs.some(([u,v,t]) => u.endsWith('/moss-image/api/interrupt') && v === 'POST' && JSON.parse(t).prompt_id === m.id)`));
  check('the other job finishes with its own auto-kept file', await until(`h2.status === 'done' && h2.files[0]?.filename.startsWith('cg_hello-comfy_draw_') && h2.files[0].subfolder === 'gen'`));
  // MOCK_EXTRA also runs broken-build, whose deliberately absent socket reports a network error.
  const errors = b.errors.filter((e) => !/favicon|WebSocket.*broken-build/.test(e));
  check('no script errors', !errors.length, errors.join(' | '));
} finally { b.close(); }
process.exitCode = summary() ? 0 : 1;
