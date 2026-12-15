import { Placeholder } from '../Placeholder';

/**
 * A plugin's generated page in 创作 (the form a plugin's `page:` spec describes, its runner and build.js).
 *
 * NOT PART OF THE MIGRATION BATCH: this page, and the code behind it in the old front end (static/pagegen.js,
 * components.js, runners.js, markdown.js, chat.js, buildbox*), stay as they are and are dealt with apart from
 * the pages of the other tabs. This is a placeholder that holds the route and nothing else; do not move any of
 * that logic here.
 */
export function PluginFormPage({ pluginId, name }: { pluginId: string; name: string }) {
  return (
    <div id="create-pane-page" data-part="pane" data-plugin={pluginId}>
      <Placeholder title={name}>
        <p className="muted text-muted text-[12px] font-bold my-[1em]">插件的页面由旧版前端生成，不在这次迁移里。</p>
      </Placeholder>
    </div>
  );
}
