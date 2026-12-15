import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from 'react';
import { cx } from '../../../lib/cx';
import {
  EXPAND_IDLE, expandForeign, expandKey, insertWord, leadPattern, toggleWord, type Caret, type PageInput, type PageView, type TriggerSet,
} from '../../../lib/page';
import { ExpandBar } from './ExpandBar';
import { fieldInput, fieldLabel, HelpLine } from './NumberField';
import { TriggerPicker } from './TriggerPicker';

/** The words of an input: its label, else its id. */
const words = (spec: PageInput): string => String(spec.label || spec.id);

/** A spec's `maxlength` as the attribute: only a number that can be one (the old code set `input.maxLength` from whatever the yaml said). */
const maxOf = (spec: PageInput): number | undefined => {
  if (!spec.maxlength) return undefined;
  const n = Number(spec.maxlength);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
};

const placeholderOf = (spec: PageInput): string | undefined => (spec.placeholder ? String(spec.placeholder) : undefined);

/** The value a text-like input holds: the form's clean gives a string; anything else shows as empty. */
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The text input of a page's form (static/components.js: P.text.create): the label's words, then the one-line field and its help. */
export function TextField({ spec, value, onChange, hidden, inGrid }: {
  spec: PageInput;
  value: unknown;
  onChange: (v: string) => void;
  hidden: boolean;
  /** The part sits in a grid: 14 px below instead of 16. */
  inGrid: boolean;
}) {
  return (
    <label hidden={hidden} className={cx(fieldLabel, inGrid ? 'mb-3.5' : 'mb-4')}>
      {words(spec)}
      <input
        type="text"
        data-input={spec.id}
        maxLength={maxOf(spec)}
        placeholder={placeholderOf(spec)}
        value={textOf(value)}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        className={fieldInput}
      />
      <HelpLine text={spec.help} />
    </label>
  );
}

/** The box of a text area: the box of `fieldInput` without its font (the old `textarea` and `.gen-form textarea` set that), resizable up and down. */
const areaBox = 'w-full text-ink bg-card border-4 border-ink rounded-none px-3 py-2 mt-1.5 normal-case tracking-normal resize-y '
  + 'transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]';

/** What a `loras` input that names no words gives a prompt: nothing (the 触发词 box stays hidden). */
const NO_TRIGGERS: TriggerSet = { title: '', groups: [], lead: '' };

/**
 * The text box of a page's form (components.js: P.textarea.create): `div.gen-textfield` > label > the words in a span, the box and the help,
 * then the row of its extras. `rows` is 3 without one; a prompt (`prompt: true`) is taller, takes Ctrl+Enter (Cmd+Enter) as a submit, which
 * is `onSubmit`, when the page has one, and holds its caret, so that a trigger word lands where the user was typing. `inForm`: the box sits in
 * the plugin page's own form (the old `form.gen-form`), where its words are set in the proportional font, 14 px; elsewhere (the chat page's
 * 参数 panel) it is the plain text box, in the monospace font at 12 px.
 * The extras: the 扩写 row (`expand`, where the page has `page.expand`) and the 触发词 box of a prompt (`triggers`: what a `loras` input with
 * `triggers.into` this box gives, which the form works out), in the 扩写 row or, without one, in a row of its own that shows once there are words.
 */
export function TextareaField({ spec, value, page, triggers, onChange, onSubmit, hidden, inForm }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  triggers?: TriggerSet | null | undefined;
  onChange: (v: string) => void;
  onSubmit?: (() => void) | undefined;
  hidden: boolean;
  inForm: boolean;
}) {
  const prompt = !!spec.prompt;
  const rows = spec.rows == null ? 3 : Number(spec.rows);
  const text = textOf(value);
  const box = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<Caret>(null); // where the user was typing, so an inserted word lands there
  const [run, setRun] = useState(EXPAND_IDLE);
  // what this box wrote into the form last: a value that is another one came from elsewhere (复用参数, 恢复默认参数)
  const written = useRef<string | null>(null);
  const emit = (v: string): void => {
    written.current = v;
    onChange(v);
  };
  useEffect(() => {
    if (text === written.current) return;
    written.current = text;
    setRun(expandForeign);
  }, [text]);

  const keep = (e: SyntheticEvent<HTMLTextAreaElement>): void => {
    caret.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd];
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!prompt || e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const submit = onSubmit ?? page.submit;
    if (submit) submit();
  };

  const trig = triggers ?? NO_TRIGGERS;
  const lead = useMemo(() => (prompt ? leadPattern(trig.lead) : null), [prompt, trig.lead]);
  /** A word of the panel: in or out of the text (a lead word at the start of its first line), or put in at the caret. */
  const pick = (word: string): void => {
    const r = toggleWord(text, word, lead);
    if (r.kind === 'insert') {
      const at = insertWord(word, text, caret.current);
      caret.current = at.caret;
      emit(at.value);
    } else {
      caret.current = null;
      emit(r.value);
    }
  };
  const total = trig.groups.reduce((n, g) => n + g.words.length, 0);
  const picker = prompt ? <TriggerPicker title={trig.title} groups={trig.groups} lead={lead} value={text} onPick={pick} /> : null;
  const expandKeyOf = expandKey(page.plugin);

  return (
    // The label's 16 px margin below and the wrapper's 14 px: in the page's flow they run together (16), in a grid
    // the wrapper is an item of its own and they add up (30); the row of extras takes the label's 16 as its gap (its 8 runs into it).
    <div hidden={hidden} className={cx('gen-textfield', 'mb-3.5')}>
      <label className={cx(fieldLabel, 'mb-4')}>
        <span>{words(spec)}</span>
        <textarea
          ref={box}
          data-input={spec.id}
          rows={Number.isFinite(rows) && rows > 0 ? rows : 3}
          spellCheck={false}
          maxLength={maxOf(spec)}
          placeholder={placeholderOf(spec)}
          readOnly={run.busy}
          value={text}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
            if (prompt) keep(e);
            emit(e.target.value);
          }}
          onKeyUp={prompt ? keep : undefined}
          onClick={prompt ? keep : undefined}
          onSelect={prompt ? keep : undefined}
          onKeyDown={keys}
          className={cx(
            areaBox,
            inForm ? 'font-sans text-[14px] font-bold leading-[1.6]' : 'font-mono text-[12px] font-semibold leading-normal',
            inForm && prompt && 'gen-prompt min-h-[118px]',
          )}
        />
        <HelpLine text={spec.help} />
      </label>
      {spec.expand && typeof page.expand === 'function' ? (
        <ExpandBar key={expandKeyOf} spec={spec} page={page} value={text} run={run} setRun={setRun} emit={emit} focusBox={() => box.current?.focus()} lead={lead}>
          {picker}
        </ExpandBar>
      ) : prompt ? (
        <div data-part="trig-row" hidden={!total} className="gen-tools relative mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-2">{picker}</div>
      ) : null}
    </div>
  );
}

/** The paragraph of a `note` input (components.js: P.note): `spec.text`, else the label; across the whole row of a grid, tucked under the input before it. */
export function NoteField({ spec, hidden }: { spec: PageInput; hidden: boolean }) {
  return (
    <p hidden={hidden} className="gen-adv-note muted small col-span-full -mt-1 mb-4 text-[12px] font-bold leading-normal text-muted">
      {String(spec.text || spec.label || '')}
    </p>
  );
}
