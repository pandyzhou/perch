import { useEffect, useState } from 'react';
import type { Plugin } from '../../../api/types';
import { cx } from '../../../lib/cx';
import { useBusy } from '../../../lib/busy';
import { errorText } from '../../../lib/errors';
import { kindText, plugApiModel, plugFacts } from '../../../lib/plugins';
import { toast } from '../../../store/panel';
import { Button, Callout, Checkbox, Chip, InlineLabel, KindTag, LinkButton, ProblemList, Tag } from '../../../ui';
import { deletePlugin, plugPath, setEnabled, updateBuiltin } from './actions';
import { openPluginEditor } from './editor';
import { openPluginSettings } from './settings';

/** An installed plugin: its name and version, the switch, what it says about itself, its problems, the offer of the built-in copy, the buttons. */
export function PluginCard({ p }: { p: Plugin }) {
  // the switch shows what the user chose while the request is on its way
  const [choice, setChoice] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => { setChoice(null); }, [p.enabled]);
  const updateBtn = useBusy();
  const editBtn = useBusy();
  const deleteBtn = useBusy();
  const on = choice ?? p.enabled;

  const onSwitch = async (want: boolean): Promise<void> => {
    setChoice(want);
    setPending(true);
    try {
      await setEnabled(p, want);
    } catch (e) {
      setChoice(null);
      toast(`${want ? '启用' : '停用'}「${p.name}」失败：${errorText(e)}`, 'error');
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      data-part="pl-item"
      data-id={p.id}
      data-enabled={p.enabled ? 'true' : 'false'}
      className={cx('pl-item min-w-0 px-4 py-3.5 bg-paper border-3', p.enabled ? 'border-ink shadow-hard-sm' : 'border-dashed border-ink')}
    >
      <div className="pl-head flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span data-part="pl-name" className={cx('pl-name text-[18px] font-black leading-[1.3] [word-break:break-all]', !p.enabled && 'text-faint')}>{p.name}</span>
        <span data-part="pl-version" className="pl-version mono font-mono text-[12px] font-semibold text-muted">{p.version || '版本未知'}</span>
        <KindTag kind={p.kind}>{kindText(p.kind)}</KindTag>
        {p.builtin && <Chip data-part="pl-builtin">内置</Chip>}
        {p.placeholder && <Tag data-part="pl-placeholder">占位</Tag>}
        <InlineLabel className="pl-enable mr-0! mb-0! ml-auto">
          <Checkbox data-part="pl-enable" checked={on} disabled={pending} onChange={(e) => { void onSwitch(e.currentTarget.checked); }} />
          <span>{on ? '已启用' : '已停用'}</span>
        </InlineLabel>
      </div>
      {p.description && <p data-part="pl-desc" className={cx('pl-desc mt-2.5 mb-0 leading-[1.6] whitespace-pre-line [word-break:break-word]', !p.enabled && 'text-faint')}>{p.description.trim()}</p>}
      <p data-part="pl-facts" className="pl-facts muted text-muted font-bold text-[12px] mt-2 mb-0 [word-break:break-word]">{plugFacts(p)}</p>
      {p.placeholder && <p data-part="pl-placeholder-text" className="pl-placeholder-text text-[12px] my-[1em]">{p.placeholder}</p>}
      {p.api?.kind && <p data-part="pl-api" className="pl-api muted text-muted font-bold text-[12px] mt-1 mb-0">{`OpenAI 接口：${plugApiModel(p)}`}</p>}
      {p.problems.length > 0 && <ProblemList problems={p.problems} />}
      {p.builtin && p.builtin.version !== p.version && (
        <Callout data-part="pl-update" className="pl-update mt-3">
          <span>{`面板自带的版本是 ${p.builtin.version}，这里装的是 ${p.version || '改坏的一份'}。`}</span>
          <Button small disabled={updateBtn.busy} onClick={() => { void updateBtn.run(() => updateBuiltin(p)); }}>{`更新到内置版本 ${p.builtin.version}`}</Button>
        </Callout>
      )}
      <div data-part="row" className="pl-buttons flex flex-wrap items-center gap-2.5 mt-3">
        {p.settings_schema.length > 0 && <Button small variant="primary" data-part="pl-settings" onClick={() => { openPluginSettings(p.id); }}>设置</Button>}
        <Button small data-part="pl-edit" disabled={editBtn.busy} onClick={() => { void editBtn.run(async () => { openPluginEditor(p.id); }); }}>编辑</Button>
        <LinkButton data-part="pl-export" href={plugPath(p.id, '/export')} download={`${p.id}.zip`}>导出</LinkButton>
        <Button small variant="danger" data-part="pl-delete" disabled={deleteBtn.busy} onClick={() => { void deleteBtn.run(() => deletePlugin(p)); }}>删除</Button>
      </div>
    </div>
  );
}
