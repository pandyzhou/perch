import { clean, loraAddDisabled, loraEmptyText, loraNewRow, loraRowView, loraView, type PageInput, type PageView } from '../../../lib/page';
import { Button, Dropdown } from '../../../ui';
import { DraftInput } from './DraftInput';

interface LoraRow { name: string; strength: number }

/**
 * The LoRA rows of a page's form (static/components.js: P.loras.create): the label, one row per LoRA (the file in a themed dropdown, the
 * strength in a number field, 移除), the line of an empty list and 添加 LoRA. The files are the machine's list, else the settings' models
 * (`loraNames`); a file the rows hold that the list lacks stays in its dropdown (marked 「机器上没有」 once the list is read). A row without
 * a name takes the first file, and the value says so at the next change. `onChange` gets all the rows. The 触发词 box that the old part fed
 * (`triggers.into`) is fed by the form (PageForm's `triggerSets`) from the rows this part holds.
 */
export function LorasField({ spec, value, page, onChange, hidden }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  onChange: (v: LoraRow[]) => void;
  hidden: boolean;
  inGrid?: boolean;
}) {
  const view = loraView(spec);
  const rows = (Array.isArray(value) ? value : []) as LoraRow[];
  const id = String(spec.id);
  const pluginName = (page as { pluginName?: () => string }).pluginName;
  // what the rows hold once a row without a name took the first file; every change goes through `clean` (the strength is held to its limits)
  const emit = (next: LoraRow[]): void => {
    onChange(clean(spec, next.map((r) => ({ ...r, name: loraRowView(spec, page, r.name).value })), page) as LoraRow[]);
  };
  return (
    <div hidden={hidden} data-part="loras-field" className="gen-field mb-[18px]">
      <span className="gen-label block mb-1.5 text-[12px] tracking-[.06em]">{String(spec.label || 'LoRA')}</span>
      <div data-part="lora-rows" className="gen-loras grid grid-cols-[minmax(0,1fr)] gap-2.5 mb-2.5">
        {rows.map((r, i) => {
          const rv = loraRowView(spec, page, r.name);
          return (
            <div key={i} data-part="lora-row" className="gen-lora flex items-center gap-2.5">
              <div className="gen-lora-name flex-1 min-w-0">
                <Dropdown
                  data-input={`${id}.name`}
                  aria-label="LoRA"
                  options={rv.options}
                  value={rv.value}
                  onChange={(n) => emit(rows.map((x, j) => (j === i ? { ...x, name: n } : x)))}
                />
              </div>
              <span className="gen-lora-x muted small flex-none text-[12px] font-bold text-muted">强度</span>
              <DraftInput
                data-input={`${id}.strength`}
                title="强度"
                aria-label="LoRA 强度"
                step={String(view.step)}
                min={String(view.min)}
                max={String(view.max)}
                value={String(r.strength)}
                onType={(t) => {
                  const n = parseFloat(t);
                  if (Number.isFinite(n)) emit(rows.map((x, j) => (j === i ? { ...x, strength: n } : x)));
                }}
                className="w-[84px] flex-none"
              />
              <Button small ghost onClick={() => emit(rows.filter((_, j) => j !== i))}>移除</Button>
            </div>
          );
        })}
        {!rows.length && (
          <p data-part="lora-empty" className="muted small gen-empty m-0 text-[12px] font-bold text-muted">
            {String(loraEmptyText(spec, page, pluginName ? pluginName() : ''))}
          </p>
        )}
      </div>
      <Button small ghost data-act="lora-add" disabled={loraAddDisabled(spec, page, rows)} onClick={() => emit([...rows, loraNewRow(spec, page, rows) as LoraRow])}>
        + 添加 LoRA
      </Button>
    </div>
  );
}
