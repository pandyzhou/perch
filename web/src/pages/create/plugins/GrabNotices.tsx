import { useBusy } from '../../../lib/busy';
import { enabledPlugins, fittingPlugins, machineOf, onlyFitting } from '../../../lib/plugins';
import { noticeSession, type GrabNotice } from '../../../lib/notices';
import { dismissNotice } from '../../../store/notices';
import { usePanel } from '../../../store/panel';
import { openDeployDialog } from '../../../store/pluginDialogs';
import { loadMachines } from '../../../store/plugins';
import { Button } from '../../../ui';

/** One notice: 抢到 <the machine>：部署插件？ It offers the deploy dialog and never deploys by itself. */
function Notice({ n }: { n: GrabNotice }) {
  const deploy = useBusy();
  const open = async (): Promise<void> => {
    // the machine's own view (agent, VRAM) may not be in yet; the dialog needs it to tell what can run
    if (!machineOf(usePanel.getState().machines, n.account, n.session)) await loadMachines({ again: true });
    const s = usePanel.getState();
    const mach = machineOf(s.machines, n.account, n.session);
    const fits = mach ? fittingPlugins(enabledPlugins(s.plugins?.plugins), mach) : [];
    dismissNotice(n.key);
    await openDeployDialog(n.account, n.session, onlyFitting(fits));
  };
  return (
    <div data-part="grab-notice" data-key={n.key} className="grab-notice px-4 py-3 bg-mint text-on-accent border-4 border-ink shadow-hard animate-mem-in">
      <p className="grab-notice-text m-0 text-[14px] leading-normal [word-break:break-word]">
        <strong>{`抢到 ${n.label}`}</strong>
        <span className="mono font-mono">{noticeSession(n)}</span>
        ：部署插件？
      </p>
      <div data-part="row" className="grab-notice-buttons flex flex-wrap items-center gap-2.5 mt-2.5">
        <Button small variant="primary" disabled={deploy.busy} onClick={() => { void deploy.run(open); }}>部署插件</Button>
        <Button small ghost className="grab-notice-close ml-auto" aria-label="关闭" onClick={() => { dismissNotice(n.key); }}>×</Button>
      </div>
    </div>
  );
}

/**
 * The notices after a grab, over every tab at the lower left (above the toast's corner on a phone). One per machine that
 * turned up while the page was open (store/notices.ts); a released machine takes its notice with it.
 */
export function GrabNotices() {
  const list = usePanel((s) => s.grabNotices);
  return (
    <div
      id="grab-notices"
      role="status"
      className="grab-notices fixed left-6 bottom-6 z-99 grid gap-3 w-[min(420px,calc(100vw-48px))] max-[640px]:left-3 max-[640px]:bottom-[84px] max-[640px]:w-[calc(100vw-24px)]"
    >
      {list.map((n) => <Notice key={n.key} n={n} />)}
    </div>
  );
}
