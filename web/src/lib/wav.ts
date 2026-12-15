// A recording as a WAV file (static/components.js: encodeWav, blobToWav). What the browser records (webm/opus, mp4/aac...) is decoded,
// mixed down to one channel and written as 16-bit PCM, which every service the sound input feeds can read.

/** 16-bit PCM mono WAV (44-byte header) of float samples in -1..1. */
export function encodeWav(samples: ArrayLike<number>, rate: number): ArrayBuffer {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string): void => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) {
    const x = Math.max(-1, Math.min(1, samples[i] as number));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return buf;
}

/** How many samples are kept: all of them, or at most `maxSeconds` of them (no limit for 0 or none). */
export function keptLength(length: number, rate: number, maxSeconds?: number): number {
  return maxSeconds ? Math.min(length, Math.floor(maxSeconds * rate)) : length;
}

/** The channels averaged into one, the first `n` samples (no channel: silence). */
export function mixToMono(chans: ReadonlyArray<ArrayLike<number>>, n: number): Float32Array {
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    for (let c = 0; c < chans.length; c += 1) sum += (chans[c] as ArrayLike<number>)[i] as number;
    mono[i] = sum / chans.length;
  }
  return mono;
}

/** What the browser recorded as a mono WAV: the file, its length in seconds and its sample rate. */
export async function blobToWav(blob: Blob, maxSeconds?: number): Promise<{ wav: Blob; seconds: number; rate: number }> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    ctx.close().catch(() => undefined);
  }
  const rate = decoded.sampleRate;
  const chans: Float32Array[] = [];
  for (let c = 0; c < decoded.numberOfChannels; c += 1) chans.push(decoded.getChannelData(c));
  const n = keptLength(decoded.length, rate, maxSeconds);
  const mono = mixToMono(chans, n);
  return { wav: new Blob([encodeWav(mono, rate)], { type: 'audio/wav' }), seconds: n / rate, rate };
}
