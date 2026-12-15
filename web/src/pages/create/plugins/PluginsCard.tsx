import { useRef } from 'react';
import { useBusy } from '../../../lib/busy';
import { cx } from '../../../lib/cx';
import { usePanel } from '../../../store/panel';
import { Button, Card, CardHead, FileInput, LinkButton, Note, Row } from '../../../ui';
import { installDismissed, installFromUrl, installPlugin } from './actions';
import { PluginCard } from './PluginCard';

function Dismissed() {
  const dismissed = usePanel((s) => s.plugins?.dismissed) ?? [];
  const busy = useBusy();
  return (
    <div id="pl-dismissed" data-part="pl-dismissed" hidden={!dismissed.length} className="pl-dismissed mt-5 pt-3.5 border-t-[3px] border-dashed border-ink">
      <h3 className="m-0 mb-2.5 text-[15px]">删掉的内置插件</h3>
      <ul id="pl-dismissed-list" className="pl-dismissed-list grid gap-2 m-0 p-0 list-none">
        {dismissed.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="pl-name text-[15px] font-black leading-[1.3] [word-break:break-all]">{d.name}</span>
            <span className="pl-version mono font-mono text-[12px] font-semibold text-muted">{d.version}</span>
            <Button small disabled={busy.busy} onClick={() => { void busy.run(() => installDismissed(d.id, d.name)); }}>安装</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 「已安装的插件」: the installed plugins with the ways to add one (a zip, a link), and the built-in ones that were deleted. */
export function PluginsCard() {
  const plugins = usePanel((s) => s.plugins);
  const error = usePanel((s) => s.pluginsError);
  const file = useRef<HTMLInputElement>(null);
  const uploadBtn = useBusy();
  const urlBtn = useBusy();
  const list = plugins?.plugins ?? [];
  return (
    <Card className="pl-card">
      <CardHead title="已安装的插件">
        <Row>
          <Button small id="btn-pl-upload" disabled={uploadBtn.busy} onClick={() => { file.current?.click(); }}>上传 zip</Button>
          <Button small ghost id="btn-pl-url" disabled={urlBtn.busy} onClick={() => { void urlBtn.run(installFromUrl); }}>从链接安装</Button>
          <LinkButton id="btn-pl-guide" href="/guide.html" target="_blank" rel="noopener">插件编写说明</LinkButton>
          <FileInput
            ref={file}
            id="pl-file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (f) void uploadBtn.run(() => installPlugin(f));
            }}
          />
        </Row>
      </CardHead>
      <div id="pl-list" data-part="pl-list" className="pl-list grid gap-4">
        {!plugins && (
          <Note bare className={cx('pl-loading my-[1em]', error && 'error-text text-error-text')}>
            {error ? `读取插件失败：${error}（面板重新连上后会再读）` : '加载中…'}
          </Note>
        )}
        {plugins && list.map((p) => <PluginCard key={p.id} p={p} />)}
        {plugins && !list.length && <Note className="pl-empty">还没有安装插件：上传一个 zip，或者从链接安装。</Note>}
      </div>
      {plugins && <Dismissed />}
    </Card>
  );
}
