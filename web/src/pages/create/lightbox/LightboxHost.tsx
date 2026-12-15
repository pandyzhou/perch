import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadPhotoSwipe, type PhotoSwipeCtor } from '../../../lib/photoswipe';
import { toast } from '../../../store/panel';
import { LightboxView } from './LightboxView';
import { closeLightbox, useLightbox } from './store';

/**
 * Draws the enlarged view while the store holds pictures (store.ts), and loads PhotoSwipe when it is mounted, so that the first click does
 * not wait for it. Mounted once, in App. A view is drawn over the page's end of the body, so that a dialog opened from it comes after it.
 */
export function LightboxHost() {
  const items = useLightbox((s) => s.items);
  const index = useLightbox((s) => s.index);
  const seq = useLightbox((s) => s.seq);
  const [Pswp, setPswp] = useState<PhotoSwipeCtor | null>(null);
  useEffect(() => {
    let live = true;
    void loadPhotoSwipe().then((c) => { if (live && c) setPswp(() => c); });
    return () => { live = false; };
  }, []);
  // an opening that finds PhotoSwipe not there asks again (it may have been a lost request) and, failing that, says so
  useEffect(() => {
    if (!items || Pswp) return undefined;
    let live = true;
    void loadPhotoSwipe().then((c) => {
      if (!live) return;
      if (c) setPswp(() => c);
      else { toast('看图用的组件没有加载出来，刷新页面再试', 'error'); closeLightbox(); }
    });
    return () => { live = false; };
  }, [items, Pswp, seq]);
  if (!items || !Pswp) return null;
  return createPortal(<LightboxView key={seq} items={items} index={index} Pswp={Pswp} />, document.body);
}
