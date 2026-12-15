import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/client';
import type { ExecStarted, KernelRestart } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { accountTag, allMachines, machineKey } from '../../lib/machines';
import {
  afterRun, execOf, historyLabel, loadHistory, pickMachine, pushHistory, stateOf, targetText, type HistoryItem,
} from '../../lib/terminal';
import { cx } from '../../lib/cx';
import { accApi } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { pickTermMachine } from '../../store/exec';
import { toast, usePanel } from '../../store/panel';
import { Button, Card, CardHead, Dropdown, MachinePicker, Row, type DropdownOption } from '../../ui';

const LANGS: DropdownOption[] = [{ value: 'python', label: 'Python' }, { value: 'shell', label: 'Shell' }];
const TIMEOUTS: DropdownOption[] = [
  { value: '60', label: '1 分钟' },
  { value: '300', label: '5 分钟' },
  { value: '1800', label: '30 分钟' },
  { value: '3600', label: '60 分钟' },
];

// the old `.inline-select`: the word before a dropdown, which is 136 px wide (the history's 300) with a slim button; the list
// under it has ordinary letter spacing (the old `label > .mem-select` rule)
const SLIM = '[&_[data-part=select-btn]]:px-2.5 [&_[data-part=select-btn]]:py-1';

/** A word in front of a dropdown of a fixed width. */
function Labelled({ text, width, children }: { text: string; width: string; children: ReactNode }) {
  return (
    <label data-part="inline-select" className="inline-flex items-center gap-2 m-0 text-[12px] tracking-[.04em] normal-case text-ink">
      {text}
      <span className={cx('block tracking-normal', width, SLIM)}>{children}</span>
    </label>
  );
}

/**
 * The 终端 tab: run Python or Shell on a held machine. Which machine (the picker shows from two machines on), the
 * kind, the time limit, the history of what was run, the code; 执行, 停止等待, 重启内核, 清空输出; the state of the run
 * and its output, which the exec_* events lengthen (store/exec.ts). Runs started elsewhere (MCP, another tab) show
 * here as the events bring them.
 */
export function TerminalPage() {
  const accounts = usePanel((s) => s.accounts);
  const statuses = usePanel((s) => s.statuses);
  const execs = usePanel((s) => s.execs);
  const termSel = usePanel((s) => s.termSel);
  const epoch = usePanel((s) => s.termEpoch);

  const list = useMemo(() => allMachines(accounts, statuses), [accounts, statuses]);
  const held = pickMachine(list, termSel);
  const key = held ? machineKey(held.account, held.name) : '';
  const snap = execOf(execs, held);
  const running = !!snap?.running;
  const state = stateOf(snap);

  const [lang, setLang] = useState('python');
  const [limit, setLimit] = useState('300');
  const [code, setCode] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>(() => loadHistory());
  // 清空输出 empties what is on the screen, not the run: what the machine's run holds comes back when the output is drawn anew
  const [cut, setCut] = useState<{ key: string; epoch: number; len: number } | null>(null);

  const output = snap?.output ?? '';
  const shown = cut && cut.key === key && cut.epoch === epoch ? output.slice(cut.len) : output;
  const outRef = useRef<HTMLPreElement>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const runRef = useRef<HTMLButtonElement>(null);
  // the end of the output stays in view: whenever the shown output changes (or another machine's is drawn)
  useLayoutEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown, key, epoch]);

  const runBtn = useBusy();
  const cancelBtn = useBusy();
  const restartBtn = useBusy();

  const execute = (): Promise<void | undefined> => runBtn.run(async () => {
    if (!code.trim()) throw new Error('请输入代码');
    if (!held) throw new Error('没有持有的机器');
    const r = await api<ExecStarted>('POST', accApi(held.account, '/exec'), {
      code, lang, timeout_secs: Number(limit), session: held.name,
    });
    usePanel.setState((s) => ({ execs: afterRun(s.execs, held.account, r.run_id, r.exec), termEpoch: s.termEpoch + 1 }));
    setHistory(pushHistory(lang, code));
  });

  const cancel = (): Promise<void | undefined> => cancelBtn.run(async () => {
    if (!held) return;
    await api('POST', accApi(held.account, `/exec/cancel?session=${encodeURIComponent(held.name)}`));
  });

  const restart = (): Promise<void | undefined> => restartBtn.run(async () => {
    if (!held) throw new Error('没有持有的机器');
    if (!(await confirmDialog(`重启 ${held.name} 的内核会中断正在运行的代码，内核里的变量也会丢失。确定？`))) return;
    const r = await api<KernelRestart>('POST', accApi(held.account, `/kernel/restart?session=${encodeURIComponent(held.name)}`));
    toast(r.ok ? '内核已重启' : `重启失败：${r.summary}`, r.ok ? 'success' : 'error');
  });

  const useHistory = (value: string): void => {
    const item = loadHistory()[Number(value)];
    if (!item) return;
    setCode(item.code);
    setLang(item.lang);
    codeRef.current?.focus();
  };

  const historyOptions: DropdownOption[] = [
    { value: '', label: history.length ? '选择一条' : '暂无' },
    ...history.map((x, i) => ({ value: String(i), label: historyLabel(x) })),
  ];

  const runDisabled = !held || running || runBtn.busy;

  return (
    <Card>
      <CardHead title="在机器上执行">
        <span
          id="term-target"
          data-part="term-target"
          data-none={held ? undefined : 'true'}
          className={cx('px-2.5 py-1 text-[13px] border-3 border-ink', held ? 'bg-mint text-on-accent' : 'bg-card text-faint')}
        >
          {targetText(held, held ? accountTag(accounts, held.account) : '')}
        </span>
      </CardHead>
      <MachinePicker
        id="term-machines"
        hidden={list.length < 2}
        items={list.map((m) => {
          const busy = !!execOf(execs, m)?.running;
          return {
            key: machineKey(m.account, m.name),
            label: m.label,
            name: m.name,
            tag: accountTag(accounts, m.account),
            active: !!held && held.account === m.account && held.name === m.name,
            dot: busy ? 'on' as const : 'idle' as const,
            title: busy ? '正在执行代码' : '',
          };
        })}
        onPick={(k) => {
          const m = list.find((x) => machineKey(x.account, x.name) === k);
          if (m) pickTermMachine(m.account, m.name);
        }}
      />
      <div data-part="term-bar" className="flex flex-wrap gap-[18px] mt-0.5 mb-3.5">
        <Labelled text="类型" width="w-[136px]">
          <Dropdown id="term-lang" options={LANGS} value={lang} onChange={setLang} />
        </Labelled>
        <Labelled text="超时" width="w-[136px]">
          <Dropdown id="term-timeout" options={TIMEOUTS} value={limit} onChange={setLimit} />
        </Labelled>
        <Labelled text="历史" width="w-[300px]">
          <Dropdown id="term-history" options={historyOptions} value="" onChange={useHistory} />
        </Labelled>
      </div>
      <textarea
        id="term-code"
        ref={codeRef}
        rows={8}
        spellCheck={false}
        placeholder="print('hello')"
        value={code}
        onChange={(e) => { setCode(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (!runRef.current?.disabled) runRef.current?.click();
          }
        }}
        className={cx(
          'w-full min-h-[170px] px-3 py-2 bg-code-bg text-ink border-4 border-ink rounded-none resize-y',
          'font-mono text-[13px] font-semibold leading-[1.55] transition-[border-color,box-shadow] duration-150',
          'focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
        )}
      />
      <Row>
        <Button id="btn-term-run" ref={runRef} variant="primary" disabled={runDisabled} onClick={() => { void execute(); }}>执行（Ctrl+Enter）</Button>
        <Button id="btn-term-cancel" disabled={!running || cancelBtn.busy} onClick={() => { void cancel(); }}>停止等待</Button>
        <Button id="btn-term-restart" variant="danger" small disabled={!held || restartBtn.busy} onClick={() => { void restart(); }}>重启内核</Button>
        <Button id="btn-term-clear" ghost small onClick={() => { setCut({ key, epoch, len: output.length }); }}>清空输出</Button>
        <span
          id="term-state"
          data-part="term-state"
          data-kind={state?.kind}
          className={cx(
            'empty:hidden px-[9px] py-[3px] text-[13px] border-2 border-ink',
            state?.kind === 'running' && 'bg-blue text-on-accent',
            state?.kind === 'ok' && 'bg-mint text-on-accent',
            state?.kind === 'err' && 'bg-coral text-on-strong',
          )}
        >
          {state?.text}
        </span>
      </Row>
      <pre
        id="term-output"
        ref={outRef}
        data-part="term-output"
        data-key={key}
        className={cx(
          'mt-4 mb-0 min-h-[240px] max-h-[560px] overflow-auto px-3.5 py-3 bg-term-bg text-term-ink border-4 border-ink shadow-[6px_6px_0_var(--blue)]',
          'font-mono text-[12.5px] font-medium leading-[1.5] whitespace-pre-wrap [word-break:break-word]',
          "empty:before:content-['输出会显示在这里'] empty:before:text-term-ghost",
        )}
      >
        {shown}
      </pre>
    </Card>
  );
}
