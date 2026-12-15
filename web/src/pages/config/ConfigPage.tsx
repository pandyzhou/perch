import { useEffect, useState } from 'react';
import { useRoute } from '../../router';
import { registerFlush } from '../../store/stream';
import { addCandidate, taskSaver } from '../../store/config';
import { clearLogs } from '../../store/logs';
import { usePanel } from '../../store/panel';
import { Button, Card, CardHead, Grid, InlineLabel, Checkbox, LogBox, Note, Row } from '../../ui';
import { CandidateTable } from './CandidateTable';
import { GrabAccounts } from './GrabAccounts';
import { AfterCard, RetryCard } from './SettingsCards';

/** The page is closed or reloaded with edits not saved: send them with a request that outlives the page. */
function useSaveOnLeave(): void {
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent): void => {
      const ok = taskSaver.leave((body) => {
        void fetch('/api/config', {
          method: 'PUT', keepalive: true, credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
      });
      // not valid: let the browser warn about leaving
      if (!ok) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    // and before the page reloads for a new version of itself
    const off = registerFlush(() => taskSaver.flush());
    return () => { window.removeEventListener('beforeunload', onLeave); off(); };
  }, []);
}

/** 实时日志: the lines of the panel's log; the box follows the newest one while 自动滚动 is on. */
function LogCard({ shown }: { shown: boolean }) {
  const logs = usePanel((s) => s.logs);
  const accounts = usePanel((s) => s.accounts);
  const [follow, setFollow] = useState(true);
  return (
    <Card>
      <CardHead title="实时日志">
        <Row>
          <InlineLabel>
            <Checkbox id="log-autoscroll" checked={follow} onChange={(e) => { setFollow(e.target.checked); }} />
            {' '}自动滚动
          </InlineLabel>
          <Button id="btn-clear-log" ghost small onClick={clearLogs}>清屏</Button>
        </Row>
      </CardHead>
      <LogBox id="log-box" lines={logs} accounts={accounts} follow={follow} shownKey={shown} />
    </Card>
  );
}

/**
 * The 抢机 tab: the candidate machines and which account grabs with each, 开始抢机 / 停止抢机 and what each account
 * does, the retry and keep-alive settings (shared by all accounts, saved by themselves), and the live log.
 */
export function ConfigPage() {
  const shown = useRoute().tab === 'config';
  const list = usePanel((s) => s.config?.candidates ?? null);
  const accounts = usePanel((s) => s.accounts);
  const meta = usePanel((s) => s.meta);
  useSaveOnLeave();
  return (
    <>
      <Card>
        <CardHead title="候选机型（按顺序尝试）">
          <Button id="btn-add-cand" small onClick={addCandidate}>+ 添加</Button>
        </CardHead>
        <Note small>每轮从上到下依次尝试，哪个先成功就用哪个。只填一个就是只抢这一种。</Note>
        <CandidateTable list={list} accounts={accounts} meta={meta} />
        <GrabAccounts />
        <Note small>每一行分给一个账号，每个账号按顺序试分给它的行；下面的重试和保活设置所有账号共用。「开始抢机」让分到机型的账号同时开始，各抢各的，消耗各自的计算单元；已经持有机器的账号会再抢一台（先确认）。「停止抢机」停止所有账号的抢机。</Note>
      </Card>

      <Grid>
        <RetryCard />
        <AfterCard />
      </Grid>
      <LogCard shown={shown} />
    </>
  );
}
