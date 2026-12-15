// The open 素材库 picker (the old PageParts.libraryPicker): what it was asked, kept outside the components so that any page can open it.
import { create } from 'zustand';
import { pickerOptions, type LibraryItem, type PickerOptions } from '../../../lib/libraryPicker';

export interface PickerAsk extends PickerOptions {
  onPick(items: LibraryItem[]): void;
}

export interface PickerState {
  ask: PickerAsk | null;
  /** Grows with every opening: a picker opened over an open one starts over. */
  seq: number;
}

export const usePicker = create<PickerState>()(() => ({ ask: null, seq: 0 }));

export interface PickerOpt {
  kind?: 'image' | 'audio' | string;
  room?: number;
  sections?: string[];
  onPick(items: LibraryItem[]): void;
}

/** Show the picker: `onPick` is called with the files chosen (one at once when `room` is 1), and the dialog closes. */
export function openPicker(opt: PickerOpt): void {
  const o = pickerOptions(opt);
  const onPick = typeof opt.onPick === 'function' ? opt.onPick : (): void => undefined;
  usePicker.setState((s) => ({ ask: { ...o, onPick }, seq: s.seq + 1 }));
}

export function closePicker(): void {
  usePicker.setState({ ask: null });
}
