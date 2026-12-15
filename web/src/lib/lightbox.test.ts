import { describe, expect, it } from 'vitest';
import {
  actionWeight, altText, indexAfterDrop, keyLevel, maxLevel, menuPlace, menuStop, metaLine, nameLine, orderActions, secondaryLevel, tabStop, wheelTurn, zoomWords,
} from './lightbox';

describe('the panel lines', () => {
  it('puts size, note, date and bytes in one line', () => {
    const t = 1_700_000_000;
    expect(metaLine({ width: 880, height: 1184, note: 'n', mtime: t, size: 2048 })).toBe(`880 × 1184 · n · ${new Date(t * 1000).toLocaleString()} · 2 KB`);
    expect(metaLine({})).toBe('');
    expect(metaLine({ width: 10 })).toBe('');
  });
  it('joins where and name', () => {
    expect(nameLine({ where: '上传的', name: 'a.png' })).toBe('上传的 · a.png');
    expect(nameLine({ name: 'a.png' })).toBe('a.png');
    expect(nameLine({})).toBe('');
  });
  it('takes the prompt as alt text, else the name', () => {
    expect(altText({ params: { prompt: 'x'.repeat(200) }, name: 'n' })?.length).toBe(120);
    expect(altText({ params: { prompt: '' }, name: 'n' })).toBe('n');
    expect(altText({ params: null, name: 'n' })).toBe('n');
  });
});

describe('the row of buttons', () => {
  it('weighs primary, the others, the sends, danger', () => {
    expect(actionWeight({ cls: 'small primary' })).toBe(0);
    expect(actionWeight({ cls: 'small' })).toBe(1);
    expect(actionWeight({ cls: 'small', send: true })).toBe(2);
    expect(actionWeight({ cls: 'small danger' })).toBe(3);
    expect(actionWeight({}, true)).toBe(2);
  });
  it('orders them as fillActions did', () => {
    const a = { cls: 'small danger', n: 'del' };
    const b = { cls: 'small', send: true, n: 's1' };
    const c = { cls: 'small', send: true, n: 's2' };
    const d = { cls: 'small primary', n: 'reuse' };
    const e = { cls: undefined, n: 'dl' };
    const more = { cls: 'small', n: 'more' };
    expect(orderActions([e, a, b, c, d], more).map((x) => x.node.n)).toEqual(['reuse', 'dl', 'more', 'del']);
    expect(orderActions([e, a, b, d], null).map((x) => x.node.n)).toEqual(['reuse', 'dl', 's1', 'del']);
  });
});

describe('the menu', () => {
  it('goes above its button, else below, inside the window', () => {
    expect(menuPlace({ left: 100, top: 500, bottom: 530 }, 200, 100, 1000, 800)).toEqual({ left: 100, top: 392 });
    expect(menuPlace({ left: 950, top: 20, bottom: 50 }, 200, 100, 1000, 800)).toEqual({ left: 792, top: 58 });
    expect(menuPlace({ left: 2, top: 20, bottom: 50 }, 200, 900, 1000, 800)).toEqual({ left: 8, top: 8 });
  });
  it('moves in the menu around its ends', () => {
    expect(menuStop(-1, 3, true)).toBe(0);
    expect(menuStop(-1, 3, false)).toBe(2);
    expect(menuStop(2, 3, true)).toBe(0);
    expect(menuStop(0, 3, false)).toBe(2);
  });
  it('moves Tab around the view', () => {
    expect(tabStop(-1, 4, false)).toBe(0);
    expect(tabStop(3, 4, false)).toBe(0);
    expect(tabStop(0, 4, true)).toBe(3);
    expect(tabStop(-1, 4, true)).toBe(3);
  });
});

describe('zoom', () => {
  it('goes to full size, or twice that for a picture that nearly fits', () => {
    expect(secondaryLevel(0.5)).toBe(1);
    expect(secondaryLevel(0.8)).toBe(1);
    expect(secondaryLevel(1)).toBe(2);
  });
  it('stops at four times, and at 8192 pixels', () => {
    expect(maxLevel(1, { x: 100, y: 100 })).toBe(4);
    expect(maxLevel(2, { x: 100, y: 100 })).toBe(8);
    expect(maxLevel(1, { x: 4096, y: 1000 })).toBe(2);
    expect(maxLevel(1, { x: 20000, y: 1000 })).toBe(1);
  });
  it('turns the wheel into a factor by its unit', () => {
    expect(wheelTurn(-200, 0)).toBeCloseTo(0.4);
    expect(wheelTurn(-2, 1)).toBeCloseTo(0.1);
    expect(wheelTurn(-1, 2)).toBe(1);
  });
  it('reads the keys', () => {
    expect(keyLevel('+', 1, 0.5)).toBe(1.25);
    expect(keyLevel('=', 2, 0.5)).toBe(2.5);
    expect(keyLevel('-', 1, 0.5)).toBeCloseTo(0.8);
    expect(keyLevel('0', 3, 0.5)).toBe(0.5);
    expect(keyLevel('a', 1, 1)).toBeNull();
  });
  it('words the button', () => {
    expect(zoomWords(0.46, true, 1)).toEqual({
      text: '46%', hint: '放大到 100%', title: '点一下放大到 100%；双击图片、滚轮或双指也能缩放', label: '缩放 46%，点一下放大到 100%',
    });
    expect(zoomWords(1, false, 1).title).toBe('点一下缩回到适应大小；按住图片可以拖动');
  });
});

describe('a dropped item', () => {
  it('keeps the shown one, or takes the next, or the last', () => {
    expect(indexAfterDrop(1, 4, 0)).toBe(0);
    expect(indexAfterDrop(1, 4, -1)).toBe(1);
    expect(indexAfterDrop(3, 3, -1)).toBe(2);
  });
});
