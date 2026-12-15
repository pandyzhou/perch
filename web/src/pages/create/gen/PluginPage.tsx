import type { Plugin } from '../../../api/types';
import { pageSpecOk } from '../../../lib/page';
import { ChatPage } from '../chat/ChatPage';
import { isChatPlugin } from '../chat/controller';
import { GenPage } from './GenPage';
import { NoPage } from './NoPage';

/**
 * A plugin's page in 创作 (what the plugin's `page:` spec describes). A plugin whose page is `layout: chat` gets the chat page (../chat), a plugin
 * with another generated page the form page (GenPage, controller.ts), and a plugin without one the note that says why (NoPage).
 *
 * `shown` is this sub-page being the one on screen; the 创作 page keeps a chat page and a generated page mounted after they were shown (and hides them), so that
 * what they hold stays. `active` is the 创作 tab being on screen.
 */
export function PluginPage({ pluginId, plugin, shown, active }: { pluginId: string; name: string; plugin: Plugin | undefined; shown: boolean; active: boolean }) {
  if (isChatPlugin(plugin)) return <ChatPage plugin={plugin} shown={shown} active={active} />;
  if (plugin && pageSpecOk(plugin)) return <GenPage plugin={plugin} shown={shown} active={active} />;
  return <NoPage key={pluginId} plugin={plugin} shown={shown} />;
}
