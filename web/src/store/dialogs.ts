// The themed replacements for the browser's confirm() and prompt() (memConfirm and memPrompt of static/app.js):
// a call opens a dialog and returns a promise of the answer. The dialogs themselves are drawn by
// <DialogHost/> (ui/DialogHost.tsx), mounted once in App. Several may be open at once (the last is on top).
import { create } from 'zustand';
import type { PluginProblem } from '../api/types';

export interface ConfirmOptions {
  okText?: string;
  cancelText?: string;
  /** The OK button is the grape one (a destructive action), else the coral one. */
  danger?: boolean;
}

export interface PromptOptions {
  /** What the field holds at first (it is selected). */
  value?: string;
  placeholder?: string;
  okText?: string;
  maxLength?: number;
  /** A line between the title and the field. */
  message?: string;
  /** The field's type ("password" for a secret). */
  type?: string;
}

export interface ConfirmDialogSpec extends Required<ConfirmOptions> {
  kind: 'confirm';
  id: number;
  message: string;
  resolve: (ok: boolean) => void;
}

export interface PromptDialogSpec extends Required<PromptOptions> {
  kind: 'prompt';
  id: number;
  title: string;
  resolve: (text: string | null) => void;
}

/** A refusal of an install or a save with the places in the plugin's files that are wrong. */
export interface ProblemsDialogSpec {
  kind: 'problems';
  id: number;
  title: string;
  error: string;
  problems: PluginProblem[];
  resolve: () => void;
}

export type DialogSpec = ConfirmDialogSpec | PromptDialogSpec | ProblemsDialogSpec;

export const useDialogs = create<{ list: DialogSpec[] }>()(() => ({ list: [] }));

let seq = 0;

function open(spec: DialogSpec): void {
  useDialogs.setState((s) => ({ list: [...s.list, spec] }));
}

/** Ask a yes or no; resolves to true for OK, false for 取消, Escape or a click outside. */
export function confirmDialog(message: string, opt: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    seq += 1;
    open({
      kind: 'confirm',
      id: seq,
      message,
      okText: opt.okText ?? '确定',
      cancelText: opt.cancelText ?? '取消',
      danger: opt.danger ?? true,
      resolve,
    });
  });
}

/** Ask for a line of text; resolves to the trimmed text, or null for 取消, Escape or a click outside. */
export function promptDialog(title: string, opt: PromptOptions = {}): Promise<string | null> {
  return new Promise((resolve) => {
    seq += 1;
    open({
      kind: 'prompt',
      id: seq,
      title,
      value: opt.value ?? '',
      placeholder: opt.placeholder ?? '',
      okText: opt.okText ?? '确定',
      maxLength: opt.maxLength ?? 32,
      message: opt.message ?? '',
      type: opt.type ?? 'text',
      resolve,
    });
  });
}

/** The problems dialog (an install or a save the panel refused, and where in the files): resolves when it is closed with 知道了, Escape or a click outside. */
export function problemsDialog(title: string, error: string, problems: PluginProblem[]): Promise<void> {
  return new Promise((resolve) => {
    seq += 1;
    open({ kind: 'problems', id: seq, title, error, problems, resolve });
  });
}

/** Close a dialog with its answer (true / false for a confirmation, the text or null for a prompt). */
export function settleDialog(id: number, answer: boolean | string | null): void {
  const spec = useDialogs.getState().list.find((d) => d.id === id);
  if (!spec) return;
  useDialogs.setState((s) => ({ list: s.list.filter((d) => d.id !== id) }));
  if (spec.kind === 'confirm') spec.resolve(answer === true);
  else if (spec.kind === 'prompt') spec.resolve(typeof answer === 'string' ? answer : null);
  else spec.resolve();
}

/** What a prompt's field means when it is sent: the trimmed text, or null for an empty one (the dialog stays open). */
export function promptAnswer(raw: string): string | null {
  const v = raw.trim();
  return v ? v : null;
}
