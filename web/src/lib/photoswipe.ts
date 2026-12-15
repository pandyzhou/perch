// PhotoSwipe 5.4.4, vendored at static/vendor/photoswipe.umd.min.js (served at /vendor/...; not an npm package). It is loaded as a
// script, once, and gives the global `PhotoSwipe`. This file says only what the enlarged view uses of it.
import { assetVersion } from '../store/stream';

export interface PswpPoint { x: number; y: number }

/** How a picture is zoomed: the levels PhotoSwipe computed for it. */
export interface PswpZoomLevels {
  initial: number;
  secondary: number;
  max: number;
  fit: number;
  elementSize: PswpPoint;
}

export interface PswpSlideData {
  src?: string;
  width?: number;
  height?: number;
  msrc?: string | undefined;
  alt?: string | undefined;
  html?: string;
}

export interface PswpSlide {
  isZoomable(): boolean;
  isPannable(): boolean;
  toggleZoom(at?: PswpPoint): void;
  zoomTo(level: number, at?: PswpPoint, duration?: number): void;
  currZoomLevel: number;
  zoomLevels: PswpZoomLevels;
  content: { isLoading(): boolean; data: PswpSlideData };
}

export interface PswpEvent {
  originalEvent: MouseEvent | PointerEvent | WheelEvent | KeyboardEvent | TouchEvent;
  preventDefault(): void;
}

export interface PswpOptions {
  appendToEl: HTMLElement;
  index: number;
  getViewportSizeFn: () => PswpPoint;
  padding: { top: number; bottom: number; left: number; right: number };
  arrowPrev: boolean;
  arrowNext: boolean;
  zoom: boolean;
  close: boolean;
  counter: boolean;
  preloader: boolean;
  escKey: boolean;
  closeOnVerticalDrag: boolean;
  pinchToClose: boolean;
  clickToCloseNonZoomable: boolean;
  imageClickAction: false;
  tapAction: false;
  trapFocus: boolean;
  returnFocus: boolean;
  showHideAnimationType: 'none';
  loop: boolean;
  allowPanToNext: boolean;
  preload: [number, number];
  bgClickAction: (at: PswpPoint, ev: PointerEvent) => void;
  doubleTapAction: 'zoom';
  zoomAnimationDuration: number;
  secondaryZoomLevel: (z: PswpZoomLevels) => number;
  maxZoomLevel: (z: PswpZoomLevels) => number;
  errorMsg: string;
}

export interface PhotoSwipeInstance {
  element: HTMLElement | undefined;
  /** The box's place on the page, which PhotoSwipe takes for its place in the window. */
  offset: PswpPoint;
  currSlide: PswpSlide | undefined;
  potentialIndex: number;
  mainScroll: { moveIndexBy(diff: number, animate?: boolean): void };
  on(name: string, fn: (e: PswpEvent) => void): void;
  addFilter(name: 'numItems', fn: () => number): void;
  addFilter(name: 'itemData', fn: (data: PswpSlideData, index: number) => PswpSlideData): void;
  addFilter(name: 'placeholderSrc', fn: (src: string | false, content: { data: PswpSlideData }) => string | false | undefined): void;
  init(): void;
  destroy(): void;
  updateSize(force?: boolean): void;
  refreshSlideContent(index: number): void;
}

export type PhotoSwipeCtor = new (options: PswpOptions) => PhotoSwipeInstance;

declare global {
  interface Window {
    PhotoSwipe?: PhotoSwipeCtor;
  }
}

/** The address of the script: with the version of the page's assets (none for the server's placeholder), which the browser keeps it under. */
export function photoSwipeUrl(version: string): string {
  const v = version && !version.startsWith('__') ? `?v=${encodeURIComponent(version)}` : '';
  return `/vendor/photoswipe.umd.min.js${v}`;
}

let loading: Promise<PhotoSwipeCtor | null> | null = null;

/** Put the script into the page (once) and give the constructor; null when it did not load (it may be asked for again). */
export function loadPhotoSwipe(): Promise<PhotoSwipeCtor | null> {
  if (typeof window.PhotoSwipe === 'function') return Promise.resolve(window.PhotoSwipe);
  if (loading) return loading;
  loading = new Promise<PhotoSwipeCtor | null>((resolve) => {
    const s = document.createElement('script');
    s.src = photoSwipeUrl(assetVersion());
    s.async = true;
    s.onload = () => resolve(typeof window.PhotoSwipe === 'function' ? window.PhotoSwipe : null);
    s.onerror = () => { s.remove(); resolve(null); };
    document.head.appendChild(s);
  }).then((c) => { if (!c) loading = null; return c; });
  return loading;
}
