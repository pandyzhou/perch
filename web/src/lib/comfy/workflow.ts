// The parts of a build result the comfyui runner relies on (a bad result is a bug of build.js): the prompt, the labels the
// progress shows and the outputs. Ported from `checkBuilt` of static/runners.js.
import { has, isObj } from '../http/files';
import type { Obj } from '../http/types';

/** What `checkBuilt` makes of a build result: the progress text of every node, and the node of every output. */
export interface Checked {
  labels: Record<string, string>;
  outputs: Record<string, string>;
}

/**
 * The labels (build's label, else the page's `progress.stages` of the node type, else the node type) and the outputs of a build
 * result; `bug(detail)` makes the Error of a bad one (`「<name>」的 build.js 出错：<detail>`).
 */
export function checkBuilt(spec: Obj, built: unknown, bug: (detail: string) => Error): Checked {
  if (!isObj(built)) throw bug('build() 没有返回结果');
  const prompt = built['prompt'];
  if (!isObj(prompt) || !Object.keys(prompt).length) throw bug('build() 没有返回 prompt（ComfyUI 的工作流）');
  Object.entries(prompt).forEach(([id, n]) => {
    if (!isObj(n) || typeof n['class_type'] !== 'string' || !n['class_type']) throw bug(`prompt 里的「${id}」不是节点（没有 class_type）`);
  });
  const node = (id: unknown): boolean => (typeof id === 'string' || typeof id === 'number') && has(prompt, String(id));
  const given = built['labels'] == null ? {} : built['labels'];
  if (!isObj(given)) throw bug('labels 应该是 {节点 id: 进度文字}');
  Object.keys(given).forEach((id) => {
    if (!node(id)) throw bug(`labels 里的「${id}」不是工作流里的节点`);
  });
  const outs = built['outputs'] == null ? {} : built['outputs'];
  if (!isObj(outs)) throw bug('outputs 应该是 {输出 id: 节点 id}');
  const outputs: Record<string, string> = {};
  Object.entries(outs).forEach(([o, id]) => {
    if (!node(id)) throw bug(`outputs.${o} 指向的「${String(id)}」不是工作流里的节点`);
    outputs[o] = String(id);
  });
  // what the progress says while a node runs: build's label, else the page's, else the node type
  const progress = isObj(spec['progress']) ? spec['progress'] : {};
  const stages = isObj(progress['stages']) ? progress['stages'] : {};
  const labels: Record<string, string> = {};
  Object.entries(prompt).forEach(([id, n]) => {
    const type = (n as Obj)['class_type'] as string;
    const l = given[id];
    const st = has(stages, type) ? stages[type] : null;
    labels[id] = (typeof l === 'string' && l) || (typeof st === 'string' && st) || type;
  });
  return { labels, outputs };
}
