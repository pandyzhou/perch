// What the 素材库 and the enlarged view ask of the plugin pages (the old globals pageModeTag, pageModeLabel, pageImageActions and
// pageParamsView of static/pagegen.js). The plugin pages set them when they exist; until then every answer is "nothing".
import type { ReactNode } from 'react';
import { create } from 'zustand';
import type { ParamsViewState, ViewAction, ViewCtx, ViewItem } from './lightbox/types';

/** The coloured tag of a file made by a plugin page: the mode's colour name (honey, coral, blue, mint ...) and its label. */
export interface ModeTagView {
  color: string;
  label: string;
}

export interface PageHooks {
  modeTag(item: { params?: unknown; meta?: unknown; plugin?: string | null | undefined }): ModeTagView | null;
  /** The name of the mode that made a file, '' when no page knows it. */
  modeLabel(plugin: string | null | undefined, params: unknown): string;
  /** 复用参数 and the 拿去… of every page, for a picture or a sound. */
  imageActions(item: ViewItem, ctx: ViewCtx): ViewAction[];
  /** The settings that made a picture, or why there are none; null: nothing to show. */
  paramsView(item: ViewItem, view: ParamsViewState): ReactNode;
}

const NONE: PageHooks = { modeTag: () => null, modeLabel: () => '', imageActions: () => [], paramsView: () => null };
let hooks: PageHooks = NONE;

/** Grows whenever the answers of the hooks may have changed (the pages came, went or changed): read it to draw again. */
export const useHooksRev = create<{ n: number }>()(() => ({ n: 0 }));

export const pageHooks = (): PageHooks => hooks;

/** The plugin pages' answers; what is left out answers "nothing". */
export function setPageHooks(h: Partial<PageHooks>): void {
  hooks = { ...NONE, ...h };
  touchPageHooks();
}

/** The answers may have changed. */
export function touchPageHooks(): void {
  useHooksRev.setState((s) => ({ n: s.n + 1 }));
}
