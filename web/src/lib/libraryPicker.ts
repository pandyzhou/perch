// The words and the arithmetic of the 素材库 picker without a DOM (static/components.js: libraryPicker): the title and the line under it by
// kind and room, the sections, the request, the toggling of the picked list, the empty text.
import type { LibItem } from './library';

/** One file of the 素材库, as the picker hands it to `onPick`. */
export type LibraryItem = LibItem;
export type PickerSection = 'uploads' | 'generated';

/** The list is asked for this many at a time. */
export const PICKER_PAGE = 40;
export const PICKER_TITLE = '从素材库选';

const NOUN: Readonly<Record<string, string>> = { image: '图片', audio: '声音', video: '视频' };
const UNIT: Readonly<Record<string, string>> = { image: '张', audio: '段' };

/** What the dialog is told: the options with their defaults filled in. */
export interface PickerOptions {
  kind: string;
  room: number;
  sections: PickerSection[];
}

/** `kind` is image when none, `room` at least 1, the sections only the two the panel has (uploads when none is left). */
export function pickerOptions(o: { kind?: string; room?: number; sections?: readonly string[] } | null | undefined): PickerOptions {
  const x = o || {};
  const sections = (Array.isArray(x.sections) ? x.sections : ['uploads']).filter((s): s is PickerSection => s === 'uploads' || s === 'generated');
  return { kind: x.kind || 'image', room: Math.max(1, Number(x.room) || 1), sections: sections.length ? sections : ['uploads'] };
}

/** The noun of a kind in the empty texts. */
export const pickerNoun = (kind: string): string => NOUN[kind] || '文件';
/** The counting word of a kind. */
export const pickerUnit = (kind: string): string => UNIT[kind] || '个';

/** The line under the title. */
export function pickerHint(kind: string, room: number): string {
  if (room > 1) return `点一下选中，最多再选 ${room} ${pickerUnit(kind)}。`;
  return `点一下选中这${kind === 'image' ? '张图' : kind === 'audio' ? '段声音' : '个文件'}。`;
}

export const pickerTabLabel = (section: PickerSection): string => (section === 'uploads' ? '上传的' : '生成的');

/** The submit button's words: the count of the picked ones, or 「用这几张」 before any. */
export const pickerOkText = (kind: string, picked: number): string => (picked ? `用这 ${picked} ${pickerUnit(kind)}` : `用这几${pickerUnit(kind)}`);

/** GET /api/library for a section, from `offset`. */
export const pickerQuery = (section: PickerSection, kind: string, offset: number): string =>
  `/api/library?section=${section}&kind=${encodeURIComponent(kind)}&offset=${offset}&limit=${PICKER_PAGE}`;

/** The text of a section that has nothing. */
export const pickerEmptyText = (section: PickerSection, kind: string): string => (section === 'uploads'
  ? `还没有上传过${pickerNoun(kind)}：在「素材库」的「上传的」里上传。`
  : `还没有生成过${pickerNoun(kind)}。`);

/** 加载更多 is hidden when everything is loaded, or the answer had nothing. */
export const pickerMoreHidden = (loaded: number, total: number, got: number): boolean => loaded >= (total || 0) || !got;

/** A click on a file when several may be picked: taken out when it was picked, put in when there is room, else nothing. */
export function togglePick<T extends { path: string }>(picked: readonly T[], it: T, room: number): T[] {
  const i = picked.findIndex((p) => p.path === it.path);
  if (i >= 0) return [...picked.slice(0, i), ...picked.slice(i + 1)];
  return picked.length < room ? [...picked, it] : [...picked];
}

export const isPicked = (picked: readonly { path: string }[], path: string): boolean => picked.some((p) => p.path === path);
