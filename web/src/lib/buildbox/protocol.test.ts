// The parts of the build box's parent side that need no DOM: classifying what the frame sends, the shape of the
// errors and the size checks. The frame, the timers and the sandbox are checked in the browser against the old
// BuildBox: e2e/web/cdp_buildbox.mjs.
import { describe, expect, it } from 'vitest';
import {
  callError,
  callErrorFromLoad,
  checkArgs,
  checkResult,
  loadFail,
  MAX_ARGS,
  MAX_SOURCE,
  parseFromFrame,
  sourceTooBig,
  toBuildError,
} from './protocol';

describe('callError and loadFail', () => {
  it('make the shapes the old code made', () => {
    expect(callError('crash', 'x')).toEqual({ kind: 'crash', message: 'x', input: undefined, line: 0, column: 0 });
    expect(Object.keys(callError('size', 'x', 3, 4))).toEqual(['kind', 'message', 'input', 'line', 'column']);
    expect(callError('size', 'x', 3, 4)).toMatchObject({ line: 3, column: 4 });
    expect(loadFail('size', 'big')).toEqual({ ok: false, error: { kind: 'size', message: 'big', line: 0, column: 0 } });
  });
});

describe('parseFromFrame', () => {
  it('accepts ready, with the truthiness of worker', () => {
    expect(parseFromFrame({ t: 'ready', worker: true })).toEqual({ t: 'ready', worker: true });
    expect(parseFromFrame({ t: 'ready', worker: false })).toEqual({ t: 'ready', worker: false });
    expect(parseFromFrame({ t: 'ready' })).toEqual({ t: 'ready', worker: false });
  });
  it('accepts a finished load, either way', () => {
    expect(parseFromFrame({ t: 'loaded', key: 'k', ok: true, fns: ['build', 'parse'] })).toEqual({
      t: 'loaded',
      key: 'k',
      result: { ok: true, fns: ['build', 'parse'] },
    });
    const error = { kind: 'load', message: 'SyntaxError: x', line: 3, column: 9 };
    expect(parseFromFrame({ t: 'loaded', key: 'k', ok: false, error })).toEqual({ t: 'loaded', key: 'k', result: { ok: false, error } });
  });
  it('accepts a result, either way, and keeps what the error carries', () => {
    expect(parseFromFrame({ t: 'result', id: 4, ok: true, value: { a: [1] } })).toEqual({ t: 'result', id: 4, ok: true, value: { a: [1] } });
    expect(parseFromFrame({ t: 'result', id: 4, ok: true, value: undefined })).toEqual({ t: 'result', id: 4, ok: true, value: undefined });
    const error = { kind: 'user', message: 'm', input: 'text', line: 0, column: 0 };
    expect(parseFromFrame({ t: 'result', id: 4, ok: false, error })).toEqual({ t: 'result', id: 4, ok: false, error });
    const withStack = { kind: 'error', message: 'Error: x', stack: 'at build.js:1:1', line: 2, column: 5 };
    expect(parseFromFrame({ t: 'result', id: 1, ok: false, error: withStack })).toEqual({ t: 'result', id: 1, ok: false, error: withStack });
  });
  it('ignores what is not a message of the protocol', () => {
    for (const v of [null, undefined, 0, 1, 'ready', true, [], [{ t: 'ready' }], {}, { t: 'nope' }, { t: 7 }, { t: 'call', id: 1 }, { t: 'kill', id: 1 }]) {
      expect(parseFromFrame(v)).toBeNull();
    }
  });
  it('ignores a load or result without its key or id', () => {
    expect(parseFromFrame({ t: 'loaded', ok: true, fns: [] })).toBeNull();
    expect(parseFromFrame({ t: 'loaded', key: 5, ok: true, fns: [] })).toBeNull();
    expect(parseFromFrame({ t: 'result', ok: true, value: 1 })).toBeNull();
    expect(parseFromFrame({ t: 'result', id: '1', ok: true, value: 1 })).toBeNull();
  });
  it('turns a damaged fns list or error into something safe', () => {
    expect(parseFromFrame({ t: 'loaded', key: 'k', ok: true, fns: 'build' })).toMatchObject({ result: { ok: true, fns: [] } });
    expect(parseFromFrame({ t: 'loaded', key: 'k', ok: true, fns: ['a', 1, null, 'b'] })).toMatchObject({ result: { fns: ['a', 'b'] } });
    const r = parseFromFrame({ t: 'loaded', key: 'k', ok: false });
    expect(r).toMatchObject({ result: { ok: false, error: { kind: 'crash', line: 0, column: 0 } } });
    expect(parseFromFrame({ t: 'result', id: 1, ok: false, error: null })).toMatchObject({ ok: false, error: { kind: 'crash' } });
  });
});

describe('toBuildError', () => {
  it('keeps an object whole and only types the four fields', () => {
    const e = toBuildError({ kind: 'user', message: 'm', input: { a: 1 }, line: 1, column: 2 });
    expect(e).toEqual({ kind: 'user', message: 'm', input: { a: 1 }, line: 1, column: 2 });
    expect(toBuildError({ kind: 7, message: undefined, line: 'x' })).toEqual({ kind: 'crash', message: '', line: 0, column: 0 });
  });
  it('does not take __proto__ from the message as its prototype', () => {
    const hostile = JSON.parse('{"kind":"error","message":"m","__proto__":{"polluted":true},"line":0,"column":0}') as unknown;
    const e = toBuildError(hostile);
    expect(Object.getPrototypeOf(e)).toBe(Object.prototype);
    expect((e as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('checkArgs', () => {
  it('lets JSON data through, also undefined', () => {
    expect(checkArgs(undefined)).toBeNull();
    expect(checkArgs([{ mode: 'x', values: { a: 'b' } }, 1, null])).toBeNull();
    expect(checkArgs('a'.repeat(1000))).toBeNull();
  });
  it('refuses what is not JSON data', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(checkArgs(circular)).toMatchObject({ kind: 'size', message: '参数不是 JSON 数据' });
    expect(checkArgs([BigInt(1)])).toMatchObject({ kind: 'size', message: '参数不是 JSON 数据' });
  });
  it('refuses more than 4 MB of JSON', () => {
    expect(checkArgs('a'.repeat(MAX_ARGS - 2))).toBeNull();
    expect(checkArgs('a'.repeat(MAX_ARGS - 1))).toMatchObject({ kind: 'size', message: '参数超过 4 MB' });
  });
});

describe('sourceTooBig', () => {
  it('counts UTF-8 bytes against 512 KB', () => {
    expect(sourceTooBig('a'.repeat(MAX_SOURCE))).toBe(false);
    expect(sourceTooBig('a'.repeat(MAX_SOURCE + 1))).toBe(true);
    expect(sourceTooBig('好'.repeat(Math.floor(MAX_SOURCE / 3)))).toBe(false);
    expect(sourceTooBig('好'.repeat(Math.floor(MAX_SOURCE / 3) + 1))).toBe(true);
  });
});

describe('callErrorFromLoad', () => {
  it('keeps missing, unsupported and size, and calls everything else a crash', () => {
    for (const k of ['missing', 'unsupported', 'size']) expect(callErrorFromLoad({ kind: k, message: 'm', line: 0, column: 0 }).kind).toBe(k);
    for (const k of ['load', 'crash', 'timeout', 'whatever']) expect(callErrorFromLoad({ kind: k, message: 'm', line: 2, column: 3 })).toEqual({ kind: 'crash', message: 'm', input: undefined, line: 2, column: 3 });
  });
});

describe('checkResult', () => {
  it('is null for a good load', () => {
    expect(checkResult({ ok: true, fns: [] })).toBeNull();
  });
  it('gives line, column and message, and marks an unsupported browser', () => {
    expect(checkResult({ ok: false, error: { kind: 'load', message: 'SyntaxError', line: 7, column: 3 } })).toEqual({ line: 7, column: 3, message: 'SyntaxError' });
    expect(checkResult(loadFail('unsupported', 'x'))).toEqual({ line: 0, column: 0, message: 'x', unsupported: true });
  });
});
