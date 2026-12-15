// What a node's ui output and a prompt's history hold: the saved files and the text, and how a finished prompt ended. Ported
// from `filesOf`, `textOutputOf`, `take` and `syncJob` of static/runners.js.
import { isObj, kindOf, sameFile } from '../http/files';
import type { HttpJobFile, Obj } from '../http/types';
import { errText } from './errors';
import type { ComfyJob } from './types';

/** Keys of a ComfyUI node's ui output that list files: SaveImage, SaveAudio, VHS video nodes, SaveVideo. */
export const FILE_KEYS = ['images', 'audio', 'gifs', 'video', 'videos'];

/** The saved files of a node's ui output: those of type output (a PreviewImage's temp files are not results). */
export function filesOf(o: Obj): HttpJobFile[] {
  const out: HttpJobFile[] = [];
  FILE_KEYS.forEach((k) => {
    const list = o[k];
    (Array.isArray(list) ? (list as unknown[]) : []).forEach((f) => {
      if (isObj(f) && typeof f['filename'] === 'string' && f['filename'] && f['type'] === 'output') {
        out.push({ kind: kindOf(f['filename'], k), filename: f['filename'], subfolder: typeof f['subfolder'] === 'string' ? f['subfolder'] : '', type: 'output' });
      }
    });
  });
  return out;
}

/** The text of a node's `text` output: a string, or the pieces of a list joined (the old `[].concat(o.text).join('')`). */
export const textOf = (text: unknown): string => ([] as unknown[]).concat(text).join('');

/** The text output a node's text goes to: the one build mapped to it, else the page's only text output (the old `textOutputOf`). */
export function textOutputOf(spec: Obj, job: ComfyJob, node: unknown, display: unknown): string | null {
  const map = isObj(job.outputs) ? job.outputs : {};
  const ids = Object.keys(map);
  const hit = ids.find((id) => String(map[id]) === String(node)) || (display != null ? ids.find((id) => String(map[id]) === String(display)) : undefined);
  if (hit) return hit;
  const outs = Array.isArray(spec['outputs']) ? (spec['outputs'] as unknown[]) : [];
  const texts = outs.filter((o): o is Obj => isObj(o) && o['type'] === 'text' && !!o['id']).map((o) => String(o['id']));
  return texts.length === 1 && !ids.includes(texts[0] as string) ? (texts[0] as string) : null;
}

/** A node's ui output: its saved files (once each, keeping what this tab knows of them) and its text (the old `take`). */
export function take(spec: Obj, job: ComfyJob, node: unknown, display: unknown, o: unknown, before?: HttpJobFile[]): void {
  if (!isObj(o)) return;
  filesOf(o).forEach((f) => {
    if (job.files.some(sameFile(f))) return;
    const known = before && before.find(sameFile(f));
    job.files.push(known ? { ...f, ...known } : f);
  });
  if (o['text'] != null) {
    const id = textOutputOf(spec, job, node, display);
    if (id) job.texts[id] = textOf(o['text']);
  }
}

/** How a prompt ended, from its history entry. */
export type Ending = { status: 'error'; error: string } | { status: 'cancelled' } | { status: 'done' };

/** The history entry's own messages: an interrupted prompt's status_str is 'error' as well, so its message tells the two apart. */
export function endingOf(e: Obj): Ending {
  const st = isObj(e['status']) ? e['status'] : {};
  const msgs = (Array.isArray(st['messages']) ? (st['messages'] as unknown[]) : []).filter((x): x is unknown[] => Array.isArray(x));
  const err = msgs.find((x) => x[0] === 'execution_error');
  if (err) return { status: 'error', error: errText(err[1]) || '生成失败' };
  if (msgs.some((x) => x[0] === 'execution_interrupted')) return { status: 'cancelled' };
  if (st['status_str'] === 'error') return { status: 'error', error: '生成失败' };
  return { status: 'done' };
}

/** The entry of a prompt id in a /history/<id> answer, or null. */
export function historyEntry(h: unknown, id: string): Obj | null {
  const e = isObj(h) ? h[id] : null;
  return isObj(e) ? e : null;
}

/** The outputs of a history entry as [node, output] pairs. */
export const outputsOf = (e: Obj): [string, unknown][] => Object.entries(isObj(e['outputs']) ? e['outputs'] : {});

/** What runText reads out of a history entry: the text of the node, an error, or nothing yet. */
export type TextState = { text: string } | { error: string } | null;

/** The 扩写's history entry: the text of `node` (a PreviewAny), the error it ended with, or null while it goes on (the old loop of `runText`). */
export function textState(e: Obj, node: unknown): TextState {
  const o = isObj(e['outputs']) ? e['outputs'][String(node)] : null;
  if (isObj(o) && o['text'] != null) return { text: textOf(o['text']) };
  const st = isObj(e['status']) ? e['status'] : {};
  const msgs = (Array.isArray(st['messages']) ? (st['messages'] as unknown[]) : []).filter((x): x is unknown[] => Array.isArray(x));
  const err = msgs.find((x) => x[0] === 'execution_error');
  if (err) return { error: errText(err[1]) || '机器上的扩写出错了' };
  if (st['status_str'] === 'error') return { error: '机器上的扩写出错了' };
  if (st['completed']) return { error: '机器上的扩写没有返回文字' };
  return null;
}
