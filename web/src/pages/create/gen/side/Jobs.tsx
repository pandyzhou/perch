import { useEffect, useRef, useState } from 'react';
import { playFailed, trackPlaying } from '../../../../lib/audioPlayer';
import { cx } from '../../../../lib/cx';
import { jobListView, jobRowView, NOUN } from '../../../../lib/page';
import type { JobRowView } from '../../../../lib/page';
import { toast } from '../../../../store/panel';
import { Button, Meter } from '../../../../ui';
import { ModeTag } from '../../library/ModeTag';
import type { GenController, GenPage } from '../controller';
import { useSide } from './useSide';

type Job = ReturnType<GenPage['jobs']>[number];

/** A sound's ▶ in a row: plays in place (from the panel's copy, else from the service); the sounds of the panel take turns. */
function PlayThumb({ thumb, noun }: { thumb: JobRowView['thumb']; noun: string }) {
  const [audio] = useState(() => { const a = new Audio(); a.preload = 'none'; return a; });
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const again = useRef(false);
  useEffect(() => { again.current = false; setFailed(false); audio.src = thumb.src; }, [audio, thumb.src]);
  useEffect(() => {
    const untrack = trackPlaying(audio);
    const sync = (): void => { setPlaying(!audio.paused); };
    const fail = (): void => {
      if (!again.current && thumb.again) { again.current = true; audio.src = thumb.again; return; }
      setFailed(true);
    };
    const events = ['play', 'pause', 'ended'];
    events.forEach((e) => { audio.addEventListener(e, sync); });
    audio.addEventListener('error', fail);
    return () => {
      events.forEach((e) => { audio.removeEventListener(e, sync); });
      audio.removeEventListener('error', fail);
      untrack();
      audio.pause();
    };
  }, [audio, thumb.again]);
  return (
    <button
      type="button"
      data-part="job-thumb"
      data-play="true"
      data-on={playing ? 'true' : undefined}
      disabled={failed}
      title={failed ? `${noun}找不到了` : thumb.title}
      onClick={() => {
        if (audio.paused) audio.play().catch((e: unknown) => { if (playFailed(e)) toast('这段声音放不出来', 'error'); });
        else audio.pause();
      }}
    >
      {playing ? '❚❚' : '▶'}
    </button>
  );
}

/** A picture's thumbnail in a row; the machine's copy is tried when the panel's is not there yet. */
function PicThumb({ thumb, onClick }: { thumb: JobRowView['thumb']; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const [src, setSrc] = useState(thumb.src);
  const tried = useRef(false);
  useEffect(() => { tried.current = false; setSrc(thumb.src); }, [thumb.src]);
  return (
    <button type="button" data-part="job-thumb" title={thumb.title} onClick={onClick}>
      <img
        src={src}
        alt=""
        loading="lazy"
        className="block w-[52px] h-[52px] object-cover"
        onError={() => { if (tried.current) return; tried.current = true; setSrc(thumb.again); }}
      />
    </button>
  );
}

function Row({ ctl, v, job, noun }: { ctl: GenController; v: JobRowView; job: Job; noun: string }) {
  const page = ctl.page;
  const [cancelling, setCancelling] = useState(false);
  const t = v.thumb;
  return (
    <div
      data-part="job"
      data-id={v.id}
      data-status={v.status}
      data-waiting={v.waiting ? 'true' : undefined}
      data-dropped={v.dropped ? 'true' : undefined}
      className={cx(
        'gen-job grid grid-cols-[58px_minmax(0,1fr)_auto] gap-3 items-center px-2.5 py-2 border-3 border-ink',
        v.status === 'running' ? 'bg-tint-blue shadow-[4px_4px_0_var(--blue)]' : v.status === 'error' || v.status === 'lost' ? 'bg-tint-red' : 'bg-card',
        v.waiting && 'shadow-[4px_4px_0_var(--honey)]',
        (v.status === 'cancelled' || v.dropped) && 'opacity-70',
      )}
    >
      {t.type === 'play' && <PlayThumb thumb={t} noun={noun} />}
      {t.type === 'image' && (
        <PicThumb
          thumb={t}
          onClick={(e) => {
            if (!t.waiting) { page.openJob(job); return; }
            page.select(t.waiting);
            const stage = e.currentTarget.closest('[data-part=side]')?.querySelector('[data-part=stage]');
            if (stage) stage.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }}
        />
      )}
      {t.type === 'icon' && (
        <button type="button" data-part="job-thumb" disabled>
          <span data-part="job-icon" className={cx('gen-job-icon text-[22px] font-black text-ink', v.status === 'running' && 'animate-mem-pulse')}>{t.icon}</span>
        </button>
      )}
      <div data-part="job-main" className="gen-job-main min-w-0 flex flex-col gap-1">
        <div data-part="job-top" className="gen-job-top flex items-center gap-2 min-w-0">
          <ModeTag tag={v.tag} />
          <span
            data-part="job-status"
            className={cx('gen-job-status text-[12px] overflow-hidden text-ellipsis', v.status === 'error' ? 'whitespace-normal text-error-text break-words' : 'whitespace-nowrap')}
          >
            {v.statusText}
          </span>
        </div>
        <div data-part="job-prompt" className="gen-job-prompt text-[12px] text-muted overflow-hidden text-ellipsis whitespace-nowrap">{v.prompt}</div>
        {v.running && <Meter width={v.width} className="flex-1 h-2.5!" />}
      </div>
      <div data-part="job-actions" className="gen-job-actions">
        {v.running ? (
          <Button
            small
            ghost
            data-act="cancel"
            disabled={cancelling}
            onClick={() => {
              setCancelling(true);
              page.cancel(job).catch((e: unknown) => { toast(e instanceof Error ? e.message : String(e), 'error'); }).finally(() => { setCancelling(false); });
            }}
          >
            取消
          </Button>
        ) : (
          <Button small ghost data-act="remove" title="从列表里去掉" aria-label="从列表里去掉" className="w-[30px]" onClick={() => { page.removeJob(job); }}>
            ×
          </Button>
        )}
      </div>
    </div>
  );
}

/** The 「本次任务」 list (static/components.js: jobs): a row per job with its mode, status words, bar, thumbnail and 取消 / ×; 清掉已结束的 above. */
export function Jobs({ ctl }: { ctl: GenController }) {
  const { kind } = useSide(ctl);
  const page = ctl.page;
  const noun = NOUN[kind] ?? '';
  const { list, canClear } = jobListView(page.jobs());
  const waiting = new Map(page.waitingItems().map((it) => [it.path, it]));
  const loaded = page.waitingLoaded();
  return (
    <div data-part="jobs-wrap" className="gen-jobs-wrap">
      <div data-part="jobs-head" className="gen-jobs-head flex items-center justify-between gap-3 mt-[22px] mb-2.5">
        <h3 className="m-0 text-[16px]">本次任务</h3>
        <Button small ghost data-act="clear" hidden={!canClear} onClick={() => { page.clearJobs(); }}>
          清掉已结束的
        </Button>
      </div>
      <div data-part="jobs" className="gen-jobs grid gap-2.5 max-h-[420px] overflow-y-auto pt-0.5 pr-1.5 pb-1.5 pl-0.5">
        {list.length === 0 && <p data-part="jobs-empty" className="muted small gen-empty m-0 text-muted font-bold text-[12px]">还没有任务：在左边填好，点「生成」。</p>}
        {list.map((j) => (
          <Row key={j.id} ctl={ctl} v={jobRowView(j, { kind, waiting, loaded, url: page.url, modeById: page.modeById })} job={j} noun={noun} />
        ))}
      </div>
    </div>
  );
}
