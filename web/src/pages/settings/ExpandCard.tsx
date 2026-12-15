import { useRef, useState } from 'react';
import { api } from '../../api/client';
import type { ExpandAnswer, ExpandChange, ExpandKind, PanelSettings } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { errorText } from '../../lib/errors';
import {
  EXPAND_TEST_PROMPT,
  expandChange,
  expandForm,
  expandPlaceholders,
  expandTestFailed,
  expandTestWaiting,
  keyStateText,
  outputText,
  type ExpandForm,
} from '../../lib/expand';
import { confirmDialog } from '../../store/dialogs';
import { toast, usePanel } from '../../store/panel';
import { Button, Card, CardTitle, Dropdown, Field, Grid, Input, Note, Output, Sub, Textarea } from '../../ui';
import { ModelsPop, useModelsPop } from './ModelsPop';

const KINDS = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic' },
] as const;

/** 扩写提示词: the outside model (interface, address, key, model) and the instruction, with 获取模型, 测试 and 保存. */
export function ExpandCard() {
  const e = usePanel((s) => s.settings?.expand);
  const [form, setForm] = useState<ExpandForm>(() => expandForm(e));
  // the card has edits not saved yet: a settings event does not overwrite them
  const [dirty, setDirty] = useState(false);
  const [seen, setSeen] = useState(e);
  const [output, setOutput] = useState<string | null>(null);
  const save = useBusy();
  const clear = useBusy();
  const test = useBusy();
  const modelsButton = useRef<HTMLButtonElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);

  // the settings changed (a settings event, a save): the fields follow unless they hold edits
  if (seen !== e) {
    setSeen(e);
    if (!dirty) setForm(expandForm(e));
  }

  const edit = (patch: Partial<ExpandForm>): void => {
    setDirty(true);
    setForm((f) => ({ ...f, ...patch }));
  };
  const ctl = useModelsPop({ model: form.model, pick: (id) => { if (form.model.trim() !== id) edit({ model: id }); }, button: modelsButton, modelInput });

  /** Save, then draw the fields again from the answer. */
  const saveExpand = async (change: ExpandChange): Promise<void> => {
    const saved = await api<PanelSettings>('PUT', '/api/settings', { expand: change });
    setDirty(false);
    usePanel.setState({ settings: saved });
    setSeen(saved.expand);
    setForm(expandForm(saved.expand));
  };

  const onSave = (): void => {
    void save.run(async () => {
      await saveExpand(expandChange(form));
      toast('已保存', 'success');
    });
  };
  const onClearKey = (): void => {
    void clear.run(async () => {
      if (!(await confirmDialog('删掉保存的密钥？之后要重新填才能用外部模型扩写。', { okText: '删掉' }))) return;
      await saveExpand({ api_key: '' });
      toast('密钥已删掉');
    });
  };
  const onTest = (): void => {
    void test.run(async () => {
      if (dirty) await saveExpand(expandChange(form));
      setOutput(expandTestWaiting);
      try {
        const r = await api<ExpandAnswer>('POST', '/api/expand', { prompt: EXPAND_TEST_PROMPT });
        setOutput(outputText(r.text));
      } catch (err) {
        setOutput(expandTestFailed(errorText(err)));
      }
    });
  };

  const ph = expandPlaceholders(form.kind);
  return (
    <Card>
      <CardTitle>扩写提示词</CardTitle>
      <Note small>生图页提示词下面的「扩写」：先把一句话扩写成详细的描述，看过、改好再生成。扩写时可以选机器上的模型（机器上的 ComfyUI 要在运行），也可以选这里配的外部模型。</Note>
      <Sub>外部模型</Sub>
      <Grid>
        {/* a div, not a label: a click on the words would press the dropdown's button */}
        <div data-part="field" className="block mb-4 text-[12px] tracking-[.06em] uppercase">
          接口
          <Dropdown
            id="exp-kind"
            aria-label="接口"
            className="mt-1.5 normal-case tracking-normal"
            options={KINDS}
            value={form.kind}
            onChange={(v) => { edit({ kind: v as ExpandKind }); ctl.close(); }}
          />
        </div>
        <Field label="接口地址">
          <Input id="exp-base" autoComplete="off" spellCheck={false} placeholder={ph.base} value={form.base} onChange={(ev) => { edit({ base: ev.currentTarget.value }); ctl.close(); }} />
        </Field>
      </Grid>
      <Field label="密钥">
        <Input id="exp-key" type="password" autoComplete="new-password" placeholder="留空保持不变" value={form.key} onChange={(ev) => { edit({ key: ev.currentTarget.value }); ctl.close(); }} />
      </Field>
      <div data-part="row" className="flex flex-wrap items-center justify-between gap-2.5 mt-3">
        <Note id="exp-key-state" small bare>{keyStateText(e)}</Note>
        <Button id="btn-exp-clear-key" ghost small hidden={!e?.key_set} disabled={clear.busy} onClick={onClearKey}>删掉密钥</Button>
      </div>
      <div data-part="exp-model" className="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-end mt-[18px]">
        <Field label="模型名">
          <Input ref={modelInput} id="exp-model" autoComplete="off" spellCheck={false} placeholder={ph.model} value={form.model} onChange={(ev) => { edit({ model: ev.currentTarget.value }); }} />
        </Field>
        <Button
          ref={modelsButton}
          id="btn-exp-models"
          ghost
          className="mb-4 whitespace-nowrap"
          aria-haspopup="dialog"
          aria-expanded={ctl.pop.open}
          aria-controls="exp-models-pop"
          disabled={ctl.busy}
          onClick={() => { ctl.toggle(form); }}
        >
          获取模型
        </Button>
        <ModelsPop ctl={ctl} />
      </div>
      <Sub>扩写要求</Sub>
      <Textarea id="exp-system" rows={10} spellCheck={false} className="w-full min-h-[180px]" value={form.system} onChange={(ev) => { edit({ system: ev.currentTarget.value }); }} />
      <Note small>两种模型都按这段要求扩写。默认是 ComfyUI 官方 MOSS-Image 模板的要求：扩写成详细的英文描述。密钥只存在面板上，页面上看不到。</Note>
      <div data-part="row" className="flex flex-wrap items-center justify-end gap-3.5 mt-3">
        <Button id="btn-exp-default" ghost small onClick={() => { edit({ system: e?.system_default || '' }); }}>恢复默认要求</Button>
        <Button id="btn-exp-test" small disabled={test.busy} onClick={onTest}>测试外部模型</Button>
        <Button id="btn-exp-save" variant="primary" small disabled={save.busy} onClick={onSave}>保存</Button>
      </div>
      <Output id="exp-output" hidden={output === null}>{output ?? ''}</Output>
    </Card>
  );
}
