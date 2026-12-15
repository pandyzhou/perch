import { useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { playFailed } from '../lib/audioPlayer';
import { toast } from '../store/panel';

/**
 * The ▶ / ❚❚ button of an <audio> (the old `playButton` of PageParts.audio): a round mint button, honey while the sound plays.
 * `audio` is the element (null before it exists); `label` follows the word in the aria-label (the sound's name).
 */
export function PlayButton({ audio, label, className }: { audio: HTMLAudioElement | null; label?: string; className?: string }) {
  const [paused, setPaused] = useState(true);
  useEffect(() => {
    if (!audio) return undefined;
    const sync = (): void => { setPaused(audio.paused); };
    sync();
    const events = ['play', 'pause', 'ended'];
    events.forEach((ev) => { audio.addEventListener(ev, sync); });
    return () => { events.forEach((ev) => { audio.removeEventListener(ev, sync); }); };
  }, [audio]);
  const title = paused ? '播放' : '暂停';
  return (
    <button
      type="button"
      data-part="audio-play"
      data-on={paused ? undefined : 'true'}
      title={title}
      aria-label={label ? `${title} ${label}` : title}
      onClick={(e) => {
        e.stopPropagation();
        if (!audio) return;
        if (audio.paused) audio.play().catch((x: unknown) => { if (playFailed(x)) toast('这段声音放不出来', 'error'); });
        else audio.pause();
      }}
      className={cx(
        'gen-audio-play flex-none inline-grid place-content-center w-9 h-9 p-0 rounded-full border-3 border-ink text-on-accent',
        'text-[14px] font-bold leading-none tracking-[0] cursor-pointer shadow-[2px_2px_0_var(--shadow-ink)]',
        'transition-[background-color,color,box-shadow,translate] duration-150',
        'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-hard-lg',
        'enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none',
        paused ? 'bg-mint' : 'on bg-honey',
        className,
      )}
    >
      {paused ? '▶' : '❚❚'}
    </button>
  );
}
