import { useEffect, useRef, useState } from 'react';
import { api } from '../../../api/client';
import { fmtClock, trackPlaying } from '../../../lib/audioPlayer';
import { cx } from '../../../lib/cx';
import { errorText } from '../../../lib/errors';
import { fmtNear } from '../../../lib/format';
import { libFile, libThumb } from '../../../lib/http/liburl';
import {
  PICKER_TITLE, isPicked, pickerEmptyText, pickerHint, pickerMoreHidden, pickerOkText, pickerQuery, pickerTabLabel, togglePick,
  type LibraryItem, type PickerSection,
} from '../../../lib/libraryPicker';
import { toast } from '../../../store/panel';
import { Button, Modal, ModalMessage, PlayButton, Row } from '../../../ui';
import { closePicker, openPicker, usePicker, type PickerAsk, type PickerOpt } from './pickerStore';

/**
 * The 素材库 picker (the old PageParts.libraryPicker): a dialog with the library's files of one kind, in one or two sections, 40 at a
 * time. With `room` 1 a click picks the file and closes; with more, a click toggles it (up to `room`) and the submit button hands them over.
 * Free of any page: the pictures and sounds of the plugin pages' inputs open it the same way.
 */
export function openLibraryPicker(opt: PickerOpt): void {
  openPicker(opt);
}

/** Draws the picker that is open (mounted once, in the 创作 page). */
export function LibraryPickerHost() {
  const ask = usePicker((s) => s.ask);
  const seq = usePicker((s) => s.seq);
  return ask ? <PickerDialog key={seq} ask={ask} /> : null;
}

interface Answer {
  items?: LibraryItem[];
  total?: number;
}

/** The thumbnail of a picture: its grid cell is the old `.lib-item.image` with the `.gen-thumb` button in it. */
function PicCell({ it, picked, room, pick }: { it: LibraryItem; picked: boolean; room: number; pick: () => void }) {
  return (
    <div data-part="picker-item" data-path={it.path} data-kind="image" data-selected={picked ? 'true' : undefined} className={cx('lib-item image relative min-w-0', room > 1 && picked && 'selected outline-4 outline-solid outline-coral outline-offset-2')}>
      <button
        type="button"
        data-part="picker-pick"
        title={it.name}
        onClick={pick}
        className={[
          'gen-thumb lib-thumb relative block w-full p-0 aspect-square overflow-hidden bg-paper text-ink border-3 border-ink rounded-none cursor-pointer',
          'shadow-[3px_3px_0_var(--shadow-ink)] transition-[background-color,color,box-shadow,translate] duration-150',
          'hover:bg-paper hover:text-ink hover:shadow-[6px_6px_0_var(--coral)] hover:-translate-x-0.5 hover:-translate-y-0.5',
          'active:translate-x-1 active:translate-y-1 active:shadow-none',
        ].join(' ')}
      >
        <img loading="lazy" alt={it.name} src={libThumb(it.path, it.mtime)} className="block w-full h-full object-cover" />
      </button>
    </div>
  );
}

/** A file that is neither a picture nor a sound: its name in a framed block. */
function FileCell({ it, kind, picked, room, pick }: { it: LibraryItem; kind: string; picked: boolean; room: number; pick: () => void }) {
  return (
    <div
      data-part="picker-item"
      data-path={it.path}
      data-kind={kind}
      data-selected={picked ? 'true' : undefined}
      className={cx(
        'lib-item relative min-w-0 flex flex-col gap-1.5 px-3 pt-2.5 pb-3 bg-paper border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)]',
        kind === 'video' && 'col-span-2 max-[640px]:col-span-full',
        room > 1 && picked && 'selected outline-4 outline-solid outline-coral outline-offset-2',
      )}
    >
      <button
        type="button"
        data-part="picker-pick"
        title={it.name}
        onClick={pick}
        className="gen-thumb lib-thumb relative block w-full p-0 aspect-square overflow-hidden bg-paper text-ink border-3 border-ink rounded-none cursor-pointer shadow-[3px_3px_0_var(--shadow-ink)] hover:shadow-[6px_6px_0_var(--coral)] hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-1 active:translate-y-1 active:shadow-none"
      >
        <span className="muted small text-muted font-bold text-[12px]">{it.name}</span>
      </button>
    </div>
  );
}

/** A sound: its ▶, then the button with the title, the length and the date. The sound stops when the row goes (the dialog closes). */
function SoundRow({ it, picked, pick, track }: { it: LibraryItem; picked: boolean; pick: () => void; track: (a: HTMLAudioElement) => void }) {
  const [audio] = useState(() => {
    const a = new Audio();
    a.preload = 'metadata';
    a.src = libFile(it.path, it.mtime);
    return a;
  });
  const [dur, setDur] = useState('');
  useEffect(() => {
    track(audio);
    const untrack = trackPlaying(audio);
    const meta = (): void => { setDur(fmtClock(audio.duration)); };
    audio.addEventListener('loadedmetadata', meta);
    return () => {
      audio.removeEventListener('loadedmetadata', meta);
      untrack();
      audio.pause();
    };
  }, [audio, track]);
  return (
    <div
      data-part="picker-item"
      data-path={it.path}
      data-kind="audio"
      data-selected={picked ? 'true' : undefined}
      className={cx(
        'gen-picker-row flex items-center gap-2.5 px-2.5 py-1.5 border-3 border-ink',
        picked ? 'selected bg-paper outline-4 outline-solid outline-coral outline-offset-2' : 'bg-card',
      )}
    >
      <PlayButton audio={audio} label={it.title || it.name} />
      <button
        type="button"
        data-part="picker-pick"
        title={it.name}
        onClick={pick}
        className={[
          'gen-picker-pick flex-1 min-w-0 flex items-center gap-2.5 px-1 py-1.5 text-left text-[14px] font-bold leading-[1.2] tracking-[0] text-ink',
          'border-0 shadow-none bg-transparent rounded-none cursor-pointer transition-[background-color,color,box-shadow,translate] duration-150',
          'hover:bg-honey hover:text-on-accent hover:shadow-none hover:[--muted:var(--on-accent-muted)] active:translate-x-1.5 active:translate-y-1.5',
        ].join(' ')}
      >
        <span data-part="picker-title" className="gen-audio-title flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-extrabold text-[14px]">{it.title || it.name}</span>
        <span data-part="picker-dur" className="gen-audio-dur muted small flex-none text-muted font-bold text-[12px] [font-variant-numeric:tabular-nums]">{dur}</span>
        <span data-part="picker-date" className="muted small gen-picker-date flex-none text-muted font-bold text-[12px]">{it.mtime ? fmtNear(it.mtime * 1000) : ''}</span>
      </button>
    </div>
  );
}

function PickerDialog({ ask }: { ask: PickerAsk }) {
  const { kind, room, sections, onPick } = ask;
  const audio = kind === 'audio';
  const [section, setSection] = useState<PickerSection>(sections[0] ?? 'uploads');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [moreHidden, setMoreHidden] = useState(true);
  const [moreBusy, setMoreBusy] = useState(true);
  const [empty, setEmpty] = useState(false);
  const [picked, setPicked] = useState<LibraryItem[]>([]);
  const token = useRef(0);
  const loading = useRef(false);
  const offset = useRef(0);
  const sounds = useRef<Set<HTMLAudioElement>>(new Set());
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const track = useRef((a: HTMLAudioElement): void => { sounds.current.add(a); }).current;
  const stopAll = (): void => { sounds.current.forEach((a) => { a.pause(); }); };

  const load = async (sec: PickerSection): Promise<void> => {
    if (loading.current) return;
    loading.current = true;
    const mine = token.current;
    setMoreBusy(true);
    try {
      const r = await api<Answer>('GET', pickerQuery(sec, kind, offset.current));
      if (mine !== token.current) return;
      const got = Array.isArray(r?.items) ? r.items : [];
      setItems((cur) => [...cur, ...got]);
      offset.current += got.length;
      setMoreHidden(pickerMoreHidden(offset.current, r?.total || 0, got.length));
      setEmpty(!offset.current);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      if (mine === token.current) {
        loading.current = false;
        setMoreBusy(false);
      }
    }
  };

  // a new section drops what the old one asked for, then asks
  useEffect(() => {
    token.current += 1;
    loading.current = false;
    offset.current = 0;
    setItems([]);
    setMoreHidden(true);
    setEmpty(false);
    void load(section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const done = (list: LibraryItem[]): void => {
    stopAll();
    onPick(list);
    closePicker();
  };
  const click = (it: LibraryItem): void => {
    if (room === 1) { done([it]); return; }
    setPicked((p) => togglePick(p, it, room));
  };

  return (
    <Modal
      title={PICKER_TITLE}
      scroll
      className="max-w-[760px]!"
      onClose={() => { stopAll(); closePicker(); }}
      initialFocus={() => cancelBtn.current}
    >
      <form
        data-part="picker"
        data-kind={kind}
        data-current={section}
        onSubmit={(e) => { e.preventDefault(); if (picked.length) done(picked.slice()); }}
      >
        <ModalMessage className="muted text-muted font-bold">{pickerHint(kind, room)}</ModalMessage>
        {sections.length > 1 && (
          <Row data-part="picker-tabs" className="gen-picker-tabs">
            {sections.map((sec) => (
              <Button key={sec} small ghost data-section={sec} aria-pressed={sec === section} onClick={() => { if (sec !== section) setSection(sec); }}>{pickerTabLabel(sec)}</Button>
            ))}
          </Row>
        )}
        <div
          data-part="picker-grid"
          data-loading={moreBusy ? 'true' : undefined}
          className={cx(
            'gen-picker-grid grid mb-3.5 pt-0.5 pr-1.5 pb-1.5 pl-0.5',
            audio ? 'gen-picker-list grid-cols-1 gap-2' : 'lib-grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3.5',
          )}
        >
          {items.map((it, i) => {
            const on = isPicked(picked, it.path);
            const pick = (): void => { click(it); };
            if (audio) return <SoundRow key={`${i}:${it.path}`} it={it} picked={on} pick={pick} track={track} />;
            if (kind === 'image') return <PicCell key={`${i}:${it.path}`} it={it} picked={on} room={room} pick={pick} />;
            return <FileCell key={`${i}:${it.path}`} it={it} kind={kind} picked={on} room={room} pick={pick} />;
          })}
          {empty && (
            <p data-part="picker-empty" className="muted small gen-empty col-span-full m-0 text-muted font-bold text-[12px]">{pickerEmptyText(section, kind)}</p>
          )}
        </div>
        <Button small ghost data-part="picker-more" hidden={moreHidden} disabled={moreBusy} onClick={() => { void load(section); }}>加载更多</Button>
        <Row end>
          <Button ref={cancelBtn} data-part="picker-cancel" onClick={() => { stopAll(); closePicker(); }}>取消</Button>
          {room > 1 && <Button variant="primary" type="submit" data-part="picker-ok" disabled={!picked.length}>{pickerOkText(kind, picked.length)}</Button>}
        </Row>
      </form>
    </Modal>
  );
}
