import { useBusy } from '../../../lib/busy';
import { noPageView } from '../../../lib/genpage';
import { kindText } from '../../../lib/plugins';
import { openPluginUi } from '../../../lib/pluginUi';
import { navigate } from '../../../router';
import { usePanel } from '../../../store/panel';
import type { Plugin } from '../../../api/types';
import { Button, Card, CardTitle, Callout, KindTag, LinkButton, Row } from '../../../ui';
import { plugPath, updateBuiltin } from '../plugins/actions';

/**
 * The page of a plugin without a generated one (static/app.js: renderPlaceholder, #create-pane-placeholder): why (no `page:`, a refused legacy
 * one, problems in its files), what it is, where it runs.
 */
export function NoPage({ plugin, shown }: { plugin: Plugin | undefined; shown: boolean }) {
  const machines = usePanel((s) => s.machines);
  const update = useBusy();
  if (!plugin) return <div id="create-pane-placeholder" data-part="page" hidden={!shown} />;
  const v = noPageView(plugin, machines);
  const text = plugin.description || '';
  return (
    <div id="create-pane-placeholder" data-part="page" data-plugin={plugin.id} hidden={!shown}>
      <Card className="cp-card">
        <div data-part="card-head" className="flex flex-wrap items-center justify-start gap-3 mb-3.5">
          <CardTitle flush>
            <span id="cp-name">{plugin.name}</span>
          </CardTitle>
          <KindTag kind={plugin.kind}>{kindText(plugin.kind)}</KindTag>
        </div>
        <p id="cp-desc" hidden={!text} className="cp-desc m-0 mb-4 text-[15px] leading-[1.6] whitespace-pre-line break-words">{text}</p>
        <Callout id="cp-note" data-part="note" error={v.note.error} className="cp-note mb-3">
          <span>{v.note.text}</span>
          {v.note.update && (
            <span className="flex gap-3.5 flex-wrap items-center">
              <Button small data-act="update-builtin" disabled={update.busy} onClick={() => { void update.run(() => updateBuiltin(plugin)); }}>{`更新到内置版本 ${v.note.update}`}</Button>
              <LinkButton href={plugPath(plugin.id, '/export')} download={`${plugin.id}.zip`}>导出</LinkButton>
            </span>
          )}
        </Callout>
        <p id="cp-state" className="cp-state muted text-muted font-bold text-[12px] m-0 break-words">{v.state}</p>
        <Row>
          <Button small variant="primary" id="btn-cp-open" hidden={!v.open} onClick={() => { if (v.open) openPluginUi(v.open); }}>
            {plugin.web_ui ? `打开 ${plugin.web_ui.title}` : '打开界面'}
          </Button>
          <Button small id="btn-cp-plugins" onClick={() => navigate({ tab: 'create', sub: 'plugins' })}>去「插件」页</Button>
        </Row>
      </Card>
    </div>
  );
}
