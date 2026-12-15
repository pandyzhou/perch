// A failed local save must not undo (or repeat) a successful action on Colab.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BIN, HERE, PASS, REPO, call, check, login, startPanel } from './lib.mjs';

const read = (path) => readFileSync(path, 'utf8');
const marker = 'not-for-the-boot-log';
function rejectBroken(file, text, reason) {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-broken-'));
  const actions = join(dir, 'actions');
  try {
    // A bad config must not let a pending grab resume on default settings.
    const files = { 'config.json': '{}', 'runtime.json': '{"default":{"grabbing":1}}', [file]: text };
    for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
    const { status, stdout, stderr } = spawnSync(BIN, [], {
      encoding: 'utf8', timeout: 10000,
      env: {
        PATH: process.env.PATH, HOME: dir, DATA_DIR: dir, BIND: '127.0.0.1:0', ADMIN_PASSWORD: PASS,
        BUILTIN_PLUGINS_DIR: join(REPO, 'plugins'), COLAB_BIN: join(HERE, 'colab'),
        COLAB_PYTHON: join(HERE, 'cli-python'), FAKE_COLAB_ACTIONS: actions,
      },
    });
    const log = `${stdout}\n${stderr}`;
    const diagnosed = log.includes(file) && log.includes(reason) && !log.includes(marker);
    const unchanged = Object.entries(files).every(([name, data]) => read(join(dir, name)) === data);
    check(`${file}: ${reason} stops startup before any rewrite or grab, without logging the input`,
      status > 0 && diagnosed && unchanged && !existsSync(actions) && !/panicked at|listening on/.test(log),
      `exit=${status} diagnosed=${diagnosed} unchanged=${unchanged} action=${existsSync(actions)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A crash between allocation and checkpoint can leave a pending grab on disk.
// Contrast an unrecorded machine with a confirmed empty account.
async function checkResume(defaultAccount, until, stale) {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-resume-'));
  const actions = join(dir, 'actions');
  try {
    writeFileSync(join(dir, 'config.json'), '{"task":{"keepalive_enabled":false},"probe":{"auto_install":false}}');
    writeFileSync(join(dir, 'runtime.json'), '{"default":{"grabbing":1}}');
    const panel = await startPanel(dir, stale ? 18191 : 18192, {
      FAKE_COLAB_SESSIONS: stale ? 'already-allocated' : '', FAKE_COLAB_NEW: 'ready', FAKE_COLAB_ACTIONS: actions,
    });
    try {
      const { cookie } = await login(panel.base);
      const settled = await until(async () => {
        const s = (await defaultAccount(panel.base, cookie))?.status;
        return s?.grabbing === 0 && s;
      }, 15000);
      const calls = existsSync(actions) ? read(actions).trim() : '';
      if (stale) {
        check('a stale pending grab with an unrecorded assignment needs manual confirmation',
          settled?.last_error?.includes('未自动恢复抢机') && calls === '', `calls=${calls}`);
      } else {
        check('a pending grab resumes once on a confirmed empty account',
          settled?.machines?.length === 1 && calls === 'new', `calls=${calls}`);
      }
    } finally {
      await panel.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkRuntime({ grabAnL4, defaultAccount, until }) {
  for (const [file, key] of [['config.json', 'accounts'], ['runtime.json', 'default']]) {
    rejectBroken(file, `{"${key}":"${marker}`, 'JSON 损坏');
    rejectBroken(file, `{"${key}":"${marker}"}`, '结构不兼容');
  }

  rejectBroken('runtime.json', '{"default":{"machines":[]},"resume":true}', '结构不兼容');
  rejectBroken('runtime.json', '{"default":{"grabbing":0},"default":{"grabbing":1}}', '结构不兼容');
  rejectBroken('config.json', '{"task":{"candidates":[]},"task":{}}', '结构不兼容');
  await checkResume(defaultAccount, until, true);
  await checkResume(defaultAccount, until, false);

  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-save-'));
  const file = join(dir, 'runtime.json');
  const actions = join(dir, 'actions');
  try {
    // Nothing else should trigger a save once the grab settles. Only the retry can fix the file.
    writeFileSync(join(dir, 'config.json'), '{"task":{"keepalive_enabled":false},"probe":{"auto_install":false}}');
    writeFileSync(file, '{"default":{"machines":[]}}');
    let name;
    for (const action of ['new', 'stop']) {
      const grab = action === 'new';
      const panel = await startPanel(dir, grab ? 18189 : 18190, { FAKE_COLAB_NEW: 'ready', FAKE_COLAB_ACTIONS: actions });
      try {
        const { base } = panel;
        const { cookie } = await login(base);
        const status = async () => (await defaultAccount(base, cookie))?.status;
        const before = read(file);
        mkdirSync(`${file}.tmp`); // fails even for root
        if (grab) {
          const started = await grabAnL4(base, cookie);
          name = await until(async () => {
            const s = await status();
            return s?.phase === 'holding' && s.machines.length === 1 && s.machines[0].name;
          }, 20000);
          check('a failed save still leaves the new machine held', started === '200 200 {"ok":true}' && !!name, started);
          if (!name) return;
        } else {
          const restored = await status();
          check('the retried snapshot restores exactly that machine after restart',
            restored?.phase === 'holding' && restored.machines.length === 1 && restored.machines[0].name === name);
          const released = await call(base, 'POST', '/api/accounts/default/held/release', { cookie, body: { name } });
          const after = await status();
          check('a failed save still leaves a released machine gone',
            released.status === 200 && released.json?.ok === true && released.json.message?.includes(name)
              && released.json.message.includes('运行状态尚未保存')
              && after?.phase === 'idle' && after.machines.length === 0, released.text);
        }
        const warned = await until(async () => (await call(base, 'GET', '/api/logs', { cookie })).json?.logs?.some(
          (l) => l.account === 'default' && ['warn', 'error'].includes(l.level)
            && l.msg.includes('运行状态保存失败') && l.msg.includes(name)), 10000);
        check(`${action}: the save failure warns about the session and preserves the old file`, warned && read(file) === before);
        rmdirSync(`${file}.tmp`);
        const saved = await until(() => {
          const rt = JSON.parse(read(file)).default;
          return rt.grabbing === 0 && rt.resume === false && (grab
            ? rt.machines.length === 1 && rt.machines[0].name === name && rt.held?.name === name
            : rt.machines.length === 0 && rt.held === null);
        }, 15000);
        const calls = existsSync(actions) && read(actions).trim().split(/\s+/).join(' ');
        check(`${action}: retry saves the latest state without repeating the command`,
          saved && calls === (grab ? 'new' : 'new stop'), `saved=${saved} calls=${calls}`);
        if (!saved) return;
      } finally {
        await panel.stop();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
