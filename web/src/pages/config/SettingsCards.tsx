import { FLAG_IDS, KEEPALIVE_FIELD, RETRY_FIELDS, type NumberField } from '../../lib/taskconfig';
import { leaveNumber, setFlag, typeNumber } from '../../store/config';
import { usePanel } from '../../store/panel';
import { Card, CardTitle, Checkbox, Field, InlineLabel, NumberInput, Note } from '../../ui';

/** A labelled number field of the task settings: what is typed is kept as text, the save follows when the field is left. */
function NumberFieldView({ f }: { f: NumberField }) {
  const text = usePanel((s) => s.draft?.[f.key]);
  return (
    <Field label={f.label}>
      <NumberInput
        id={f.id}
        min={f.min}
        max={f.max}
        value={text ?? ''}
        onChange={(e) => { typeNumber(f.key, e.target.value); }}
        onCommit={leaveNumber}
      />
    </Field>
  );
}

/** 重试策略: the five numbers of a grabbing round. */
export function RetryCard() {
  return (
    <Card>
      <CardTitle>重试策略</CardTitle>
      {RETRY_FIELDS.map((f) => <NumberFieldView key={f.key} f={f} />)}
    </Card>
  );
}

/** 抢到之后: keep-alive and grabbing again when the session is lost. */
export function AfterCard() {
  const config = usePanel((s) => s.config);
  return (
    <Card>
      <CardTitle>抢到之后</CardTitle>
      <InlineLabel>
        <Checkbox id={FLAG_IDS.keepalive_enabled} checked={config?.keepalive_enabled ?? false} onChange={(e) => { setFlag('keepalive_enabled', e.target.checked); }} />
        {' '}自动保活（定时在机器上执行一行代码）
      </InlineLabel>
      <NumberFieldView f={KEEPALIVE_FIELD} />
      <InlineLabel>
        <Checkbox id={FLAG_IDS.gpu_warm} checked={config?.gpu_warm ?? false} onChange={(e) => { setFlag('gpu_warm', e.target.checked); }} />
        {' '}空闲时让显卡定时工作（GPU 机器：每 2–4 分钟用小模型算 15 秒左右，有别的程序用显卡时暂停）
      </InlineLabel>
      <InlineLabel>
        <Checkbox id={FLAG_IDS.regrab_on_lost} checked={config?.regrab_on_lost ?? false} onChange={(e) => { setFlag('regrab_on_lost', e.target.checked); }} />
        {' '}会话丢失后自动重新抢
      </InlineLabel>
      <Note small>注意：持有机器期间会一直消耗 Colab 计算单元，用完请记得释放。</Note>
    </Card>
  );
}
