// What the chat page works out about the pictures of its box, the system prompt with its presets, and the parameters, as plain functions
// (no DOM, no store): ported from the helpers of static/chat.js ("pictures of the composer", "the system prompt, presets and
// parameters") and of the number input of static/components.js.
import { loadForm, type PageInput, type PageView, type Rec, type SpecLike } from './page';
import { isObj, nz } from './page/util';

export const NO_VISION = '这个模型不能看图';
export const PIC_TYPE = /^image\/(png|jpeg|webp|gif)$/;
export const PIC_NAME = /\.(png|jpe?g|webp|gif)$/i;
export const PIC_EXT: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
/** The `accept` of the file chooser. */
export const PIC_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
/** Saving a changed system prompt or parameters waits this long after the last edit. */
export const SAVE_MS = 800;

/** A file that counts as a picture: by its type, else (no type) by its name. */
export const isPicFile = (f: { type: string; name?: string }): boolean => PIC_TYPE.test(f.type) || (!f.type && PIC_NAME.test(f.name || ''));

const chatCfg = (spec: unknown): Rec => {
  const c = isObj(spec) ? (spec as Rec)['chat'] : undefined;
  return isObj(c) ? c : {};
};

/** `chat.max_images` of the page, 8 when it says none, held between 1 and 16. */
export const maxPics = (spec: unknown): number => Math.min(16, Math.max(1, Number(chatCfg(spec)['max_images']) || 8));
/** `chat.max_image_mb` of the page, 20 when it says none, held between 1 and 50. */
export const maxPicMb = (spec: unknown): number => Math.min(50, Math.max(1, Number(chatCfg(spec)['max_image_mb']) || 20));

/** What was read of the model: unknown (`vision` null, or nothing read yet) counts as yes. */
export const noVision = (caps: { state: string; data: { vision?: boolean | null } | null }): boolean =>
  caps.state === 'ok' && !!caps.data && caps.data.vision === false;

/** A picture that was pasted with the name a browser gives it (image.png) is named by the moment it came. */
export function picName(name: string, pasted: boolean, type: string, now: number, seq: number): string {
  const nm = name || 'image.png';
  return pasted && /^image\.\w+$/i.test(nm) ? `pasted-${now}-${seq}.${PIC_EXT[type] || 'png'}` : nm;
}

export const tooMany = (max: number): string => `一条消息最多 ${max} 张图片`;

export interface PicFile {
  name: string;
  type: string;
  size: number;
}

/** What `plan` decided: the files to add (with the number each gets) and the words to tell. */
export interface FilePlan<F extends PicFile> {
  accepted: { file: F; name: string; id: number }[];
  toasts: string[];
}

/**
 * The files dropped, picked or pasted into the box: what is taken and what is said (static/chat.js: addFiles). Nothing is taken when the
 * model cannot see or no file is a picture; a picture that is too big is passed over; at the number of pictures a message takes the
 * rest is left (and said once). `seq` is the number the last picture got.
 */
export function planFiles<F extends PicFile>(
  files: readonly F[],
  o: { noVision: boolean; have: number; max: number; maxMb: number; pasted: boolean; now: number; seq: number },
): FilePlan<F> {
  const out: FilePlan<F> = { accepted: [], toasts: [] };
  if (!files.length) return out;
  if (o.noVision) { out.toasts.push(NO_VISION); return out; }
  const pics = files.filter(isPicFile);
  if (!pics.length) { out.toasts.push('只能发 PNG、JPG、WebP、GIF 图片'); return out; }
  const limit = o.maxMb * 1024 * 1024;
  let seq = o.seq;
  for (const f of pics) {
    if (o.have + out.accepted.length >= o.max) { out.toasts.push(tooMany(o.max)); break; }
    if (f.size > limit) { out.toasts.push(`「${f.name}」超过 ${o.maxMb} MB，没有加进来`); continue; }
    seq += 1;
    out.accepted.push({ file: f, name: picName(f.name, o.pasted, f.type, o.now, seq), id: seq });
  }
  return out;
}

/** Where an upload's answer says the picture is in the 素材库. */
export function libPathOf(r: { path?: unknown; name?: unknown; mtime?: unknown } | null | undefined, name: string): { lib: string; mtime: number } {
  const x = r || {};
  const path = typeof x.path === 'string' && x.path ? x.path : `uploads/${typeof x.name === 'string' && x.name ? x.name : name}`;
  return { lib: path, mtime: Number(x.mtime) || 0 };
}

/** A file of the 素材库 as the box takes it: referred to by its path. */
export interface LibPicItem {
  path?: unknown;
  name?: unknown;
  mtime?: unknown;
}

/** What `planLibrary` decided: the pictures to add (numbered from `seq`) and the words to tell. */
export interface LibraryPlan {
  accepted: { id: number; name: string; lib: string; mtime: number }[];
  toasts: string[];
}

/**
 * Pictures of the 素材库 (the picker, or 拿去对话) into the box (static/chat.js: addLibrary): nothing when the model cannot see; one that is
 * already there (by path) or has no path is passed over; at the number a message takes the rest is left, and said once.
 * `have` is the paths of the pictures that are in the box.
 */
export function planLibrary(items: readonly (LibPicItem | null | undefined)[], o: { noVision: boolean; have: readonly string[]; haveCount: number; max: number; seq: number }): LibraryPlan {
  const out: LibraryPlan = { accepted: [], toasts: [] };
  if (o.noVision) { out.toasts.push(NO_VISION); return out; }
  const paths = new Set(o.have);
  let count = o.haveCount;
  let seq = o.seq;
  for (const it of items) {
    if (!it || typeof it.path !== 'string' || paths.has(it.path)) continue;
    if (count >= o.max) continue;
    seq += 1;
    const nm = typeof it.name === 'string' && it.name ? it.name : it.path.split('/').pop() || it.path;
    out.accepted.push({ id: seq, name: nm, lib: it.path, mtime: Number(it.mtime) || 0 });
    paths.add(it.path);
    count += 1;
  }
  if (out.accepted.length < items.length && count >= o.max) out.toasts.push(tooMany(o.max));
  return out;
}

/** How many more pictures the picker may take, or 0 with the reason (the words to tell) when none. */
export function libraryRoom(o: { noVision: boolean; have: number; max: number }): { room: number; toast: string } {
  if (o.noVision) return { room: 0, toast: NO_VISION };
  const room = o.max - o.have;
  return room <= 0 ? { room: 0, toast: tooMany(o.max) } : { room, toast: '' };
}

/** A picture the 素材库 (or another page) offers to 拿去对话: its kind says image, or else its name does. */
export function canTakePicture(item: unknown): boolean {
  if (!isObj(item)) return false;
  const it = item as Rec;
  const named = String(it['name'] || it['path'] || '');
  const kind = it['kind'] || (PIC_NAME.test(named) ? 'image' : '');
  return kind === 'image';
}

/** The picture of 拿去对话 that is not in the 素材库: the file's type, else PNG. */
export const takenType = (type: string): string => (PIC_TYPE.test(type) ? type : 'image/png');

/** The words under the pictures when the model cannot see. */
export const noVisionNote = `${NO_VISION}：去掉图片再发`;

// ---------- the system prompt and presets ----------

/** A preset is the one in use when its text is the system prompt and that is not empty. */
export const presetOn = (preset: { system: string }, current: string): boolean => current !== '' && preset.system === current;

/** A failed request of settings or presets is told, unless the login ran out (the page goes to the login form) or the conversation is gone. */
export const failedQuietly = (e: unknown, alsoGone: boolean): boolean => {
  const x = e as { auth?: boolean; status?: number } | null;
  return !!x && (!!x.auth || x.status === 401 || (alsoGone && x.status === 404));
};

// ---------- the parameters ----------

/** The saved parameters with the form's values over them (an unknown key stays). */
export const mergeParams = (cur: unknown, form: Rec): Rec => ({ ...(isObj(cur) ? cur : {}), ...form });

/** The form's values after 恢复默认: the defaults of the mode, with the inputs `reset.keep` names left as they are. */
export function resetValues(spec: SpecLike, current: Rec, page: PageView): Rec {
  const fresh = loadForm(spec, 'chat', {}, page);
  const reset = spec['reset'];
  const keep = isObj(reset) && Array.isArray(reset['keep']) ? (reset['keep'] as string[]) : [];
  keep.forEach((k) => { if (current[k] !== undefined) fresh[k] = current[k]; });
  return fresh;
}

/** How a number input looks: a slider (`display: slider`) with its output and the words at its ends, else a field. */
export interface NumberView {
  slider: boolean;
  min: number | null;
  max: number | null;
  step: number | string | null;
  digits: number;
  ends: string[];
}

/** (components.js: numberBounds and the start of createNumber) */
export function numberView(spec: PageInput): NumberView {
  const count = spec.type === 'count';
  const lo = count ? 1 : nz(spec.min, -Infinity);
  const hi = count ? nz(spec['max'], 8) : nz(spec.max, Infinity);
  const step = count ? 1 : spec['step'];
  const ends = Array.isArray(spec['ends']) ? (spec['ends'] as unknown[]).slice(0, 2).map(String) : [];
  const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    slider: spec.type === 'number' && spec['display'] === 'slider',
    min: fin(lo),
    max: fin(hi),
    step: step == null ? null : (step as number | string),
    digits: Number(nz(spec['digits'], 2)),
    ends,
  };
}

/** The slider's output: the value with its decimals. */
export const outputText = (n: unknown, digits: number): string => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '');
