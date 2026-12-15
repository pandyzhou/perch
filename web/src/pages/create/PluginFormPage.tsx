import type { Plugin } from '../../api/types';
import { Placeholder } from '../Placeholder';
import { ChatPage } from './chat/ChatPage';
import { isChatPlugin } from './chat/controller';

/**
 * A plugin's generated page in 创作 (the page a plugin's `page:` spec describes, its runner and build.js).
 *
 * MOVED OVER: the chat page, for a plugin whose page is `layout: chat` (the old static/chat.js with the logic of markdown.js, the
 * chat runner of runners.js, the build box and the pure parts of pagegen.js / components.js: web/src/lib/{markdown,chat,buildbox,page},
 * the page itself in ./chat, in batches: its list, header, thread and box first; sending and streaming, the messages' actions and the
 * pictures, the system prompt and the parameters after that).
 *
 * NOT PART OF THE MIGRATION: the forms of the other plugins (the studio and simple layouts: static/pagegen.js, components.js and the
 * rest of runners.js). They stay a placeholder that holds the route and nothing else; do not move their logic.
 *
 * `shown` is this sub-page being the one on screen; the 创作 page keeps a chat page mounted after it was shown (and hides it), so that
 * what it holds stays. `active` is the 创作 tab being on screen.
 */
export function PluginFormPage({ pluginId, name, plugin, shown, active }: { pluginId: string; name: string; plugin: Plugin | undefined; shown: boolean; active: boolean }) {
  if (isChatPlugin(plugin)) return <ChatPage plugin={plugin} shown={shown} active={active} />;
  return (
    <div data-part="page" data-plugin={pluginId} hidden={!shown}>
      <Placeholder title={name}>
        <p className="muted text-muted text-[12px] font-bold my-[1em]">插件的页面由旧版前端生成，不在这次迁移里。</p>
      </Placeholder>
    </div>
  );
}
