import { expect, test } from 'vitest';
import {
  HTTP_BODY_MAX,
  POLL_MAX,
  POLL_MIN,
  RETRY_MAX,
  checkRequest,
  fileEntry,
  pollDelay,
  pollOf,
  readFollowing,
  resolvePath,
  retryDelay,
  shapeAnswer,
} from './request';

const ORIGIN = 'https://panel.example';
const BASE = '/p/default/grab-1/tts';
const bug = (d: string): Error => new Error(`bug: ${d}`);
const resolve = (p: unknown): string => resolvePath(BASE, p, ORIGIN, bug);
const refused = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return '';
};

test('a path stays on this origin and under the plugin\'s address', () => {
  expect(resolve('/jobs')).toBe('/p/default/grab-1/tts/jobs');
  expect(resolve('/jobs?a=1&b=2')).toBe('/p/default/grab-1/tts/jobs?a=1&b=2');
  expect(refused(() => resolve('jobs'))).toBe('bug: path「jobs」要以 / 开头');
  expect(refused(() => resolve(5))).toBe('bug: path「5」要以 / 开头');
  expect(refused(() => resolve('/../../api/me'))).toBe('bug: path「/../../api/me」超出了插件自己的地址');
  expect(refused(() => resolve('//evil.example/x'))).toBe('');
  expect(resolve('//evil.example/x')).toBe('/p/default/grab-1/tts//evil.example/x');
});

test('which headers pass: Accept and X- names, at most 10', () => {
  const ok = checkRequest({ path: '/jobs', headers: { Accept: 'a/b', 'X-Test': 1, 'x-lower': 'v' } }, resolve, bug);
  expect(ok.headers).toEqual({ Accept: 'a/b', 'X-Test': '1', 'x-lower': 'v' });
  expect(ok.method).toBe('POST');
  expect(refused(() => checkRequest({ path: '/jobs', headers: { Cookie: 'x' } }, resolve, bug))).toBe(
    'bug: headers 里的「Cookie」不能用：只能是 Accept 和以 X- 开头的名字',
  );
  const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`X-${i}`, 'v']));
  expect(refused(() => checkRequest({ path: '/jobs', headers: eleven }, resolve, bug))).toBe('bug: headers 最多 10 个，写成 {名字: 值}');
  expect(refused(() => checkRequest({ path: '/jobs', headers: [1] }, resolve, bug))).toBe('bug: headers 最多 10 个，写成 {名字: 值}');
});

test('the method, the body and the request itself are checked', () => {
  expect(refused(() => checkRequest(null, resolve, bug))).toBe('bug: request 应该是 {method, path, json | form}');
  expect(refused(() => checkRequest({ method: 'patch', path: '/x' }, resolve, bug))).toBe('bug: method 只能是 GET、POST、PUT、DELETE');
  expect(checkRequest({ method: 'put', path: '/x' }, resolve, bug).method).toBe('PUT');
  expect(refused(() => checkRequest({ path: '/x', json: {}, form: {} }, resolve, bug))).toBe('bug: json 和 form 只能写一个');
  expect(refused(() => checkRequest({ method: 'GET', path: '/x', json: {} }, resolve, bug))).toBe('bug: GET 不能带内容');
  expect(refused(() => checkRequest({ method: 'DELETE', path: '/x', form: {} }, resolve, bug))).toBe('bug: DELETE 不能带内容');
  expect(refused(() => checkRequest({ path: '/x', form: 'a' }, resolve, bug))).toBe('bug: form 应该是 {字段: 值}');
  expect(HTTP_BODY_MAX).toBe(50 * 1024 * 1024);
});

test('the poll delay is kept between 250 and 10000 ms, 1000 when it is no number', () => {
  expect([POLL_MIN, POLL_MAX]).toEqual([250, 10000]);
  expect(pollDelay(100)).toBe(250);
  expect(pollDelay(250)).toBe(250);
  expect(pollDelay(1234)).toBe(1234);
  expect(pollDelay(10000)).toBe(10000);
  expect(pollDelay(99999)).toBe(10000);
  expect(pollDelay(undefined)).toBe(1000);
  expect(pollDelay('abc')).toBe(1000);
  expect(pollDelay(null)).toBe(250);
  expect(pollDelay('2500')).toBe(2500);
});

test('the retry backoff is 1 s, doubling up to 30 s', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  expect(RETRY_MAX).toBe(30000);
});

test('what parse returns while the job runs: poll, cancel, state and queue', () => {
  const f = readFollowing({ done: false, poll: { path: '/jobs/1', after_ms: 50, state: { job: 1 } }, cancel: { method: 'post', path: '/jobs/1/cancel' }, queue: '2' }, resolve, bug);
  expect(f).toEqual({ poll: { method: 'GET', path: '/jobs/1', after_ms: 250, state: { job: 1 } }, cancel: { method: 'POST', path: '/jobs/1/cancel' }, queue: 2 });
  expect(Object.keys(f.poll)).toEqual(['method', 'path', 'after_ms', 'state']);
  expect(readFollowing({ poll: { path: '/a' }, queue: 'x' }, resolve, bug)).toEqual({ poll: { method: 'GET', path: '/a', after_ms: 1000 }, cancel: null, queue: 0 });
  expect(refused(() => readFollowing({}, resolve, bug))).toBe('bug: poll 应该是 {method, path}');
  expect(refused(() => readFollowing({ poll: { path: '/a', after_ms: 1, method: 'PATCH' } }, resolve, bug))).toBe('bug: poll.method 只能是 GET、POST、PUT、DELETE');
  expect(refused(() => readFollowing({ poll: { path: '/a', state: 'x'.repeat(4095) } }, resolve, bug))).toBe('bug: poll.state 超过了 4 KB');
  expect(refused(() => readFollowing({ poll: { path: '/a', state: 'x'.repeat(4094) } }, resolve, bug))).toBe('');
  expect(refused(() => readFollowing({ poll: { path: '/../x' } }, resolve, bug))).toContain('超出了插件自己的地址');
  expect(refused(() => readFollowing({ poll: { path: '/a' }, cancel: 5 }, resolve, bug))).toBe('bug: cancel 应该是 {method, path}');
  expect(pollOf({ path: '/z' }, resolve, bug, 'poll')).toEqual({ method: 'GET', path: '/z' });
});

test('a file of a done result: a path among the outputs, no .., a kind', () => {
  expect(fileEntry({ kind: 'audio', file: '/gen/new/a.wav' }, bug)).toEqual({ kind: 'audio', filename: 'a.wav', subfolder: 'gen/new', type: 'output' });
  expect(fileEntry({ file: 'b.mp4' }, bug)).toEqual({ kind: 'video', filename: 'b.mp4', subfolder: '', type: 'output' });
  expect(fileEntry({ file: 'x.bin' }, bug).kind).toBe('audio');
  expect(fileEntry({ kind: 'text', file: 'x.png' }, bug).kind).toBe('image');
  const msg = 'bug: parse() 的 files 里每个要是 {kind, file}，file 是服务保存的路径';
  expect(refused(() => fileEntry({ file: '../x.wav' }, bug))).toBe(msg);
  expect(refused(() => fileEntry({ file: 'a/../x.wav' }, bug))).toBe(msg);
  expect(refused(() => fileEntry('x.wav', bug))).toBe(msg);
  expect(refused(() => fileEntry({ file: '' }, bug))).toBe(msg);
});

test('an answer: JSON when the type says so and it is small, else text cut at 1 MB', () => {
  expect(shapeAnswer(200, { 'content-type': 'application/json' }, '{"a":1}')).toEqual({ status: 200, headers: { 'content-type': 'application/json' }, json: { a: 1 } });
  expect(shapeAnswer(200, { 'content-type': 'application/json' }, '').json).toBeNull();
  expect(shapeAnswer(200, { 'content-type': 'application/json' }, '{bad')).toEqual({ status: 200, headers: { 'content-type': 'application/json' }, text: '{bad' });
  expect(shapeAnswer(200, { 'content-type': 'text/plain' }, '{"a":1}').text).toBe('{"a":1}');
  expect(shapeAnswer(200, {}, 'x'.repeat(1024 * 1024 + 5)).text?.length).toBe(1024 * 1024);
  const big = `"${'x'.repeat(4 * 1024 * 1024)}"`;
  expect(shapeAnswer(200, { 'content-type': 'application/json' }, big).json).toBeUndefined();
});
