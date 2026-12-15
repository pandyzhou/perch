import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  keyLevel, maxLevel, menuStop, readSide, secondaryLevel, tabStop, wheelTurn, writeSide, zoomWords,
} from '../../../lib/lightbox';
import type { PhotoSwipeCtor, PhotoSwipeInstance, PswpEvent } from '../../../lib/photoswipe';
import { cx } from '../../../lib/cx';
import { ActionMenu } from './ActionMenu';
import { LightboxPanel, type PanelFns } from './LightboxPanel';
import { slideData } from './slides';
import { closeLightbox } from './store';
import type { ParamsViewState, ViewAction, ViewItem } from './types';

/** The tool buttons over the stage keep the base of a button (the rules for them are `button.gen-lb-tool` in app.css). */
const TOOL = 'gen-lb-tool';

interface MenuState { anchor: HTMLElement; acts: ViewAction[] }
type ZoomState = ReturnType<typeof zoomWords>;

/** What the view's handlers keep between two draws. */
interface Ctl {
  pswp: PhotoSwipeInstance | null;
  shown: ViewItem | undefined;
  menu: MenuState | null;
  closed: boolean;
  /** A button of the picture closed the view (复用参数, a 拿去…): it shows a page of its own, so the old place of this page is not put back. */
  byAction: boolean;
  api: Api | null;
}

interface Api {
  go(d: number): void;
  flip(at?: { x: number; y: number }): void;
  setSide(on: boolean): void;
  close(byAction?: boolean): void;
  drop(it: ViewItem): void;
  toggleMenu(anchor: HTMLElement, acts: ViewAction[]): void;
  closeMenu(refocus: boolean): void;
  fitList(): void;
}

const isTop = (backdrop: HTMLElement | null): boolean =>
  !!backdrop && Array.from(document.querySelectorAll('[data-part="modal-backdrop"]')).pop() === backdrop;

/**
 * The enlarged view, over the whole window (static/library.js: libOpenLightbox): the picture on a dark stage and, beside it (below it in
 * a narrow window), a panel with what made the picture and what can be done with it. The picture is laid out by PhotoSwipe, which has
 * its own buttons, counter, ways of closing, focus handling and clicks off; the dialog, the panel and every button are ours. A double
 * click of the mouse switches between fitting the stage and full size, a single click on the picture does nothing, and one beside the
 * picture closes the view. `items` is the list of the opening: an item that is dropped is taken out of it.
 */
export function LightboxView({ items, index, Pswp }: { items: ViewItem[]; index: number; Pswp: PhotoSwipeCtor }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const acts = useRef<HTMLDivElement>(null);
  const prev = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [sideOn, setSideOn] = useState(readSide);
  const [shown, setShown] = useState<ViewItem | undefined>(() => items[index]);
  /** A new panel (its buttons are made anew) for every picture it describes. */
  const [panel, setPanel] = useState(0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const [loading, setLoading] = useState(false);
  const [off, setOff] = useState<[boolean, boolean]>([true, true]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  // the long texts that were unfolded, by their label: they stay unfolded on the next picture
  const [view] = useState<ParamsViewState>(() => ({ open: new Set() }));
  const ctl = useRef<Ctl>({ pswp: null, shown: items[index], menu: null, closed: false, byAction: false, api: null });

  const fns = useMemo<PanelFns>(() => ({
    close: (byAction) => ctl.current.api?.close(byAction),
    drop: (it) => ctl.current.api?.drop(it),
    toggleMenu: (anchor, list) => ctl.current.api?.toggleMenu(anchor, list),
  }), []);

  const away = useCallback(() => ctl.current.api?.closeMenu(false), []);

  useLayoutEffect(() => {
    const c = ctl.current;
    const bd = backdrop.current;
    const bx = box.current;
    const md = media.current;
    if (!bd || !bx || !md) return undefined;
    c.closed = false;
    c.byAction = false;
    const prevFocus = document.activeElement;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // the page under the view loses its scrollbar and keeps its place: the view has the whole window
    const root = document.documentElement;
    const pageFlow = root.style.overflow;
    const pageAt: [number, number] = [window.scrollX, window.scrollY];
    root.style.overflow = 'hidden';
    let sideNow = readSide();
    // what was pressed last: the double click below is the mouse's (a finger's double tap is PhotoSwipe's)
    let pointer = 'mouse';

    const closeMenu = (refocus: boolean): void => {
      const m = c.menu;
      if (!m) return;
      c.menu = null;
      setMenu(null);
      if (refocus && m.anchor.isConnected) m.anchor.focus({ preventScroll: true });
    };
    const unmount = (): void => {
      const old = c.pswp;
      if (!old) return;
      c.pswp = null;
      old.destroy();
      old.element?.remove(); // PhotoSwipe takes it out by itself, but a moment later
    };
    const close = (byAction?: boolean): void => {
      if (c.closed) return;
      c.closed = true;
      c.byAction = byAction === true; // close is a click handler and PhotoSwipe's too, and gets their event: only true counts
      closeLightbox();
    };
    // PhotoSwipe takes a pointer's place in its box to be its place on the page less `offset`, and sets
    // `offset` for a box at the top of the window: put it right for this box, before every use
    const place = (): void => {
      const p = c.pswp;
      if (!p || !p.element) return;
      const r = p.element.getBoundingClientRect();
      p.offset.x = r.left + window.scrollX;
      p.offset.y = r.top + window.scrollY;
    };
    /** Between fitting the stage and full size (twice that for a picture that fits at nearly full size), at a place of the stage. */
    const flip = (at?: { x: number; y: number }): void => {
      const s = c.pswp?.currSlide;
      if (s && s.isZoomable()) s.toggleZoom(at);
    };

    const drawZoom = (): void => {
      const s = c.pswp?.currSlide;
      if (!s || !s.isZoomable()) { setZoom(null); return; }
      const w = zoomWords(s.currZoomLevel, s.currZoomLevel === s.zoomLevels.initial, s.zoomLevels.secondary);
      setZoom((z) => (z && z.text === w.text && z.hint === w.hint ? z : w));
    };
    const drawLoading = (): void => {
      const s = c.pswp?.currSlide;
      setLoading(!!s && s.content.isLoading());
    };
    /** Bring the buttons and the panel in line with the picture PhotoSwipe shows or is moving to. */
    const sync = (): void => {
      const p = c.pswp;
      if (!p) return;
      const k = p.potentialIndex;
      const offs: [boolean, boolean] = [k <= 0, k >= items.length - 1];
      // a button that goes off must not keep the focus
      if ((offs[0] && document.activeElement === prev.current) || (offs[1] && document.activeElement === next.current)) bx.focus({ preventScroll: true });
      setOff((was) => (was[0] === offs[0] && was[1] === offs[1] ? was : offs));
      const it = items[k];
      if (it && it !== c.shown) {
        closeMenu(false); // the menu is of the panel that goes
        c.shown = it;
        setShown(it);
        setPanel((n) => n + 1);
      }
      drawZoom();
      drawLoading();
    };
    const go = (d: number): void => {
      if (!c.pswp) return;
      c.pswp.mainScroll.moveIndexBy(d, !calm);
      sync();
    };
    /** The list's right padding is short by the room its scrollbar's gutter takes: the texts end where the head and the buttons do. */
    const fitList = (): void => {
      const list = body.current;
      if (list && list.offsetWidth) list.style.setProperty('--lb-bar', `${list.offsetWidth - list.clientWidth}px`);
      // a note (已复制 …) appears in the window's bottom corner, where the panel has its buttons: it goes up by their row
      root.style.setProperty('--toast-up', `${acts.current ? acts.current.offsetHeight : 0}px`);
    };
    const setSide = (on: boolean): void => {
      sideNow = on;
      writeSide(on);
      closeMenu(false);
      flushSync(() => setSideOn(on));
      fitList();
      // the button that had the focus may be gone with the panel
      const at = document.activeElement;
      if (isTop(bd) && !(at instanceof HTMLElement && bx.contains(at) && at.offsetParent)) bx.focus({ preventScroll: true });
    };

    const slide = (it: ViewItem) => slideData(it, (done) => {
      const k = items.indexOf(done);
      const p = c.pswp;
      if (c.closed || !p || k < 0) return;
      p.refreshSlideContent(k);
      if (done === c.shown) redraw();
    });

    const mount = (i: number): void => {
      unmount();
      const p: PhotoSwipeInstance = new Pswp({
        appendToEl: md,
        index: i,
        getViewportSizeFn: () => ({ x: md.clientWidth, y: md.clientHeight }),
        padding: { top: 12, bottom: 12, left: 12, right: 12 }, // a picture that fills the stage keeps off its edges
        // what this view does without: PhotoSwipe's buttons and counter, its ways of closing, its focus handling,
        // and what it does at a click on the picture or at a tap
        arrowPrev: false, arrowNext: false, zoom: false, close: false, counter: false, preloader: false,
        escKey: false, closeOnVerticalDrag: false, pinchToClose: false, clickToCloseNonZoomable: false,
        imageClickAction: false, tapAction: false, trapFocus: false, returnFocus: false,
        showHideAnimationType: 'none',
        loop: false,
        allowPanToNext: false, // an enlarged picture moved to its edge stays there: the arrows change the picture
        preload: [1, 1], // one neighbour each side: a slow link must not queue megabytes before a click
        // a click of the mouse beside the picture closes the view (`at` is where it was pressed: a press that
        // moved was no click); a finger has 关闭 for that
        bgClickAction: (at, ev) => {
          if (Math.hypot(ev.pageX - p.offset.x - at.x, ev.pageY - p.offset.y - at.y) < 6) close();
        },
        // a double tap, like the double click, switches between fitting the stage and full size
        doubleTapAction: 'zoom',
        zoomAnimationDuration: calm ? 0 : 180,
        secondaryZoomLevel: (z) => secondaryLevel(z.fit),
        // four times its size, more for a picture that is small on the stage, and no layer past 8192 pixels
        maxZoomLevel: (z) => maxLevel(z.fit, z.elementSize),
        errorMsg: '图片没能加载。',
      });
      c.pswp = p;
      const on = (name: string, fn: (e: PswpEvent) => void): void => p.on(name, (e) => { if (p === c.pswp) fn(e); });
      p.addFilter('numItems', () => items.length);
      p.addFilter('itemData', (_data, k) => { const it = items[k]; return it ? slide(it) : {}; });
      // the small picture stands in until the full one has arrived, for every image
      p.addFilter('placeholderSrc', (src, content) => content.data.msrc || src);
      on('updateScrollOffset', place);
      on('pointerMove', (e) => {
        // a mouse does not slide the pictures: pressed on one that fits the stage, it moves nothing
        const ev = e.originalEvent;
        const mouse = ('pointerType' in ev && ev.pointerType === 'mouse') || ev.type === 'mousemove';
        if (mouse && !p.currSlide?.isPannable()) e.preventDefault();
      });
      on('wheel', (e) => {
        // PhotoSwipe's own wheel zooming takes the pointer's place in the window for its place in the box:
        // the same zooming, with the place in the box
        e.preventDefault();
        const ev = e.originalEvent;
        const s = p.currSlide;
        if (!(ev instanceof WheelEvent) || !p.element || !s || !s.isZoomable()) return;
        const r = p.element.getBoundingClientRect();
        s.zoomTo(s.currZoomLevel * 2 ** wheelTurn(ev.deltaY, ev.deltaMode), { x: ev.clientX - r.left, y: ev.clientY - r.top });
      });
      on('keydown', (e) => {
        // of PhotoSwipe's keys this view keeps z (zoom) and, on an enlarged picture, up and down (move it);
        // the others are handled in onKey, and none while a dialog or the menu lies over the picture
        const ev = e.originalEvent;
        const keep = ev instanceof KeyboardEvent && (ev.key === 'z' || ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && !!p.currSlide?.isPannable()));
        if (!keep || c.menu || ev.defaultPrevented || !isTop(bd)) e.preventDefault();
      });
      on('change', sync);
      on('moveMainScroll', sync);
      on('zoomPanUpdate', drawZoom);
      on('loadComplete', drawLoading);
      on('close', () => close());
      p.init();
      p.element?.setAttribute('role', 'group');
      p.element?.setAttribute('aria-label', '图片');
      place();
      sync();
    };

    /** An image left the list (deleted, kept or discarded): on with the others, or close after the last one. */
    const drop = (it: ViewItem): void => {
      const k = items.indexOf(it);
      if (c.closed || k < 0) return;
      items.splice(k, 1);
      if (!items.length) {
        close();
        return;
      }
      const at = c.shown && c.shown !== it ? items.indexOf(c.shown) : Math.min(k, items.length - 1);
      mount(at);
      redraw();
    };

    const toggleMenu = (anchor: HTMLElement, list: ViewAction[]): void => {
      const again = c.menu?.anchor === anchor;
      closeMenu(false);
      if (again) return;
      c.menu = { anchor, acts: list };
      setMenu(c.menu);
    };

    c.api = { go, flip, setSide, close, drop, toggleMenu, closeMenu, fitList };

    // the stage changed its size (the window, or the panel came or went): the picture is laid out anew, and an open menu is no longer at its button
    const watch = new ResizeObserver(() => {
      closeMenu(false);
      c.pswp?.updateSize();
      fitList(); // the row of buttons may have wrapped
    });
    watch.observe(md);

    const placed = (): void => place();
    (['pointerdown', 'touchstart', 'mousedown'] as const).forEach((t) => md.addEventListener(t, placed, { capture: true, passive: true }));
    const onDown = (e: PointerEvent): void => { pointer = e.pointerType || 'mouse'; };
    md.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    // the double click of a mouse: PhotoSwipe has a finger's double tap, and for a mouse only the single click
    const onDbl = (e: MouseEvent): void => {
      const p = c.pswp;
      if (pointer !== 'mouse' || !p || !p.element || !(e.target instanceof Element) || !e.target.classList.contains('pswp__img')) return;
      const r = p.element.getBoundingClientRect();
      flip({ x: e.clientX - r.left, y: e.clientY - r.top });
    };
    md.addEventListener('dblclick', onDbl);

    const onKey = (e: KeyboardEvent): void => {
      if (!isTop(bd)) return; // a confirm dialog on top handles its own keys
      const plain = !(e.ctrlKey || e.metaKey || e.altKey);
      const at0 = document.activeElement;
      const typing = !!at0 && /^(INPUT|TEXTAREA)$/.test(at0.tagName);
      if (e.key === 'Escape') {
        e.preventDefault();
        if (c.menu) closeMenu(true);
        else close();
      } else if (e.key === 'Tab') {
        // the focus stays in the dialog
        const stops = Array.from(bx.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')).filter((x) => x.offsetParent);
        e.preventDefault();
        if (stops.length) stops[tabStop(at0 instanceof HTMLElement ? stops.indexOf(at0) : -1, stops.length, e.shiftKey)]?.focus();
      } else if (c.menu) {
        // while the menu is open, up and down are its own and the picture stays
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const its = Array.from(bx.querySelectorAll<HTMLElement>('[data-part="lb-menu"] button:not(:disabled)'));
        e.preventDefault();
        if (its.length) its[menuStop(at0 instanceof HTMLElement ? its.indexOf(at0) : -1, its.length, e.key === 'ArrowDown')]?.focus();
      } else if (!plain || typing) {
        // the browser's own
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey) {
        e.preventDefault();
        go(e.key === 'ArrowLeft' ? -1 : 1);
      } else if ((e.key === 'i' || e.key === 'I') && !e.shiftKey) {
        e.preventDefault();
        setSide(!sideNow);
      } else {
        const s = c.pswp?.currSlide;
        const to = s ? keyLevel(e.key, s.currZoomLevel, s.zoomLevels.initial) : null;
        if (!s || to === null || !s.isZoomable()) return;
        e.preventDefault();
        s.zoomTo(to, undefined, calm ? 0 : 120);
      }
    };
    document.addEventListener('keydown', onKey, true);

    mount(index);
    fitList();
    bx.focus({ preventScroll: true });

    return () => {
      c.closed = true;
      c.api = null;
      document.removeEventListener('keydown', onKey, true);
      watch.disconnect();
      (['pointerdown', 'touchstart', 'mousedown'] as const).forEach((t) => md.removeEventListener(t, placed, { capture: true }));
      md.removeEventListener('pointerdown', onDown, { capture: true });
      md.removeEventListener('dblclick', onDbl);
      c.menu = null;
      unmount();
      root.style.overflow = pageFlow;
      root.style.removeProperty('--toast-up');
      if (!c.byAction) window.scrollTo(pageAt[0], pageAt[1]);
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus();
    };
    // the view is made once per opening (the host gives it a key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the panel of another picture: its row of buttons may have another height, and the focus of a button that is gone comes back to the view
  useLayoutEffect(() => {
    ctl.current.api?.fitList();
    const bx = box.current;
    if (bx && isTop(backdrop.current) && !bx.contains(document.activeElement)) bx.focus({ preventScroll: true });
  }, [panel]);

  const k = shown ? items.indexOf(shown) : -1;
  const [prevOff, nextOff] = off;
  const api = (): Api | null => ctl.current.api;
  return (
    <div
      ref={backdrop}
      data-part="modal-backdrop"
      data-lb-backdrop=""
      className="modal-backdrop gen-lb-backdrop fixed inset-0 z-[200] flex items-stretch p-0 bg-[#121212] touch-none animate-[gen-lb-in_.12s_ease-out_both]"
    >
      <div
        ref={box}
        data-part="lb"
        role="dialog"
        aria-modal="true"
        aria-label="图片详情"
        tabIndex={-1}
        className={cx('gen-lightbox', !sideOn && 'no-side')}
      >
        <div ref={media} data-part="lb-media" className="gen-lb-media">
          <button
            ref={prev}
            type="button"
            data-part="lb-prev"
            className={cx(TOOL, 'gen-lb-nav prev')}
            aria-label="上一张"
            title="上一张（←）"
            hidden={items.length < 2}
            disabled={prevOff}
            onClick={() => api()?.go(-1)}
          >
            ‹
          </button>
          <button
            ref={next}
            type="button"
            data-part="lb-next"
            className={cx(TOOL, 'gen-lb-nav next')}
            aria-label="下一张"
            title="下一张（→）"
            hidden={items.length < 2}
            disabled={nextOff}
            onClick={() => api()?.go(1)}
          >
            ›
          </button>
          <div className="gen-lb-bar start">
            <span data-part="lb-count" className="gen-lb-chip gen-lb-count" hidden={items.length < 2 || k < 0}>{`${k + 1} / ${items.length}`}</span>
            <span data-part="lb-loading" className="gen-lb-chip gen-lb-loading" hidden={!loading}>大图加载中…</span>
          </div>
          <div className="gen-lb-bar end">
            <button
              type="button"
              data-part="lb-zoom"
              className={cx(TOOL, 'gen-lb-zoom')}
              hidden={!zoom}
              title={zoom?.title}
              aria-label={zoom?.label}
              data-hint={zoom?.hint}
              onClick={() => api()?.flip()}
            >
              {zoom?.text}
            </button>
            <button
              type="button"
              data-part="lb-info"
              className={cx(TOOL, 'gen-lb-info')}
              title="显示或收起图片的详情（I）"
              aria-pressed={sideOn}
              onClick={() => api()?.setSide(!sideOn)}
            >
              详情
            </button>
            <button type="button" data-part="lb-close" className={cx(TOOL, 'gen-lb-x')} title="关闭（Esc）" onClick={() => api()?.close()}>关闭</button>
          </div>
        </div>
        <div data-part="lb-side" className="gen-lb-side" hidden={!sideOn}>
          {shown && <LightboxPanel key={panel} item={shown} view={view} fns={fns} bodyRef={body} actsRef={acts} menuOpen={!!menu} />}
        </div>
        {menu && <ActionMenu anchor={menu.anchor} acts={menu.acts} away={away} />}
      </div>
    </div>
  );
}
