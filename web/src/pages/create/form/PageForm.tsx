import { useState, type ReactNode } from 'react';
import { cx } from '../../../lib/cx';
import { formLayout, type GroupBlock, type LayoutBlock, type LayoutItem, type PageView, type Rec } from '../../../lib/page';
import { Button, Row } from '../../../ui';
import { NumberField, ToggleField } from './NumberField';

/** The columns of a group's grid by `groups.<name>.columns` (static/style.css: .gen-cols-N; more than two become two on a phone). */
const COLS: Readonly<Record<string, string>> = {
  '1': 'grid-cols-[minmax(0,1fr)]',
  '2': 'grid-cols-[repeat(2,minmax(0,1fr))]',
  '3': 'grid-cols-[repeat(3,minmax(0,1fr))] max-[640px]:grid-cols-[repeat(2,minmax(0,1fr))]',
  '5': 'grid-cols-[repeat(5,minmax(0,1fr))] max-[640px]:grid-cols-[repeat(2,minmax(0,1fr))]',
  '6': 'grid-cols-[repeat(6,minmax(0,1fr))] max-[640px]:grid-cols-[repeat(2,minmax(0,1fr))]',
};

/** `.gen-grid`: label parts side by side, 14 px between the columns, lined up at their lower edge. */
const grid = 'grid gap-x-3.5 gap-y-0 items-end';

function Part({ item, values, page, onChange, inGrid, inChecks }: {
  item: LayoutItem;
  values: Rec;
  page: PageView;
  onChange: (id: string, value: unknown) => void;
  inGrid: boolean;
  inChecks: boolean;
}) {
  const s = item.spec;
  const id = String(s.id ?? '');
  if (s.type === 'number') {
    return <NumberField spec={s} value={values[id]} page={page} hidden={item.hidden} inGrid={inGrid} onChange={(v) => onChange(id, v)} />;
  }
  if (s.type === 'toggle') {
    return <ToggleField spec={s} value={values[id]} hidden={item.hidden} inGrid={inGrid} inChecks={inChecks} onChange={(v) => onChange(id, v)} />;
  }
  // the other input types have not moved over
  return (
    <p hidden={item.hidden} data-part="input-pending" data-input={id} className="muted m-0 mb-3.5 text-[12px] font-bold text-muted">
      这一种输入还没有迁移
    </p>
  );
}

function Group({ block, ...rest }: { block: GroupBlock } & Omit<Parameters<typeof Part>[0], 'item' | 'inGrid' | 'inChecks'>) {
  const checks = block.layout === 'checks';
  const cols = block.numbers ? 'grid-cols-[repeat(4,minmax(0,1fr))] max-[640px]:grid-cols-[repeat(2,minmax(0,1fr))]'
    : (block.columns ? COLS[String(block.columns)] : undefined) ?? 'grid-cols-[repeat(auto-fill,minmax(140px,1fr))]';
  return (
    <div
      hidden={block.hidden}
      data-group={block.group}
      className={checks ? 'gen-checks flex flex-col gap-2.5 mt-0.5 mb-3.5' : cx('gen-grid', grid, cols)}
    >
      {block.items.map((item, i) => <Part key={`${String(item.spec.id)}:${i}`} item={item} inGrid={!checks} inChecks={checks} {...rest} />)}
    </div>
  );
}

function Blocks({ blocks, ...rest }: { blocks: LayoutBlock[] } & Omit<Parameters<typeof Part>[0], 'item' | 'inGrid' | 'inChecks'>) {
  return (
    <>
      {blocks.map((b, i): ReactNode => {
        if (b.kind === 'input') return <Part key={`i${i}`} item={b.item} inGrid={false} inChecks={false} {...rest} />;
        if (b.kind === 'group') return <Group key={`g${i}`} block={b} {...rest} />;
        return (
          <div key={`l${i}`} className={cx('gen-grid gen-adv-grid', grid, 'grid-cols-[repeat(auto-fill,minmax(200px,1fr))]')}>
            {b.items.map((item, j) => <Part key={`${String(item.spec.id)}:${j}`} item={item} inGrid inChecks={false} {...rest} />)}
          </div>
        );
      })}
    </>
  );
}

/**
 * The form of a mode of a plugin's page (static/components.js: PageParts.form), drawn from `formLayout`: the hint, the inputs of the basic
 * section, the 高级设置 details (open at first) with the inputs of the advanced section and the reset button. `values` is what the form
 * holds, by input id; `onChange(id, value)` is every change of one input; `onReset` is the reset button. The inputs `when` hides are
 * in the page, hidden. Only `number` and `toggle` inputs are drawn; another type says it has not moved over.
 */
export function PageForm({ page, modeId, values, onChange, onReset }: {
  page: PageView;
  modeId: string;
  values: Rec;
  onChange: (id: string, value: unknown) => void;
  onReset: () => void;
}) {
  const layout = formLayout(page, modeId, values);
  const [open, setOpen] = useState(true);
  const common = { values, page, onChange };
  return (
    <div data-part="form" className="gen-form-body min-w-0">
      <p data-part="mode-hint" hidden={!layout.hint} className="gen-mode-hint muted m-0 mb-3.5 text-[12px] font-bold text-muted">{layout.hint}</p>
      <Blocks blocks={layout.blocks} {...common} />
      {layout.advanced && (
        <details
          data-part="advanced"
          open={open}
          onToggle={(e) => setOpen(e.currentTarget.open)}
          className="group gen-adv mt-1 mb-5 border-3 border-ink bg-paper shadow-[4px_4px_0_var(--shadow-ink)]"
        >
          <summary
            className={cx(
              'flex items-center gap-2.5 px-3.5 py-2.5 cursor-pointer list-none font-black tracking-[.04em] [&::-webkit-details-marker]:hidden',
              "before:content-[''] before:flex-none before:border-y-[6px] before:border-y-transparent before:border-l-[9px] before:border-l-ink before:transition-transform before:duration-150",
              'group-open:bg-honey group-open:text-on-accent group-open:border-b-3 group-open:border-ink group-open:before:border-l-on-accent group-open:before:rotate-90',
            )}
          >
            {layout.advanced.label}
          </summary>
          <div className="gen-adv-body px-3.5 pt-4 pb-1.5">
            <Blocks blocks={layout.advanced.blocks} {...common} />
            {layout.advanced.reset && (
              <Row>
                <Button small ghost data-act="reset" onClick={onReset}>{layout.advanced.reset.label}</Button>
              </Row>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
