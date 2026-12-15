import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { liveHello } from '../../store/live';
import { usePanel } from '../../store/panel';
import { PendingFiles, VERDICT_BATCH } from './pending';
import type { HttpJob, HttpJobFile } from './types';

const M = 'default/m1';
const file = (name: string, over: Partial<HttpJobFile> = {}): HttpJobFile => ({ kind: 'audio', filename: name, subfolder: 'gen/new', type: 'output', ...over });
const job = (files: HttpJobFile[], over: Partial<HttpJob> = {}): HttpJob => ({
  id: 'h_1',
  machine: M,
  mode: 'speak',
  number: null,
  at: 1000,
  status: 'done',
  meta: { plugin: 'tts' },
  labels: {},
  outputs: {},
  files,
  texts: {},
  ctx: { index: 0, count: 1, stamp: '', prefix: '' },
  ended: 2000,
  ...over,
});

interface Setup {
  pf: ReturnType<typeof PendingFiles>;
  jobs: HttpJob[];
  changed: (HttpJob | null)[];
  selects: (string | null)[];
  saves: number[];
  loads: number;
  fetches: { method: string; url: string; body: unknown }[];
}
let visible = true;
let answers: ((url: string, method: string) => unknown)[] = [];

function setup(jobs: HttpJob[] = []): Setup {
  const s: Setup = { pf: null as never, jobs, changed: [], selects: [], saves: [], loads: 0, fetches: [] };
  s.pf = PendingFiles(
    { jobChanged: (j) => s.changed.push(j), select: (p) => s.selects.push(p) },
    {
      plugin: 'tts',
      key: () => M,
      jobs: () => s.jobs,
      save: () => s.saves.push(1),
      visible: () => visible,
      viewUrl: (f) => `/view/${String((f as HttpJobFile).filename)}`,
      kindKey: 'audio',
      unit: '个',
      thing: '文件',
    },
  );
  return s;
}

let current: Setup;
beforeEach(() => {
  visible = true;
  answers = [];
  liveHello();
  usePanel.setState({ toast: null });
  vi.stubGlobal('fetch', (u: string, o?: RequestInit) => {
    const method = o?.method || 'GET';
    current.fetches.push({ method, url: u, body: o?.body ? JSON.parse(String(o.body)) : undefined });
    const a = answers.shift();
    const body = a ? a(u, method) : {};
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const item = (path: string, mtime = 100) => ({ path: `generated/tts/${path}`, mtime, size: 5, kind: 'audio', params: { a: 1 } });

test('the paths: the panel\'s generated/<plugin>/ prefix comes off, a kept file is found where it is kept', () => {
  current = setup();
  const { pf } = current;
  expect(pf.libPath('gen/new/a.wav')).toBe('generated/tts/gen/new/a.wav');
  expect(pf.relPath('generated/tts/gen/a.wav')).toBe('gen/a.wav');
  expect(pf.relPath('uploads/a.wav')).toBe('uploads/a.wav');
  expect(pf.keptPath({ verdict: 'keep', kept: 'generated/tts/gen/a.wav' })).toBe('generated/tts/gen/a.wav');
  expect(pf.keptPath({ verdict: 'keep', kept: 'uploads/a.wav' })).toBe('uploads/a.wav');
  expect(pf.keptPath({ verdict: 'keep', kept: 'gen/a.wav' })).toBe('generated/tts/gen/a.wav');
  expect(pf.keptPath({ verdict: 'discard', kept: 'gen/a.wav' })).toBeNull();
  expect(pf.keptPath({ verdict: 'keep', kept: '' })).toBeNull();
  expect(pf.keptPath(null)).toBeNull();
});

test('fileUrl: the kept copy, the stored copy, else the service', () => {
  current = setup();
  const { pf } = current;
  const kept = file('a.wav', { verdict: 'keep', kept: 'gen/a.wav' });
  expect(pf.fileUrl(kept)).toBe('/api/library/file?path=generated%2Ftts%2Fgen%2Fa.wav');
  expect(pf.fileUrl(kept, 'thumb')).toBe('/api/library/thumb?path=generated%2Ftts%2Fgen%2Fa.wav&v=0');
  expect(pf.fileUrl(kept, 'view')).toBe('/api/library/thumb?path=generated%2Ftts%2Fgen%2Fa.wav&v=0&size=view');
  expect(pf.fileUrl({ path: 'gen/new/a.wav', stored: true, mtime: 9, file: null })).toBe('/api/library/file?path=generated%2Ftts%2Fgen%2Fnew%2Fa.wav&v=9');
  expect(pf.fileUrl({ path: 'x', stored: false, file: file('b.wav') })).toBe('/view/b.wav');
  expect(pf.fileUrl(file('c.wav'))).toBe('/view/c.wav');
  expect(pf.fileUrl(null)).toBe('');
  expect(pf.url.inputThumb('a b.wav')).toBe('/api/library/thumb?path=uploads%2Fa%20b.wav&v=0');
  expect(pf.url.keptFile(kept)).toBe('/api/library/file?path=generated%2Ftts%2Fgen%2Fa.wav');
  expect(pf.url.keptThumb({})).toBeNull();
});

test('waiting() joins the panel\'s list with this tab\'s jobs, oldest first', async () => {
  const j = job([file('mine.wav'), file('both.wav'), file('decided.wav', { verdict: 'keep' }), file('seen.wav', { seen: true }), file('gone.wav', { gone: true }), { ...file('x.wav'), subfolder: 'gen' }]);
  const other = job([file('other.wav')], { id: 'h_2', machine: 'default/m2' });
  const running = job([file('run.wav')], { id: 'h_3', status: 'running' });
  current = setup([j, other, running]);
  const { pf } = current;
  answers.push(() => ({ items: [item('gen/new/both.wav', 5), item('gen/new/panel.wav', 3)] }));
  await pf.loadPending();
  const w = pf.waiting();
  expect(w.map((x) => x.path)).toEqual(['gen/new/both.wav', 'gen/new/mine.wav', 'gen/new/panel.wav']);
  const panel = w[2];
  expect(panel).toMatchObject({ name: 'panel.wav', at: 3000, stored: true, job: null, file: null, kind: 'audio', params: { a: 1 } });
  expect(panel?.src).toBe('/api/library/file?path=generated%2Ftts%2Fgen%2Fnew%2Fpanel.wav&v=3');
  expect(panel?.thumb).toBe('/api/library/thumb?path=generated%2Ftts%2Fgen%2Fnew%2Fpanel.wav&v=3');
  // a file the panel lists and a job has: the job's time and file, the stored address
  expect(w[0]).toMatchObject({ stored: true, at: 2000, job: { id: 'h_1' }, meta: { a: 1 } });
  // only on the machine: not stored, played from the service
  expect(w[1]).toMatchObject({ stored: false, name: 'mine.wav', at: 2000, meta: { plugin: 'tts' }, kind: 'audio', src: '/view/mine.wav', thumb: '/view/mine.wav' });
  expect(pf.waitingLoaded()).toBe(true);
});

test('the list is read once for a change; the jobs\' files the panel has are marked seen, the others it lost are elsewhere', async () => {
  const j = job([file('a.wav'), file('b.wav', { seen: true }), file('c.wav'), file('d.wav', { gone: true })]);
  current = setup([j]);
  const { pf } = current;
  answers.push(() => ({ items: [item('gen/new/a.wav'), item('gen/new/d.wav')], decided: ['c.wav'] }));
  await pf.loadPending();
  expect(j.files.map((f) => [f.seen, f.verdict, f.gone])).toEqual([
    [true, undefined, undefined],
    [true, 'elsewhere', undefined],
    [undefined, 'elsewhere', undefined],
    [true, undefined, undefined],
  ]);
  expect(current.saves.length).toBe(1);
  expect(current.changed).toEqual([null]);
  expect(current.fetches[0]?.url).toBe('/api/library/pending?plugin=tts');
  // the same list again: nothing to redraw
  pf.pending.dirty = true;
  answers.push(() => ({ items: [item('gen/new/a.wav'), item('gen/new/d.wav')] }));
  await pf.loadPending();
  expect(current.changed.length).toBe(1);
});

test('a list that cannot be read stays dirty; a call during a read asks again afterwards only for a change', async () => {
  current = setup();
  const { pf } = current;
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no')));
  await pf.loadPending();
  expect(pf.pending.dirty).toBe(true);
  expect(pf.pending.loaded).toBe(false);
  vi.unstubAllGlobals();
  let n = 0;
  vi.stubGlobal('fetch', () => {
    n += 1;
    return Promise.resolve(new Response('{"items":[]}', { status: 200 }));
  });
  const first = pf.loadPending();
  void pf.loadPending(); // dirty is false now: no second read
  await first;
  expect(n).toBe(1);
  const second = pf.loadPending();
  pf.pending.dirty = true;
  void pf.loadPending(); // a change came meanwhile: read again when this one is done
  await second;
  await vi.waitFor(() => expect(n).toBe(3));
});

test('the library event: filters, the 1.2 s wait, not while invisible', async () => {
  vi.useFakeTimers();
  current = setup();
  const { pf } = current;
  pf.pending.dirty = false;
  pf.libraryChanged({ section: 'uploads' });
  pf.libraryChanged({ plugin: 'moss-image' });
  expect(pf.pending.dirty).toBe(false);
  visible = false;
  pf.libraryChanged({ section: 'generated', plugin: 'tts' });
  expect(pf.pending.dirty).toBe(true);
  vi.advanceTimersByTime(5000);
  expect(current.fetches.length).toBe(0);
  visible = true;
  pf.libraryChanged();
  pf.libraryChanged({ section: 'generated' });
  vi.advanceTimersByTime(1199);
  expect(current.fetches.length).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(current.fetches.length).toBe(1);
  pf.libraryChanged();
  pf.dispose();
  vi.advanceTimersByTime(5000);
  expect(current.fetches.length).toBe(1);
});

test('a verdict: batches of 100, the jobs, the next waiting file, the toast', async () => {
  const names = Array.from({ length: 250 }, (_, i) => `f${String(i).padStart(3, '0')}.wav`);
  const j = job(names.map((n) => file(n)));
  current = setup([j]);
  const { pf } = current;
  const all = pf.waiting();
  expect(all.length).toBe(250);
  answers.push(
    () => ({ kept: { 'f000.wav': 'generated/tts/gen/f000.wav' }, waiting: 1 }),
    () => ({ waiting: 2 }),
    () => ({}),
  );
  await pf.decide(all.slice(0, 250), true);
  expect(current.fetches.map((f) => (f.body as { names: string[] }).names.length)).toEqual([VERDICT_BATCH, VERDICT_BATCH, 50]);
  expect(current.fetches[0]).toMatchObject({ method: 'POST', url: '/api/library/pending', body: { plugin: 'tts', keep: true } });
  expect(j.files[0]).toMatchObject({ verdict: 'keep', kept: 'generated/tts/gen/f000.wav' });
  expect(j.files[1]).toMatchObject({ verdict: 'keep', kept: 'generated/tts/gen/f001.wav' });
  expect(pf.waiting()).toEqual([]);
  expect(pf.isDecided('gen/new/f000.wav')).toBe(true);
  expect(current.selects).toEqual([null]);
  expect(usePanel.getState().toast).toMatchObject({ msg: '250 个已确认，文件传回面板后就出现在素材库里', type: 'success' });
});

test('a verdict: discard says so, one file says no number, the stage moves to the next', async () => {
  const j = job([file('a.wav'), file('b.wav'), file('c.wav')]);
  current = setup([j]);
  const { pf } = current;
  const w = pf.waiting();
  await pf.decide([w[0]], false);
  expect(usePanel.getState().toast).toMatchObject({ msg: '已丢弃', type: 'info' });
  expect(current.selects).toEqual(['gen/new/b.wav']);
  expect(j.files[0]).toMatchObject({ verdict: 'discard' });
  await pf.decide([w[1]], true);
  expect(usePanel.getState().toast).toMatchObject({ msg: '已放入素材库', type: 'success' });
  expect(j.files[1]).toMatchObject({ verdict: 'keep', kept: 'generated/tts/gen/b.wav' });
  await pf.decide([], true);
  await pf.decide([{ path: 'x' }], true);
  expect(current.fetches.length).toBe(2);
});

test('stageError: the panel\'s copy, a file nobody has, or a read again', async () => {
  const j = job([file('mine.wav')]);
  current = setup([j]);
  const { pf } = current;
  answers.push(() => ({ items: [item('gen/new/stored.wav', 4)] }));
  await pf.loadPending();
  current.changed.length = 0;
  // the stage showed the stored file from the machine and failed: the panel's copy next
  const stored = pf.waiting().find((x) => x.path === 'gen/new/stored.wav');
  expect(stored?.src).toContain('/api/library/file');
  answers.push(() => ({ items: [item('gen/new/stored.wav', 4)] }));
  pf.stageError('gen/new/stored.wav'); // src already is the panel's copy: read again
  await vi.waitFor(() => expect(current.fetches.length).toBe(2));
  // a file only on the machine: gone
  pf.stageError('gen/new/mine.wav');
  expect(j.files[0]?.gone).toBe(true);
  expect(pf.waiting().map((x) => x.path)).toEqual(['gen/new/stored.wav']);
  expect(current.changed).toContain(null);
  pf.stageError('nothing');
});
