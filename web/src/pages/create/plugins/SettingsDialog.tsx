import { useState, type FormEvent } from 'react';
import { errorText } from '../../../lib/errors';
import { SettingError, hasEditable, initialState, readAll, type FieldState } from '../../../lib/pluginSettings';
import { toast } from '../../../store/panel';
import { closePluginDialog, type SettingsDialogSpec } from '../../../store/pluginDialogs';
import { Button, Modal, ModalMessage, Row } from '../../../ui';
import { savePluginSettings } from './actions';
import { SettingField } from './SettingField';

/** What takes the focus first: the control of the first setting that has one (a models setting and an unknown type have none), else the main button. */
function firstFocus(box: HTMLElement): HTMLElement | null {
  for (const f of Array.from(box.querySelectorAll<HTMLElement>('[data-part=ps-field]'))) {
    const el = f.querySelector<HTMLElement>('input, textarea, [data-part=select-btn]');
    if (el) return el;
  }
  return box.querySelector<HTMLElement>('[data-part=ps-ok]');
}

/**
 * The settings of a plugin, from its schema (the old plugSettingsDialog): shared by all machines; one 保存 sends only what was changed.
 * Nothing is sent when nothing changed. The values are checked here, with the panel's words, instead of by the browser's bubbles.
 */
export function SettingsDialog({ d }: { d: SettingsDialogSpec }) {
  const p = d.plugin;
  const [states, setStates] = useState<Record<string, FieldState>>(() => Object.fromEntries(p.settings_schema.map((s) => [s.id, initialState(s, p.settings[s.id])])));
  const [bad, setBad] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const editable = hasEditable(p.settings_schema);
  const close = (): void => { closePluginDialog(d.id); };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (sending) return;
    let values;
    try {
      values = readAll(p.settings_schema, p.settings, states);
    } catch (err) {
      if (err instanceof SettingError && err.inline) {
        setBad((b) => ({ ...b, [err.field]: err.message }));
        document.getElementById(`ps-${p.id}-${err.field}`)?.focus();
      }
      toast(errorText(err), 'error');
      return;
    }
    if (!Object.keys(values).length) {
      close();
      return;
    }
    setSending(true);
    try {
      await savePluginSettings(p.id, values);
      close();
      toast('设置已保存', 'success');
    } catch (err) {
      setSending(false);
      toast(errorText(err), 'error');
    }
  };

  return (
    <Modal title={`「${p.name}」的设置`} wide scroll className="ps-modal" onClose={close} initialFocus={firstFocus}>
      <form noValidate onSubmit={(e) => { void submit(e); }}>
        <ModalMessage className="ps-intro text-[13px]! text-muted!">所有机器共用这一份。标着「立即生效」的改了马上发给运行中的机器，「下次部署生效」的在下次部署时用上。</ModalMessage>
        {p.settings_schema.map((s) => {
          const st = states[s.id];
          return st && (
            <SettingField
              key={s.id}
              pluginId={p.id}
              s={s}
              current={p.settings[s.id]}
              state={st}
              bad={bad[s.id] ?? ''}
              onChange={(next) => { setStates((all) => ({ ...all, [s.id]: next })); }}
              onInput={() => { setBad((b) => (b[s.id] ? { ...b, [s.id]: '' } : b)); }}
            />
          );
        })}
        <Row end>
          {editable && <Button type="button" data-part="ps-cancel" onClick={close}>取消</Button>}
          <Button type="submit" variant="primary" data-part="ps-ok" disabled={sending}>{editable ? '保存' : '完成'}</Button>
        </Row>
      </form>
    </Modal>
  );
}
