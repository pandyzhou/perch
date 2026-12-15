// What the 素材库's items ask of the rest of the panel: the plugin's name, the plugin pages' answers, the confirmation and the delete.
import { pageHooks } from '../hooks';
import { pluginById } from '../../../lib/plugins';
import type { ViewDeps } from '../../../lib/library';
import { confirmDialog } from '../../../store/dialogs';
import { libDeleteNow } from '../../../store/library';
import { usePanel } from '../../../store/panel';

/** The installed plugin's name, null when the plugin is gone. */
export const pluginNameOf = (id: string): string | null => pluginById(usePanel.getState().plugins?.plugins, id)?.name ?? null;

/** For `libViewItem`: what it needs at the moment a picture is opened. */
export const viewDeps = (): ViewDeps => ({
  pluginName: pluginNameOf,
  hooks: pageHooks(),
  confirm: confirmDialog,
  deleteNow: libDeleteNow,
});

/** The installed plugin's name as a component reads it: draws again when the plugins change. */
export function usePluginName(id: string | null | undefined): string | null {
  return usePanel((s) => (id ? (pluginById(s.plugins?.plugins, id)?.name ?? null) : null));
}
