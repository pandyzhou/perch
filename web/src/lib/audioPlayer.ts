// One sound at a time in the whole panel, and the clock of a length (the old PageParts.audio.trackPlaying and fmtClock of
// static/components.js). Nothing here knows the 素材库: the plugin pages' audio parts use it as well.

/** 1:05 for a length in seconds ('' while unknown). */
export function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

let playing: HTMLAudioElement | null = null;

/** Starting `a` pauses the sound that played. Returns the function that stops tracking it. */
export function trackPlaying(a: HTMLAudioElement): () => void {
  const onPlay = (): void => {
    if (playing && playing !== a) playing.pause();
    playing = a;
  };
  a.addEventListener('play', onPlay);
  return () => {
    a.removeEventListener('play', onPlay);
    if (playing === a) playing = null;
  };
}

/** A play() cut short by a pause is no error; a file the browser cannot decode is. */
export const playFailed = (e: unknown): boolean => !(e && typeof e === 'object' && (e as { name?: unknown }).name === 'AbortError');
