// What the buttons of the 插件 page do: each is one request (or a few) with its questions and its note, as in static/plugins.js.
// A failure is thrown: the button's `useBusy` says why in a toast.
import { api, apiRaw } from '../../../api/client';
import type { Plugin, TokensView } from '../../../api/types';
import { classifyInstall, deleteAsk, stopAsk, updateBuiltinAsk } from '../../../lib/plugins';
import type { SettingValue } from '../../../lib/pluginSettings';
import { tokenClearAsk, tokenLabel } from '../../../lib/tokens';
import { confirmDialog, problemsDialog, promptDialog } from '../../../store/dialogs';
import { toast, usePanel } from '../../../store/panel';
import { askRedeploy } from '../../../store/pluginDialogs';
import { loadPluginsSoon } from '../../../store/plugins';

const enc = encodeURIComponent;
/** /api/plugins/<id><sub> */
export const plugPath = (id: string, sub = ''): string => `/api/plugins/${enc(id)}${sub}`;

/** Install a plugin from a zip (a File) or a link; one that is installed already is overwritten when the user agrees. */
export async function installPlugin(source: File | string): Promise<void> {
  let overwrite = false;
  for (;;) {
    const r = await apiRaw('POST', `/api/plugins/install${overwrite ? '?overwrite=1' : ''}`,
      typeof source === 'string' ? { json: { url: source } } : { body: source, headers: { 'Content-Type': 'application/zip' } });
    const out = classifyInstall(r.status, r.ok, r.data, overwrite);
    if (out.kind === 'done') {
      toast(out.message, 'success');
      loadPluginsSoon();
      return;
    }
    if (out.kind === 'conflict') {
      if (!(await confirmDialog(out.ask, { okText: '覆盖' }))) return;
      overwrite = true;
      continue;
    }
    if (out.kind === 'problems') {
      await problemsDialog('插件有错误，没有安装', out.error, out.problems);
      return;
    }
    throw new Error(out.message);
  }
}

/** 「从链接安装」: ask for the link, install from it. */
export async function installFromUrl(): Promise<void> {
  const url = await promptDialog('从链接安装插件', {
    placeholder: 'https://…/plugin.zip',
    maxLength: 2000,
    okText: '安装',
    type: 'url',
    message: 'zip 的根目录有 plugin.yaml，或者只有一个文件夹、里面有 plugin.yaml（GitHub 的「Download ZIP」链接就是这样）。',
  });
  if (url) await installPlugin(url);
}

/** Replace an installed built-in plugin's files with the panel's own copy, when the user agrees. */
export async function updateBuiltin(p: Plugin): Promise<void> {
  if (!p.builtin) return;
  if (!(await confirmDialog(updateBuiltinAsk(p, p.builtin.version), { okText: '更新', danger: false }))) return;
  const r = await api<{ version: string }>('POST', `/api/plugins/builtin/${enc(p.id)}`);
  toast(`「${p.name}」已更新到 ${r.version}`, 'success');
  loadPluginsSoon();
}

/** Install a built-in plugin that was deleted. */
export async function installDismissed(id: string, name: string): Promise<void> {
  const r = await api<{ version: string }>('POST', `/api/plugins/builtin/${enc(id)}`);
  toast(`已安装「${name}」${r.version}`, 'success');
  loadPluginsSoon();
}

/** The switch of a plugin card: enable or disable. Throws, the card puts the switch back. */
export async function setEnabled(p: Plugin, enabled: boolean): Promise<void> {
  await api('PATCH', plugPath(p.id), { enabled });
  toast(enabled ? `已启用「${p.name}」` : `已停用「${p.name}」`, 'success');
  loadPluginsSoon();
}

/** 删除: asks first. */
export async function deletePlugin(p: Plugin): Promise<void> {
  if (!(await confirmDialog(deleteAsk(p), { okText: '删除' }))) return;
  await api('DELETE', plugPath(p.id));
  toast(`已删除「${p.name}」`);
  loadPluginsSoon();
}

/** 更新代理程序. */
export async function restartAgent(account: string, session: string): Promise<void> {
  const r = await api<{ message: string }>('POST', '/api/plugins/agent/restart', { account, session });
  toast(r.message);
}

/** 停止: asks first. */
export async function stopInstance(account: string, session: string, plugin: string, name: string): Promise<void> {
  if (!(await confirmDialog(stopAsk(session, name), { okText: '停止' }))) return;
  const r = await api<{ message: string }>('POST', '/api/plugins/stop', { account, session, plugin });
  toast(r.message);
}

/** Deploy a plugin again on its machine; the variant can change on the way. */
export async function redeploy(account: string, session: string, plugin: string): Promise<void> {
  const answer = await askRedeploy(account, session, plugin);
  if (!answer) return;
  const r = await api<{ message: string }>('POST', '/api/plugins/deploy', { account, session, plugin, variant: answer.variant });
  toast(r.message);
}

/** Save tokens (a name with "" clears it); the page's view of which are set follows. */
export async function saveTokens(body: Record<string, string>): Promise<void> {
  const view = await api<TokensView>('PUT', '/api/tokens', body);
  const s = usePanel.getState();
  if (s.plugins) usePanel.setState({ plugins: { ...s.plugins, tokens: view } });
}

/** Save the changed settings of a plugin; the answer is the plugin as it is now, which replaces the page's copy (the card follows). */
export async function savePluginSettings(id: string, values: Record<string, SettingValue>): Promise<void> {
  const r = await api<{ plugin?: Plugin }>('PUT', plugPath(id, '/settings'), { values });
  const s = usePanel.getState();
  const now = r.plugin;
  if (now && s.plugins) usePanel.setState({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((x) => (x.id === id ? now : x)) } });
}

/** 清除: asks first; false when the user said no. */
export async function clearToken(name: string): Promise<boolean> {
  if (!(await confirmDialog(tokenClearAsk(name), { okText: '清除' }))) return false;
  await saveTokens({ [name]: '' });
  toast(`已清除 ${tokenLabel(name)} 令牌`);
  return true;
}
