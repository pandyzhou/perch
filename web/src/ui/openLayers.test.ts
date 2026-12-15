import { expect, test, vi } from 'vitest';
import { openPop, openSelect } from './openLayers';

test('opening a dropdown closes the other dropdowns, not itself', () => {
  const a = vi.fn();
  const b = vi.fn();
  openSelect(a);
  openSelect(b);
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).not.toHaveBeenCalled();
});

test('a dropdown that closed by itself is not closed again', () => {
  const a = vi.fn();
  const release = openSelect(a);
  release();
  openSelect(vi.fn());
  expect(a).not.toHaveBeenCalled();
});

test('opening a popover closes the other popovers and every dropdown', () => {
  const s = vi.fn();
  const p1 = vi.fn();
  const p2 = vi.fn();
  openSelect(s);
  openPop(p1);
  expect(s).toHaveBeenCalledTimes(1);
  openPop(p2);
  expect(p1).toHaveBeenCalledTimes(1);
  expect(p2).not.toHaveBeenCalled();
});

test('opening a dropdown leaves the popovers open', () => {
  const p = vi.fn();
  openPop(p);
  openSelect(vi.fn());
  expect(p).not.toHaveBeenCalled();
});
