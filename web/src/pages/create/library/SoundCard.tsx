import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtClock, trackPlaying } from '../../../lib/audioPlayer';
import { useBusy } from '../../../lib/busy';
import { libFile } from '../../../lib/http/liburl';
import { deleteQuestion, libFacts, libPageItem, libSoundName, pageActionCtx, type LibItem } from '../../../lib/library';
import { confirmDialog } from '../../../store/dialogs';
import { libDeleteNow } from '../../../store/library';
import { Button, PlayButton } from '../../../ui';
import { pageHooks, useHooksRev } from '../hooks';
import type { ModeTagView } from '../hooks';
import { ViewActionButton } from '../lightbox/ViewActionButton';
import type { ViewAction } from '../lightbox/types';
import { CardShell } from './CardShell';
import { usePluginName } from './deps';
import { openMetaDialog } from './metaState';
import { ModeTag } from './ModeTag';
import { ACTIONS_AUDIO, DL_LINK, PAGE_LINK } from './styles';

/** What the plugin pages offer for a sound; `asked` names the question (it changes when the answer may). */
function askPages(it: LibItem, asked: string): ViewAction[] {
  if (!asked) return [];
  try { return pageHooks().imageActions(libPageItem(it), pageActionCtx()); } catch { return []; }
}

/**
 * The card of a sound: ▶ / ❚❚ with a progress bar, the title (else the file name), the length, the facts, the 参考文本 in short, and the
 * actions. No thumbnail and no enlarged view. Its words change in place: the player keeps playing.
 */
export function SoundCard({ it, tag, selecting, selected }: { it: LibItem; tag: ModeTagView | null; selecting: boolean; selected: boolean }) {
  const pluginName = usePluginName(it.plugin);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  const [dur, setDur] = useState('');
  const [fill, setFill] = useState('0%');
  const del = useBusy();
  const cur = useRef(it);
  cur.current = it;

  useEffect(() => {
    if (!audio) return undefined;
    // the player of the pages' audio parts: one sound at a time in the whole panel
    const untrack = trackPlaying(audio);
    const sync = (): void => { setPlaying(!audio.paused); };
    const meta = (): void => { setDur(fmtClock(audio.duration)); setMissing(false); };
    const time = (): void => { setFill(audio.duration ? `${Math.min(100, (audio.currentTime / audio.duration) * 100)}%` : '0%'); };
    const end = (): void => { setFill('0%'); };
    const fail = (): void => { setMissing(true); setDur('找不到了'); };
    const on: Array<[string, () => void]> = [['play', sync], ['pause', sync], ['ended', sync], ['loadedmetadata', meta], ['timeupdate', time], ['ended', end], ['error', fail]];
    on.forEach(([ev, fn]) => { audio.addEventListener(ev, fn); });
    // what happened before the listeners were there
    sync();
    if (audio.error) fail();
    else if (audio.readyState >= 1) meta();
    return () => {
      on.forEach(([ev, fn]) => { audio.removeEventListener(ev, fn); });
      untrack();
    };
  }, [audio]);

  const label = libSoundName(it);
  const facts = libFacts(it, pluginName, Date.now());
  const prompt = it.params?.prompt;
  const titleAttr = [label, it.name !== label ? it.name : '', facts, prompt ? prompt.slice(0, 120) : ''].filter(Boolean).join('\n');

  // the pages' buttons (复用参数, 复制文字, 用作参考音色…): asked again when the plugins changed or the words did
  const rev = useHooksRev((s) => s.n);
  const asked = `${rev}|${it.title || ''}|${it.text || ''}|${it.params ? 1 : 0}`;
  const pageActions = useMemo(() => askPages(cur.current, asked), [asked]);

  return (
    <CardShell it={it} selecting={selecting} selected={selected} playing={playing} missing={missing}>
      <div data-part="lib-sound-row" className="lib-sound-row flex items-center gap-2.5 min-w-0">
        <audio ref={setAudio} className="lib-audio" preload="metadata" hidden src={libFile(it.path, it.mtime)} />
        <PlayButton audio={audio} label={label} />
        <div className="gen-audio-main flex-[1_1_0] min-w-0 grid gap-[5px]">
          <span data-part="lib-sound-title" title={titleAttr} className="gen-audio-title lib-sound-title overflow-hidden text-ellipsis whitespace-nowrap font-extrabold text-[14px]">{label}</span>
          <div
            data-part="lib-sound-bar"
            role="progressbar"
            aria-label="播放进度"
            // a click on the bar jumps there
            onClick={(e) => {
              if (!audio || !audio.duration) return;
              const r = e.currentTarget.getBoundingClientRect();
              audio.currentTime = audio.duration * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
            }}
            className="gen-audio-bar lib-sound-bar h-1.5 bg-(--meter-track) border-2 border-ink cursor-pointer"
          >
            <div data-part="lib-sound-fill" style={{ width: fill }} className="fill h-full bg-(--meter-fill)" />
          </div>
        </div>
        <span data-part="lib-sound-dur" className="gen-audio-dur flex-none text-muted font-bold text-[12px] [font-variant-numeric:tabular-nums]">{dur}</span>
      </div>
      {/* a box of its own, as the old card has: its line box adds the pixel the bare tag lacks */}
      {tag && <span data-part="sound-tag" className="lib-sound-tag self-start"><ModeTag tag={tag} /></span>}
      <span data-part="lib-facts" className="lib-facts text-muted font-bold text-[12px] [word-break:break-word]">{facts}</span>
      {it.text && (
        <p data-part="lib-reftext" title={it.text} className="lib-reftext m-0 text-[12px] font-bold leading-[1.45] text-muted [word-break:break-word] line-clamp-2">{`参考文本：${it.text}`}</p>
      )}
      <div data-part="lib-actions" className={ACTIONS_AUDIO}>
        <a className={DL_LINK} href={libFile(it.path, it.mtime)} download={it.name}>下载</a>
        <Button small ghost onClick={() => { openMetaDialog(it, 'title'); }}>改名</Button>
        {/* 参考文本 is for uploads: a voice to clone from */}
        <Button small ghost data-act="text" hidden={it.section !== 'uploads'} onClick={() => { openMetaDialog(it, 'text'); }}>{it.text ? '改参考文本' : '参考文本'}</Button>
        <Button
          small
          ghost
          disabled={del.busy}
          onClick={() => {
            void del.run(async () => {
              if (!(await confirmDialog(deleteQuestion(libSoundName(cur.current)), { okText: '删除' }))) return;
              await libDeleteNow([cur.current.path]);
            });
          }}
        >
          删除
        </Button>
        <span data-part="lib-page-actions" className="lib-page-actions contents">
          {pageActions.map((a, i) => <ViewActionButton key={`${i}|${a.label}`} action={a} className={a.kind === 'link' ? PAGE_LINK : undefined} />)}
        </span>
      </div>
    </CardShell>
  );
}
