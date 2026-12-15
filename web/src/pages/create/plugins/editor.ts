import { toast } from '../../../store/panel';

/**
 * The editor of a plugin's files (the old plugEditor); `at` is a place in them to jump to. NOT MOVED OVER YET: it comes with
 * the third batch of the 插件 page. The 编辑 button of a plugin's card reaches it through this function.
 */
export function openPluginEditor(id: string, at?: { file: string; line: number; column: number }): void {
  void id;
  void at;
  toast('这一部分还没有迁移');
}
