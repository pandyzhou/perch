import { toast } from '../../../store/panel';

/**
 * The settings dialog of a plugin (the old plugSettingsDialog). NOT MOVED OVER YET: it comes with the second batch of the
 * 插件 page. The 设置 button of a plugin's card and the deploy dialog's 「先在设置里填写…」 reach it through this function.
 */
export function openPluginSettings(id: string): void {
  void id;
  toast('这一部分还没有迁移');
}
