import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { libThumb } from '../../../lib/http/liburl';
import {
  acceptAttr, addImageFiles, addLibraryPicks, dropText, isFull, leftOut, maxOf, releasable, retryOf, roomLeft, sameItems, slotLabel, thumbOf,
  type ImageItem, type ImageUrls, type ImagesAdded,
} from '../../../lib/page/imagesInput';
import { cleanImages, type PageInput, type PageView } from '../../../lib/page';
import { toast } from '../../../store/panel';
import { Button } from '../../../ui';
import { openLibraryPicker } from '../library/LibraryPicker';

/** What the part takes of the page object (`page.url` and `page.ready()` of the plugin page); without them the panel's own addresses. */
type ImagesPage = PageView & { url?: ImageUrls; ready?: () => boolean };

const FALLBACK: ImageUrls = {
  libThumb,
  inputThumb: (name) => libThumb(`uploads/${name}`, 0),
  inputView: (name) => libThumb(`uploads/${name}`, 0),
};

const release = (it: ImageItem | undefined): void => {
  if (releasable(it)) URL.revokeObjectURL(it.url);
};

/** One thumbnail: it tries the view of a named picture once when its thumbnail fails (uploaded on the machine, not copied to the panel yet). */
function Thumb({ it, urls, ready }: { it: ImageItem; urls: ImageUrls; ready: () => boolean }) {
  const [src, setSrc] = useState(() => thumbOf(it, urls));
  const [retried, setRetried] = useState(false);
  return (
    <img
      alt=""
      src={src}
      data-retried={retried ? '1' : undefined}
      onError={() => {
        const again = retried ? null : retryOf(it, urls, ready());
        if (!again) return;
        setRetried(true);
        setSrc(again);
      }}
    />
  );
}

/**
 * The pictures input of a plugin's form (static/components.js: P.images.create): the pictures held as tiles with a tag (the slot's words),
 * 换一张 on a tile, × to take one out; below them, while there is room, the drop zone (click, Enter or Space picks files) and, with
 * `library`, 从素材库选. Controlled: `value` is the list (`{name, lib?, mtime?}` of a picture the service knows, `{file, url}` of a local one)
 * and `onChange` gets the whole new list. The object URLs of local pictures are released where a picture leaves the list (× , a replaced
 * slot, a full list), and for those that leave it by a change from outside (a reset, a form restored). A drop on the plugin page's card is the
 * page's (it calls `addImageFiles`); here is only what a drag over the card does to the drop zone (`.drag-over` on an ancestor).
 */
export function ImagesField({ spec, value, page, hidden, onChange }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  hidden: boolean;
  onChange: (items: ImageItem[]) => void;
}) {
  const p = page as ImagesPage;
  const urls = p.url ?? FALLBACK;
  const items = useMemo(() => cleanImages(spec, value) as ImageItem[], [spec, value]);
  // what the part last knew of the list: its own changes are released as they are made, so only a change from outside is left to release here
  const held = useRef<ImageItem[]>(items);
  // the plugin page keeps one part for every mode: another mode's list is not a change of this one's (its pictures live on)
  const mode = page.mode ? page.mode() : '';
  const heldMode = useRef(mode);
  const latest = useRef({ spec, items, onChange });
  latest.current = { spec, items, onChange };
  const file = useRef<HTMLInputElement>(null);
  const pickAt = useRef<number | null>(null);
  const max = maxOf(spec);
  const full = isFull(spec, items);
  const id = String(spec.id ?? '');

  useEffect(() => {
    if (heldMode.current !== mode) {
      heldMode.current = mode;
      held.current = items;
      return;
    }
    if (sameItems(held.current, items)) return;
    leftOut(held.current, items).forEach(release);
    held.current = items;
  }, [items, mode]);

  const apply = (r: ImagesAdded): void => {
    r.released.forEach(release);
    r.said.forEach((s) => toast(s.text, s.type));
    held.current = r.items;
    latest.current.onChange(r.items);
  };

  const pickFile = (at: number | null): void => {
    const el = file.current;
    if (!el) return;
    pickAt.current = at;
    el.multiple = at == null && max > 1;
    el.click();
  };

  const onFiles = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(e.target.files ?? []);
    if (files.length) {
      const { spec: s, items: cur } = latest.current;
      const r = addImageFiles(s, cur, files, pickAt.current, (f) => URL.createObjectURL(f));
      r.said.forEach((m) => toast(m.text, m.type));
      if (r.items !== cur) apply({ ...r, said: [] });
    }
    e.target.value = '';
    pickAt.current = null;
  };

  const remove = (i: number): void => {
    const cur = latest.current.items;
    apply({ items: cur.filter((_, j) => j !== i), released: [cur[i] as ImageItem], said: [] });
  };

  const fromLibrary = (): void => {
    openLibraryPicker({
      kind: 'image',
      room: roomLeft(spec, latest.current.items),
      sections: ['uploads'],
      onPick: (picks) => apply(addLibraryPicks(latest.current.spec, latest.current.items, picks)),
    });
  };

  const ready = (): boolean => !!(p.ready && p.ready());

  return (
    <div hidden={hidden} data-part="inputs" className="gen-inputs mb-[18px]">
      <div data-part="input-list" className="gen-input-list flex flex-wrap gap-4 [&:not(:empty)]:mb-3.5">
        {items.map((it, i) => {
          const first = thumbOf(it, urls);
          return (
            <div key={`${i}:${first}`} data-part="input-item" className="gen-input relative w-[132px] h-[132px]">
              <button type="button" data-part="input-pick" title="换一张" className="cg-img-pick" onClick={() => pickFile(i)}>
                <Thumb it={it} urls={urls} ready={ready} />
              </button>
              <span
                data-part="input-slot"
                className="tag absolute -left-1 -top-2.5 px-[7px] py-px text-[11px] bg-ink text-card -rotate-3 pointer-events-none"
              >
                {slotLabel(spec, i)}
              </span>
              <button type="button" data-part="input-remove" title="移除" aria-label="移除这张图" className="cg-img-x" onClick={() => remove(i)}>×</button>
            </div>
          );
        })}
      </div>
      <div
        role="button"
        tabIndex={0}
        hidden={full}
        data-part="drop"
        className="gen-drop cg-img-drop"
        onClick={() => pickFile(null)}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pickFile(null);
          }
        }}
      >
        <span aria-hidden="true" className="cg-img-drop-icon">+</span>
        <span>{dropText(items.length)}</span>
      </div>
      {spec.library ? (
        <div hidden={full} data-part="input-tools" className="gen-input-tools flex flex-wrap gap-2.5 mt-3">
          <Button small ghost data-act="library" hidden={full} onClick={fromLibrary}>从素材库选</Button>
        </div>
      ) : null}
      <input ref={file} type="file" hidden accept={acceptAttr(spec)} data-input={id} onChange={onFiles} />
    </div>
  );
}
