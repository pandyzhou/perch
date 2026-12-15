// What the enlarged view of a picture is given (static/library.js: libOpenLightbox), and what the plugin pages hand to it and to the 素材库.
import type { ReactNode } from 'react';

/** A button or a link of the view's panel: what the old ctx.button / ctx.link / ctx.send made as a DOM node. */
export interface ViewAction {
  kind: 'button' | 'link';
  label: string;
  /** The old class words of a button ('small', 'small primary', 'small danger', 'small ghost'): `primary` comes first in the row, `danger` last. */
  cls?: string;
  /** A button's work: the button is off while it runs, a failure is an error toast (the old withBusy). */
  run?: () => unknown;
  /** A link's address, and the name its file is saved under. */
  href?: string;
  download?: string;
  /** A 拿去…: several of them share one menu. */
  send?: boolean;
  /** `data-act` of the element, for the checks. */
  act?: string;
  title?: string;
  /** Resolves false when the action turns out not to apply (the old `b.remove()`): it is taken out then. */
  alive?: Promise<boolean>;
}

/** What `actions(ctx)` of an item is called with. */
export interface ViewCtx {
  button(label: string, cls: string, fn: () => unknown): ViewAction;
  link(label: string, href: string, name?: string): ViewAction;
  send(label: string, fn: () => unknown): ViewAction;
  /** True in the enlarged view: its panel has a 复制 at every long text, so no button for it is wanted. */
  copies?: boolean;
  /** Close the view because the action shows a page of its own. */
  close(): void;
  /** The item left the list (deleted, kept or discarded). */
  drop(): void;
}

/** A picture (or, for the 素材库's sound cards, a sound) as the pages take it and the enlarged view shows it. */
export interface ViewItem {
  src: string;
  /** A lighter picture shown instead of `src`. */
  view?: string | null;
  thumb?: string | null;
  name?: string;
  path?: string;
  width?: number;
  height?: number;
  mtime?: number;
  size?: number;
  /** The view's heading (the name of the mode that made the picture). */
  title?: string;
  where?: string;
  note?: string;
  params?: unknown;
  meta?: unknown;
  paramsNote?: string;
  plugin?: string | null;
  section?: string;
  kind?: string;
  actions?: (ctx: ViewCtx) => ViewAction[];
  [extra: string]: unknown;
}

/** What the panel keeps while the view is open: the long texts that were unfolded, by their label. */
export interface ParamsViewState {
  open: Set<string>;
}

export type { ReactNode };
