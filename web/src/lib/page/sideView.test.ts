import { describe, expect, it } from 'vitest';
import type { HttpJob, HttpJobFile, WaitingItem } from '../http/types';
import { fileOutput, filePath, jobListView, jobRowView, modeTagOf, pctOf, reviewView, stageHint, stageStateOf, stageView, stripView, textOf } from './sideView';

const job = (o: Partial<HttpJob>): HttpJob => ({
  id: 'j1', machine: 'a/b', mode: undefined, number: null, at: 0, status: 'queued', meta: {}, labels: {}, outputs: {}, files: [], texts: {}, ...o,
});
const file = (o: Partial<HttpJobFile>): HttpJobFile => ({ kind: 'image', filename: 'x.png', subfolder: 'gen/new', type: 'output', ...o });
const wait = (path: string, o: Partial<WaitingItem> = {}): WaitingItem => ({
  path, name: path.split('/').pop() as string, at: 0, meta: null, kind: 'image', stored: true, job: null, file: null, src: `/f/${path}`, thumb: `/t/${path}`, ...o,
});
const url = { fileView: (f: unknown) => `/view/${(f as HttpJobFile).filename}`, keptFile: (f: unknown) => `/kept/${(f as HttpJobFile).filename}`, keptThumb: (f: unknown) => `/keptthumb/${(f as HttpJobFile).filename}` };
const modes: Record<string, { color?: string; label: string }> = { t2i: { color: 'coral', label: '文生图' }, plain: { label: '无色' } };
const modeById = (id: string) => modes[id] || null;

describe('fileOutput', () => {
  it('the first file output; a pending picture without one', () => {
    expect(fileOutput([{ id: 't', type: 'text' }, { id: 'a', type: 'audio' }])).toEqual({ type: 'audio' });
    expect(fileOutput([{ id: 'a', type: 'image', pending: false }])).toEqual({ type: 'image', pending: false });
    expect(fileOutput([{ id: 't', type: 'text' }])).toEqual({ type: 'image', pending: true });
    expect(fileOutput(undefined)).toEqual({ type: 'image', pending: true });
  });
  it('paths and percents', () => {
    expect(filePath({ subfolder: 'gen/new', filename: 'a.png' })).toBe('gen/new/a.png');
    expect(filePath({ subfolder: '', filename: 'a.png' })).toBe('a.png');
    expect(pctOf({ value: 1, max: 3 })).toBe(33);
    expect(pctOf({ value: 1 })).toBe(0);
  });
  it('the words under the empty stage', () => {
    expect(stageHint(true)).toBe('结果会直接放进「素材库」');
    expect(stageHint(false)).toBe('看过以后点「放入素材库」留下，或者「丢弃」');
  });
});

describe('stageView', () => {
  it('nothing: the empty state, no bar', () => {
    const v = stageView('image', stageStateOf([], [], null), null, url);
    expect(v).toMatchObject({ src: null, showEmpty: true, path: '' });
    expect(v.bar.visible).toBe(false);
  });
  it('a waiting picture: its address, the prompt as alt, the title that says it enlarges', () => {
    const it = wait('gen/new/a.png', { meta: { prompt: 'x'.repeat(200) } });
    const v = stageView('image', stageStateOf([it], [], 'gen/new/a.png'), null, url);
    expect(v.src).toBe('/f/gen/new/a.png');
    expect(v.path).toBe('gen/new/a.png');
    expect(v.alt).toHaveLength(120);
    expect(v.title).toBe('点击放大');
    expect(v.showEmpty).toBe(false);
    expect(v.bar.visible).toBe(false);
  });
  it('a running job: the live preview of that job only, the bar with its words, those behind it', () => {
    const run = job({ id: 'r', status: 'running', stage: '采样', value: 3, max: 6 });
    const st = stageStateOf([], [run, job({ id: 'q' })], null);
    const v = stageView('image', st, { url: '/p.png', job: 'r' }, url);
    expect(v).toMatchObject({ src: '/p.png', preview: true, title: '实时预览', path: '' });
    expect(v.bar).toEqual({ visible: true, label: '采样 3/6', behind: '后面还有 1 张', width: '50%' });
    expect(stageView('image', st, { url: '/p.png', job: 'other' }, url).src).toBeNull();
  });
  it('a queued job: 排队中…', () => {
    const v = stageView('image', stageStateOf([], [job({ status: 'queued' })], null), null, url);
    expect(v.bar).toEqual({ visible: true, label: '排队中…', behind: '', width: '0%' });
  });
  it('a sound: the newest finished one while nothing waits; a discarded or gone one is skipped; kept ones play from the panel', () => {
    const done = (id: string, f: Partial<HttpJobFile>) => job({ id, status: 'done', files: [file({ filename: `${id}.wav`, ...f })] });
    const v = stageView('audio', stageStateOf([], [done('a', { verdict: 'discard' }), done('b', { gone: true }), done('c', { verdict: 'keep', kept: 'gen/c.wav' })], null), null, url);
    expect(v.src).toBe('/kept/c.wav');
    expect(v.caption).toBe('c.wav');
    expect(v.showCaption).toBe(true);
    expect(v.download).toEqual({ href: '/kept/c.wav', name: 'c.wav' });
    const w = stageView('audio', stageStateOf([], [done('d', {})], null), null, url);
    expect(w.src).toBe('/view/d.wav');
    expect(stageView('audio', stageStateOf([], [done('d', {})].map((j) => ({ ...j, status: 'running' as const })), null), null, url).src).toBeNull();
  });
  it('a waiting sound with no address yet: a note, no empty state, the text as caption', () => {
    const it = wait('gen/new/a.wav', { kind: 'audio', meta: { text: '你好' } });
    delete it.src;
    const v = stageView('audio', stageStateOf([it], [], 'gen/new/a.wav'), null, url);
    expect(v).toMatchObject({ src: null, showWait: true, showEmpty: false, caption: '你好', showCaption: true, download: null });
  });
});

describe('stripView', () => {
  const list = [wait('gen/new/a.png'), wait('gen/new/b.png', { meta: { prompt: 'hi' } })];
  it('hidden for one waiting file with nothing running', () => {
    expect(stripView('image', stageStateOf(list.slice(0, 1), [], null)).show).toBe(false);
    expect(stripView('image', stageStateOf(list.slice(0, 1), [job({ status: 'running' })], null)).show).toBe(true);
  });
  it('the tiles with the picked one on, and the running job\'s tile', () => {
    const v = stripView('image', stageStateOf(list, [job({ status: 'running', value: 1, max: 4 })], 'gen/new/b.png'));
    expect(v.tiles.map((t) => [t.title, t.on, t.alt])).toEqual([['待确认 1 / 2', false, 'a.png'], ['待确认 2 / 2', true, 'hi']]);
    expect(v.live).toEqual({ pressed: false, title: '看正在生成的这张', label: '生成中', pct: '25%' });
    expect(v.ariaLabel).toBe('待确认的图片');
    const s = stripView('audio', stageStateOf(list, [job({ status: 'queued' })], null));
    expect(s.live).toEqual({ pressed: true, title: '看正在生成的这个', label: '排队中', pct: '' });
  });
});

describe('reviewView', () => {
  it('hidden without a picked file', () => {
    expect(reviewView('image', stageStateOf([], [], null), modeById).visible).toBe(false);
  });
  it('the count, the time, the tag of a known mode, the button for all of them', () => {
    const j = job({ started: 1000, ended: 4400 });
    const list = [wait('gen/new/a.png', { meta: { mode: 't2i' }, job: j }), wait('gen/new/b.png')];
    const v = reviewView('image', stageStateOf(list, [], 'gen/new/a.png'), modeById);
    expect(v).toEqual({ visible: true, tag: { color: 'coral', label: '文生图' }, count: '待确认 1 / 2', note: '用时 3 秒 · 点图片可以放大', allVisible: true, allLabel: '2 张全部放入素材库' });
    const one = reviewView('audio', stageStateOf([wait('gen/new/c.wav', { meta: { mode: 'nope' } })], [], null), modeById);
    expect(one).toMatchObject({ tag: null, count: '待确认', note: '在上面听一听再决定', allVisible: false });
  });
});

describe('textOf', () => {
  it('the picked file\'s job, else the running one', () => {
    const j = job({ texts: { en: 'a' } });
    expect(textOf(stageStateOf([wait('p', { job: j })], [], 'p'), 'en')).toBe('a');
    expect(textOf(stageStateOf([], [job({ status: 'running', texts: { en: 'b' } })], null), 'en')).toBe('b');
    expect(textOf(stageStateOf([], [], null), 'en')).toBe('');
  });
});

describe('modeTagOf', () => {
  it('honey without a colour; an unknown mode is its id', () => {
    expect(modeTagOf(modeById, 'plain')).toEqual({ color: 'honey', label: '无色' });
    expect(modeTagOf(modeById, 'zz')).toEqual({ color: '', label: 'zz' });
    expect(modeTagOf(modeById, undefined)).toEqual({ color: '', label: '' });
  });
});

describe('jobRowView', () => {
  const ctx = (waiting: WaitingItem[], loaded = true, kind: 'image' | 'audio' = 'image') => ({ kind, waiting: new Map(waiting.map((w) => [w.path, w])), loaded, url, modeById });
  const done = (verdict?: 'keep' | 'discard') => job({ status: 'done', mode: 't2i', meta: { prompt: 'p' }, files: [file({ filename: 'a.png', ...(verdict ? { verdict } : {}) })] });
  it('a waiting picture: its thumbnail picks it on the stage', () => {
    const r = jobRowView(done(), ctx([wait('gen/new/a.png')]));
    expect(r).toMatchObject({ waiting: true, dropped: false, prompt: 'p', tag: { color: 'coral', label: '文生图' }, running: false });
    expect(r.thumb).toMatchObject({ type: 'image', src: '/t/gen/new/a.png', waiting: 'gen/new/a.png', title: '在上面看这张，决定要不要放入素材库' });
  });
  it('a kept picture enlarges, from the panel\'s thumbnail', () => {
    const r = jobRowView(done('keep'), ctx([]));
    expect(r.dropped).toBe(false);
    expect(r.thumb).toMatchObject({ type: 'image', src: '/view/a.png', waiting: '', title: '放大', again: '/view/a.png' });
    const k = done('keep');
    (k.files[0] as HttpJobFile).kept = 'gen/a.png';
    expect(jobRowView(k, ctx([])).thumb.src).toBe('/keptthumb/a.png');
  });
  it('dropped: discarded, or neither waiting nor decided once the panel\'s list is known', () => {
    expect(jobRowView(done('discard'), ctx([])).dropped).toBe(true);
    expect(jobRowView(done(), ctx([], true)).dropped).toBe(true);
    expect(jobRowView(done(), ctx([], false)).dropped).toBe(false);
    expect(jobRowView(done('discard'), ctx([])).thumb).toMatchObject({ type: 'icon', icon: '×' });
  });
  it('icons: ! for a failure, … while it runs', () => {
    expect(jobRowView(job({ status: 'error', error: 'x' }), ctx([])).thumb.icon).toBe('!');
    expect(jobRowView(job({ status: 'lost' }), ctx([])).thumb.icon).toBe('!');
    expect(jobRowView(job({ status: 'cancelled' }), ctx([])).thumb.icon).toBe('×');
    const q = jobRowView(job({ status: 'running', value: 1, max: 2 }), ctx([]));
    expect(q).toMatchObject({ running: true, width: '50%', statusText: '生成中 1/2' });
    expect(q.thumb.icon).toBe('…');
  });
  it('a sound plays from the waiting copy, else the kept one, else the machine', () => {
    const j = job({ status: 'done', files: [file({ filename: 'a.wav', kind: 'audio' })] });
    expect(jobRowView(j, ctx([wait('gen/new/a.wav', { src: '/w.wav' })], true, 'audio')).thumb).toMatchObject({ type: 'play', src: '/w.wav', again: '', title: '播放' });
    expect(jobRowView(j, ctx([], false, 'audio')).thumb).toMatchObject({ type: 'play', src: '/view/a.wav', again: '/view/a.wav' });
  });
  it('the mode comes from the job or its meta; the first 20 rows', () => {
    expect(jobRowView(job({ meta: { mode: 't2i' } }), ctx([])).tag.label).toBe('文生图');
    const many = Array.from({ length: 25 }, (_, i) => job({ id: `j${i}`, status: i === 0 ? 'running' : 'queued' }));
    expect(jobListView(many).list).toHaveLength(20);
    expect(jobListView(many).canClear).toBe(false);
    expect(jobListView([job({ status: 'error' })]).canClear).toBe(true);
  });
});
