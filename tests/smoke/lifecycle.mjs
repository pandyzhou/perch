// Exercise the real panel with a gate in the fake CLI: a second request must
// actually overlap the first, even on a very fast (or very slow) runner.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, check, login, startPanel } from './lib.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const commands = (file) => existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\s+/) : [];
const post = (base, cookie, path, body) => call(base, 'POST', `/api/accounts/default/${path}`, { cookie, body });

async function mcpClient(base, cookie) {
  const created = await call(base, 'POST', '/api/mcp/token', { cookie, body: {} });
  if (!created.json?.token) throw new Error('the fixture could not enable MCP');
  return async (name, args) => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
    const reply = await call(base, 'POST', `/mcp/${created.json.token}`, { body });
    return reply.json?.result;
  };
}

async function failedRelease({ heldMachineFolder, machine, held, until }) {
  const dir = heldMachineFolder();
  const trace = join(dir, 'trace');
  const gate = `${trace}.stop`;
  writeFileSync(gate, '');
  const panel = await startPanel(dir, 18193, {
    FAKE_COLAB_SESSIONS: machine, FAKE_COLAB_STOP_FAIL: '1', FAKE_COLAB_TRACE: trace,
  });
  try {
    const { base } = panel;
    const { cookie } = await login(base);
    const mcp = await mcpClient(base, cookie);
    const kept = async () => (await held(base, cookie)).some((m) => m.name === machine && m.keepalive_active && m.next_keepalive_at);
    const first = post(base, cookie, 'held/release', { name: machine });
    const stopping = await until(() => commands(trace).includes('stop'), 5000);
    const duplicate = await mcp('release_machine', { machine });
    const stopped = !(await kept());
    rmSync(gate, { force: true });
    const failed = await first;
    const resumed = await until(kept, 5000);
    check('a failed release restores keep-alive; a simultaneous MCP release cannot stop the machine twice',
      stopping && stopped && duplicate?.isError === true && /正在核实或释放/.test(duplicate.content[0].text)
      && failed.status === 400 && /stop failed/.test(failed.json?.error) && resumed && commands(trace).join(' ') === 'stop',
      `stopping=${stopping} stopped=${stopped} HTTP=${failed.status} resumed=${resumed} commands=${commands(trace)}`);

    const httpStop = await post(base, cookie, 'task/stop', {});
    const unaffected = await kept();
    const all = await mcp('stop_task', { account: 'default' });
    const idle = (await held(base, cookie)).some((m) => m.name === machine && !m.keepalive_active);
    const again = await mcp('start_grab', { account: 'default' });
    check('HTTP stops only the grab; MCP stops all loops and resumes existing machines without buying another',
      httpStop.status === 200 && httpStop.json?.stopped === false && unaffected && all?.isError === false && idle
      && again?.isError === false && await until(kept, 5000) && !commands(trace).includes('new'));

    // This time a manual stop during release must win over automatic recovery.
    writeFileSync(gate, '');
    const retry = post(base, cookie, 'held/release', { name: machine });
    const pending = await until(() => commands(trace).join(' ') === 'stop stop', 5000);
    const off = await post(base, cookie, 'held/keepalive', { name: machine, on: false });
    rmSync(gate, { force: true });
    const failedAgain = await retry;
    const stillOff = !(await kept());
    const on = await post(base, cookie, 'held/keepalive', { name: machine, on: true });
    check('an explicit keep-alive stop during release prevents a late automatic restart',
      pending && off.status === 200 && failedAgain.status === 400 && stillOff && on.status === 200 && await until(kept, 5000));
    const detached = await mcp('release_machine', { machine, force: true });
    check('MCP force removes the machine from the panel without another remote stop',
      detached?.isError === false && (await held(base, cookie)).length === 0 && commands(trace).join(' ') === 'stop stop', commands(trace));
    check('nothing panicked during a failed release', panel.alive() && !/panicked at/.test(panel.log()));
  } finally {
    rmSync(gate, { force: true });
    await panel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function overlappingFailures({ heldMachineFolder, machine, defaultAccount, until, restartKernel }) {
  const dir = heldMachineFolder();
  const sibling = 'other-l4';
  const file = join(dir, 'runtime.json');
  const runtime = read(file);
  const original = runtime.default.machines[0];
  runtime.default.machines.push({ ...original, name: sibling, url: original.url.replaceAll(machine, sibling) });
  writeFileSync(file, JSON.stringify(runtime));
  const config = join(dir, 'config.json');
  const cfg = read(config);
  cfg.task.regrab_on_lost = true;
  writeFileSync(config, JSON.stringify(cfg));
  const trace = join(dir, 'trace');
  const gate = `${trace}.sessions`;
  writeFileSync(gate, '');
  const panel = await startPanel(dir, 18194, {
    FAKE_COLAB_SESSIONS: sibling, FAKE_COLAB_NEW: 'ready', FAKE_COLAB_TRACE: trace,
  });
  try {
    const { base } = panel;
    const { cookie } = await login(base);
    const terminal = await post(base, cookie, 'exec', { session: machine, code: 'print(1)' });
    const checking = await until(() => commands(trace).includes('sessions'), 5000);
    const other = await restartKernel(base, cookie);
    const force = await post(base, cookie, 'held/release', { name: machine, force: true });
    const during = (await defaultAccount(base, cookie)).status;
    check('only the server list can confirm a loss: terminal and kernel restart share a check; removal cannot race it',
      terminal.status === 200 && checking && other.status === 200 && other.json?.ok === false && force.status === 400
      && /正在核实或释放/.test(force.json?.error) && during.machines.length === 2 && during.grabbing === 0,
      `checking=${checking} terminal=${terminal.status} restart=${other.status} force=${force.status} commands=${commands(trace)}`);
    rmSync(gate, { force: true });
    const replaced = await until(async () => {
      const { status } = await defaultAccount(base, cookie);
      return status.phase === 'holding' && status.machines.length === 2 && status.grabbing === 0
        && status.machines.some((m) => m.name === sibling && m.keepalive_active && m.since === original.since)
        && status.machines.some((m) => /^l4-\d{4}-\d{4}$/.test(m.name) && m.keepalive_active);
    }, 15000);
    const warmed = await until(async () => {
      const text = (await call(base, 'GET', '/api/logs', { cookie })).text;
      return text.includes('已启动 ComfyUI 后台预装') && text.includes('已启动显卡占用');
    }, 5000);
    const calls = commands(trace);
    const logs = (await call(base, 'GET', '/api/logs', { cookie })).json?.logs || [];
    check('one confirmed loss, one replacement, ls then one GPU warm-up with the probe disabled, sibling still kept alive',
      replaced && warmed && calls.join(' ') === 'exec sessions restart-kernel new ls exec comfy-setup exec'
      && logs.filter((e) => e.msg.includes(`会话 ${machine} 已丢失`)).length === 1
      && logs.filter((e) => e.msg.includes('按配置重新抢一台')).length === 1, `replaced=${replaced} commands=${calls}`);
    check('nothing panicked during overlapping checks', panel.alive() && !/panicked at/.test(panel.log()));
  } finally {
    rmSync(gate, { force: true });
    await panel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function cancelledGrab({ grabAnL4, defaultAccount, until }) {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-cancel-'));
  const trace = join(dir, 'trace');
  writeFileSync(`${trace}.new`, '');
  writeFileSync(`${trace}.sessions`, '');
  const panel = await startPanel(dir, 18195, { FAKE_COLAB_NEW: 'ready', FAKE_COLAB_TRACE: trace });
  try {
    const { base } = panel;
    const { cookie } = await login(base);
    await grabAnL4(base, cookie);
    const running = await until(() => commands(trace).includes('new'), 5000);
    const stop = post(base, cookie, 'task/stop', {});
    const checking = await until(() => commands(trace).includes('sessions'), 5000);
    const second = await post(base, cookie, 'task/start', {});
    rmSync(`${trace}.sessions`, { force: true });
    const stopped = await stop;
    const { status } = await defaultAccount(base, cookie);
    check('a cancelled grab still owns the slot while checking whether Colab assigned the machine',
      running && checking && second.status === 400 && /已经在抢机/.test(second.json?.error)
      && stopped.json?.stopped === true && status.phase === 'idle' && status.grabbing === 0 && commands(trace).join(' ') === 'new sessions',
      `running=${running} checking=${checking} second=${second.status} phase=${status.phase} commands=${commands(trace)}`);
  } finally {
    await panel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function releasedDuringProbe({ grabAnL4, held, until }) {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-initialize-'));
  const trace = join(dir, 'trace');
  const gate = `${trace}.probe`;
  writeFileSync(gate, '');
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ probe: { auto_install: true, public_url: 'https://panel.example.com' } }));
  const panel = await startPanel(dir, 18206, { FAKE_COLAB_NEW: 'ready', FAKE_COLAB_TRACE: trace });
  try {
    const { base } = panel;
    const { cookie } = await login(base);
    await grabAnL4(base, cookie);
    const probing = await until(() => commands(trace).includes('probe'), 5000);
    const [machine] = await held(base, cookie);
    const released = await post(base, cookie, 'held/release', { name: machine?.name });
    rmSync(gate, { force: true });
    const finished = await until(async () => (await call(base, 'GET', '/api/logs', { cookie })).text.includes('上安装监控探针'), 5000);
    check('a probe may finish after release but must not launch the GPU installer on a retired assignment',
      probing && machine?.keepalive_active && released.json?.ok && finished && (await held(base, cookie)).length === 0
      && commands(trace).join(' ') === 'new ls exec probe stop', `probing=${probing} released=${released.status} finished=${finished} commands=${commands(trace)}`);
  } finally {
    rmSync(gate, { force: true });
    await panel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkLifecycle(helpers) {
  await releasedDuringProbe(helpers);
  await failedRelease(helpers);
  await overlappingFailures(helpers);
  await cancelledGrab(helpers);
}
