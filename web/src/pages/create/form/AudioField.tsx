import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { fmtClock, trackPlaying } from '../../../lib/audioPlayer';
import { cx } from '../../../lib/cx';
import { errorText } from '../../../lib/errors';
import type { HttpUrls } from '../../../lib/http/types';
import { libFile } from '../../../lib/http/liburl';
import { cleanAudio, type PageInput, type PageView } from '../../../lib/page';
import {
  addAudioFiles, addLibraryPicks, addRecording, audioAccept, audioHelp, audioTools, audioView, fillKnown, itemSrc, itemTitle, needsTitles,
  rowKeys, showSlotTag, slotLabel, swapTools,
  type AddResult, type AudioItem, type AudioView, type KnownSound, type LibPick, type Recording, type SoundHost,
} from '../../../lib/page/audioInput';
import { toast } from '../../../store/panel';
import { Button, PlayButton } from '../../../ui';
import { openLibraryPicker } from '../library/LibraryPicker';
import { audioTitles, loadAudioTitles, releaseSound, uploadSound } from './audioUploads';
import { openRecorder } from './Recorder';

const EMPTY: AudioItem[] = [];
const release = releaseSound;
const recordSupported = (): boolean => !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function' && typeof window.MediaRecorder === 'function');

/** The page of a plugin page has `url`; the chat page's has not, and the 素材库's own address serves. */
type AudioPage = PageView & { url?: Pick<HttpUrls, 'libFile'> | undefined };

// ---------------------------------------------------------------- a row

/** A button of a row's right end: round, 3 px stroke, a hard shadow that grows when hovered and goes when pressed. */
const ROUND = 'flex-none inline-grid place-content-center p-0 rounded-full border-3 border-ink cursor-pointer leading-none tracking-[0] '
  + 'shadow-[2px_2px_0_var(--shadow-ink)] transition-[background-color,color,box-shadow,translate] duration-150 '
  + 'enabled:hover:shadow-hard-lg enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none';

interface RowProps {
  it: AudioItem;
  index: number;
  spec: PageInput;
  view: AudioView;
  known: KnownSound | undefined;
  src: string;
  micOk: boolean;
  onRemove: () => void;
  onUpload: (at: number) => void;
  onLibrary: (at: number) => void;
  onRecord: (at: number) => void;
}

/** One sound: ▶, the title over a progress bar, the length, its tag, 上传中…, 换一个 and ×; 换一个 opens the ways to another sound under the row. */
function AudioRow({ it, index, spec, view, known, src, micOk, onRemove, onUpload, onLibrary, onRecord }: RowProps) {
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [dur, setDur] = useState('');
  const [missing, setMissing] = useState(false);
  const [fill, setFill] = useState('0%');
  const [swap, setSwap] = useState(false);
  const uploading = useRef(!!it.uploading);
  uploading.current = !!it.uploading;

  useEffect(() => {
    if (!audio) return undefined;
    const untrack = trackPlaying(audio);
    const meta = (): void => { setDur(fmtClock(audio.duration)); setMissing(false); };
    const time = (): void => { setFill(audio.duration ? `${Math.min(100, (audio.currentTime / audio.duration) * 100)}%` : '0%'); };
    const end = (): void => { setFill('0%'); };
    const fail = (): void => { if (!uploading.current) { setMissing(true); setDur('找不到了'); } };
    const on: Array<[string, () => void]> = [['loadedmetadata', meta], ['timeupdate', time], ['ended', end], ['error', fail]];
    on.forEach(([ev, fn]) => { audio.addEventListener(ev, fn); });
    // what happened before the listeners were there
    if (audio.readyState >= 1) meta();
    return () => {
      on.forEach(([ev, fn]) => { audio.removeEventListener(ev, fn); });
      audio.pause();
      untrack();
    };
  }, [audio]);

  const title = itemTitle(it, known);
  const swapBy = swapTools(spec, micOk);
  const go = (fn: (at: number) => void) => (): void => { setSwap(false); fn(index); };
  return (
    <div
      data-part="audio-row"
      data-state={it.uploading ? 'uploading' : missing ? 'missing' : 'ok'}
      className={cx(
        'gen-audio-row relative flex items-center flex-wrap gap-2.5 max-[640px]:gap-2 px-3 py-2 max-[640px]:p-2 border-3 border-ink shadow-[3px_3px_0_var(--shadow-ink)]',
        it.uploading ? 'uploading bg-(--tint-blue)' : missing ? 'missing bg-(--tint-red)' : 'bg-paper',
      )}
    >
      <audio ref={setAudio} preload="metadata" hidden src={src} />
      <PlayButton audio={audio} />
      <div data-part="audio-main" className="gen-audio-main flex-[1_1_140px] max-[640px]:basis-[100px] min-w-0 grid gap-[5px]">
        <span data-part="audio-title" title={title} className="gen-audio-title overflow-hidden text-ellipsis whitespace-nowrap font-extrabold text-[14px]">{title}</span>
        <div data-part="audio-bar" className="gen-audio-bar h-1.5 bg-(--meter-track) border-2 border-ink">
          <div data-part="audio-fill" style={{ width: fill }} className="fill h-full bg-(--meter-fill)" />
        </div>
      </div>
      <span data-part="audio-dur" className="gen-audio-dur muted small flex-none text-[12px] font-bold text-muted [font-variant-numeric:tabular-nums]">{dur}</span>
      {showSlotTag(spec, view.max) && (
        <span data-part="audio-slot" className="tag gen-audio-slot flex-none px-[7px] py-px text-[11px] bg-ink text-card">{slotLabel(spec, index)}</span>
      )}
      {it.uploading && <span data-part="audio-spin" className="gen-audio-spin muted small text-[12px] font-bold text-muted">上传中…</span>}
      {!it.uploading && <Button small ghost data-act="swap" onClick={() => { setSwap((o) => !o); }}>换一个</Button>}
      <button
        type="button"
        data-act="remove"
        title="移除"
        aria-label="移除这个声音"
        onClick={() => { audio?.pause(); onRemove(); }}
        className={cx(
          ROUND, 'x w-7 h-7 text-[16px] font-bold bg-coral text-on-strong enabled:hover:bg-grape enabled:hover:text-on-strong',
        )}
      >
        ×
      </button>
      {swap && (
        <div data-part="audio-swap" className="gen-audio-swap flex flex-[1_0_100%] flex-wrap gap-2 pt-1.5 border-t-2 border-dashed border-ink">
          {swapBy.upload && <Button small onClick={go(onUpload)}>上传</Button>}
          {swapBy.library && <Button small onClick={go(onLibrary)}>从素材库选</Button>}
          {swapBy.record && <Button small onClick={go(onRecord)}>录音</Button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the part

/**
 * The sound input of a page's form (static/components.js: P.audio.create): the list of sounds (▶, title, length, 换一个, ×), the buttons
 * 上传 / 从素材库选 / 录音 under it while there is room, and the line that says what is taken. A picked, dropped or recorded sound is
 * uploaded to the 素材库 at once (the row says 上传中… and the value holds it with `uploading` until the file is stored); a sound of
 * the 素材库's generated section is first copied into 「上传的」. The value is the list; `onChange` gets the whole new list. Object URLs
 * of the files in flight are given back when they leave the list; the list's `key`s are the part's own, the form does not keep them.
 * `page.url.libFile` (the plugin page's addresses) gives the sounds' address, else the 素材库's own.
 */
export function AudioField({ spec, value, page, onChange, hidden }: {
  spec: PageInput;
  value: unknown;
  page: AudioPage;
  onChange: (v: AudioItem[]) => void;
  hidden: boolean;
  inGrid?: boolean;
}) {
  const view = audioView(spec);
  const items = useMemo(() => {
    const v = cleanAudio(spec, value) as AudioItem[];
    return v.length ? v : EMPTY;
  }, [spec, value]);
  const micOk = recordSupported();
  const libUrl = page.url ? page.url.libFile : libFile;
  const fileIn = useRef<HTMLInputElement>(null);
  const pickAt = useRef<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [, setLoaded] = useState(0);

  // the list as the form has it, and the latest of everything the asynchronous parts need
  const cur = useRef<AudioItem[]>(items);
  const seen = useRef(items);
  const live = useRef(onChange);
  useEffect(() => {
    // a list from outside replaces what this part holds; a render that brings the old list again (before the form took ours) does not
    if (seen.current !== items) { seen.current = items; cur.current = items; }
    live.current = onChange;
  });
  const emit = useCallback((next: AudioItem[]): void => {
    cur.current = next;
    live.current(next.slice());
  }, []);
  /** Change the item of that key, if it is still in the list: `fn` gets the item as it is now. */
  const change = (key: string | undefined, fn: (it: AudioItem) => AudioItem | null): boolean => {
    const i = cur.current.findIndex((x) => x.key === key);
    const old = cur.current[i];
    if (i < 0 || !old) return false;
    const next = cur.current.slice();
    const to = fn(old);
    if (to) next[i] = to;
    else next.splice(i, 1);
    emit(next);
    return true;
  };

  // an object URL goes back when its item leaves the list from outside (a reset, a stored form being written); never one still in it
  // (the plugin page keeps one part for every mode: another mode's list is not a change of this one's)
  const urls = useRef(new Map<string, string>());
  const mode = page.mode ? page.mode() : '';
  const urlsMode = useRef(mode);
  useEffect(() => {
    const now = new Map<string, string>();
    items.forEach((it) => { if (it.key && it.url && it.url.startsWith('blob:')) now.set(it.key, it.url); });
    if (urlsMode.current === mode) {
      urls.current.forEach((url, key) => { if (now.get(key) !== url && !items.some((x) => x.url === url)) URL.revokeObjectURL(url); });
    }
    urlsMode.current = mode;
    urls.current = now;
  }, [items, mode]);

  // the 素材库's titles for rows that only know a path
  useEffect(() => {
    if (!needsTitles(items, (p) => audioTitles.map.has(p))) return undefined;
    let on = true;
    void loadAudioTitles().then(() => { if (on) setLoaded((n) => n + 1); });
    return () => { on = false; };
  }, [items]);
  const known = (it: AudioItem): KnownSound | undefined => audioTitles.map.get(it.lib || `uploads/${it.name}`);
  const filled = fillKnown(items, (p) => audioTitles.map.get(p));
  useEffect(() => {
    if (filled !== items) emit(filled.slice());
  }, [filled, items, emit]);

  // ---- what happens to a sound once it is in the list
  // where the list lives for an upload that begins now: the page's (it writes back to the mode shown now, also when another is shown by the time the
  // upload ends), else this part's own
  const hostNow = (): SoundHost => (page.soundHost ? page.soundHost(String(spec.id)) : { find: (k) => cur.current.find((x) => x.key === k), change });
  const upload = (it: AudioItem, f: File, host: SoundHost = hostNow()): Promise<void> => uploadSound(host, it, f);
  /** A generated sound is fetched and uploaded like a file of the person's. */
  function copy(it: AudioItem, p: LibPick): void {
    const host = hostNow();
    fetch(libFile(p.path, p.mtime), { credentials: 'same-origin' })
      .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); })
      .then((blob) => upload(it, new File([blob], p.name, { type: blob.type || 'audio/wav' }), host))
      .catch((e: unknown) => {
        host.change(it.key, () => null);
        toast(`「${p.name}」复制失败：${errorText(e)}`, 'error');
      });
  }
  /** What an add decided: give back the URLs it pushed out, say what it says, show the list, start the uploads. */
  function take(r: AddResult): void {
    r.released.forEach(release);
    r.toasts.forEach((t) => { toast(t, 'error'); });
    if (!r.changed) return;
    emit(r.items);
    r.uploads.forEach((u) => { void upload(u.item, u.file); });
  }

  /** × : the row of that item goes (by its key, else where it was). */
  const remove = (it: AudioItem, i: number): void => {
    const at = it.key ? cur.current.findIndex((x) => x.key === it.key) : cur.current.indexOf(it);
    const gone = at < 0 ? i : at;
    emit(cur.current.filter((_, j) => j !== gone));
  };

  const addFiles = (files: ArrayLike<File>, at: number | null): void => { take(addAudioFiles(spec, cur.current, files, at)); };
  const addRec = (rec: Recording, at: number | null): void => { take(addRecording(spec, cur.current, rec, at)); };
  const addLibrary = (picks: readonly LibPick[], at: number | null): void => {
    const r = addLibraryPicks(spec, cur.current, picks, at);
    r.released.forEach(release);
    emit(r.items);
    r.copies.forEach((c) => { copy(c.item, c.pick); });
  };

  const pickFile = (at: number | null): void => {
    pickAt.current = at;
    const input = fileIn.current;
    if (!input) return;
    input.multiple = at == null && view.max > 1;
    input.click();
  };
  const pickLibrary = (at: number | null): void => {
    openLibraryPicker({
      kind: 'audio',
      room: at != null ? 1 : Math.max(1, view.max - cur.current.length),
      sections: ['uploads', 'generated'],
      onPick: (picks) => { addLibrary(picks, at); },
    });
  };
  const record = (at: number | null): void => { openRecorder(view.maxSeconds, (r) => { addRec(r, at); }); };

  const onFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = e.target.files;
    if (files && files.length) addFiles(Array.from(files), pickAt.current);
    e.target.value = '';
    pickAt.current = null;
  };
  // sounds dropped on the input itself (the card takes drops too, for the first input)
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  const keys = rowKeys(items);
  const tools = audioTools(spec, micOk, items.length >= view.max);
  return (
    <div
      hidden={hidden}
      data-part="audio-field"
      data-drag={drag ? 'true' : undefined}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrag(false); }}
      onDrop={(e) => {
        setDrag(false);
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        addFiles(Array.from(e.dataTransfer.files), null);
      }}
      className={cx('gen-inputs gen-audio mb-[18px]', drag && 'drag-over outline-4 outline-dashed outline-coral outline-offset-4')}
    >
      <div data-part="audio-list" className="gen-audio-list grid gap-2.5 not-empty:mb-3">
        {items.map((it, i) => (
          <AudioRow
            key={keys[i]}
            it={it}
            index={i}
            spec={spec}
            view={view}
            known={known(it)}
            src={itemSrc(it, libUrl)}
            micOk={micOk}
            onRemove={() => { release(it); remove(it, i); }}
            onUpload={pickFile}
            onLibrary={pickLibrary}
            onRecord={record}
          />
        ))}
      </div>
      <div data-part="audio-tools" className="gen-audio-tools flex flex-wrap gap-2.5">
        {tools.upload && <Button small data-act="upload" onClick={() => { pickFile(null); }}>上传</Button>}
        {tools.library && <Button small ghost data-act="library" onClick={() => { pickLibrary(null); }}>从素材库选</Button>}
        {tools.record && <Button small ghost data-act="record" onClick={() => { record(null); }}>录音</Button>}
      </div>
      <small data-part="audio-help" className="muted gen-help gen-audio-help block mt-2 text-[length:smaller] font-semibold tracking-normal normal-case text-muted">
        {audioHelp(view, micOk)}
      </small>
      <input ref={fileIn} type="file" hidden accept={audioAccept(view.keys)} data-input={spec.id} onChange={onFile} />
    </div>
  );
}
