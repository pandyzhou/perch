import { openSettingsDialog } from '../../../store/pluginDialogs';

/**
 * The settings dialog of a plugin (the old plugSettingsDialog; SettingsDialog.tsx draws it, PluginDialogHost mounts it). The 设置 button of
 * a plugin's card and the deploy dialog's 「先在设置里填写…」 reach it through this function. A setting of the type `models` (额外模型) is not
 * moved over yet: its field says so.
 */
export function openPluginSettings(id: string): void {
  openSettingsDialog(id);
}
