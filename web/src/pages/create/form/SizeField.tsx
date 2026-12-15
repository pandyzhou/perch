import { clean, sizeEditSide, sizePick, sizeSettleSide, sizeView, type PageInput, type PageView, type SizeValue } from '../../../lib/page';
import { Dropdown, InlineSelect } from '../../../ui';
import { cx } from '../../../lib/cx';
import { DraftInput } from './DraftInput';

type Side = 'width' | 'height';

/** One of the two custom fields: the word 宽 or 高 before a number field (`label > input`). */
function SideField({ spec, id, side, word, cur, min, max, step, onChange }: {
  spec: PageInput;
  id: string;
  side: Side;
  word: string;
  cur: SizeValue;
  min: unknown;
  max: unknown;
  step: unknown;
  onChange: (v: SizeValue) => void;
}) {
  return (
    <label className="block flex-1 m-0 text-[12px] tracking-[.06em] uppercase">
      {word}
      <DraftInput
        data-input={`${id}.${side}`}
        min={String(min)}
        max={String(max)}
        step={String(step)}
        value={String(cur[side])}
        onType={(t) => { const n = sizeEditSide(spec, cur, side, t); if (n) onChange(n); }}
        onSettle={(t) => {
          const r = sizeSettleSide(spec, cur, side, t);
          if (!r) return undefined;
          onChange(r.cur);
          return r.text;
        }}
        className="w-full mt-1.5"
      />
    </label>
  );
}

/**
 * The size of a page's form (static/components.js: P.size.create): the ratio chips (with 自定义 when the spec has `custom`), under them
 * the custom width and height while 自定义 is chosen, then a line with the megapixel choice (not while 自定义 is chosen) and
 * the output size, or the spec's `fit_note` when the picture decides the ratio. `onChange` gets `{aspect, mp, width, height}` whole.
 * The width and height keep what was typed while the field has the focus; they are held to the limits at once and snapped when the
 * field is left (the output line follows at once).
 */
export function SizeField({ spec, value, page, onChange, hidden }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  onChange: (v: SizeValue) => void;
  hidden: boolean;
  inGrid?: boolean;
}) {
  const cur = clean(spec, value, page) as SizeValue;
  const v = sizeView(spec, cur as unknown as Record<string, unknown>);
  const id = String(spec.id);
  const label = String(spec.label || spec.id);
  const mpValue = v.mpOptions.some(([k]) => k === v.mpValue) ? v.mpValue : (v.mpOptions[0]?.[0] ?? '');
  return (
    <div hidden={hidden} data-part="size-field" className="gen-size">
      {v.hasRatios && (
        <div className="gen-field mb-[18px]">
          <span className="gen-label block mb-1.5 text-[12px] tracking-[.06em]">{label}</span>
          <div data-part="size-ratios" className="gen-ratios flex flex-wrap gap-2.5">
            {v.chips.map((c) => (
              <button
                key={c.key}
                type="button"
                data-part="size-ratio"
                data-aspect={c.key}
                aria-pressed={c.active}
                onClick={() => onChange(sizePick(spec, cur, c.key))}
                className={cx('gen-ratio cg-ratio', c.active && 'active')}
              >
                <i className={c.shape ? undefined : 'custom'} style={c.shape ? { width: `${c.shape.width}px`, height: `${c.shape.height}px` } : undefined} />
                <span>{c.label}</span>
              </button>
            ))}
          </div>
          {v.custom && (
            <div hidden={!v.showCustom} data-part="size-row" className="gen-size-row flex items-end gap-2.5 mt-3 max-w-[320px]">
              <SideField spec={spec} id={id} side="width" word="宽" cur={cur} min={v.custom.min} max={v.custom.max} step={v.custom.step} onChange={onChange} />
              <span aria-hidden="true" className="gen-times pb-2.5 text-[18px]">×</span>
              <SideField spec={spec} id={id} side="height" word="高" cur={cur} min={v.custom.min} max={v.custom.max} step={v.custom.step} onChange={onChange} />
            </div>
          )}
        </div>
      )}
      <div data-part="size-line" className="gen-size-line flex items-center gap-4 flex-wrap mb-[18px]">
        {v.showMp && (
          <InlineSelect text={String(v.mpLabel)} width="w-[170px]" className="gen-mp whitespace-nowrap">
            <Dropdown
              data-input={`${id}.mp`}
              options={v.mpOptions.map(([k, l]) => ({ value: k, label: String(l) }))}
              value={mpValue}
              onChange={(k) => onChange({ ...cur, mp: parseFloat(k) })}
            />
          </InlineSelect>
        )}
        <span data-part="size-out" className="gen-size-out text-[13px] font-mono">{String(v.out)}</span>
      </div>
    </div>
  );
}
