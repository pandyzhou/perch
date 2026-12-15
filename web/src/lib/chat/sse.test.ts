// The SSE line rules (static/runners.js `sseParser`): the same cases the old one handles, in Node. The old and the
// new parser are compared in the browser by e2e/web/cdp_chatrunner.mjs.
import { describe, expect, it } from 'vitest';
import { sseParser } from './sse';

type Ev = [string, string];
function parseAll(chunks: string[]): Ev[] {
  const out: Ev[] = [];
  const push = sseParser((n, d) => out.push([n, d]));
  chunks.forEach(push);
  return out;
}

describe('sseParser', () => {
  it('dispatches an event at its blank line, with LF', () => {
    expect(parseAll(['event: delta\ndata: {"c":"a"}\n\n'])).toEqual([['delta', '{"c":"a"}']]);
  });

  it('takes CR LF as a line end too', () => {
    expect(parseAll(['event: done\r\ndata: {}\r\n\r\n'])).toEqual([['done', '{}']]);
  });

  it('names an event without a name `message`', () => {
    expect(parseAll(['data: x\n\n'])).toEqual([['message', 'x']]);
  });

  it('joins several data lines with LF', () => {
    expect(parseAll(['data: a\ndata: b\ndata:c\n\n'])).toEqual([['message', 'a\nb\nc']]);
  });

  it('skips comment lines', () => {
    expect(parseAll([': keep-alive\n\nevent: x\n: note\ndata: 1\n\n'])).toEqual([['x', '1']]);
  });

  it('strips one leading space of a value, no more', () => {
    expect(parseAll(['data:  two\n\n'])).toEqual([['message', ' two']]);
    expect(parseAll(['event:x\ndata:y\n\n'])).toEqual([['x', 'y']]);
  });

  it('treats a line without a colon as a field with an empty value', () => {
    expect(parseAll(['data\n\n'])).toEqual([['message', '']]);
    expect(parseAll(['event\ndata: 1\n\n'])).toEqual([['message', '1']]);
  });

  it('ignores other fields', () => {
    expect(parseAll(['id: 7\nretry: 100\nfoo: bar\ndata: 1\n\n'])).toEqual([['message', '1']]);
  });

  it('dispatches nothing for an event without data, and forgets its name', () => {
    expect(parseAll(['event: x\n\ndata: 1\n\n'])).toEqual([['message', '1']]);
    expect(parseAll(['\n\n\n'])).toEqual([]);
  });

  it('does not dispatch an event the text ends in the middle of', () => {
    expect(parseAll(['event: x\ndata: 1\n'])).toEqual([]);
    expect(parseAll(['event: x\ndata: 1'])).toEqual([]);
    expect(parseAll(['event: x\ndata: 1\n\ndata: 2'])).toEqual([['x', '1']]);
  });

  it('is the same when the text is cut anywhere (one character at a time, CR LF too)', () => {
    const text = ': hi\r\nevent: start\r\ndata: {"a":1}\r\n\r\nevent: delta\ndata: l1\ndata: l2\n\ndata: z\n\n';
    const whole = parseAll([text]);
    expect(whole).toEqual([['start', '{"a":1}'], ['delta', 'l1\nl2'], ['message', 'z']]);
    expect(parseAll(text.split(''))).toEqual(whole);
    for (let i = 1; i < text.length; i += 1) expect(parseAll([text.slice(0, i), text.slice(i)])).toEqual(whole);
  });

  it('keeps a CR that is not before a LF', () => {
    expect(parseAll(['data: a\rb\n\n'])).toEqual([['message', 'a\rb']]);
  });

  it('reads a data line that has a colon in its value', () => {
    expect(parseAll(['data: {"k":"v:w"}\n\n'])).toEqual([['message', '{"k":"v:w"}']]);
  });
});
