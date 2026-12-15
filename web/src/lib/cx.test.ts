import { expect, test } from 'vitest';
import { cx } from './cx';

test('cx keeps the strings and drops the rest', () => {
  expect(cx('a', false, 'b', null, undefined, '', 'c')).toBe('a b c');
  expect(cx()).toBe('');
  const no = false as boolean;
  expect(cx(no && 'x')).toBe('');
});
