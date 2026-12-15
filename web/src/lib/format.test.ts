import { expect, test } from 'vitest';
import { cliVersionText, fmtDuration, fmtNear, fmtTime } from './format';

test('fmtDuration', () => {
  expect(fmtDuration(7)).toBe('7 秒');
  expect(fmtDuration(200)).toBe('3 分 20 秒');
  expect(fmtDuration(3900)).toBe('1 小时 5 分');
  expect(fmtDuration(-5)).toBe('0 秒');
  expect(fmtDuration(59.6)).toBe('1 分 0 秒');
});

test('fmtTime is a dash without a moment', () => {
  expect(fmtTime(0)).toBe('-');
  expect(fmtTime(null)).toBe('-');
  expect(fmtTime(1_700_000_000_000)).not.toBe('-');
});

test('fmtNear says today, yesterday or the date', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
  const at = (d: number, h: number, m: number, s = 0): number => new Date(2026, 11, d, h, m, s).getTime();
  expect(fmtNear(at(15, 9, 5), { now })).toBe('09:05');
  expect(fmtNear(at(15, 9, 5, 7), { now, seconds: true })).toBe('09:05:07');
  expect(fmtNear(at(15, 9, 5), { now, today: true })).toBe('今天 09:05');
  expect(fmtNear(at(14, 23, 59), { now })).toBe('昨天 23:59');
  expect(fmtNear(at(9, 8, 0), { now })).toBe('12/9 08:00');
});

test('cliVersionText', () => {
  expect(cliVersionText('0.8.1')).toBe('· colab 0.8.1');
  expect(cliVersionText('')).toBe('');
  expect(cliVersionText(undefined)).toBe('');
});
