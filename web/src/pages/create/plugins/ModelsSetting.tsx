import { useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../../../api/client';
import type { ExtraModel, SettingSchema } from '../../../api/types';
import { useBusy } from '../../../lib/busy';
import {
  checkModelLink, folderOptions, modelAddBody, modelAddedText, modelDeleteAsk, modelDeleteSub, modelHref, modelMeta, modelName, modelsOf, triggerWord,
} from '../../../lib/pluginSettings';
import { pluginById } from '../../../lib/plugins';
import { confirmDialog } from '../../../store/dialogs';
import { toast, usePanel } from '../../../store/panel';
import { loadPluginsSoon } from '../../../store/plugins';
import { Button, Dropdown, InlineSelect, Input } from '../../../ui';
import { plugPath } from './actions';

/** One extra model: its name (a link), what it is, 删除, and its trigger words. */
function ModelRow({ pluginId, settingId, m }: { pluginId: string; settingId: string; m: ExtraModel }) {
  const { busy, run } = useBusy();
  const words = m.trained_words ?? [];
  const remove = (): void => {
    void run(async () => {
      if (!(await confirmDialog(modelDeleteAsk(m), { okText: '删除' }))) return;
      await api('DELETE', plugPath(pluginId, modelDeleteSub(m.id, settingId)));
      toast('已删除');
      loadPluginsSoon();
    });
  };
  return (
    <li data-part="ps-model" data-id={m.id} className="min-w-0 px-3 py-2 bg-card border-3 border-ink">
      <div data-part="ps-model-top" className="flex items-start justify-between gap-2.5">
        <a
          data-part="ps-model-name"
          href={modelHref(m)}
          target="_blank"
          rel="noopener noreferrer"
          className="ps-model-name font-bold text-ink hover:text-on-accent [word-break:break-word]"
        >
          {modelName(m)}
        </a>
        <Button small ghost data-part="ps-model-del" className="flex-none" disabled={busy} onClick={remove}>删除</Button>
      </div>
      <span data-part="ps-model-meta" className="ps-model-meta muted block mt-1 text-[12px] font-bold text-muted [word-break:break-all]">{modelMeta(m)}</span>
      {words.length > 0 && (
        <div data-part="ps-model-words" className="ps-model-words flex flex-wrap items-center gap-1.5 max-h-24 mt-2 overflow-y-auto">
          <span className="muted text-[12px] font-bold text-muted">触发词</span>
          {words.map((x, i) => (
            <span key={i} data-part="ps-word" title={x} className="ps-word px-[7px] text-[12px] leading-5 border-2 border-ink bg-paper">{triggerWord(x)}</span>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * A `models` setting (the old psModels): the list of extra models, each added or removed at once (they are live, not part of 保存). The
 * list is the plugin's value in the store, which the `plugins` event and a reload after each request keep current.
 */
export function ModelsSetting({ pluginId, s, inputId }: { pluginId: string; s: SettingSchema; inputId: string }) {
  const plugin = usePanel((st) => pluginById(st.plugins?.plugins, pluginId));
  const list = modelsOf(plugin?.settings[s.id]);
  const [link, setLink] = useState('');
  const [folder, setFolder] = useState('');
  const { busy, run } = useBusy();
  const input = useRef<HTMLInputElement>(null);

  const add = (): void => {
    void run(async () => {
      let url: string;
      try {
        url = checkModelLink(link);
      } catch (e) {
        input.current?.focus();
        throw e;
      }
      const r = await api<{ model: ExtraModel }>('POST', plugPath(pluginId, '/models'), modelAddBody(s.id, url, folder));
      setLink('');
      toast(modelAddedText(r.model), 'success');
      loadPluginsSoon();
    });
  };
  // Enter adds the link, instead of saving the dialog
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!busy) add();
  };

  return (
    <div data-part="ps-models" className="ps-models">
      <ul data-part="ps-model-list" className="ps-model-list grid gap-2 mt-0 mx-0 mb-3 p-0 list-none">
        {list.length === 0 ? (
          <li data-part="ps-model-empty" className="empty muted min-w-0 px-3 py-2 text-[12px] font-bold text-muted border-3 border-dashed border-ink">还没有添加模型。</li>
        ) : list.map((m) => <ModelRow key={m.id} pluginId={pluginId} settingId={s.id} m={m} />)}
      </ul>
      <div data-part="ps-model-add" className="ps-model-add flex flex-wrap items-center gap-2.5">
        <Input
          ref={input}
          id={inputId}
          data-part="ps-model-url"
          type="url"
          autoComplete="off"
          placeholder="粘贴 Civitai 模型页面链接，或 HuggingFace 文件链接"
          className="flex-[1_1_220px] min-w-0 m-0"
          value={link}
          onChange={(e) => { setLink(e.currentTarget.value); }}
          onKeyDown={onKey}
        />
        <InlineSelect text="放到" width="w-[160px]">
          <Dropdown options={folderOptions(s)} value={folder} onChange={setFolder} />
        </InlineSelect>
        <Button small data-part="ps-model-add-btn" disabled={busy} onClick={add}>添加</Button>
      </div>
    </div>
  );
}
