import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { api } from '../../api/client';
import type { ExpandModel, ExpandModelsAnswer } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { filterModels, modelsRequest, modelsTitle, nextActive, startActive, usableModels, type ExpandForm } from '../../lib/expand';
import { toast } from '../../store/panel';
import { Input, Note } from '../../ui';

interface PopState {
  open: boolean;
  list: ExpandModel[];
  search: string;
  active: number;
  /** What 模型名 held when the list was drawn (it opens, the search changes): the entry equal to it is ticked. */
  current: string;
}

const finePointer = (): boolean => matchMedia('(pointer: fine)').matches;

/**
 * 获取模型 (POST /api/expand/models, src/expand.rs): the models the outside model's service lists, asked with the card as it
 * is now (nothing saved); picking one fills 模型名, 保存 keeps it. The state of the list and its keys, as the old page had them.
 */
export function useModelsPop({ model, pick, button, modelInput }: {
  /** What 模型名 holds now. */
  model: string;
  /** Fills 模型名 with the model picked. */
  pick: (id: string) => void;
  button: RefObject<HTMLButtonElement | null>;
  modelInput: RefObject<HTMLInputElement | null>;
}) {
  const [pop, setPop] = useState<PopState>({ open: false, list: [], search: '', active: -1, current: '' });
  const { busy, run } = useBusy();
  const popBox = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listBox = useRef<HTMLUListElement>(null);
  // what the next drawing has to do besides drawing: bring the marked entry into view, bring the list onto the screen
  const after = useRef({ scroll: false, reveal: false });
  const shown = useMemo(() => filterModels(pop.list, pop.search), [pop.list, pop.search]);

  const close = useCallback((focusButton?: boolean): void => {
    setPop((p) => (p.open ? { ...p, open: false } : p));
    if (focusButton) button.current?.focus();
  }, [button]);

  useEffect(() => {
    if (!pop.open) return;
    const a = after.current;
    after.current = { scroll: false, reveal: false };
    if (a.scroll) listBox.current?.children[pop.active]?.scrollIntoView({ block: 'nearest' });
    if (a.reveal) {
      popBox.current?.scrollIntoView({ block: 'nearest' });
      if (finePointer()) search.current?.focus();
    }
  }, [pop]);

  // a press outside the list and its button, and Escape, close it
  useEffect(() => {
    if (!pop.open) return undefined;
    const onDown = (e: PointerEvent): void => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest('#exp-models-pop') || t.closest('#btn-exp-models')) return;
      close();
    };
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pop.open, close]);

  const choose = (id: string): void => {
    pick(id);
    close();
    // with a mouse the box shows what was picked; on a phone no keyboard should pop up
    if (finePointer()) modelInput.current?.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  /** The button: a second click closes the list, else the models are asked for. */
  const toggle = (form: ExpandForm): void => {
    if (pop.open) { close(); return; }
    void run(async () => {
      const list = usableModels(await api<ExpandModelsAnswer>('POST', '/api/expand/models', modelsRequest(form)));
      if (!list.length) { toast('接口没有列出模型，请直接手填模型名'); return; }
      after.current = { scroll: true, reveal: true };
      const current = (modelInput.current?.value ?? model).trim();
      setPop({ open: true, list, search: '', active: startActive(list, current), current });
    });
  };

  const onSearch = (value: string): void => {
    after.current.scroll = true;
    setPop((p) => ({ ...p, search: value, active: startActive(filterModels(p.list, value), model), current: model.trim() }));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      after.current.scroll = true;
      setPop((p) => ({ ...p, active: nextActive(p.active, shown.length, e.key === 'ArrowDown') }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const m = shown[pop.active];
      if (m) choose(m.id);
    }
  };
  const hover = (i: number): void => { setPop((p) => (p.active === i ? p : { ...p, active: i })); };

  return { pop, shown, busy, toggle, close, choose, onSearch, onKeyDown, hover, popBox, search, listBox };
}

/** The list of models under 模型名 (the old `.exp-models-pop`): a title, a search box, the entries. It lies over the fields below. */
export function ModelsPop({ ctl }: { ctl: ReturnType<typeof useModelsPop> }) {
  const { pop, shown, choose, onSearch, onKeyDown, hover, popBox, search, listBox } = ctl;
  const current = pop.current;
  const row = (e: MouseEvent<HTMLUListElement>): HTMLElement | null => (e.target instanceof Element ? e.target.closest('li') : null);
  const active = shown[pop.active] ? `exp-model-opt-${pop.active}` : undefined;
  return (
    // data-open raises the card over the next ones while the list is there (see cardClass)
    <div
      ref={popBox}
      id="exp-models-pop"
      role={pop.open ? 'dialog' : undefined} // the checks of other pages, and a reader of the page, count the dialogs that are open; a closed popover is none
      aria-label="接口列出的模型"
      hidden={!pop.open}
      data-open={pop.open ? 'true' : 'false'}
      className="absolute left-0 right-0 top-[calc(100%-6px)] z-50 flex flex-col gap-2 max-h-[min(420px,65vh)] p-3 bg-card border-4 border-ink shadow-hard"
    >
      <Note id="exp-models-title" small bare>{modelsTitle(pop.list.length)}</Note>
      <Input
        ref={search}
        id="exp-models-search"
        type="text"
        placeholder="搜索模型"
        autoComplete="off"
        spellCheck={false}
        aria-label="搜索模型"
        role="combobox"
        aria-expanded="true"
        aria-controls="exp-models-list"
        aria-autocomplete="list"
        aria-activedescendant={active}
        value={pop.search}
        onChange={(e) => { onSearch(e.currentTarget.value); }}
        onKeyDown={onKeyDown}
      />
      <ul
        ref={listBox}
        id="exp-models-list"
        role="listbox"
        aria-label="模型"
        hidden={!shown.length}
        // a press on an entry keeps the focus in the search box; the click picks it
        onMouseDown={(e) => { if (row(e)) e.preventDefault(); }}
        onClick={(e) => { const li = row(e); if (li?.dataset['id']) choose(li.dataset['id']); }}
        onMouseMove={(e) => {
          const li = row(e);
          const i = li ? Array.prototype.indexOf.call(li.parentNode?.children ?? [], li) : -1;
          if (i >= 0) hover(i);
        }}
        className="flex-initial min-h-0 m-0 p-0 list-none overflow-y-auto bg-card border-4 border-ink"
      >
        {shown.map((m, i) => {
          const sel = m.id === current;
          const act = i === pop.active;
          return (
            <li
              key={m.id}
              id={`exp-model-opt-${i}`}
              role="option"
              aria-selected={sel}
              data-id={m.id}
              data-active={act ? 'true' : undefined}
              className={cx(
                'px-3 py-[9px] cursor-pointer border-b-2 border-ink last:border-b-0 [overflow-wrap:anywhere]',
                m.name && 'text-[14px]',
                sel && act ? 'bg-grape text-on-strong' : sel ? 'bg-coral text-on-strong' : act ? 'bg-honey text-on-accent' : '',
                sel && "before:content-['✓_']",
              )}
            >
              {m.id}
              {m.name && (
                <small data-part="model-desc" className={cx('block mt-0.5 text-[12px] leading-[1.45]', sel ? 'text-inherit' : act ? 'text-on-accent-muted' : 'text-muted')}>{m.name}</small>
              )}
            </li>
          );
        })}
      </ul>
      <Note id="exp-models-none" small bare hidden={shown.length > 0}>没有匹配的模型</Note>
    </div>
  );
}
