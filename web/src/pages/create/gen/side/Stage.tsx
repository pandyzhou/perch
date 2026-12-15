import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { trackPlaying } from '../../../../lib/audioPlayer';
import { autoKeep } from '../../../../lib/http/autokeep';
import { cx } from '../../../../lib/cx';
import { fileOutput, NOUN, stageHint, stageView } from '../../../../lib/page';
import { usePanel } from '../../../../store/panel';
import { Meter } from '../../../../ui';
import type { GenController } from '../controller';
import { useSide } from './useSide';

/**
 * The stage (static/components.js: stage): the empty state with its words, a waiting picture, a sound with its player, a video or the live preview, and the
 * bar of the job in front. While a waiting file is shown its progress is in the strip and in the list, so the bar is hidden.
 */
export function Stage({ ctl }: { ctl: GenController }) {
  const { kind, st, preview } = useSide(ctl);
  const outputs = useStore(ctl.store, (s) => s.spec.outputs);
  // the 设置 tab's 「自动放入素材库」 changes the hint (and ctl.settingsChanged draws the column again)
  usePanel((s) => s.settings);
  const page = ctl.page;
  const v = stageView(kind, st, preview, page.url);
  const noun = NOUN[kind] ?? '';
  const sound = kind === 'audio';
  const direct = fileOutput(outputs).pending === false || autoKeep();
  const audioRef = useRef<HTMLAudioElement>(null);
  // one sound at a time in the whole panel
  useEffect(() => (audioRef.current ? trackPlaying(audioRef.current) : undefined), [sound]);
  // nothing to play: stop what was playing
  useEffect(() => { if (!v.src) audioRef.current?.pause(); }, [v.src]);
  const mediaProps = {
    'data-part': 'stage-media',
    'data-path': v.path,
    hidden: !v.src,
    src: v.src || undefined,
    onError: () => { if (v.path) page.stageError(v.path); },
  } as const;
  return (
    <div
      data-part="stage"
      data-kind={kind}
      className={cx(
        'gen-stage relative flex items-center justify-center overflow-hidden border-4 border-ink shadow-hard bg-paper [background-image:radial-gradient(var(--dots-soft)_1.4px,transparent_1.6px)] bg-[length:18px_18px]',
        sound ? 'audio aspect-auto min-h-[200px] max-[640px]:min-h-[160px] flex-col gap-3 p-[18px]' : 'aspect-square max-[1000px]:aspect-auto max-[1000px]:min-h-[280px]',
      )}
    >
      <div data-part="stage-empty" hidden={!v.showEmpty} className={cx('gen-stage-empty text-center [&_p]:mt-1.5 [&_p]:mb-0', sound ? 'p-2' : 'p-6')}>
        <span
          data-part="stage-shape"
          aria-hidden="true"
          className="gen-stage-shape relative inline-block w-[74px] h-[74px] mb-2.5 bg-honey border-4 border-ink rounded-full shadow-[6px_6px_0_var(--coral)] after:box-content after:content-[''] after:absolute after:right-[-26px] after:top-[-14px] after:w-0 after:h-0 after:border-x-[18px] after:border-x-transparent after:border-b-[30px] after:border-b-blue after:rotate-[18deg] after:[filter:drop-shadow(3px_3px_0_var(--shadow-ink))]"
        />
        <p>生成的{noun}会先显示在这里</p>
        <p data-part="stage-hint" className="muted small gen-stage-hint text-muted font-bold text-[12px]">{stageHint(direct)}</p>
      </div>
      {kind === 'image' && (
        <img
          {...mediaProps}
          alt={v.alt}
          title={v.title}
          onClick={() => { if (v.path) page.openWaiting(v.path); }}
          className={cx('block max-w-full max-h-full object-contain', v.preview ? 'w-full h-full cursor-default [image-rendering:auto] saturate-[1.05]' : 'cursor-zoom-in')}
        />
      )}
      {kind === 'audio' && <audio {...mediaProps} ref={audioRef} controls title="" className="gen-stage-audio block w-full max-w-full" />}
      {kind === 'video' && <video {...mediaProps} controls />}
      <div
        data-part="stage-bar"
        hidden={!v.bar.visible}
        className={cx(
          'gen-stage-bar px-2.5 pt-2 pb-2.5 bg-card border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)]',
          sound ? 'static w-full box-border' : 'absolute left-3.5 right-3.5 bottom-3.5',
        )}
      >
        <div data-part="stage-status" className="gen-stage-status flex justify-between gap-2.5 mb-1.5 text-[13px]">
          <span data-part="stage-label">{v.bar.label || '-'}</span>
          <span data-part="stage-pct" className="muted small text-muted font-bold text-[12px]">{v.bar.behind}</span>
        </div>
        <Meter width={v.bar.width} />
      </div>
      {sound && (
        <>
          <div data-part="stage-caption" hidden={!v.showCaption} className="gen-stage-caption muted small max-w-full [overflow-wrap:anywhere] text-center leading-[1.5] text-muted font-bold text-[12px]">{v.caption}</div>
          <a
            data-part="stage-dl"
            hidden={!v.download}
            {...(v.download ? { href: v.download.href, download: v.download.name } : { download: '' })}
            className="gen-stage-dl small font-extrabold text-[12px]"
          >
            下载
          </a>
          <p data-part="stage-wait" hidden={!v.showWait} className="gen-stage-wait muted small m-0 text-muted font-bold text-[12px]">{noun}还在传回面板…</p>
        </>
      )}
    </div>
  );
}
