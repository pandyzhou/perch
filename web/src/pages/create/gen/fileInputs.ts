// Where the picture and sound inputs of a page plug in. The page's `addFiles` (controller.ts) decides which input takes dropped and pasted
// files and hands them to the handler of its kind; each does for them what the input does for files it got itself.
import { cleanAudio, cleanImages, type PageInput } from '../../../lib/page';
import { addAudioFiles, type AudioItem } from '../../../lib/page/audioInput';
import { addImageFiles, releasable, type ImageItem } from '../../../lib/page/imagesInput';
import { toast } from '../../../store/panel';
import { releaseSound, uploadSound, type SoundHost } from '../form/audioUploads';
import type { GenController } from './controller';

/** `at` is the place in the input's list a file is dropped at (null: at the end). */
export type FileHandler = (ctl: GenController, input: PageInput, files: File[], at: number | null) => void;

export const fileHandlers: { images?: FileHandler; audio?: FileHandler } = {};

/** The form of the mode shown, as the store has it. */
const formOf = (ctl: GenController): { mode: string; form: Record<string, unknown> } => {
  const s = ctl.store.getState();
  return { mode: s.mode, form: (s.forms[s.mode] ?? {}) as Record<string, unknown> };
};

fileHandlers.images = (ctl, input, files, at) => {
  const id = String(input.id);
  const cur = cleanImages(input, formOf(ctl).form[id]) as ImageItem[];
  const r = addImageFiles(input, cur, files, at, (f) => URL.createObjectURL(f));
  r.said.forEach((s) => { toast(s.text, s.type); });
  if (r.items === cur) return;
  r.released.forEach((it) => { if (releasable(it)) URL.revokeObjectURL(it.url); });
  ctl.setValue(id, r.items);
};

fileHandlers.audio = (ctl, input, files, at) => {
  const id = String(input.id);
  const start = formOf(ctl);
  const list = (): AudioItem[] => cleanAudio(input, (ctl.store.getState().forms[start.mode] ?? {})[id]) as AudioItem[];
  // the write-back goes to the mode the upload began in, also when another mode is shown by the time it ends
  const host: SoundHost | undefined = ctl.page.soundHost?.(id);
  if (!host) return;
  const r = addAudioFiles(input, list(), files, at);
  r.released.forEach(releaseSound);
  r.toasts.forEach((t) => { toast(t, 'error'); });
  if (!r.changed) return;
  ctl.setValue(id, r.items);
  r.uploads.forEach((u) => { void uploadSound(host, u.item, u.file); });
};
