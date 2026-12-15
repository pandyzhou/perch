import { describe, expect, it, vi } from 'vitest';
import type { MdStream } from './markdown';
import { renderSafe, streamSafe, type MdLike } from './safeMarkdown';

interface Box {
  shown: unknown[];
  replaceChildren(...nodes: Node[]): void;
}
const box = (): Box => ({
  shown: [],
  replaceChildren(...nodes) {
    this.shown = nodes;
  },
});
const plain = (t: string): Node => ({ plain: t }) as unknown as Node;
const okNode = { ok: true } as unknown as Node;

/** A renderer that throws for the text 'bad' (in `render`, and in the frame of a stream, through `onError`). */
function fake(): MdLike<Box> & { frame: Array<() => void> } {
  const frame: Array<() => void> = [];
  return {
    frame,
    render(text) {
      if (text === 'bad') throw new TypeError('boom');
      return okNode;
    },
    stream(b, onError): MdStream {
      let latest = '';
      const draw = (): void => {
        try {
          if (latest === 'bad') throw new TypeError('boom');
          b.replaceChildren(okNode);
        } catch (e) {
          if (!onError) throw e;
          onError(e);
        }
      };
      return {
        update(t) {
          latest = String(t);
          frame.push(draw);
        },
        done() {
          draw();
        },
      };
    },
  };
}

describe('renderSafe', () => {
  it('returns what the renderer gives', () => {
    const log = vi.fn();
    expect(renderSafe(fake(), 'fine', { log, plain })).toBe(okNode);
    expect(log).not.toHaveBeenCalled();
  });
  it('falls back to the text as plain text, with one console message', () => {
    const log = vi.fn();
    expect(renderSafe(fake(), 'bad', { log, plain })).toEqual({ plain: 'bad' });
    expect(log).toHaveBeenCalledTimes(1);
  });
  it('writes to console.error by default', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderSafe(fake(), 'bad', { plain });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe('streamSafe', () => {
  it('passes updates through while the renderer works', () => {
    const b = box();
    const log = vi.fn();
    const s = streamSafe(fake(), b, { log, plain });
    s.update('fine');
    s.done();
    expect(b.shown).toEqual([okNode]);
    expect(log).not.toHaveBeenCalled();
  });
  it('shows plain text when the renderer throws in done, logs once, and keeps showing the latest text', () => {
    const b = box();
    const log = vi.fn();
    const s = streamSafe(fake(), b, { log, plain });
    s.update('bad');
    s.done();
    expect(b.shown).toEqual([{ plain: 'bad' }]);
    s.update('later text');
    s.done();
    expect(b.shown).toEqual([{ plain: 'later text' }]);
    expect(log).toHaveBeenCalledTimes(1);
  });
  it('catches a throw in the frame the renderer draws in', () => {
    const b = box();
    const log = vi.fn();
    const md = fake();
    const s = streamSafe(md, b, { log, plain });
    s.update('bad');
    expect(() => md.frame.forEach((f) => f())).not.toThrow();
    expect(b.shown).toEqual([{ plain: 'bad' }]);
    expect(log).toHaveBeenCalledTimes(1);
  });
  it('catches a throw of update itself', () => {
    const b = box();
    const log = vi.fn();
    const md: MdLike<Box> = {
      render: () => okNode,
      stream: () => ({
        update() {
          throw new Error('x');
        },
        done() {},
      }),
    };
    const s = streamSafe(md, b, { log, plain });
    expect(() => s.update('abc')).not.toThrow();
    expect(b.shown).toEqual([{ plain: 'abc' }]);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
