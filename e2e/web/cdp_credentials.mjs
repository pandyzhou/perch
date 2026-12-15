// Checks the 账号 tab of the React front end (web/src/pages/credentials): the account chips (pick, the dots, the
// names), adding, renaming and deleting an account, the way of logging in (OAuth in the page, an ADC file), the test
// and the logout, the outputs, what an account change clears, the entry other pages use (manageAccount), the
// `accounts` and `status` events, a failed load. It holds what the old e2e/cdp_overview.mjs said of this tab.
// The mock answers only part of the account API (the names and the first reads of the login), so the rest of it (the
// login mode, the test, the logout, the OAuth flow, the ADC file) is played by a stand-in for fetch in the page,
// which keeps its state in sessionStorage (it survives a reload); requests still go through the recorder of pageSetup.
// usage: node web/cdp_credentials.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh;
// the mock needs MOCK_MACHINES=2 and MOCK_WORK_MACHINE=1, which run_check.sh sets)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const { check, summary } = checks();
const until = untilFn(ev);

// The part of the account API the mock does not have. Runs in the page, below the recorder of pageSetup.
function standIn() {
  const real = window.fetch;
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem('cg-stand') || 'null'); } catch (e) { return null; } })();
  const S = saved || {
    cred: { default: { auth_mode: 'oauth2', adc: null }, awork1234: { auth_mode: 'adc', adc: { type: 'authorized_user', account: '' } } },
    flow: {},
    test: { ok: true, output: 'Compute units balance: 243.17' },
    logout: { output: '已清除保存的登录' },
    start: { flow: { url: 'https://accounts.example/o/oauth2/auth?client=x&state=1', output: '请打开链接并登录', done: false } },
    delay: 0,
  };
  const save = () => sessionStorage.setItem('cg-stand', JSON.stringify(S));
  // the checks change the answers with this
  window.__stand = (patch) => { Object.assign(S, patch); save(); return true; };
  window.__standState = () => S;
  const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
  const wait = () => new Promise((r) => setTimeout(r, S.delay || 0));
  // a page that is left must let go of its event stream: a browser holds six connections per host, and the streams of the
  // pages this check opens one after the other would use them up
  const ES = window.EventSource;
  window.__es = [];
  window.EventSource = class extends ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  window.fetch = async (u, o) => {
    const url = String(u).split('?')[0];
    const method = (o && o.method) || 'GET';
    const p = url.split('/');
    if (p[1] !== 'api' || p[2] !== 'accounts' || !p[3] || p.length < 5) return real(u, o);
    const id = decodeURIComponent(p[3]);
    const sub = p.slice(4).join('/');
    const body = o && typeof o.body === 'string' ? JSON.parse(o.body) : {};
    const cred = (S.cred[id] = S.cred[id] || { auth_mode: 'oauth2', adc: null });
    if (sub === 'credentials' && method === 'GET') { await wait(); return json(cred); }
    if (sub === 'credentials/mode' && method === 'POST') {
      await wait();
      if (body.mode !== 'oauth2' && body.mode !== 'adc') return json({ error: '认证方式不对' }, 400);
      cred.auth_mode = body.mode; save();
      return json({});
    }
    if (sub === 'credentials/test' && method === 'POST') { await wait(); return json(S.test); }
    if (sub === 'credentials/logout' && method === 'POST') { await wait(); return json(S.logout); }
    if (sub === 'credentials/adc' && method === 'POST') {
      await wait();
      let j;
      try { j = JSON.parse(body.content); } catch (e) { return json({ error: '凭证文件不是有效的 JSON' }, 400); }
      if (!j || typeof j !== 'object') return json({ error: '凭证文件不是有效的 JSON' }, 400);
      cred.adc = { type: j.type || 'authorized_user', account: j.account || '' };
      cred.auth_mode = 'adc'; save();
      return json({ type: cred.adc.type });
    }
    if (sub === 'credentials/adc' && method === 'DELETE') { await wait(); cred.adc = null; save(); return json({}); }
    if (sub === 'oauth' && method === 'GET') { await wait(); return json({ flow: S.flow[id] || null }); }
    if (sub === 'oauth/start' && method === 'POST') { await wait(); S.flow[id] = S.start.flow; save(); return json(S.start); }
    if (sub === 'oauth/code' && method === 'POST') {
      await wait();
      const url2 = (S.flow[id] || {}).url;
      let flow;
      if (body.code === 'good') { flow = { url: url2, output: '登录成功，凭证已保存', done: true, success: true, code_submitted: true }; cred.auth_mode = 'oauth2'; }
      else if (body.code === 'bad') flow = { url: url2, output: 'invalid_grant: 授权码无效', done: true, success: false, code_submitted: true };
      else flow = { url: url2, output: '授权码已提交，等待 colab', done: false, code_submitted: true };
      S.flow[id] = flow; save();
      return json({ flow });
    }
    if (sub === 'oauth/cancel' && method === 'POST') { await wait(); S.flow[id] = null; save(); return json({}); }
    return real(u, o);
  };
}
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${standIn.toString()})();` });
await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
const ID2 = 'awork1234';
const FLOW_URL = 'https://accounts.example/o/oauth2/auth?client=x&state=1';
async function open(hash = '#credentials', ready = `${CG}.accounts !== null && !!document.querySelector('#account-list [data-part=account-chip]') && !!document.querySelector('input[name=auth-mode]:checked')`) {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/${hash}` });
  await sleep(300);
  await until(`!!window.__cg && ${CG}.auth === 'app' && !!document.querySelector('nav.tabs button[data-tab]') && ${CG}.stream === 'open' && (${ready})`, 20000, 200);
  await sleep(400);
}
const js = (s) => JSON.stringify(s);
const q = (sel) => `document.querySelector(${js(sel)})`;
const text = (sel) => ev(`${q(sel)}.textContent`);
const value = (sel) => ev(`${q(sel)}.value`);
const vis = (sel) => ev(`(() => { const e = ${q(sel)}; return !!e && e.getClientRects().length > 0; })()`);
const dis = (sel) => ev(`${q(sel)}.disabled`);
const click = (sel) => ev(`${q(sel)}.click(); true`);
const chips = () => ev(`Array.from(document.querySelectorAll('#account-list [data-part="account-chip"]')).map((c) => ({ id: c.dataset.id, name: c.querySelector('span:last-child').textContent, active: c.getAttribute('aria-pressed') === 'true', phase: c.querySelector('[data-part="account-dot"]').dataset.phase, title: c.title }))`);
const activeId = async () => (await chips()).find((c) => c.active)?.id;
const names = async () => (await chips()).map((c) => c.name);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const resetReqs = () => ev(`window.__reqs = []; true`);
const toastNow = () => ev(`(() => { const t = document.getElementById('toast'); return { text: t.textContent, error: t.classList.contains('error'), success: t.classList.contains('success'), shown: !t.classList.contains('hidden') }; })()`);
const clearToast = () => ev(`${CG.replace('.getState()', '')}.setState({ toast: null }); true`);
const dialog = () => ev(`(() => { const d = document.querySelector('[role="dialog"]'); if (!d) return null; return { title: d.querySelector('h2').textContent, msg: (d.querySelector('[data-part="modal-msg"]') || {}).textContent || null, buttons: Array.from(d.querySelectorAll('button')).map((x) => x.textContent), input: d.querySelector('input') ? { placeholder: d.querySelector('input').placeholder, max: d.querySelector('input').maxLength } : null }; })()`);
const dialogs = () => ev(`document.querySelectorAll('[role="dialog"]').length`);
const dialogButton = (label) => ev(`Array.from(document.querySelectorAll('[role="dialog"] button')).find((x) => x.textContent === ${js(label)}).click(); true`);
const stand = (patch) => ev(`window.__stand(${JSON.stringify(patch)})`);
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const radios = () => ev(`Array.from(document.querySelectorAll('input[name=auth-mode]')).filter((r) => r.checked).map((r) => r.value)`);
const key = async (k, code, vk, t) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(t ? { text: t } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};
const push = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then((r) => r.ok)`);
const accountsOf = (...list) => list.map(([id, name, isDefault]) => ({ id, name, auth_mode: 'oauth2', is_default: !!isDefault }));
const typeInto = async (sel, t) => { await ev(`${q(sel)}.focus(); ${q(sel)}.select(); true`); await send('Input.insertText', { text: t }); };
// the colour a CSS variable of the theme has (the checks run in both themes)
const varColor = (v) => ev(`(() => { const d = document.createElement('div'); d.style.background = 'var(${v})'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()`);
const dotColor = (i) => ev(`getComputedStyle(document.querySelectorAll('#account-list [data-part=account-dot]')[${i}]).backgroundColor`);
const stored = () => ev(`localStorage.getItem('cg-account')`);

// ---------- the page as it opens: the default account ----------
await open();
check('the tab opens (button active, section shown, hash)', await ev(`document.querySelector('nav.tabs button[data-tab=credentials]').classList.contains('active') && getComputedStyle(document.getElementById('tab-credentials')).display !== 'none' && location.hash === '#credentials'`));
check('four cards: 账号, 当前认证方式, OAuth 登录, ADC 凭证文件', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-credentials h2')).map((h) => h.textContent)`)) === JSON.stringify(['账号', '当前认证方式', 'OAuth 登录', 'ADC 凭证文件']));
check('the note says plugins and the 素材库 are shared (old check)', (await text('#tab-credentials [data-part=card] p')).includes('插件和素材库'));
check('the words of the account note', (await text('#tab-credentials [data-part=card] p')) === '账号只是一份 Colab 登录：「抢机」页的设置、插件和素材库都是所有账号共用的，新账号登录后就能在「抢机」页选它抢机。下面的登录设置作用于选中的账号。');
const c0 = await chips();
check('two chips, one active: the default account first (old check)', c0.length === 2 && c0.filter((c) => c.active).length === 1 && c0[0].active && c0[0].id === 'default' && c0[0].name === '默认账号' && c0[1].name === '工作号', JSON.stringify(c0));
check('the list is a group with its label, the chips are buttons that say whether they are pressed', await ev(`(() => { const g = document.getElementById('account-list'); return g.getAttribute('role') === 'group' && g.getAttribute('aria-label') === '选择账号' && Array.from(g.children).every((c) => c.tagName === 'BUTTON' && c.type === 'button' && c.hasAttribute('aria-pressed')); })()`));
check('the dots follow the status: default holds (mint), the other grabs (blue, pulsing)', c0[0].phase === 'holding' && c0[1].phase === 'grabbing'
  && (await dotColor(0)) === (await varColor('--mint')) && (await dotColor(1)) === (await varColor('--blue')), JSON.stringify(c0));
check('a chip\'s title says what the account does', c0[0].title === '已持有 2 台机器 · 保活中' && c0[1].title === '抢机中 · 已持有 1 台 · 保活中', JSON.stringify(c0.map((c) => c.title)));
check('the active chip is honey and tilted, the other the colour of a card', await ev(`(() => { const cs = Array.from(document.querySelectorAll('#account-list [data-part=account-chip]')).map((c) => getComputedStyle(c)); return cs[0].backgroundColor === ${js(await varColor('--honey'))} && cs[0].rotate !== 'none' && cs[1].backgroundColor === ${js(await varColor('--card'))} && cs[1].rotate === 'none'; })()`));
check('the name field shows the account (maxlength 32); 删除 is off for the default account, and says why', (await value('#acc-name')) === '默认账号' && (await ev(`${q('#acc-name')}.maxLength`)) === 32 && (await dis('#btn-acc-delete')) && (await ev(`${q('#btn-acc-delete')}.title`)) === '默认账号不能删除' && (await text('#btn-acc-delete')) === '删除这个账号');
check('the store has the account', await ev(`${CG}.current === 'default'`));
check('the way of logging in: OAuth is chosen, the radios are one group of two, nothing uploaded', JSON.stringify(await radios()) === JSON.stringify(['oauth2'])
  && (await ev(`Array.from(document.querySelectorAll('input[name=auth-mode]')).map((r) => r.value).join()`)) === 'oauth2,adc' && (await text('#adc-info')) === '未上传');
check('the words of the buttons, radios and fields, in the order of the page', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-credentials button, #tab-credentials label')).map((x) => x.textContent.trim())`)) === JSON.stringify([
  '+ 添加账号', '默认账号', '工作号', '账号名称', '删除这个账号', 'OAuth（页面内登录）', 'ADC 凭证文件', '切换', '测试凭证（colab usage）', '清除 OAuth 登录（colab logout）',
  '获取授权链接', '授权码', '提交授权码', '取消', '选择文件', '或直接粘贴 JSON', '上传并启用', '删除',
]));
check('the three steps of the OAuth card', JSON.stringify(await ev(`Array.from(document.querySelectorAll('[data-part=steps] li')).map((l) => l.textContent)`)) === JSON.stringify(['点击下方按钮获取授权链接', '在新窗口用 Google 账号登录并同意授权', '复制 Google 显示的授权码，粘贴到下面提交']));
check('the gcloud command and the file name are there', (await ev(`document.querySelector('#tab-credentials [data-part=output-code]').textContent`)) === 'gcloud auth application-default login \\\n  --scopes=openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory'
  && (await ev(`Array.from(document.querySelectorAll('#tab-credentials [data-part=card] p')).some((p) => p.textContent === '在本地执行下面的命令，把生成的 application_default_credentials.json 上传上来：')`)));
check('the fields: the file chooser takes .json, the textarea has 5 rows, the code field turns autocomplete and spellcheck off', await ev(`${q('#adc-file')}.accept === '.json,application/json' && ${q('#adc-file')}.type === 'file' && ${q('#adc-text')}.rows === 5 && ${q('#adc-text')}.spellcheck === false && ${q('#oauth-code')}.spellcheck === false && ${q('#oauth-code')}.autocomplete === 'off' && ${q('#acc-name')}.autocomplete === 'off'`));
check('nothing is shown that should not be: no test output, no OAuth step or output', !(await vis('#cred-output')) && !(await vis('#oauth-output')) && !(await vis('#oauth-step')));
check('the buttons are all enabled but 删除这个账号', await ev(`Array.from(document.querySelectorAll('#tab-credentials button')).filter((x) => x.disabled).map((x) => x.id).join()`) === 'btn-acc-delete');
check('the first requests: the logins of the shown account, once', (await reqs(/GET .*\/api\/accounts\/default\/(credentials|oauth)$/)).length === 2);
check('two columns at the desktop width, one on a phone', await ev(`(() => { const a = ${q('#btn-oauth-start')}.closest('[data-part=card]').getBoundingClientRect(), c = ${q('#btn-adc-upload')}.closest('[data-part=card]').getBoundingClientRect(); return ${phone ? 'Math.abs(a.left - c.left) < 2 && c.top > a.bottom' : 'c.left > a.right && Math.abs(a.top - c.top) < 2'}; })()`));
check('no overflow', await noOverflow());
await fullShot(join(out, 'initial.png'));

// ---------- the dots and titles follow `status` ----------
await push('status', { account: ID2, status: { phase: 'idle', grabbing: 0, machines: [] } });
await until(`document.querySelectorAll('#account-list [data-part=account-dot]')[1].dataset.phase === 'idle'`, 3000, 100);
const c1 = await chips();
check('a status event: the dot and the title of that account change, no other', c1[1].phase === 'idle' && c1[1].title === '空闲' && c1[0].phase === 'holding', JSON.stringify(c1));
check('an idle dot is grey', (await dotColor(1)) === (await varColor('--dot-idle')));
await push('status', { account: ID2, status: { phase: 'holding', grabbing: 0, machines: [{ name: 'm1', label: 'GPU T4', url: '', since: 1, keepalive_active: true }, { name: 'm2', label: 'GPU T4', url: '', since: 1, keepalive_active: false }] } });
await until(`document.querySelectorAll('#account-list [data-part=account-dot]')[1].dataset.phase === 'holding'`, 3000, 100);
check('holding two machines, one without keepalive', (await chips())[1].title === '已持有 2 台机器 · 1 台保活中');
await push('status', { account: ID2, status: { phase: 'grabbing', grabbing: 1, machines: [] } });
await until(`document.querySelectorAll('#account-list [data-part=account-dot]')[1].dataset.phase === 'grabbing'`, 3000, 100);

// ---------- 测试凭证 ----------
await clearToast(); await resetReqs();
await stand({ delay: 500 });
await click('#btn-cred-test');
await sleep(150);
check('测试凭证: the button waits, the box says what runs', (await dis('#btn-cred-test')) && (await vis('#cred-output')) && (await text('#cred-output')) === '正在执行 colab usage …');
await until(`!document.getElementById('btn-cred-test').disabled`, 5000, 100);
check('测试凭证 works: one POST to this account, the verdict and the output, the button is back', (await reqs(/POST .*\/api\/accounts\/default\/credentials\/test$/)).length === 1 && (await text('#cred-output')) === '✅ 凭证可用\n\nCompute units balance: 243.17' && !(await dis('#btn-cred-test')));
await stand({ delay: 0 });
await shot(join(out, 'test-ok.png'));
await stand({ test: { ok: false, auth_required: true, output: 'Error: not logged in' } });
await click('#btn-cred-test');
await until(`document.getElementById('cred-output').textContent.startsWith('❌')`, 5000, 100);
check('a test that fails and wants a login says so', (await text('#cred-output')) === '❌ 凭证不可用（需要登录：请用 OAuth 登录或上传 ADC 文件）\n\nError: not logged in');
await stand({ test: { ok: false, output: 'HTTP 500' } });
await click('#btn-cred-test');
await until(`document.getElementById('cred-output').textContent.startsWith('❌')`, 5000, 100);
check('a test that fails without a login problem has no hint', (await text('#cred-output')) === '❌ 凭证不可用\n\nHTTP 500');
await clearToast();
await ev(`window.__fail = { re: '^POST .*/credentials/test', status: 500, error: 'colab 没有响应' }; true`);
await click('#btn-cred-test');
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
const tf = await toastNow();
check('a request that is refused: the error toast, the box still says it is running, the button is back', tf.error && tf.text === 'colab 没有响应' && (await text('#cred-output')) === '正在执行 colab usage …' && !(await dis('#btn-cred-test')), JSON.stringify(tf));
await ev(`window.__fail = null; true`);
await stand({ test: { ok: true, output: 'Compute units balance: 243.17' } });

// ---------- 清除 OAuth 登录 ----------
await resetReqs();
await click('#btn-cli-logout');
await sleep(300);
check('清除登录 asks first, with the account\'s name; the button waits', JSON.stringify(await dialog()) === JSON.stringify({ title: '请确认', msg: '确定清除「默认账号」保存的 OAuth 登录？', buttons: ['取消', '确定'], input: null }) && (await dis('#btn-cli-logout')));
await dialogButton('取消');
await sleep(300);
check('取消: nothing is sent, the button is back, the box is as it was', (await reqs(/credentials\/logout/)).length === 0 && !(await dis('#btn-cli-logout')) && (await dialogs()) === 0 && (await text('#cred-output')).startsWith('正在执行'));
await click('#btn-cli-logout');
await sleep(300);
await dialogButton('确定');
await until(`document.getElementById('cred-output').textContent === '已清除保存的登录'`, 5000, 100);
check('确定: one POST, the output of the command in the box', (await reqs(/POST .*\/api\/accounts\/default\/credentials\/logout$/)).length === 1 && (await text('#cred-output')) === '已清除保存的登录' && !(await dis('#btn-cli-logout')));
await stand({ logout: { output: '' } });
await click('#btn-cli-logout');
await sleep(300);
await dialogButton('确定');
await until(`document.getElementById('cred-output').textContent === '(无输出)'`, 5000, 100);
check('a command that printed nothing says (无输出)', (await text('#cred-output')) === '(无输出)');

// ---------- 切换 the way of logging in ----------
await clearToast(); await resetReqs();
await ev(`${q('input[name=auth-mode][value=adc]')}.click(); true`);
check('the radios choose one: clicking ADC unchecks OAuth, nothing is sent yet', JSON.stringify(await radios()) === JSON.stringify(['adc']) && (await reqs(/credentials\/mode/)).length === 0);
await stand({ delay: 400 });
await click('#btn-save-mode');
await sleep(150);
check('切换: the button waits', await dis('#btn-save-mode'));
await until(`!document.getElementById('btn-save-mode').disabled`, 5000, 100);
const tm = await toastNow();
const mp = await reqs(/POST .*\/api\/accounts\/default\/credentials\/mode$/);
check('切换: one POST with the mode, the toast 已切换, the credentials asked for again, the radios as the panel says',
  mp.length === 1 && JSON.parse(mp[0][2]).mode === 'adc' && tm.success && tm.text === '已切换' && (await reqs(/GET .*\/api\/accounts\/default\/credentials$/)).length === 1 && JSON.stringify(await radios()) === JSON.stringify(['adc']), JSON.stringify([tm, mp]));
await stand({ delay: 0 });
await ev(`${q('input[name=auth-mode][value=oauth2]')}.click(); true`);
await click('#btn-save-mode');
await until(`window.__reqs.filter((r) => /POST .*credentials\\/mode$/.test(r[1] + ' ' + r[0])).length === 2`, 5000, 100);
await sleep(300);
check('and back to OAuth', JSON.stringify(await radios()) === JSON.stringify(['oauth2']) && (await ev(`window.__standState().cred.default.auth_mode`)) === 'oauth2');
// a radio chosen but not saved goes back to what the panel says when the credentials are read again
await ev(`${q('input[name=auth-mode][value=adc]')}.click(); true`);
await clearToast();
await ev(`window.__fail = { re: '^POST .*/credentials/mode', status: 500, error: '保存失败' }; true`);
await click('#btn-save-mode');
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
check('a refused switch: the error toast, the radio stays where the user put it, the panel keeps OAuth', (await text('#toast')) === '保存失败' && JSON.stringify(await radios()) === JSON.stringify(['adc']) && (await ev(`window.__standState().cred.default.auth_mode`)) === 'oauth2');
await ev(`window.__fail = null; true`);
await ev(`${q('input[name=auth-mode][value=oauth2]')}.click(); true`);

// ---------- OAuth: get the link ----------
await clearToast(); await resetReqs();
await stand({ delay: 500 });
await click('#btn-oauth-start');
await sleep(150);
check('获取授权链接: the button waits, the box says colab starts, no step yet', (await dis('#btn-oauth-start')) && (await text('#oauth-output')) === '正在启动 colab …' && (await vis('#oauth-output')) && !(await vis('#oauth-step')));
await until(`!document.getElementById('btn-oauth-start').disabled`, 5000, 100);
await sleep(200);
const ts = await toastNow();
check('the link came: one POST, the step shows the link (new window, noopener) and the empty code field, which has the focus', (await reqs(/POST .*\/api\/accounts\/default\/oauth\/start$/)).length === 1 && (await vis('#oauth-step'))
  && (await ev(`${q('#oauth-url')}.href`)) === FLOW_URL && (await ev(`${q('#oauth-url')}.target`)) === '_blank' && (await ev(`${q('#oauth-url')}.rel`)) === 'noopener noreferrer' && (await text('#oauth-url')) === '打开授权页面 ↗'
  && (await value('#oauth-code')) === '' && (await ev(`document.activeElement.id`)) === 'oauth-code', JSON.stringify(await ev(`({ focus: document.activeElement.id, href: ${q('#oauth-url')}.href })`)));
check('the box shows what colab printed, the toast asks to open the page', (await text('#oauth-output')) === '请打开链接并登录' && !ts.error && !ts.success && ts.text === '请打开授权页面完成登录', JSON.stringify(ts));
await stand({ delay: 0 });
await shot(join(out, 'oauth-link.png'));
// no code
await clearToast(); await resetReqs();
await click('#btn-oauth-submit');
await sleep(300);
const te = await toastNow();
check('提交授权码 without a code: the error toast, nothing sent', te.error && te.text === '请粘贴授权码' && (await reqs(/oauth\/code/)).length === 0 && (await text('#oauth-output')) === '请打开链接并登录', JSON.stringify(te));
await typeInto('#oauth-code', '   ');
await click('#btn-oauth-submit');
await sleep(300);
check('a code of spaces is no code', (await reqs(/oauth\/code/)).length === 0);
// a wrong code
await typeInto('#oauth-code', '  bad ');
await clearToast();
await stand({ delay: 400 });
await click('#btn-oauth-submit');
await sleep(150);
check('提交授权码: the button waits, the box says the code is sent', (await dis('#btn-oauth-submit')) && (await text('#oauth-output')) === '正在提交授权码 …');
await until(`!document.getElementById('btn-oauth-submit').disabled`, 5000, 100);
await sleep(200);
await stand({ delay: 0 });
const tb = await toastNow();
const cp = await reqs(/POST .*\/api\/accounts\/default\/oauth\/code$/);
check('a wrong code: the code sent trimmed, the step closes, the box shows the failure, the toast says so', cp.length === 1 && JSON.parse(cp[0][2]).code === 'bad' && !(await vis('#oauth-step')) && (await text('#oauth-output')) === 'invalid_grant: 授权码无效' && tb.error && tb.text === '登录失败，请查看输出', JSON.stringify([tb, cp]));
check('the link stays in the page (as it did)', (await ev(`${q('#oauth-url')}.href`)) === FLOW_URL);
await shot(join(out, 'oauth-failed.png'));
// cancel
await stand({ start: { flow: { url: FLOW_URL, output: '请打开链接并登录', done: false } } });
await click('#btn-oauth-start');
await until(`!document.getElementById('oauth-step').hidden`, 5000, 100);
await resetReqs();
await click('#btn-oauth-cancel');
await until(`document.getElementById('oauth-step').hidden`, 5000, 100);
check('取消: one POST, the step and the box are gone', (await reqs(/POST .*\/api\/accounts\/default\/oauth\/cancel$/)).length === 1 && !(await vis('#oauth-step')) && !(await vis('#oauth-output')));
// a login that is still waited for
await click('#btn-oauth-start');
await until(`!document.getElementById('oauth-step').hidden`, 5000, 100);
await typeInto('#oauth-code', 'pending');
await clearToast();
await click('#btn-oauth-submit');
await until(`document.getElementById('toast').textContent !== ''`, 5000, 100);
await sleep(200);
const tp = await toastNow();
check('a code that colab has not finished with: the step closes, an info toast says to test the credentials', !(await vis('#oauth-step')) && (await text('#oauth-output')) === '授权码已提交，等待 colab' && !tp.error && !tp.success && tp.text === '仍在等待 colab 完成，请稍后点「测试凭证」确认', JSON.stringify(tp));
// a good code
await click('#btn-oauth-start');
await until(`!document.getElementById('oauth-step').hidden`, 5000, 100);
check('a new start empties the code field', (await value('#oauth-code')) === '');
await typeInto('#oauth-code', 'good');
await clearToast(); await resetReqs();
await click('#btn-oauth-submit');
await until(`document.getElementById('toast').textContent === '登录成功'`, 5000, 100);
await sleep(300);
const tg = await toastNow();
check('a good code: the success toast, the step closed, the output, the credentials read again', tg.success && !(await vis('#oauth-step')) && (await text('#oauth-output')) === '登录成功，凭证已保存' && (await reqs(/GET .*\/api\/accounts\/default\/credentials$/)).length === 1, JSON.stringify(tg));
// already logged in
await stand({ start: { flow: { output: '已经登录', done: true, success: true } } });
await clearToast();
await click('#btn-oauth-start');
await until(`document.getElementById('toast').textContent !== ''`, 5000, 100);
await sleep(200);
const ta = await toastNow();
check('a login that is there already: the success toast, no step, the output', ta.success && ta.text === '已经登录过了，凭证可用' && !(await vis('#oauth-step')) && (await text('#oauth-output')) === '已经登录', JSON.stringify(ta));
// colab ended without a link
await stand({ start: { flow: { output: 'colab: error', done: true, success: false } } });
await clearToast();
await click('#btn-oauth-start');
await until(`document.getElementById('toast').textContent !== ''`, 5000, 100);
await sleep(200);
const tx = await toastNow();
check('colab ended without a link: the error toast, no step, the output', tx.error && tx.text === 'colab 命令已退出，请查看输出' && !(await vis('#oauth-step')) && (await text('#oauth-output')) === 'colab: error', JSON.stringify(tx));
// no link yet
await stand({ start: { flow: { output: '', done: false } } });
await clearToast();
await click('#btn-oauth-start');
await until(`document.getElementById('toast').textContent !== ''`, 5000, 100);
await sleep(200);
const tn = await toastNow();
check('no link yet: the error toast, no step, the box keeps 正在启动 colab …', tn.error && tn.text === '暂未拿到授权链接，请查看输出' && !(await vis('#oauth-step')) && (await text('#oauth-output')) === '正在启动 colab …', JSON.stringify(tn));
// a request that is refused
await clearToast();
await ev(`window.__fail = { re: '^POST .*/oauth/start', status: 500, error: '启动失败' }; true`);
await click('#btn-oauth-start');
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
check('a start that is refused: the error toast with the panel\'s words, the button is back', (await text('#toast')) === '启动失败' && !(await dis('#btn-oauth-start')));
await ev(`window.__fail = null; true`);
await stand({ start: { flow: { url: FLOW_URL, output: '请打开链接并登录', done: false } }, flow: {} });
await click('#btn-oauth-start');
await until(`!document.getElementById('oauth-step').hidden`, 5000, 100);

// ---------- a flow that waits is shown again after a reload; a finished one is not ----------
await open();
check('after a reload: the flow that waits is shown (step, link, output)', (await vis('#oauth-step')) && (await ev(`${q('#oauth-url')}.href`)) === FLOW_URL && (await text('#oauth-output')) === '请打开链接并登录');
await ev(`window.__stand({ flow: { default: { url: '${FLOW_URL}', output: '登录成功', done: true, success: true } } })`);
await open();
check('after a reload: a finished flow is not shown', !(await vis('#oauth-step')) && !(await vis('#oauth-output')));
await ev(`window.__stand({ flow: {} })`);

// ---------- what an account change clears, and loads ----------
await open();
await click('#btn-cred-test');
await until(`document.getElementById('cred-output').textContent.startsWith('✅')`, 5000, 100);
await click('#btn-oauth-start');
await until(`!document.getElementById('oauth-step').hidden`, 5000, 100);
await typeInto('#oauth-code', 'half-typed');
await typeInto('#adc-text', '{"type": "x"}');
await resetReqs();
await clearToast();
await click('#account-list [data-id="' + ID2 + '"]');
await until(`${CG}.current === '${ID2}' && document.querySelector('input[name=auth-mode]:checked').value === 'adc'`, 5000, 100);
await sleep(300);
const c2 = await chips();
check('another chip: it is the pressed one, the store and the browser remember it', c2[1].active && !c2[0].active && (await ev(`${CG}.current`)) === ID2 && (await stored()) === ID2, JSON.stringify(c2));
check('the name field, the delete button and the radios follow the account', (await value('#acc-name')) === '工作号' && !(await dis('#btn-acc-delete')) && (await ev(`${q('#btn-acc-delete')}.title`)) === '' && JSON.stringify(await radios()) === JSON.stringify(['adc']) && (await text('#adc-info')) === '已上传：authorized_user');
check('the logins of the new account were asked for (and only those), once', (await reqs(/GET .*\/api\/accounts\/awork1234\/(credentials|oauth)$/)).length === 2 && (await reqs(/GET .*\/api\/accounts\/default\//)).length === 0);
check('what belonged to the old account is cleared: output, step, code, the ADC text', !(await vis('#cred-output')) && !(await vis('#oauth-step')) && !(await vis('#oauth-output')) && (await value('#oauth-code')) === '' && (await value('#adc-text')) === '');
await resetReqs();
await click('#account-list [data-id="' + ID2 + '"]');
await sleep(300);
check('a click on the chip that is shown asks for nothing', (await reqs(/\/api\/accounts\//)).length === 0);
await shot(join(out, 'second.png'));
await click('#account-list [data-id="default"]');
await until(`${CG}.current === 'default' && document.querySelector('input[name=auth-mode]:checked').value === 'oauth2'`, 5000, 100);
check('back to the first: its own data again (the card follows the account each time)', (await text('#adc-info')) === '未上传' && (await value('#acc-name')) === '默认账号' && (await dis('#btn-acc-delete')));
await click('#account-list [data-id="' + ID2 + '"]');
await until(`${CG}.current === '${ID2}' && document.querySelector('input[name=auth-mode]:checked').value === 'adc'`, 5000, 100);

// ---------- ADC: a file, text pasted, a wrong text ----------
await clearToast(); await resetReqs();
await click('#btn-adc-upload');
await sleep(300);
const tz = await toastNow();
check('上传并启用 with nothing: the error toast, nothing sent', tz.error && tz.text === '请选择文件或粘贴 JSON' && (await reqs(/credentials\/adc/)).length === 0, JSON.stringify(tz));
await typeInto('#adc-text', '这不是 JSON');
await clearToast();
await click('#btn-adc-upload');
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
check('text that is not JSON: the panel says so, the text stays, nothing is uploaded', (await text('#toast')) === '凭证文件不是有效的 JSON' && (await value('#adc-text')) === '这不是 JSON' && (await text('#adc-info')) === '已上传：authorized_user');
const sample = JSON.stringify({ type: 'authorized_user', account: 'me@example.test', client_id: 'fake', refresh_token: 'fake' });
const file = resolve(out, 'adc-sample.json');
writeFileSync(file, `${sample}\n`);
const doc = await send('DOM.getDocument', { depth: 1 });
const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#adc-file' });
await send('DOM.setFileInputFiles', { files: [file], nodeId: node.nodeId });
await until(`${q('#adc-text')}.value.includes('me@example.test')`, 5000, 100);
check('a file chosen: its text goes into the field (replacing what was there)', (await value('#adc-text')) === `${sample}\n`, await value('#adc-text'));
await shot(join(out, 'adc-file.png'));
await clearToast(); await resetReqs();
await stand({ delay: 400 });
await click('#btn-adc-upload');
await sleep(150);
check('上传并启用: the button waits', await dis('#btn-adc-upload'));
await until(`!document.getElementById('btn-adc-upload').disabled`, 5000, 100);
await sleep(300);
await stand({ delay: 0 });
const tu = await toastNow();
const up = await reqs(/POST .*\/api\/accounts\/awork1234\/credentials\/adc$/);
check('uploaded: one POST with the text (trimmed), the toast names the type, the field and the chooser are emptied', up.length === 1 && JSON.parse(up[0][2]).content === sample && tu.success && tu.text === '已上传（authorized_user），认证方式已切换为 ADC' && (await value('#adc-text')) === '' && (await ev(`${q('#adc-file')}.value`)) === '' && (await ev(`${q('#adc-file')}.files.length`)) === 0, JSON.stringify([tu, up.length]));
check('the line says what is uploaded, with the Google account', (await text('#adc-info')) === '已上传：authorized_user · me@example.test' && (await reqs(/GET .*\/api\/accounts\/awork1234\/credentials$/)).length === 1);
// pasted text; the field is what is sent, also after a file filled it
await typeInto('#adc-text', JSON.stringify({ type: 'service_account' }));
await clearToast(); await resetReqs();
await click('#btn-adc-upload');
await until(`document.getElementById('toast').textContent !== ''`, 5000, 100);
await sleep(300);
check('pasted JSON works the same: the type of what was pasted', (await text('#toast')) === '已上传（service_account），认证方式已切换为 ADC' && (await text('#adc-info')) === '已上传：service_account' && JSON.parse((await reqs(/credentials\/adc/))[0][2]).content === '{"type":"service_account"}');

// ---------- ADC: delete ----------
await clearToast(); await resetReqs();
await click('#btn-adc-delete');
await sleep(300);
check('删除 asks first', JSON.stringify(await dialog()) === JSON.stringify({ title: '请确认', msg: '确定删除已上传的 ADC 凭证？', buttons: ['取消', '确定'], input: null }) && (await dis('#btn-adc-delete')));
await dialogButton('取消');
await sleep(300);
check('取消: nothing is deleted, the button is back', (await reqs(/DELETE/)).length === 0 && !(await dis('#btn-adc-delete')) && (await text('#adc-info')) === '已上传：service_account');
await click('#btn-adc-delete');
await sleep(300);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
check('Escape is 取消 too', (await reqs(/DELETE/)).length === 0 && (await dialogs()) === 0);
await click('#btn-adc-delete');
await sleep(300);
await dialogButton('确定');
await until(`document.getElementById('adc-info').textContent === '未上传'`, 5000, 100);
const tdl = await toastNow();
check('确定: one DELETE to this account, the toast 已删除 (not a success one), the line says 未上传', (await reqs(/DELETE .*\/api\/accounts\/awork1234\/credentials\/adc$/)).length === 1 && tdl.text === '已删除' && !tdl.success && !tdl.error, JSON.stringify(tdl));

// ---------- rename ----------
await clearToast(); await resetReqs();
await typeInto('#acc-name', '  工作号二  ');
await key('Enter', 'Enter', 13, '\r');
await until(`${CG}.accounts.find((a) => a.id === '${ID2}').name === '工作号二'`, 5000, 100);
await sleep(200);
const tr = await toastNow();
const pr = await reqs(/PATCH .*\/api\/accounts\/awork1234$/);
check('rename with Enter: one PATCH with the trimmed name, the toast 已重命名, the chip and the store have it', pr.length === 1 && JSON.parse(pr[0][2]).name === '工作号二' && tr.success && tr.text === '已重命名' && (await names()).join() === '默认账号,工作号二', JSON.stringify([tr, pr]));
await clearToast(); await resetReqs();
await typeInto('#acc-name', '工作号二');
await key('Enter', 'Enter', 13, '\r');
await typeInto('#acc-name', '   ');
await ev(`${q('#acc-name')}.dispatchEvent(new Event('change', { bubbles: true })); true`);
await sleep(300);
check('the same name, or an empty one: nothing is sent, the field goes back to the name', (await reqs(/PATCH/)).length === 0 && (await value('#acc-name')) === '工作号二');
await ev(`window.__fail = { re: '^PATCH /api/accounts', status: 500, error: '名字已被占用' }; true`);
await clearToast(); await resetReqs();
await ev(`${q('#acc-name')}.value = '改不了'; ${q('#acc-name')}.dispatchEvent(new Event('change', { bubbles: true })); true`);
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
check('a refused rename: the error toast, the field goes back, the chip is as it was', (await text('#toast')) === '名字已被占用' && (await value('#acc-name')) === '工作号二' && (await names()).join() === '默认账号,工作号二');
await ev(`window.__fail = null; true`);
await ev(`${q('#acc-name')}.value = '工作号'; ${q('#acc-name')}.dispatchEvent(new Event('change', { bubbles: true })); true`);
await until(`${CG}.accounts.find((a) => a.id === '${ID2}').name === '工作号'`, 5000, 100);

// ---------- the accounts event ----------
await resetReqs();
await ev(`${q('#acc-name')}.focus(); ${q('#acc-name')}.setSelectionRange(99, 99); true`);
await send('Input.insertText', { text: '半截' });
await push('accounts', accountsOf(['default', '默认账号', true], [ID2, '工作号（改）'], ['other1', '第三个']));
await until(`document.querySelectorAll('#account-list [data-part=account-chip]').length === 3`, 5000, 100);
await sleep(200);
check('an accounts event: the chips follow (a new one, a new name), the shown account stays', (await names()).join() === '默认账号,工作号（改）,第三个' && (await activeId()) === ID2);
check('a field that is being edited is left alone', (await value('#acc-name')) === '工作号半截');
await ev(`${q('#acc-name')}.value = ${js('工作号（改）')}; ${q('#acc-name')}.blur(); true`);
await sleep(200);
await ev(`document.activeElement.blur(); true`);
await push('accounts', accountsOf(['default', '默认账号', true], [ID2, '工作号（再改）'], ['other1', '第三个']));
await until(`document.querySelectorAll('#account-list [data-part=account-chip]')[1].textContent.includes('再改')`, 5000, 100);
check('a field that is not being edited follows the new name', (await value('#acc-name')) === '工作号（再改）');
await resetReqs();
await click('#btn-cred-test');
await until(`document.getElementById('cred-output').textContent.startsWith('✅')`, 5000, 100);
await push('accounts', accountsOf(['default', '默认账号', true], ['other1', '第三个']));
await until(`document.querySelectorAll('#account-list [data-part=account-chip]').length === 2`, 5000, 100);
await until(`${CG}.current === 'default' && document.querySelector('input[name=auth-mode]:checked') && document.getElementById('adc-info').textContent === '未上传'`, 5000, 100);
await sleep(300);
check('the shown account is gone from the list: the first one is shown, its login is asked for, the old output is cleared', (await activeId()) === 'default' && (await value('#acc-name')) === '默认账号' && !(await vis('#cred-output')) && (await reqs(/GET .*\/api\/accounts\/default\/credentials$/)).length >= 1 && (await stored()) === 'default');
await push('accounts', accountsOf(['default', '默认账号', true]));
await until(`document.querySelectorAll('#account-list [data-part=account-chip]').length === 1`, 5000, 100);
check('only one account: its chip, 删除 is off', (await dis('#btn-acc-delete')) && (await activeId()) === 'default');
await push('accounts', accountsOf(['default', '默认账号', true], [ID2, '工作号']));
await until(`document.querySelectorAll('#account-list [data-part=account-chip]').length === 2`, 5000, 100);

// ---------- add an account ----------
await clearToast(); await resetReqs();
await click('#btn-add-account');
await sleep(300);
check('+ 添加账号 asks for a name; the button waits meanwhile', JSON.stringify(await dialog()) === JSON.stringify({ title: '添加账号', msg: null, buttons: ['取消', '确定'], input: { placeholder: '账号名称', max: 32 } }) && (await dis('#btn-add-account')));
await shot(join(out, 'add.png'));
await dialogButton('取消');
await sleep(300);
check('取消: no POST, the list is as it was, the button is back', (await reqs(/POST .*\/api\/accounts$/)).length === 0 && (await chips()).length === 2 && !(await dis('#btn-add-account')));
await click('#btn-add-account');
await sleep(300);
await send('Input.insertText', { text: '  新账号 ' });
await ev(`document.querySelector('[role="dialog"] button[type=submit]').click(); true`);
await until(`${CG}.accounts.length === 3`, 5000, 100);
await sleep(500);
const tadd = await toastNow();
const ap = await reqs(/POST .*\/api\/accounts$/);
const cn = await chips();
check('a name: one POST with it, the new account is in the list, shown, and the toast asks to log it in', ap.length === 1 && JSON.parse(ap[0][2]).name === '新账号' && cn.length === 3 && cn[2].name === '新账号' && cn[2].active && tadd.success && tadd.text === '账号已添加，请登录这个账号的 Google 账号', JSON.stringify([tadd, cn]));
const NEW = cn[2].id;
check('the new account\'s logins were asked for; the page is the 账号 tab; the fields are its own', (await reqs(new RegExp(`GET .*\\/api\\/accounts\\/${NEW}\\/credentials$`))).length === 1 && (await ev(`location.hash`)) === '#credentials' && (await value('#acc-name')) === '新账号' && JSON.stringify(await radios()) === JSON.stringify(['oauth2']) && (await text('#adc-info')) === '未上传' && !(await dis('#btn-acc-delete')));

// ---------- delete an account ----------
await clearToast(); await resetReqs();
await click('#btn-acc-delete');
await sleep(300);
check('删除 asks first, with the name; the button waits', JSON.stringify(await dialog()) === JSON.stringify({ title: '请确认', msg: '确定删除账号「新账号」？这个账号保存的登录凭证会一起删除。', buttons: ['取消', '确定'], input: null }) && (await dis('#btn-acc-delete')));
await shot(join(out, 'delete.png'));
await dialogButton('取消');
await sleep(300);
check('取消: nothing is deleted, the button is back', (await reqs(/DELETE/)).length === 0 && (await chips()).length === 3 && !(await dis('#btn-acc-delete')));
await click('#btn-acc-delete');
await sleep(300);
await ev(`window.__fail = { re: '^DELETE /api/accounts', status: 500, error: '删除失败' }; true`);
await dialogButton('确定');
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
check('a refused delete: the error toast, the account stays, the button is back', (await text('#toast')) === '删除失败' && (await chips()).length === 3 && !(await dis('#btn-acc-delete')));
await ev(`window.__fail = null; true`);
await clearToast(); await resetReqs();
await click('#btn-acc-delete');
await sleep(300);
await dialogButton('确定');
await until(`${CG}.accounts.length === 2`, 5000, 100);
await sleep(500);
const tdel = await toastNow();
check('确定: one DELETE, the account is gone, the toast names it (an info toast)', (await reqs(new RegExp(`DELETE .*\\/api\\/accounts\\/${NEW}$`))).length === 1 && (await names()).join() === '默认账号,工作号' && tdel.text === '已删除账号「新账号」' && !tdel.error && !tdel.success, JSON.stringify(tdel));
check('the first account is shown again, with its own login; the browser remembers it', (await activeId()) === 'default' && (await value('#acc-name')) === '默认账号' && (await dis('#btn-acc-delete')) && (await stored()) === 'default' && (await reqs(/GET .*\/api\/accounts\/default\/credentials$/)).length >= 1);
await resetReqs();
await ev(`${q('#btn-acc-delete')}.click(); true`);
await sleep(300);
check('the default account cannot be deleted: no dialog, nothing sent', (await dialogs()) === 0 && (await reqs(/DELETE/)).length === 0);

// ---------- the entry other pages use ----------
await click('nav.tabs button[data-tab=mcp]');
await sleep(300);
check('on another tab first', (await ev(`location.hash`)) === '#mcp' && !(await vis('#btn-save-mode')));
await resetReqs();
await ev(`window.__cg.accounts.manageAccount('${ID2}'); true`);
await until(`${CG}.current === '${ID2}' && document.querySelector('input[name=auth-mode]:checked') && document.querySelector('input[name=auth-mode]:checked').value === 'adc'`, 5000, 100);
await sleep(300);
check('manageAccount(id) from another page: the 账号 tab opens (hash, button, section) on that account, its login is loaded', (await ev(`location.hash`)) === '#credentials' && (await vis('#btn-save-mode')) && (await ev(`document.querySelector('nav.tabs button[data-tab=credentials]').classList.contains('active')`)) && (await activeId()) === ID2 && (await value('#acc-name')) === '工作号' && (await reqs(/GET .*\/api\/accounts\/awork1234\/credentials$/)).length === 1);
await click('nav.tabs button[data-tab=mcp]');
await sleep(200);
await ev(`window.__cg.accounts.manageAccount('default'); true`);
await sleep(300);
check('and the other one', (await activeId()) === 'default' && (await ev(`location.hash`)) === '#credentials');
await click('nav.tabs button[data-tab=mcp]');
await sleep(200);
await ev(`window.__cg.accounts.addAccount(); true`);
await sleep(300);
check('addAccount() from another page asks for a name too', (await dialog())?.title === '添加账号');
await dialogButton('取消');
await sleep(200);
await click('nav.tabs button[data-tab=credentials]');
await sleep(200);

// ---------- a reload: the account of the last time; a login that cannot be read ----------
await click('#account-list [data-id="' + ID2 + '"]');
await until(`${CG}.current === '${ID2}'`, 5000, 100);
await open();
check('after a reload: the account of the last time is shown', (await activeId()) === ID2 && (await value('#acc-name')) === '工作号');
await ev(`sessionStorage.setItem('cg-fail', ${js(JSON.stringify({ re: '^GET /api/accounts/[^/]+/credentials', status: 500, error: '读取失败：试一试' }))}); true`);
await open('#credentials', `${CG}.accounts !== null`);
await sleep(1200);
const tl = await toastNow();
check('a login that cannot be read: an error toast with the panel\'s words, the rest of the page is there', tl.error && tl.text === '读取失败：试一试' && (await vis('#btn-oauth-start')) && (await chips()).length === 2, JSON.stringify(tl));
await ev(`sessionStorage.removeItem('cg-fail'); true`);

check('no page errors', b.errors.filter((e) => !/status of 500|status of 400|Failed to load resource/.test(e)).length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
