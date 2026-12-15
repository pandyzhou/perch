import { MachinesCard } from './plugins/MachinesCard';
import { PluginsCard } from './plugins/PluginsCard';
import { TokensCard } from './plugins/TokensCard';

/**
 * The 创作 › 插件 page: the held machines and what runs on them, the installed plugins (install, enable, update, delete),
 * the download tokens. Moved from static/plugins.js: the settings dialog (openPluginSettings, plugins/settings.ts) and the editor
 * of a plugin's files (openPluginEditor, plugins/editor.ts) are there too (the 额外模型 setting and the editor's 试运行 are not moved
 * over yet). The deploy dialog is `openDeployDialog` (store/pluginDialogs.ts); the dialogs and the notices after a grab are mounted in App.
 */
export function PluginsPage() {
  return (
    <>
      <MachinesCard />
      <PluginsCard />
      <TokensCard />
    </>
  );
}
