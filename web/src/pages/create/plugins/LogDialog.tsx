import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../../api/client';
import type { InstanceLog } from '../../../api/types';
import { cx } from '../../../lib/cx';
import { errorText } from '../../../lib/errors';
import { logText, LOG_TABS, type LogTab } from '../../../lib/pluginLog';
import { closePluginDialog, type LogDialogSpec } from '../../../store/pluginDialogs';
import { Button, CardTitle, Modal, Output } from '../../../ui';

const enc = encodeURIComponent;

/** A deployment's log: what the panel kept, and the machine's own logs of it (installation, service, background). */
export function LogDialog({ d }: { d: LogDialogSpec }) {
  const [data, setData] = useState<InstanceLog | null>(null);
  const [shown, setShown] = useState<LogTab>('panel');
  const pre = useRef<HTMLPreElement>(null);
  const close = (): void => { closePluginDialog(d.id); };

  const load = useCallback(async (): Promise<void> => {
    setData(null);
    try {
      setData(await api<InstanceLog>('GET', `/api/plugins/log?account=${enc(d.account)}&session=${enc(d.session)}&plugin=${enc(d.plugin)}`));
    } catch (e) {
      setData({ panel: [[Date.now(), `读取失败：${errorText(e)}`]], machine: null });
    }
  }, [d.account, d.session, d.plugin]);
  useEffect(() => { void load(); }, [load]);

  const text = logText(data, shown);
  // the end of the log is what is wanted
  useLayoutEffect(() => {
    const el = pre.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text]);

  return (
    <Modal
      title={`${d.name} 的日志`}
      xwide
      onClose={close}
      initialFocus={(box) => box.querySelector<HTMLElement>('[data-log]')}
      header={(
        <div data-part="trend-head" className="trend-head flex items-center justify-between gap-3">
          <CardTitle flush>{`${d.name} 的日志`}</CardTitle>
          <Button small ghost onClick={close}>关闭</Button>
        </div>
      )}
    >
      <form onSubmit={(e) => { e.preventDefault(); }}>
        <div data-part="lg-tabs" className="trend-ranges lg-tabs flex flex-wrap gap-2.5 mt-3.5 mb-2.5">
          {LOG_TABS.map(([key, label]) => (
            <Button
              key={key}
              small
              data-log={key}
              aria-pressed={shown === key}
              className={cx(shown === key ? 'active bg-honey! text-on-accent not-hover:shadow-[4px_4px_0_var(--coral)]' : 'not-hover:shadow-[3px_3px_0_var(--shadow-ink)]')}
              onClick={() => { setShown(key); }}
            >
              {label}
            </Button>
          ))}
          <Button small ghost data-part="lg-refresh" className="ml-auto not-hover:shadow-[3px_3px_0_var(--shadow-ink)]" onClick={() => { void load(); }}>刷新</Button>
        </div>
        <Output ref={pre} className="lg-text mt-0! mb-0 min-h-[200px] max-h-[55vh]!" data-part="lg-text">{text}</Output>
        <p data-part="lg-note" className="lg-note muted text-muted font-bold text-[12px] mt-2.5 mb-0">{`${d.session} · 安装、服务和后台是机器上的日志文件的末尾，代理程序连着面板时才读得到。`}</p>
      </form>
    </Modal>
  );
}
