import { api, apiRaw } from '../../../api/client';
import type { EditorAt, PluginFile } from '../../../api/types';
import { pluginById } from '../../../lib/plugins';
import { usePanel } from '../../../store/panel';
import { closeEditorDialogs, openEditorDialog } from '../../../store/pluginDialogs';
import { plugPath } from './actions';

/** The text of one of a plugin's files (a good answer is the text as it came). */
export const fileGet = (id: string, path: string) => apiRaw('GET', `${plugPath(id, '/file')}?path=${encodeURIComponent(path)}`, { text: true });

/** The address of a file for PUT and DELETE. */
export const filePath = (id: string, path: string): string => `${plugPath(id, '/file')}?path=${encodeURIComponent(path)}`;

/**
 * The editor of a plugin's files (the old plugEditor); `at` is a place in them to open at (a build.js error). The 编辑 button of a plugin's
 * card reaches it through this function. Resolves when the first file is open; rejects when the list or that file could not be read (the
 * editor stays open, empty). Nothing happens for a plugin that is not on the panel.
 */
export async function openPluginEditor(id: string, at?: EditorAt): Promise<void> {
  const p = pluginById(usePanel.getState().plugins?.plugins, id);
  if (!p) return;
  closeEditorDialogs();
  // every plugin has a plugin.yaml, the file shown first: asked for together with the list
  const yaml = fileGet(id, 'plugin.yaml');
  yaml.catch(() => undefined);
  const files = await api<PluginFile[]>('GET', plugPath(id, '/files'));
  await openEditorDialog(p, files, yaml, at);
}
