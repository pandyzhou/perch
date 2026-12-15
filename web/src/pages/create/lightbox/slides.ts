// What PhotoSwipe is shown for an item: the picture with its size (it lays a picture out by its pixel size before the picture is there),
// or a note while the size is read from the picture, or when it does not load.
import { altText } from '../../../lib/lightbox';
import type { PswpSlideData } from '../../../lib/photoswipe';
import type { ViewItem } from './types';

/** Pixel size of a picture the panel gave no size for, read from the picture itself; null if it does not load. */
export function imageSize(src: string): Promise<[number, number] | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth && im.naturalHeight ? [im.naturalWidth, im.naturalHeight] : null);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

/** What the view knows about an item beyond what the pages gave it. */
interface Read { sizing?: Promise<void>; broken?: boolean }
const reads = new WeakMap<ViewItem, Read>();

const note = (text: string): PswpSlideData => ({ html: `<p class="gen-lb-note" data-part="lb-note">${text}</p>` });

/** The slide data of `it`. `after(it)` is called when its size has been read (or has failed), to lay the slide out again. */
export function slideData(it: ViewItem, after: (it: ViewItem) => void): PswpSlideData {
  if (it.width && it.height) {
    return { src: it.view || it.src, width: it.width, height: it.height, msrc: it.thumb || undefined, alt: altText(it) };
  }
  let r = reads.get(it);
  if (!r) { r = {}; reads.set(it, r); }
  if (r.broken) return note('图片没能加载。');
  if (!r.sizing) {
    const mine = r;
    r.sizing = imageSize(it.view || it.src).then((wh) => {
      if (wh) {
        it.width = wh[0];
        it.height = wh[1];
      } else {
        mine.broken = true;
      }
      after(it);
    });
  }
  return note('加载中…');
}
