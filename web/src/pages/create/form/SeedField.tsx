import { clean, seedFromInput, seedView, type PageInput, type PageView } from '../../../lib/page';
import { DraftInput } from './DraftInput';

interface SeedValue { value: number; random: boolean }

/**
 * The seed of a page's form (static/components.js: P.seed.create): the label's words and the 随机 box on one line, the number field under
 * it. The field shows the seed also while 随机 is on (the next image takes a new one); typing changes the seed and leaves the box as
 * it is, a text that is no number is ignored while typing and becomes 0 when the field is left. `onChange` gets `{value, random}`.
 */
export function SeedField({ spec, value, page, onChange, hidden }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  onChange: (v: SeedValue) => void;
  hidden: boolean;
  inGrid?: boolean;
}) {
  const v = seedView(spec);
  const cur = clean(spec, value, page) as SeedValue;
  const label = String(spec.label || spec.id);
  return (
    <div hidden={hidden} data-part="seed-field" className="gen-seed mb-3.5">
      <div data-part="seed-head" className="gen-seed-head flex items-center justify-between gap-2 h-[18px] mb-1.5 text-[12px] tracking-[.06em]">
        <span>{label}</span>
        <label title={String(v.randomHelp)} className="inline-flex items-center m-0 text-[12px] tracking-[0] normal-case">
          <input
            type="checkbox"
            data-input={`${String(spec.id)}.random`}
            checked={cur.random}
            onChange={(e) => onChange({ ...cur, random: e.target.checked })}
            className="cg-check cg-seed-check appearance-none flex-none inline-grid place-content-center w-4 h-4 mr-[5px] p-0 border-2 border-ink bg-card cursor-pointer shadow-[1px_1px_0_var(--shadow-ink)] checked:bg-mint"
          />
          {' '}{String(v.randomLabel)}
        </label>
      </div>
      <DraftInput
        data-input={spec.id}
        aria-label={label}
        min="0"
        max={String(v.max)}
        step="1"
        value={String(cur.value)}
        onType={(t) => { const n = seedFromInput(spec, page, cur, t, false); if (n) onChange(n); }}
        onSettle={(t) => {
          const n = seedFromInput(spec, page, cur, t, true);
          if (!n) return undefined;
          onChange(n);
          return String(n.value);
        }}
        className="w-full"
      />
    </div>
  );
}
