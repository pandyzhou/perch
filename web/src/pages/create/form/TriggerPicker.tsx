import { useEffect, useRef, useState } from 'react';
import { cx } from '../../../lib/cx';
import { onlyWord, triggerView, type TriggerGroup } from '../../../lib/page';
import { Button } from '../../../ui';

/**
 * The LoRA 触发词 of a prompt (static/components.js: triggerPicker; what a `loras` input's `triggers` feeds): a 触发词 button that opens a panel
 * over the page with the title, a search box and the words, grouped by LoRA when there are several. A press on a word is `onPick(word)`: the
 * text area puts it in or takes it out. The words in the text are pressed (`aria-pressed`). The panel closes with Escape, a press outside or the
 * button, and with it nothing to show. It hangs from the row it sits in (`relative`), as wide as that row. A phone would open its keyboard: the
 * search box takes the focus only with a mouse. The box is hidden while there are no words.
 */
export function TriggerPicker({ title, groups, lead, value, onPick }: {
  title: string;
  groups: TriggerGroup[];
  lead: RegExp | null;
  value: string;
  onPick: (word: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const view = triggerView(groups, value, lead, query);
  const shown = open && view.total > 0;

  // no words left: the panel is shut for good
  useEffect(() => {
    if (open && !view.total) setOpen(false);
  }, [open, view.total]);

  useEffect(() => {
    if (!shown) return undefined;
    pop.current?.scrollIntoView({ block: 'nearest' });
    if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches) search.current?.focus({ preventScroll: true });
    const outside = (e: Event): void => {
      const t = e.target;
      if (!box.current || !box.current.isConnected || !(t instanceof Node) || !box.current.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      btn.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [shown]);

  const toggle = (): void => {
    if (shown) {
      setOpen(false);
      return;
    }
    if (!view.total) return;
    setQuery('');
    setOpen(true);
  };

  return (
    <div ref={box} hidden={!view.total} data-part="trig" data-open={shown ? 'true' : 'false'} className="gen-trig">
      <Button
        ref={btn}
        small
        ghost
        data-part="trig-btn"
        aria-haspopup="dialog"
        aria-expanded={shown}
        onClick={toggle}
        className={cx(
          "after:content-[''] after:inline-block after:ml-2 after:align-middle after:border-x-[5px] after:border-x-transparent after:border-t-[7px] after:border-t-current after:transition-transform after:duration-150",
          shown && 'after:rotate-180',
        )}
      >
        {view.button}
      </Button>
      <div
        ref={pop}
        hidden={!shown}
        role={shown ? 'dialog' : undefined} // a closed panel is no dialog: other pages' checks count the open ones
        aria-label="触发词"
        data-part="trig-pop"
        className="absolute left-0 right-0 top-[calc(100%+10px)] z-50 flex flex-col gap-2 max-h-[min(360px,60vh)] p-3 bg-card border-4 border-ink shadow-hard"
      >
        <p hidden={!title} data-part="trig-title" className="muted small gen-trig-title m-0 text-[12px] font-bold text-muted">{title}</p>
        <input
          ref={search}
          type="text"
          data-part="trig-search"
          placeholder="搜索触发词"
          aria-label="搜索触发词"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault(); // not the form's submit
            const w = onlyWord(view);
            if (w !== null) onPick(w);
          }}
          className="w-full font-sans font-bold text-[14px] leading-normal text-ink bg-card border-4 border-ink rounded-none px-3 py-2 normal-case tracking-normal transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]"
        />
        <div data-part="trig-list" className="gen-trig-list grid gap-2.5 min-h-0 overflow-y-auto pt-0.5 pr-1.5 pb-1.5 pl-0.5">
          {view.groups.map((g, gi) => (
            <div key={gi} hidden={!g.shown} data-part="trig-group">
              {g.heading && <span className="gen-label block mb-1.5 text-[12px] tracking-[.06em]">{g.name}</span>}
              <div className="gen-chips flex flex-wrap gap-2">
                {g.words.map((w) => (
                  <button
                    key={w.word}
                    type="button"
                    hidden={!w.shown}
                    data-part="trig-word"
                    data-word={w.word}
                    title={w.word}
                    aria-pressed={w.on}
                    onClick={() => onPick(w.word)}
                    className="cg-chip"
                  >
                    {w.label || w.word}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p hidden={!view.none} data-part="trig-none" className="muted small gen-trig-none m-0 text-[12px] font-bold text-muted">没有匹配的触发词</p>
      </div>
    </div>
  );
}
