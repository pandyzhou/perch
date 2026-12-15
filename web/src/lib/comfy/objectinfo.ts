// The lists a page asks of the selected machine, read from ComfyUI's model folders and `/object_info`: the sources, what each one
// reads, and the choices of an input. Ported from `comboOptions`, `sourcesOf`, `isSetting`, `machineSource`, `settingList` and the
// end of `readLists` of static/runners.js.
import { has, isObj } from '../http/files';
import type { ListSources, Obj } from '../http/types';

/** The choices of an object_info input, in both forms ComfyUI uses: [list, {…}] and ["COMBO", {options}] (the old `comboOptions`). */
export function comboOptions(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  let list: unknown[] | null = null;
  if (Array.isArray(input[0])) list = input[0] as unknown[];
  else if (input[0] === 'COMBO' && isObj(input[1]) && Array.isArray(input[1]['options'])) list = input[1]['options'] as unknown[];
  return list ? list.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number').map(String) : null;
}

/** The sources asked for: the given ones, else the page's `lists`; anything but an object is none. */
export function sourcesOf(spec: Obj, sources?: ListSources): ListSources {
  const s = sources === undefined ? spec['lists'] : sources;
  return isObj(s) ? s : {};
}

/** A `{setting, folder}` source: the file names of a `models` setting. */
const hasSetting = (s: Obj): boolean => typeof s['setting'] === 'string' && !!s['setting'];
export const isSetting = (s: unknown): s is Obj => isObj(s) && hasSetting(s);

/** What is read from the machine: a model folder, or the choices of one input of a node. */
export type MachineSource = { folder: string; node?: undefined; input?: undefined } | { node: string; input: string; folder?: undefined };

/** {folder} or {node, input} of a source read from the machine, else null (the old `machineSource`). */
export function machineSource(s: unknown): MachineSource | null {
  if (!isObj(s) || hasSetting(s)) return null;
  if (typeof s['models'] === 'string' && s['models']) return { folder: s['models'] };
  if (typeof s['enum'] === 'string') {
    const e = s['enum'];
    const i = e.indexOf('.');
    if (i > 0 && i < e.length - 1) return { node: e.slice(0, i), input: e.slice(i + 1) };
  }
  return null;
}

/** The file names of a `models` setting's folder, from the plugin's settings: what is not a file of that folder is left out. */
export function settingFiles(value: unknown, s: Obj): string[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[])
    .filter((x): x is Obj => isObj(x) && typeof x['filename'] === 'string' && !!x['filename'] && (!s['folder'] || x['folder'] === s['folder']))
    .map((x) => x['filename'] as string);
}

/** The model folder's answer: its strings, frozen (shared by every reader of the lists); anything but a list is unknown. */
export const folderList = (r: unknown): readonly string[] | null => (Array.isArray(r) ? Object.freeze((r as unknown[]).filter((x): x is string => typeof x === 'string')) : null);

/** What one node's `/object_info/<node>` answered: its info, false (no such node), or null (unknown: the request failed). */
export type NodeInfo = Obj | false | null;

/** The node's answer, as `nodes` keeps it: an answer without the node means that ComfyUI has no such node. */
export const nodeInfo = (r: unknown, node: string): NodeInfo => (isObj(r) ? (isObj(r[node]) ? (r[node] as Obj) : false) : null);

/** The choices of `input` of a node: null when unknown, [] (frozen) when ComfyUI has no such node. */
export function nodeChoices(info: NodeInfo, input: string): readonly string[] | null {
  if (info === null) return null;
  if (info === false) return Object.freeze([]);
  const inputs = isObj(info['input']) ? info['input'] : {};
  const pick = (part: string): unknown => {
    const p = inputs[part];
    return isObj(p) && has(p, input) ? p[input] : undefined;
  };
  const options = comboOptions(pick('required') || pick('optional'));
  return options && Object.freeze(options);
}
