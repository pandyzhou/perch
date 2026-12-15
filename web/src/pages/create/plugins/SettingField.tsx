import type { SettingSchema } from '../../../api/types';
import { cx } from '../../../lib/cx';
import {
  appliesText, clearSecret, edited, isLive, resetField, resetLabel, secretIsSet, selectOptions, typedSecret, type FieldState,
} from '../../../lib/pluginSettings';
import { Button, Checkbox, Dropdown, InlineLabel, Input, Note, NumberInput, Textarea } from '../../../ui';
import { ModelsSetting } from './ModelsSetting';

// The little framed words of a field's head (the old .ps-required, .ps-applies and .pt-state): 11 px, a 2 px stroke.
const PILL = 'px-1.5 text-[11px] leading-[17px] border-2 border-ink whitespace-nowrap';

/**
 * One setting of a plugin in the settings dialog (the old psField): its head (the label, 必填, when it takes effect, 恢复默认), the control
 * of its type, the help. `state` is what the field holds, `onChange` takes the next one; `bad` is the words under a text that did not match
 * its pattern. A `models` setting is live: its list is read and changed at once (ModelsSetting).
 */
export function SettingField({ pluginId, s, current, state, bad, onChange, onInput }: {
  pluginId: string;
  s: SettingSchema;
  /** The value the plugin has now (what the field started from). */
  current: unknown;
  state: FieldState;
  bad: string;
  onChange: (next: FieldState) => void;
  /** The user typed in the field: the words under it go. */
  onInput: () => void;
}) {
  const inputId = `ps-${pluginId}-${s.id}`;
  const live = isLive(s);
  const set = secretIsSet(current);
  const edit = (patch: Partial<FieldState>): void => { onChange(edited(state, patch)); onInput(); };

  return (
    <div data-part="ps-field" data-setting={s.id} data-type={s.type} className={cx('ps-field mt-3.5 pt-3 border-t-2 border-dashed border-ink', `ps-${s.type}`)}>
      <div data-part="ps-head" className="ps-head flex flex-wrap items-center gap-x-2 gap-y-1.5 mb-1.5">
        <label htmlFor={inputId} data-part="ps-label" className="ps-label block m-0 text-[14px] tracking-[0] normal-case">{s.label}</label>
        {s.required && <span data-part="ps-required" className={cx('ps-required bg-coral text-on-strong', PILL)}>必填</span>}
        <span data-part="ps-applies" data-live={live ? 'true' : 'false'} className={cx('ps-applies', PILL, live ? 'live bg-mint text-on-accent' : 'bg-paper text-ink')}>{appliesText(s)}</span>
        {s.default != null && ['text', 'textarea', 'number', 'bool', 'select'].includes(s.type) && (
          <Button
            small
            ghost
            data-part="ps-reset"
            className="ps-reset ml-auto"
            hidden={!state.resetShown}
            onClick={() => { onChange(resetField(s, state)); onInput(); }}
          >
            {resetLabel(s)}
          </Button>
        )}
        {s.type === 'secret' && (
          <span data-part="ps-state" data-set={set && !state.cleared ? 'true' : 'false'} className={cx('pt-state', PILL, set && !state.cleared ? 'set bg-mint text-on-accent' : 'bg-card text-ink')}>
            {state.cleared ? '保存后清除' : set ? '已设置' : '未设置'}
          </span>
        )}
      </div>

      {s.type === 'text' && (
        <>
          <Input
            id={inputId}
            data-part="ps-input"
            autoComplete="off"
            spellCheck={false}
            value={state.value}
            onChange={(e) => { edit({ value: e.currentTarget.value }); }}
          />
          <p data-part="ps-error" hidden={!bad} className="ps-error error-text text-[12px] mt-1.5 mb-0 text-error-text [word-break:break-word]">{bad}</p>
        </>
      )}
      {s.type === 'textarea' && (
        <>
          <Textarea
            id={inputId}
            data-part="ps-input"
            rows={4}
            autoComplete="off"
            spellCheck={false}
            value={state.value}
            onChange={(e) => { edit({ value: e.currentTarget.value }); }}
          />
          <p data-part="ps-error" hidden={!bad} className="ps-error error-text text-[12px] mt-1.5 mb-0 text-error-text [word-break:break-word]">{bad}</p>
        </>
      )}
      {s.type === 'number' && (
        <NumberInput
          id={inputId}
          data-part="ps-input"
          min={s.min ?? undefined}
          max={s.max ?? undefined}
          step={s.step ?? 'any'}
          value={state.value}
          onChange={(e) => { edit({ value: e.currentTarget.value }); }}
        />
      )}
      {s.type === 'bool' && (
        <InlineLabel className="ps-bool mt-0.5 mr-0! mb-0!">
          <Checkbox id={inputId} data-part="ps-input" checked={state.checked} onChange={(e) => { edit({ checked: e.currentTarget.checked }); }} />
          <span>开启</span>
        </InlineLabel>
      )}
      {s.type === 'select' && (
        <Dropdown
          id={inputId}
          options={selectOptions(s)}
          value={state.value}
          onChange={(v) => { edit({ value: v, picked: true }); }}
        />
      )}
      {s.type === 'secret' && (
        <div data-part="ps-secret-row" className="ps-secret-row flex items-center gap-2">
          <Input
            id={inputId}
            data-part="ps-input"
            type="password"
            autoComplete="new-password"
            placeholder={set ? '已设置（留空不修改）' : '未设置'}
            className="flex-1 min-w-0"
            value={state.value}
            onChange={(e) => { onChange(typedSecret(state, e.currentTarget.value)); }}
          />
          <Button small ghost data-part="ps-clear" className="ps-clear" hidden={!set || state.cleared} onClick={() => { onChange(clearSecret(state)); }}>清除</Button>
        </div>
      )}
      {s.type === 'models' && <ModelsSetting pluginId={pluginId} s={s} inputId={inputId} />}
      {!['text', 'textarea', 'number', 'bool', 'select', 'secret', 'models'].includes(s.type) && (
        <Note small bare data-part="ps-unknown">{`面板不认识的设置类型 ${s.type}`}</Note>
      )}
      {s.help && <p data-part="ps-help" className="ps-help muted text-muted font-bold text-[12px] mt-1.5 mb-0 leading-normal [word-break:break-word]">{s.help}</p>}
    </div>
  );
}
