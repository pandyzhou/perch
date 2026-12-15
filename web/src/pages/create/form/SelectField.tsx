import { cx } from '../../../lib/cx';
import { selectView, type PageInput, type PageView } from '../../../lib/page';
import { Dropdown } from '../../../ui';
import { fieldLabel, HelpLine } from './NumberField';

/**
 * The select of a page's form (static/components.js: P.select.create): the label's words, the themed dropdown, the help. The entries are
 * made again at each drawing (`selectView`): the lists, the settings or the machine may have changed (the old `refresh()`), and a value
 * that is no longer offered leaves the list once another entry was taken. A value the list cannot hold (no 「跟随部署设置」 entry) shows
 * the first entry; the form's own value stays what it was until an entry is taken.
 * The block is a `div`, not a `label`: a click on its help would otherwise press the dropdown's button.
 */
export function SelectField({ spec, value, page, onChange, hidden, inGrid }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  onChange: (v: string) => void;
  hidden: boolean;
  inGrid: boolean;
}) {
  const view = selectView(spec, page, typeof value === 'string' ? value : '');
  const label = String(spec.label || spec.id);
  return (
    <div hidden={hidden} data-part="select-field" className={cx(fieldLabel, inGrid ? 'mb-3.5' : 'mb-4')}>
      {label}
      <Dropdown
        data-input={String(spec.id)}
        aria-label={label}
        className="mt-1.5 normal-case tracking-normal"
        options={view.options.map(([v, l, d]) => ({ value: v, label: String(l), ...(d ? { desc: String(d) } : {}) }))}
        value={view.shown}
        onChange={onChange}
      />
      <HelpLine text={spec.help} />
    </div>
  );
}
