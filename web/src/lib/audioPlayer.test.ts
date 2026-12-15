import { describe, expect, it } from 'vitest';
import { fmtClock, playFailed } from './audioPlayer';

describe('fmtClock', () => {
  it('writes minutes and two-digit seconds', () => {
    expect(fmtClock(0)).toBe('0:00');
    expect(fmtClock(6)).toBe('0:06');
    expect(fmtClock(65)).toBe('1:05');
    expect(fmtClock(600)).toBe('10:00');
  });
  it('rounds to the second', () => {
    expect(fmtClock(1.6)).toBe('0:02');
    expect(fmtClock(59.4)).toBe('0:59');
    expect(fmtClock(59.6)).toBe('1:00');
  });
  it('is empty while the length is unknown', () => {
    expect(fmtClock(NaN)).toBe('');
    expect(fmtClock(Infinity)).toBe('');
    expect(fmtClock(-1)).toBe('');
  });
});

describe('playFailed', () => {
  it('ignores a play() that a pause cut short', () => {
    expect(playFailed({ name: 'AbortError' })).toBe(false);
    expect(playFailed({ name: 'NotSupportedError' })).toBe(true);
    expect(playFailed(undefined)).toBe(true);
  });
});
