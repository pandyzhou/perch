import { useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import {
  EXPAND_MODELS, canExpand, chosenModel, clean, expandBegin, expandButtonText, expandDone, expandFail, expandKey, expandUndo, joinLead, modelEntries,
  modelTitle, modelNames, savedModel, splitLead, type ExpandChoices, type ExpandModel, type ExpandRun, type PageInput, type PageView,
} from '../../../lib/page';
import { toast } from '../../../store/panel';
import { Button, Dropdown } from '../../../ui';

/** The model stored for a plugin; nothing when the browser has no storage. */
function readSaved(key: string): ExpandModel | null {
  try {
    return savedModel(localStorage.getItem(key));
  } catch {
    return null;
  }
}

/**
 * The 扩写 row under a prompt (static/components.js: expandBar; spec.expand): 扩写 with the model chosen beside it (the machine's: the
 * plugin's build.js expand on the selected machine; the outside one: the 设置 tab's), the result in the box at once for the user to read and
 * change, 还原 back to the text before. The two models are offered by their names where the page knows them (`page.expandChoices()`: asked at
 * each drawing, so a change of the settings or the machine shows), with what each is under the name. The choice is kept per plugin. The lead
 * words at the start of the prompt (a LoRA's style tags) stay as they are; the rest is expanded. `children` (the 触发词 box) go before the note.
 * `run` is the row's state (busy, the text before, the note) and belongs to the text area, which makes its box read-only while it works and
 * lets go of the text before when the value comes from elsewhere. `emit` writes into the box through the form.
 */
export function ExpandBar({ spec, page, value, run, setRun, emit, focusBox, lead, children }: {
  spec: PageInput;
  page: PageView;
  value: string;
  run: ExpandRun;
  setRun: Dispatch<SetStateAction<ExpandRun>>;
  emit: (v: string) => void;
  focusBox: () => void;
  lead: RegExp | null;
  children?: ReactNode;
}) {
  const key = expandKey(page.plugin);
  const choices: ExpandChoices = typeof page.expandChoices === 'function' ? page.expandChoices() : {};
  const [model, setModel] = useState<ExpandModel>(() => chosenModel(readSaved(key), choices));
  const names = modelNames(choices);
  // what the answer of the model meets once it comes: the box as it is then
  const live = useRef({ value, lead, spec, page, emit, run });
  live.current = { value, lead, spec, page, emit, run };
  const working = useRef(false);

  const pick = (v: string): void => {
    const m = EXPAND_MODELS.find((x) => x === v);
    if (!m) return;
    try {
      localStorage.setItem(key, m);
    } catch {
      /* this visit only */
    }
    setModel(m);
  };

  const go = async (): Promise<void> => {
    if (working.current || !canExpand(live.current.run)) return;
    const expand = live.current.page.expand;
    if (typeof expand !== 'function') return;
    const { tags, rest } = splitLead(live.current.value, live.current.lead);
    if (!rest.trim()) {
      toast(tags.length ? '开头的标签后面先写上描述，再扩写' : '先写提示词', 'error');
      focusBox();
      return;
    }
    const label = names[model];
    working.current = true;
    setRun((r) => expandBegin(r, label, model));
    try {
      const out = String((await expand.call(live.current.page, model, rest)) || '').trim();
      if (!out) throw new Error('扩写的结果是空的');
      const { spec: s, page: p, value: before } = live.current;
      live.current.emit(clean(s, joinLead(tags, out), p) as string);
      setRun(expandDone(before, label));
    } catch (e) {
      setRun((r) => expandFail(r));
      toast(String((e as { message?: unknown } | null)?.message || e), 'error');
    } finally {
      working.current = false;
    }
  };

  const back = (): void => {
    const undone = expandUndo(run);
    if (!undone) return;
    setRun(undone.run);
    emit(undone.text);
  };

  return (
    <div data-part="expand" className="gen-expand relative mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <Button small data-part="expand-go" title="先把提示词扩写成详细的描述，看过、改好再生成" disabled={run.busy} onClick={() => { void go(); }}>
        {expandButtonText(run)}
      </Button>
      <span data-part="expand-with" className="small text-[12px] font-bold">用</span>
      {/* the two models by their names: as wide as the name, the list as wide as what is under the names */}
      <span data-part="expand-model" title={modelTitle(model, choices)} className="block min-w-[140px] max-w-[min(300px,100%)]">
        <Dropdown
          disabled={run.busy}
          options={modelEntries(choices)}
          value={model}
          onChange={pick}
          className="[&_[data-part=select-btn]]:px-2.5 [&_[data-part=select-btn]]:py-1 [&_[data-part=select-btn]]:text-[12px] [&_[data-part=select-list]]:right-auto [&_[data-part=select-list]]:w-max [&_[data-part=select-list]]:min-w-full [&_[data-part=select-list]]:max-w-[min(340px,86vw)]"
        />
      </span>
      <Button small ghost data-part="expand-undo" hidden={run.before == null} onClick={back}>还原</Button>
      {children}
      <span data-part="expand-note" className="muted small gen-expand-note basis-full text-[12px] font-bold text-muted empty:hidden">{run.note}</span>
    </div>
  );
}
