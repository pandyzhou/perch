import { describe, expect, it } from 'vitest';
import { encodeWav, keptLength, mixToMono } from './wav';

const ascii = (v: DataView, o: number, n: number): string => String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)));

describe('encodeWav', () => {
  const v = new DataView(encodeWav([0, 0.5, -0.5, 1, -1, 2], 12345));
  it('writes a PCM mono 16-bit header with the right sizes', () => {
    expect(ascii(v, 0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 12);
    expect(ascii(v, 8, 4)).toBe('WAVE');
    expect(ascii(v, 12, 4)).toBe('fmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(12345);
    expect(v.getUint32(28, true)).toBe(24690);
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint16(34, true)).toBe(16);
    expect(ascii(v, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(12);
    expect(v.byteLength).toBe(56);
  });
  it('scales the samples and clips what is outside -1..1', () => {
    const s = [0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true));
    expect(s).toEqual([0, 16383, -16384, 32767, -32768, 32767]);
  });
  it('an empty recording is a header alone', () => {
    const e = new DataView(encodeWav([], 8000));
    expect(e.byteLength).toBe(44);
    expect(e.getUint32(4, true)).toBe(36);
    expect(e.getUint32(40, true)).toBe(0);
  });
});

describe('the conversion', () => {
  it('keeps at most maxSeconds of samples, all of them without a limit', () => {
    expect(keptLength(48000, 8000, 3)).toBe(24000);
    expect(keptLength(8000, 8000, 3)).toBe(8000);
    expect(keptLength(12345, 8000, 1.5)).toBe(12000);
    expect(keptLength(5000, 8000)).toBe(5000);
    expect(keptLength(5000, 8000, 0)).toBe(5000);
  });
  it('mixes the channels into their mean', () => {
    const m = mixToMono([Float32Array.from([1, 0, -1]), Float32Array.from([0, 0.5, -1])], 3);
    expect(Array.from(m)).toEqual([0.5, 0.25, -1]);
  });
  it('takes the first n samples only; one channel is itself', () => {
    expect(Array.from(mixToMono([Float32Array.from([0.25, 0.5, 0.75])], 2))).toEqual([0.25, 0.5]);
  });
});
