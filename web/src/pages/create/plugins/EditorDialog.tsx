import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, apiRaw, type RawAnswer } from '../../../api/client';
import type { PluginFile, PluginProblem } from '../../../api/types';
import { cx } from '../../../lib/cx';
import { errorText } from '../../../lib/errors';
import type { TestRunInput } from '../../../lib/testrun';
import { useBusy } from '../../../lib/busy';
import { setupBuildBox } from '../../../lib/buildboxSetup';
import {
  buildFile, checkScript, checkedTitle, fileTitle, fmtBytes, guideHref, hiddenBreak, hiddenBreakProblem, hiddenBreakToast, insertTab, isDirty, jumpTarget,
  letGoAsk, newFileError, notEditableText, notSavedTitle, openingTitle, problemsTitle, readFailText, refusalProblems, refusedTitle, saveFailText,
  stillSaveAsk, stillWrongTitle, testRunShown,
} from '../../../lib/pluginEditor';
import { plugProblemText, pluginById } from '../../../lib/plugins';
import { confirmDialog, promptDialog } from '../../../store/dialogs';
import { toast, usePanel } from '../../../store/panel';
import { closePluginDialog, type EditorDialogSpec } from '../../../store/pluginDialogs';
import { loadPlugins } from '../../../store/plugins';
import { Button, LinkButton, Modal } from '../../../ui';
import { testInput } from '../gen/registry';
import { plugPath } from './actions';
import { fileGet, filePath } from './editor';
import { TestRunDialog } from './TestRunDialog';

/** The files and problem buttons: a 3 px (file) or 2 px (problem) stroke and the hard shadow of a button; hover turns it honey, a press moves it onto its shadow. */
const press = 'enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none';
const stripes = 'disabled:cursor-not-allowed disabled:text-faint disabled:shadow-none disabled:[background:repeating-linear-gradient(45deg,var(--stripe-a)_0_6px,var(--stripe-b)_6px_12px)]';
const flat = 'rounded-none cursor-pointer font-bold tracking-[0] transition-[background-color,color,box-shadow,translate] duration-150';

/** A file of the list: its path and its size (or 不能编辑). Taking another file asks first when the text has changes. */
function FileButton({ f, active, open }: { f: PluginFile; active: boolean; open: (path: string) => Promise<unknown> }) {
  const { busy, run } = useBusy();
  return (
    <button
      type="button"
      data-part="ed-file"
      data-path={f.path}
      aria-pressed={active}
      title={fileTitle(f)}
      disabled={!f.text || busy}
      onClick={() => { void run(() => open(f.path)); }}
      className={cx(
        'flex flex-none w-full items-baseline justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] leading-[1.2] border-3 border-ink', flat, press, stripes,
        active
          ? 'bg-honey text-on-accent shadow-[3px_3px_0_var(--coral)] [--muted:var(--on-accent-muted)]'
          : 'bg-card text-ink shadow-[3px_3px_0_var(--shadow-ink)] enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-[4px_4px_0_var(--shadow-ink)] enabled:hover:[--muted:var(--on-accent-muted)]',
      )}
    >
      <span data-part="ed-file-name" className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono">{f.path}</span>
      <small className="flex-none text-[11px] font-bold text-muted">{f.text ? fmtBytes(f.size) : '不能编辑'}</small>
    </button>
  );
}

/** A problem of the files: its place and what is wrong; a click goes to that line (in its file). */
function ProblemButton({ pr, active, go }: { pr: PluginProblem; active: boolean; go: () => Promise<unknown> }) {
  const { busy, run } = useBusy();
  return (
    <button
      type="button"
      data-part="ed-problem"
      disabled={busy}
      onClick={() => { void run(go); }}
      className={cx(
        'flex-none w-full px-2.5 py-[5px] text-left text-[12px] leading-normal border-2 border-ink text-error-text bg-tint-red shadow-[2px_2px_0_var(--shadow-ink)] [word-break:break-word]',
        flat, press, stripes, 'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-hard-lg',
        active && 'active outline-3 outline-coral outline-offset-1',
      )}
    >
      {plugProblemText(pr)}
    </button>
  );
}

/** What the textarea's lines measure: the line height and the space above the first line (for the mark). */
const metric = (t: HTMLTextAreaElement): { lh: number; pad: number } => {
  const cs = getComputedStyle(t);
  return { lh: parseFloat(cs.lineHeight) || 20, pad: parseFloat(cs.paddingTop) || 0 };
};

/**
 * The editor of a plugin's files (the old plugEditor of static/plugins.js): the files on the left, the text of the one shown on the right
 * with the line numbers, saving (the button, Ctrl+S) and what the panel refuses. A JavaScript file is checked in the build box before it is
 * saved; unsaved changes are asked about before they are let go. 试运行 is TestRunDialog.
 */
export function EditorDialog({ d }: { d: EditorDialogSpec }) {
  const id = d.plugin.id;
  const live = usePanel((s) => pluginById(s.plugins?.plugins, id));
  const build = buildFile(live);

  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const saveBtn = useRef<HTMLButtonElement>(null);

  // what is shown (state) and what the flows go by (refs): a flow that waits for a request reads the file that is open *then*
  const [files, setFiles] = useState<PluginFile[]>(d.files);
  const filesRef = useRef<PluginFile[]>(d.files);
  const [path, setPath] = useState<string | null>(null);
  const pathRef = useRef<string | null>(null);
  const [saved, setSaved] = useState('');
  const savedRef = useRef('');
  const [value, setValue] = useState('');
  const [marked, setMarked] = useState(0);
  const markedRef = useRef(0);
  const [probs, setProbs] = useState<{ list: PluginProblem[]; title: string; active: number }>(
    () => ({ list: d.plugin.problems, title: problemsTitle(d.plugin.problems.length, openingTitle(d.plugin.problems.length)), active: -1 }),
  );
  const saveBtnBusy = useBusy();
  const runBtn = useBusy();
  const testN = useRef(0);
  const [testRunSpec, setTestRunSpec] = useState<{ key: string; input: TestRunInput } | null>(null);
  const newBtn = useBusy();
  const delBtn = useBusy();

  const dirty = (): boolean => isDirty(pathRef.current, ta.current?.value ?? '', savedRef.current);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const drawMark = useCallback((line: number): void => {
    const t = ta.current;
    const m = mark.current;
    if (!t || !m || !line) return;
    const { lh, pad } = metric(t);
    m.style.top = `${pad + (line - 1) * lh - t.scrollTop}px`;
    m.style.height = `${lh}px`;
  }, []);
  const syncGutter = (): void => { if (gutter.current && ta.current) gutter.current.scrollTop = ta.current.scrollTop; };
  const setMark = (line: number): void => { markedRef.current = line; setMarked(line); };
  const drawProblems = (list: PluginProblem[] | null | undefined, title?: string): void => {
    const l = list ?? [];
    // on screen before a jump measures the text box: the list takes room from it
    flushSync(() => { setProbs({ list: l, title: problemsTitle(l.length, title), active: -1 }); });
  };

  // the numbers scroll with the text, the mark follows its line
  const lines = useMemo(() => value.split('\n').length, [value]);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => String(i + 1)).join('\n'), [lines]);
  useLayoutEffect(() => { if (gutter.current && ta.current) gutter.current.scrollTop = ta.current.scrollTop; }, [numbers, path]);
  useLayoutEffect(() => { drawMark(marked); }, [marked, drawMark]);

  /**
   * Select a line, bring it into view and mark it. Lines are counted as JavaScript counts them (U+2028 and U+2029 end one too), so a line
   * from the build box is the same line here; the mark goes on the line the editor shows.
   */
  const jump = (line: number, column: number): void => {
    const t = ta.current;
    if (!t) return;
    const r = jumpTarget(t.value, line, column);
    t.focus({ preventScroll: true });
    t.setSelectionRange(r.start, r.end);
    t.scrollTop = Math.max(0, (r.shown - 1) * metric(t).lh - t.clientHeight / 3);
    setMark(r.shown);
    syncGutter();
    drawMark(r.shown);
  };

  /** Ask before unsaved changes are lost; true when there are none or the user lets them go. */
  const letGo = async (): Promise<boolean> => !dirty() || confirmDialog(letGoAsk(pathRef.current), { okText: '放弃修改' });

  /** `early`: the answer for this file, asked for before (plugin.yaml, with the list). */
  const openFile = async (p: string, early?: Promise<RawAnswer> | null): Promise<boolean> => {
    if (p === pathRef.current) return true;
    if (!(await letGo())) return false;
    const f = filesRef.current.find((x) => x.path === p);
    if (!f?.text) throw new Error(notEditableText(p));
    const r = await (early ?? fileGet(id, p));
    if (!r.ok) throw new Error(readFailText(r.data, r.status));
    const text = typeof r.data === 'string' ? r.data : '';
    const t = ta.current;
    pathRef.current = p;
    savedRef.current = text;
    if (t) {
      t.value = text;
      t.scrollTop = 0;
      t.scrollLeft = 0;
    }
    markedRef.current = 0;
    setPath(p);
    setSaved(text);
    setValue(text);
    setMarked(0);
    return true;
  };

  const reloadFiles = async (): Promise<void> => {
    const list = await api<PluginFile[]>('GET', plugPath(id, '/files'));
    filesRef.current = list;
    setFiles(list);
  };

  const requestClose = async (force: boolean): Promise<void> => {
    if (!force && !(await letGo())) return;
    closePluginDialog(d.id);
  };

  const doSave = async (): Promise<void> => {
    const p = pathRef.current;
    const t = ta.current;
    if (p == null || !t) return;
    const text = t.value;
    // classic scripts (an .mjs module is not one: its import/export would read as errors)
    if (/\.c?js$/i.test(p)) {
      // a line end the editor does not show would put every reported line after it off by one: not saved
      const hidden = hiddenBreak(text);
      if (hidden) {
        const pr = hiddenBreakProblem(p, hidden);
        drawProblems([pr], notSavedTitle);
        jump(pr.line, pr.column);
        throw new Error(hiddenBreakToast(p, pr.line));
      }
      const box = setupBuildBox();
      const pr = await checkScript(text, p, p === buildFile(pluginById(usePanel.getState().plugins?.plugins, id)), (src) => box.check(src));
      if (p !== pathRef.current) return;
      if (pr) {
        drawProblems([pr], checkedTitle);
        jump(pr.line, pr.column);
        if (!(await confirmDialog(stillSaveAsk(p, pr), { okText: '仍然保存', danger: false }))) return;
      }
    }
    const r = await apiRaw('PUT', filePath(id, p), { body: text, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (!r.ok) {
      const list = refusalProblems(r.data);
      if (list.length) {
        drawProblems(list, refusedTitle(list.length));
        const first = list.find((x) => x.file === p) ?? list[0];
        if (first && first.file === p) jump(first.line, first.column);
      }
      throw new Error(saveFailText(r.data, r.status));
    }
    if (p !== pathRef.current) return;
    savedRef.current = text;
    setSaved(text);
    toast(`已保存 ${p}`, 'success');
    // the list, and what is left wrong with the plugin's files, now: both at once
    await Promise.all([reloadFiles().catch(() => undefined), loadPlugins({ again: true })]);
    const now = pluginById(usePanel.getState().plugins?.plugins, id);
    const left = now ? now.problems : [];
    drawProblems(left, stillWrongTitle(left.length));
  };

  const doNew = async (): Promise<void> => {
    const p = await promptDialog('新建文件', {
      placeholder: '例如 scripts/run.sh', maxLength: 200, okText: '新建',
      message: '路径从插件文件夹算起，可以带子文件夹，例如 scripts/run.sh。',
    });
    if (!p) return;
    const bad = newFileError(p);
    if (bad) throw new Error(bad);
    if (filesRef.current.some((f) => f.path === p)) {
      await openFile(p);
      return;
    }
    if (!(await letGo())) return;
    const r = await apiRaw('PUT', filePath(id, p), { body: '', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (!r.ok) throw new Error(readFailText(r.data, r.status));
    savedRef.current = ta.current?.value ?? ''; // what was there is let go
    await reloadFiles();
    await openFile(p);
    ta.current?.focus();
  };

  const doDelete = async (): Promise<void> => {
    const p = pathRef.current;
    if (!p || p === 'plugin.yaml') return;
    if (!(await confirmDialog(`删除 ${p}？`, { okText: '删除' }))) return;
    await api('DELETE', filePath(id, p));
    savedRef.current = ta.current?.value ?? '';
    pathRef.current = null;
    await reloadFiles();
    await openFile('plugin.yaml');
    toast(`已删除 ${p}`);
  };

  /**
   * 「试运行」: the editor's unsaved build.js in the build box, with the values the page would give it. The two things that can be wrong
   * with the page's description are said by the button (a toast).
   */
  const testRun = (): void => {
    let input: TestRunInput;
    try { input = testInput(id, ''); } catch (e) { throw new Error(`读不到页面描述：${errorText(e)}`, { cause: e }); }
    if (!input.spec.modes.length) throw new Error('page: 里还没有生成方式（modes）');
    testN.current += 1;
    setTestRunSpec({ key: `${id}@test-${testN.current}`, input });
  };

  // the first file: the one asked for, else plugin.yaml, else the first that can be edited; at a place when there is one
  const init = async (): Promise<void> => {
    const at = d.at;
    const wanted = at?.file ? d.files.find((f) => f.path === at.file && f.text) : undefined;
    const first = wanted ?? d.files.find((f) => f.path === 'plugin.yaml' && f.text) ?? d.files.find((f) => f.text);
    if (first) await openFile(first.path, first.path === 'plugin.yaml' ? d.yaml : null);
    if (wanted && at?.line) jump(at.line, at.column);
    else ta.current?.focus({ preventScroll: true });
  };
  const initRef = useRef(init);
  initRef.current = init;
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  const { settle } = d;
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      // a failure leaves the editor open and empty: the button that asked says why
      initRef.current().then(() => { setReady(true); }, (e: unknown) => { settle(e ?? new Error('读取失败')); });
    }
    // an editor closed before it was ready lets the button that asked go
    return () => { settle(); };
  }, [settle]);
  // what asked for the editor hears of it once the first file is on screen (the buttons are enabled then)
  useLayoutEffect(() => { if (ready) settle(); }, [ready, settle]);

  // Ctrl+S saves (only while this is the top dialog: a confirmation over it handles its keys); a page closing warns about unsaved changes
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const backdrop = head.current?.closest('[data-part="modal-backdrop"]');
      if (!backdrop || Array.from(document.querySelectorAll('[data-part="modal-backdrop"]')).pop() !== backdrop) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (saveBtn.current && !saveBtn.current.disabled) saveBtn.current.click();
      }
    };
    const onUnload = (e: BeforeUnloadEvent): void => { if (dirtyRef.current()) e.preventDefault(); };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  const isDirtyNow = isDirty(path, value, saved);
  const stateText = path == null ? '' : isDirtyNow ? '有未保存的修改' : '已保存';
  const runShown = testRunShown(path, build);

  return (
    <>
    <Modal
      title={`编辑「${d.plugin.name}」`}
      label={`编辑「${d.plugin.name}」的文件`}
      upright
      className="ed-modal flex flex-col gap-3 max-w-[1240px]! h-[calc(100vh-48px)] supports-[height:100dvh]:h-[calc(100dvh-48px)] max-h-[1000px] px-5! py-[18px]! max-[640px]:p-3.5! max-[640px]:before:hidden"
      onClose={() => { void requestClose(false); }}
      initialFocus={(box) => box.querySelector<HTMLElement>('textarea')}
      header={(
        <div ref={head} data-part="ed-head" className="ed-head flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
          <h2
            className={cx(
              'relative block w-fit m-0 text-[20px] font-black leading-none tracking-[-0.01em] [word-break:break-all]',
              "before:content-[''] before:box-content before:inline-block before:w-3 before:h-3 before:mr-2.5 before:align-[2px] before:bg-coral before:border-3 before:border-ink",
            )}
          >
            {`编辑「${d.plugin.name}」`}
          </h2>
          <div data-part="ed-buttons" className="ed-buttons flex flex-wrap items-center gap-2.5 m-0">
            <span
              data-part="ed-state"
              className={cx('ed-state empty:hidden px-2 py-px border-2 border-ink text-[12px] text-on-accent', isDirtyNow ? 'dirty bg-honey' : 'bg-mint')}
            >
              {stateText}
            </span>
            <Button
              ref={saveBtn}
              small
              variant="primary"
              data-part="ed-save"
              className="ed-save"
              disabled={path == null || saveBtnBusy.busy}
              onClick={() => { void saveBtnBusy.run(doSave); }}
            >
              保存
            </Button>
            <Button small ghost data-part="ed-close" className="ed-close" onClick={() => { void requestClose(false); }}>关闭</Button>
          </div>
        </div>
      )}
    >
      <div data-part="ed-body" className="ed-body flex-1 min-h-0 grid grid-cols-[230px_minmax(0,1fr)] gap-4 max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:grid-rows-[auto_minmax(0,1fr)]">
        <div data-part="ed-side" className="ed-side flex flex-col gap-2.5 min-w-0 min-h-0">
          <div data-part="ed-files" className="ed-files flex-1 min-h-0 flex flex-col gap-[7px] pt-0.5 pr-1.5 pb-1.5 pl-0.5 overflow-y-auto max-[640px]:max-h-[116px]">
            {files.map((f) => <FileButton key={f.path} f={f} active={f.path === path} open={(p) => openFile(p)} />)}
          </div>
          <div data-part="ed-file-ops" className="ed-file-ops flex flex-wrap items-center gap-2.5 m-0">
            <Button small data-part="ed-new" disabled={newBtn.busy} onClick={() => { void newBtn.run(doNew); }}>新建文件</Button>
            <Button small variant="danger" data-part="ed-delete" disabled={path == null || path === 'plugin.yaml' || delBtn.busy} onClick={() => { void delBtn.run(doDelete); }}>删除</Button>
          </div>
        </div>
        <div data-part="ed-main" className="ed-main flex flex-col gap-2 min-w-0 min-h-0">
          <div data-part="ed-bar" className="ed-bar flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px]">
            <span data-part="ed-path" className="ed-path font-mono font-bold [word-break:break-all]">{path ?? ''}</span>
            <span className="ed-buttons flex flex-wrap items-center gap-2.5 m-0">
              <Button small hidden={!runShown} data-act="test-run" data-part="ed-test-run" disabled={runBtn.busy} onClick={() => { void runBtn.run(async () => { testRun(); }); }}>试运行</Button>
              <span data-part="ed-keys" className="ed-keys muted text-muted font-bold text-[12px] max-[640px]:hidden">Tab 缩进两格 · Ctrl+S 保存</span>
              <LinkButton data-act="guide" data-part="ed-guide" href={guideHref(path, build)} target="_blank" rel="noopener">说明</LinkButton>
            </span>
          </div>
          <div
            data-part="ed-code"
            className="ed-code relative flex-1 min-h-[180px] overflow-hidden grid grid-cols-[auto_minmax(0,1fr)] bg-code-bg border-3 border-ink focus-within:border-blue focus-within:shadow-[4px_4px_0_var(--honey)]"
          >
            <pre
              ref={gutter}
              data-part="ed-gutter"
              aria-hidden="true"
              className="ed-gutter m-0 pt-2.5 pr-2 pb-[60px] pl-2.5 min-w-[46px] overflow-hidden font-mono text-[13px] leading-5 font-semibold text-right text-faint bg-paper border-r-2 border-ink select-none"
            >
              {numbers}
            </pre>
            <textarea
              ref={ta}
              data-part="ed-text"
              data-keep-tab=""
              spellCheck={false}
              wrap="off"
              autoCapitalize="off"
              aria-label="文件内容"
              className="ed-text w-full h-full m-0 px-3 py-2.5 border-0 bg-transparent text-ink resize-none font-mono text-[13px] leading-5 font-semibold whitespace-pre overflow-auto [overflow-wrap:normal] [tab-size:2] focus:outline-none"
              onInput={(e) => {
                setValue(e.currentTarget.value);
                if (markedRef.current) setMark(0);
              }}
              onScroll={() => { syncGutter(); drawMark(markedRef.current); }}
              onKeyDown={(e) => {
                if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
                e.preventDefault();
                const t = e.currentTarget;
                // through the browser's editing, so that undo takes it back
                if (!document.execCommand('insertText', false, '  ')) {
                  const r = insertTab(t.value, t.selectionStart, t.selectionEnd);
                  t.value = r.text;
                  t.setSelectionRange(r.caret, r.caret);
                  t.dispatchEvent(new Event('input', { bubbles: true }));
                }
              }}
            />
            <div ref={mark} data-part="ed-mark" hidden={!marked} className="ed-mark absolute inset-x-0 pointer-events-none bg-warn-wash border-y-2 border-coral" />
          </div>
          <div data-part="ed-problems" hidden={!probs.list.length} className="ed-problems flex flex-col gap-1.5 max-h-40 pt-0.5 pr-1.5 pb-1.5 pl-0.5 overflow-y-auto">
            {probs.list.length > 0 && <p data-part="ed-problems-title" className="ed-problems-title small m-0 text-[12px] text-error-text">{probs.title}</p>}
            {probs.list.map((pr, i) => (
              <ProblemButton
                key={`${i}-${pr.file}-${pr.line}-${pr.column}`}
                pr={pr}
                active={probs.active === i}
                go={async () => {
                  setProbs((s) => ({ ...s, active: i }));
                  if (pr.file !== pathRef.current && !(await openFile(pr.file))) return;
                  jump(pr.line, pr.column);
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </Modal>
    {testRunSpec && (
      <TestRunDialog
        pluginId={id}
        path={path ?? ''}
        testKey={testRunSpec.key}
        input={testRunSpec.input}
        getText={() => ta.current?.value ?? ''}
        onClose={() => { setTestRunSpec(null); }}
        onJump={(line, column) => {
          // the dialog is gone (its focus given back) before the editor takes the focus
          flushSync(() => { setTestRunSpec(null); });
          jump(line, column);
        }}
      />
    )}
    </>
  );
}
